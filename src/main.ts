import { App, Editor, EditorPosition, getIconIds, getLanguage, MarkdownView, Menu, Modal, Notice, Platform, Plugin, requestUrl, setIcon, TAbstractFile, TFile, TFolder, normalizePath } from 'obsidian';
import { applyChinaHolidayCache, normalizeChinaHolidayCache } from './chinaHolidays';
import { ChinaHolidayRefreshOutcome, ChinaHolidayHttpFetch, refreshChinaHolidayCache } from './chinaHolidayService';
import { localizedProjectName, MessageKey, MessageParams, ResolvedLanguage, resolveUiLanguage, translate } from './i18n';
import { DidaApiClient } from './api/DidaApiClient';
import { RRuleParser } from './core/RRuleParser';
import { createNativeTaskActionExtension } from './editor/NativeTaskActionExtension';
import { TaskNoteSyncManager } from './managers/TaskNoteSyncManager';
import { NativeTaskSyncManager } from './managers/NativeTaskSyncManager';
import { NoteSyncManager } from './managers/NoteSyncManager';
import { RepeatTaskManager } from './managers/RepeatTaskManager';
import { SyncManager } from './managers/SyncManager';
import { UnifiedSyncEngine } from './sync/UnifiedSyncEngine';
import { LocalDeletionTracker } from './sync/LocalDeletionTracker';
import { DIDAFOCUS_SKILL_DOC } from './skills/didafocus-skill-doc';
import { AddTaskModal } from './modals/AddTaskModal';
import { CompletedTasksModal } from './modals/CompletedTasksModal';
import { ProjectCreateModal } from './modals/ProjectCreateModal';
import { ProjectDeleteConfirmModal } from './modals/ProjectDeleteConfirmModal';
import { ProjectIconPickerModal } from './modals/ProjectIconPickerModal';
import { ProjectRenameModal } from './modals/ProjectRenameModal';
import { TaskNoteSyncModal } from './modals/TaskNoteSyncModal';
import { TaskSuggestionPopup } from './modals/TaskSuggestionPopup';
import { TimelineViewModal } from './modals/TimelineViewModal';
import { QuadrantViewModal } from './modals/QuadrantViewModal';
import { SyncFailureModal } from './modals/SyncFailureModal';
import { SyncDeletionReviewModal } from './modals/SyncDeletionReviewModal';
import { DidaFocusSettingTab } from './settings/DidaFocusSettingTab';
import { LegacyInstallModal } from './modals/LegacyInstallModal';
import { LegacyInstallInfo, applyLegacySettingsMigration, findLegacySettingsIssues } from './legacyMigration';
import { buildCompletedTaskCacheSegment, fetchCompletedTasksByRange, filterCompletedTasksByQuery, getMonthlyCompletedTaskRanges, isCompletedTaskRangeCovered, mergeCompletedTaskCacheSegments, mergeCompletedTasks, normalizeCompletedTaskCacheSegments } from './completedTaskCache';
import { CompletedTaskCacheSegment, CompletedTasksQuery, DEFAULT_SETTINGS, DidaNoteSyncRunSource, DidaProject, DidaFocusSettings, DidaTask, INBOX_PROJECT_NAME, LOCAL_PROJECT_NAME, ProjectCatalogEntry, SyncResult, TagCatalogEntry, TaskScheduleInput } from './types';
import { applyParsedLineToTask, formatTaskLine, formatTaskLineFromTask, makeLocalDateTime, parseTaskLine, TaskLineMetadata } from './taskLineFormat';
import { normalizeDidaTaskCollapsedStates } from './taskTree';
import { TASK_DATE_FILTER_TAB_VALUES } from './taskDateFilter';
import { archiveDeletedTaskInto, DIDA_TASK_STATUS_ABANDONED, isTaskAbandoned } from './taskStatus';
import { buildCompletedTaskNode, buildPomodoroStartedEvent, DIDAFOCUS_POMODORO_STARTED_EVENT, DIDAFOCUS_TASK_COMPLETED_EVENT, DIDAFOCUS_TASK_UNCOMPLETED_EVENT, DidaTaskCompletedEvent, DidaTaskUncompletedEvent } from './eventOut';
import { COMPLETION_SOUND_DATA_URI } from "./completion-sound";
import { elevateMenuAboveLayers, ensureTaskCompletedTime, normalizePomodoroCompletionHistory, normalizePomodoroPresetMinutes, normalizeRemoteSortOrder } from './utils';
import { DEFAULT_INBOX_COLOR, isDefaultProjectColor, normalizeProjectColor } from './projectColor';
import { normalizeHexColor } from './colorUtils';
import { findTagHueInCatalog } from './tagColor';
import { DidaTimeBlockView, TIME_BLOCK_VIEW_TYPE } from './views/DidaTimeBlockView';
import { TaskActionMenu } from './views/TaskActionMenu';
import { TASK_VIEW_TYPE, TaskView } from './views/TaskView';
import { InlineTaskBlockChild } from './views/InlineTaskBlockView';
import { buildInlineTaskBlockSnippet, INLINE_TASK_BLOCK_LANGUAGE } from './inlineTaskBlock';
import { TaskStore } from './taskStore';
import { LAYER_Z, layerManager } from './layerManager';

const AUTO_SYNC_EDIT_PAUSE_MAX_MS = 36e4;
const AUTO_SYNC_EDIT_RECHECK_MS = 6e4;

/**
 * Completion sound. Plays a custom audio file when the user configured one
 * (a vault path), otherwise a short, soft synthesized bell. A single Web
 * Audio context is reused; everything is best-effort and never throws.
 */
let completionAudioEl: HTMLAudioElement | null = null;
let completionSoundPrimed = false;

function getCompletionAudioEl(): HTMLAudioElement | null {
    try {
        if (!completionAudioEl) {
            completionAudioEl = new Audio();
            completionAudioEl.preload = "auto";
            completionAudioEl.src = COMPLETION_SOUND_DATA_URI;
        }
        return completionAudioEl;
    } catch (e) {
        return null;
    }
}

/**
 * Unlocks programmatic playback on the first user gesture (silently). Called
 * from pointer/key events so a later, possibly debounced, completion still
 * plays without an autoplay block.
 */
function primeCompletionSound(): void {
    if (completionSoundPrimed) return;
    completionSoundPrimed = true;
    try {
        const audio = getCompletionAudioEl();
        if (!audio) return;
        audio.muted = true;
        const started = audio.play();
        const finish = () => {
            try {
                audio.pause();
                audio.currentTime = 0;
                audio.muted = false;
            } catch (e) { }
        };
        if (started && typeof started.then === "function") {
            started.then(finish).catch(() => { audio.muted = false; });
        } else {
            finish();
        }
    } catch (e) {
        // best-effort
    }
}

/**
 * Plays the completion sound through a single reusable <audio> element, so a
 * new sound restarts it instead of layering on top of the previous one.
 */
function playTaskCompletionSound(app: App, settings: DidaFocusSettings) {
    if (settings && settings.completionSoundEnabled === false) return;
    try {
        const audio = getCompletionAudioEl();
        if (!audio) return;
        let src = COMPLETION_SOUND_DATA_URI;
        const path = (settings && settings.completionSoundPath ? settings.completionSoundPath : "").trim();
        if (path) {
            const file = app.vault.getAbstractFileByPath(normalizePath(path));
            if (file instanceof TFile) src = app.vault.getResourcePath(file);
        }
        if (audio.src !== src) audio.src = src;
        audio.muted = false;
        try {
            audio.currentTime = 0;
        } catch (e) { }
        const started = audio.play();
        if (started && typeof started.catch === "function") started.catch(() => { });
    } catch (e) {
        // best-effort
    }
}

function disposeTaskCompletionSound() {
    try {
        if (completionAudioEl) {
            completionAudioEl.pause();
            completionAudioEl.src = "";
        }
    } catch (e) { }
    completionAudioEl = null;
}

type TaskPlacementSnapshot = {
    parentId: string | null | undefined;
    projectId: string;
    projectName?: string;
    projectColor?: string;
    projectClosed?: boolean;
    projectViewMode?: string;
    projectKind?: string;
    projectPermission?: string;
    updatedAt?: string;
};

type TaskPlacementTarget = {
    projectId: string;
    projectName?: string;
    parentId: string | null;
    parentTaskId?: string;
    parentDidaId?: string;
};

let DIDA_LUCIDE_ICON_NAMES: string[] = [];
try {
    const iconIds = typeof getIconIds === "function" ? getIconIds() : null;
    if (Array.isArray(iconIds) && iconIds.length > 0) {
        DIDA_LUCIDE_ICON_NAMES = iconIds
            .filter((id) => typeof id === "string" && id.startsWith("lucide-"))
            .map((id) => id.substring("lucide-".length))
            .sort((a, b) => a.localeCompare(b));
    }
} catch (e) { }

export default class DidaFocusPlugin extends Plugin {
    settings: DidaFocusSettings;
    /** 任务数据的单一事实源：各任务展示面订阅它，按任务 key 增量刷新。 */
    taskStore: TaskStore = new TaskStore();
    apiClient: DidaApiClient;
    syncManager: SyncManager;
    unifiedSyncEngine: UnifiedSyncEngine;
    localDeletionTracker: LocalDeletionTracker;
    mcpServerManager: any | null = null;
    nativeTaskSyncManager: NativeTaskSyncManager;
    noteSyncManager: NoteSyncManager;
    repeatTaskManager: RepeatTaskManager;
    taskNoteSyncManager: TaskNoteSyncManager;
    settingTab: DidaFocusSettingTab;
    currentTaskActionMenu: TaskActionMenu | null = null;
    isTaskActionInProgress: boolean = false;
    /** 是否已完成 OAuth 授权。由 accessToken 实时推导，避免运行时重新授权 / 清空令牌后标志过期导致入口静默无响应。 */
    get isPluginActivated(): boolean {
        return !!this.settings?.accessToken;
    }
    autoSyncTimeout: number | null = null;
    debouncedEditorChange: (editor: Editor, info: any) => void;
    statusBarItem: HTMLElement | null = null;
    lastSyncResult: SyncResult | null = null;
    /** 自动同步里颜色接口失败弹窗每次会话只弹一次，避免重复打扰；手动同步仍会展示。 */
    _colorFetchFailureModalShown: boolean = false;
    timelineRibbonIconEl: HTMLElement | null = null;
    isManualSyncing: boolean = false;
    _cachedTaskLeaf: any = null;
    private taskViewDockPersistTimer: number | null = null;
    private taskViewDockAppReloading = false;
    private taskViewDockPluginUnloading = false;
    private taskViewDockReady = false;
    private taskViewDockBeforeUnload = () => { this.taskViewDockAppReloading = true; };

    _handleOnlineForAutoSync: (() => void) | null = null;
    _handleOfflineForAutoSync: (() => void) | null = null;
    _handleVisibilityChangeForAutoSync: (() => void) | null = null;
    _recoverySyncPromise: Promise<any> | null = null;
    _lastRecoverySyncAt: number = 0;
    _autoSyncDeferredSince: number | null = null;
    _nativeTaskSyncTimeouts: Map<string, number> | null = null;
    _isUpdatingNativeTaskStatus: boolean = false;
    _taskStatusChangeTimeout: number | null = null;
    _lastErrorTime: number | null = null;
    _projectCreationPromises: Map<string, Promise<any>> | null = null;
    dateChangeDebounceTimer: number | null = null;
    isReverseUpdating: boolean = false;
    _deletionReviewOpen: boolean = false;
    private legacyCheckStarted = false;
    _taskStoreBatchDepth: number = 0;
    _taskStoreDirtyDuringBatch: boolean = false;
    private didaLinkIdToPaths: Map<string, Set<string>> = new Map();
    private didaLinkPathToIds: Map<string, Set<string>> = new Map();
    private didaLinkIndexReady: boolean = false;
    private didaLinkIndexPromise: Promise<void> | null = null;
    private didaLinkIndexUpdateTimers: Map<string, number> = new Map();
    private _chinaHolidayListeners: Set<() => void> = new Set();
    private _chinaHolidayRefreshPromise: Promise<ChinaHolidayRefreshOutcome> | null = null;

    /** 同步等批量修改 settings.tasks 期间合并 TaskStore 发布，避免每个任务 saveSettings 都触发整列表重绘。 */
    beginTaskStoreBatch() {
        this._taskStoreBatchDepth++;
    }

    endTaskStoreBatch() {
        if (this._taskStoreBatchDepth <= 0) return;
        this._taskStoreBatchDepth--;
        if (this._taskStoreBatchDepth === 0 && this._taskStoreDirtyDuringBatch) {
            this._taskStoreDirtyDuringBatch = false;
            this.syncTaskStore();
        }
    }
    /**
     * loadData() 没读到有效设置、但插件目录里已有 data.json 时置为 true：
     * 此时内存里只有默认设置，任何 saveSettings() 都会把已有数据覆盖掉，
     * 因此本次会话禁止写入，等用户修复/恢复 data.json 后重载插件。
     */
    _settingsWritesBlocked: boolean = false;

    /** Resolved UI language for the current session. Changes apply after a reload. */
    getUiLanguage(): ResolvedLanguage {
        const obsidianLanguage = typeof getLanguage === "function" ? getLanguage() : "en";
        return resolveUiLanguage(this.settings?.uiLanguage, obsidianLanguage);
    }

    t(key: MessageKey, params?: MessageParams): string {
        return translate(this.getUiLanguage(), key, params);
    }

    /**
     * Display name for a project. Locally synthesized sentinels are translated for
     * display; every other name is user/remote data and is returned untouched.
     */
    getProjectDisplayName(name: string): string {
        return localizedProjectName(name, this.getUiLanguage());
    }

    async onload() {
        await this.loadSettings();
        this.initializeChinaHolidays();
        document.documentElement.style.setProperty("--dida-hour-height", `${this.settings.timeBlockHourHeight || 80}px`);

        // Browsers keep an AudioContext suspended until a user gesture; prime it
        // on any pointer/key input so the completion sound still plays even when
        // the completion itself is debounced (task list checkboxes).
        this.registerDomEvent(document, "pointerdown", () => primeCompletionSound());
        this.registerDomEvent(document, "keydown", () => primeCompletionSound());

        this.apiClient = new DidaApiClient(this);
        this.syncManager = new SyncManager(this);
        if (!Platform.isMobile) {
            const { McpServerManager } = await import('./managers/McpServerManager');
            this.mcpServerManager = new McpServerManager(this);
        }
        this.nativeTaskSyncManager = new NativeTaskSyncManager(this);
        this.noteSyncManager = new NoteSyncManager(this.app, this);
        this.localDeletionTracker = new LocalDeletionTracker(this.app, this);
        this.unifiedSyncEngine = new UnifiedSyncEngine({
            taskScope: this.syncManager,
            noteScope: this.noteSyncManager,
            shouldRunNotes: () => this.settings.enableDidaNoteSync
                && (this.settings.didaNoteSyncProjectIds || []).filter(Boolean).length > 0,
            scanLocalDeletions: () => this.localDeletionTracker.scan(),
            onStateChange: () => {
                this.syncManager.isSyncing = this.unifiedSyncEngine.isRunning;
                this.refreshSyncState();
                // 列表只在同步结束时重建一次，阶段推进不打断 hover / 输入
                if (!this.unifiedSyncEngine.isRunning) this.refreshTaskView();
            },
            onTimeout: () => this.updateStatusBar(this.t("status.syncTimeout")),
            translate: (key, params) => this.t(key, params)
        });
        this.syncManager.attachUnifiedSyncEngine(this.unifiedSyncEngine);
        this.repeatTaskManager = new RepeatTaskManager(this);
        this.taskNoteSyncManager = new TaskNoteSyncManager(this.app, this);
        this.registerEditorExtension(createNativeTaskActionExtension(lineNumber => {
            const view = this.app.workspace.getActiveViewOfType(MarkdownView);
            const editor = view?.editor;
            if (!editor) return;
            const line = editor.getLine(lineNumber);
            const cursor = { line: lineNumber, ch: line.length };
            editor.setCursor(cursor);
            this.showTaskActionMenu(editor, cursor);
        }, () => this.settings.enableNativeTaskSync, (key, params) => this.t(key, params), lineNumber => {
            const view = this.app.workspace.getActiveViewOfType(MarkdownView);
            const editor = view?.editor;
            if (!editor) return;
            const line = editor.getLine(lineNumber);
            const parsed = parseTaskLine(line);
            if (!parsed || parsed.didaId) return;
            const cursor = { line: lineNumber, ch: line.length };
            return this.syncTaskToDidaList(editor, cursor, line);
        }));

        this.settingTab = new DidaFocusSettingTab(this.app, this);
        this.addSettingTab(this.settingTab);

        // 笔记正文里的 ```didafocus 块：渲染成可交互任务列表（阅读视图与实时预览共用）。
        this.registerMarkdownCodeBlockProcessor(INLINE_TASK_BLOCK_LANGUAGE, (source, el, ctx) => {
            ctx.addChild(new InlineTaskBlockChild(el, source, this));
        });

        this.registerView(TASK_VIEW_TYPE, (leaf) => new TaskView(leaf, this));
        this.registerView(TIME_BLOCK_VIEW_TYPE, (leaf) => new DidaTimeBlockView(leaf, this));

        this.addRibbonIcon('check-square', 'Dida Focus', () => {
            this.openTaskViewWithCache();
        });
        this.timelineRibbonIconEl = this.addRibbonIcon("calendar-check", this.t("cmd.ribbonTimeline"), () => {
            this.showTimelineView();
        });
        this.addRibbonIcon("layout-grid", this.t("cmd.ribbonQuadrant"), () => {
            this.showQuadrantView();
        });
        this.updateOptionalEntryVisibility();
        this.addRibbonIcon("list-plus", this.t("cmd.ribbonNotes"), () => {
            this.showTaskNoteSyncModal();
        });

        this.addCommand({
            id: 'open-dida-task-view',
            name: this.t('cmd.openTaskView'),
            callback: () => {
                this.openTaskViewWithCache();
            }
        });

        this.addCommand({
            id: 'sync-dida-tasks',
            name: this.t('cmd.syncTasks'),
            callback: () => {
                this.manualSync();
            }
        });

        this.addCommand({
            id: 'create-task-in-project',
            name: this.t('cmd.createTaskInProject'),
            callback: () => {
                this.showAddTaskToProjectModal();
            }
        });

        this.addCommand({
            id: 'show-timeline-view',
            name: this.t('cmd.showTimeline'),
            callback: () => {
                this.showTimelineView();
            }
        });

        this.addCommand({
            id: 'show-quadrant-view',
            name: this.t('cmd.showQuadrant'),
            callback: () => {
                this.showQuadrantView();
            }
        });

        this.addCommand({
            id: 'show-pomodoro-view',
            name: this.t('cmd.showPomodoro'),
            callback: () => {
                void this.showPomodoroView();
            }
        });

        this.addCommand({
            id: 'sync-tasks-to-note',
            name: this.t('cmd.syncTasksToNote'),
            callback: () => {
                this.showTaskNoteSyncModal();
            }
        });

        this.addCommand({
            id: 'insert-create-dida-task',
            name: this.t('cmd.insertCreateTask'),
            editorCallback: (editor: Editor) => {
                const cursor = editor.getCursor();
                this.showTaskSuggestions(editor, cursor);
            }
        });

        this.addCommand({
            id: 'insert-inline-task-block',
            name: this.t('cmd.insertInlineTaskBlock'),
            editorCallback: (editor: Editor) => {
                const cursor = editor.getCursor();
                const snippet = buildInlineTaskBlockSnippet();
                editor.replaceRange(snippet, cursor);
                const lines = snippet.split("\n");
                editor.setCursor({ line: cursor.line + lines.length - 1, ch: lines[lines.length - 1].length });
            }
        });

        this.addCommand({
            id: 'fetch-completed-dida-tasks',
            name: this.t('cmd.viewCompleted'),
            callback: () => {
                this.showCompletedTasksInline();
            }
        });

        this.addCommand({
            id: 'sync-dida-notes',
            name: this.t('cmd.syncDidaNotes'),
            callback: () => {
                this.syncDidaNotes();
            }
        });

        this.registerTaskNoteSyncMenuEntrypoints();
        this.initializePluginFeatures();
        this.app.workspace.onLayoutReady(() => {
            void this.checkLegacyInstallation();
            void this.restoreTaskViewDockState();
        });
        this.registerEvent(this.app.workspace.on("layout-change", () => this.scheduleTaskViewDockPersist()));
        if (typeof window !== "undefined") {
            window.addEventListener("beforeunload", this.taskViewDockBeforeUnload);
        }
        if (this.mcpServerManager) {
            this.mcpServerManager.start().catch((e: any) => this.mcpServerManager?.notifyStartupError(e));
        }
    }

    async onunload() {
        this.taskViewDockPluginUnloading = true;
        if (this.taskViewDockPersistTimer !== null) {
            window.clearTimeout(this.taskViewDockPersistTimer);
            this.taskViewDockPersistTimer = null;
        }
        if (typeof window !== "undefined") {
            window.removeEventListener("beforeunload", this.taskViewDockBeforeUnload);
        }
        if (this.mcpServerManager) {
            await this.mcpServerManager.stop();
        }
        disposeTaskCompletionSound();
        this.clearAutoSync();
        this.syncManager?.dispose();
        await this.apiClient?.dispose();
        try {
            if (this._handleOnlineForAutoSync) {
                window.removeEventListener("online", this._handleOnlineForAutoSync);
                this._handleOnlineForAutoSync = null;
            }
            if (this._handleOfflineForAutoSync) {
                window.removeEventListener("offline", this._handleOfflineForAutoSync);
                this._handleOfflineForAutoSync = null;
            }
            if (this._handleVisibilityChangeForAutoSync) {
                document.removeEventListener("visibilitychange", this._handleVisibilityChangeForAutoSync);
                this._handleVisibilityChangeForAutoSync = null;
            }
        } catch (e) { }
        this._cachedTaskLeaf = null;
        if (this._taskStatusChangeTimeout) {
            clearTimeout(this._taskStatusChangeTimeout);
            this._taskStatusChangeTimeout = null;
        }
        this._lastErrorTime = null;
        const menus = document.querySelectorAll(".task-action-menu-inline");
        menus.forEach(m => m.remove());
    }

    private async hasExistingPluginDataFile(): Promise<boolean> {
        const dir = this.manifest?.dir;
        const adapter = this.app?.vault?.adapter;
        if (!dir || !adapter || typeof adapter.exists !== "function") return true;
        try {
            return await adapter.exists(normalizePath(`${dir}/data.json`));
        } catch (e) {
            // 无法确认文件是否存在时按“存在”处理，宁可暂停保存也不覆盖数据。
            return true;
        }
    }

    async loadSettings() {
        this._settingsWritesBlocked = false;
        let loadedSettings: any = null;
        let loadFailed = false;
        try {
            loadedSettings = await this.loadData();
        } catch (e) {
            loadFailed = true;
        }
        const hasValidLoadedSettings = !!loadedSettings && typeof loadedSettings === "object" && !Array.isArray(loadedSettings);
        if (!hasValidLoadedSettings) {
            const dataFileExists = loadFailed || await this.hasExistingPluginDataFile();
            if (dataFileExists) {
                this._settingsWritesBlocked = true;
            }
        }
        this.settings = Object.assign({}, DEFAULT_SETTINGS, hasValidLoadedSettings ? loadedSettings : {});
        const legacySettings = this.settings as any;
        if (loadedSettings?.dailySyncTargetBlockHeader && !loadedSettings?.taskNoteSyncTargetBlockHeader) {
            this.settings.taskNoteSyncTargetBlockHeader = loadedSettings.dailySyncTargetBlockHeader;
        }
        delete legacySettings.dailySyncTargetBlockHeader;
        delete legacySettings.taskNoteSyncFileNamePattern;
        if (!this.settings.tasks) this.settings.tasks = [];
        if (!Array.isArray(this.settings.didaNoteSyncProjectIds)) this.settings.didaNoteSyncProjectIds = [];
        if (!Array.isArray(this.settings.completedTasks)) this.settings.completedTasks = [];
        if (!Array.isArray(this.settings.deletedTasks)) this.settings.deletedTasks = [];
        if (!Array.isArray(this.settings.pendingSyncOperations)) this.settings.pendingSyncOperations = [];
        if (!Array.isArray(this.settings.pendingSyncProjections)) this.settings.pendingSyncProjections = [];
        if (!Array.isArray(this.settings.syncDeletionCandidates)) this.settings.syncDeletionCandidates = [];
        if (!Array.isArray(this.settings.detachedSyncEntities)) this.settings.detachedSyncEntities = [];
        if (!Array.isArray(this.settings.tagCatalog)) this.settings.tagCatalog = [];
        if (!this.settings.nativeTaskLinkIndex || typeof this.settings.nativeTaskLinkIndex !== "object") this.settings.nativeTaskLinkIndex = {};
        this.settings.chinaHolidayCache = normalizeChinaHolidayCache(this.settings.chinaHolidayCache);
        this.settings.pendingSyncOperations = this.settings.pendingSyncOperations.filter((operation) => {
            if (!operation) return false;
            return true;
        });
        this.settings.completedTaskCacheSegments = normalizeCompletedTaskCacheSegments(this.settings.completedTaskCacheSegments);
        const legacyCompletedStart = this.settings.completedTasksQuery?.startDate ? new Date(this.settings.completedTasksQuery.startDate) : null;
        const legacyCompletedEnd = this.settings.completedTasksQuery?.endDate ? new Date(this.settings.completedTasksQuery.endDate) : null;
        if (
            this.settings.completedTaskCacheSegments.length === 0 &&
            this.settings.completedTasks.length > 0 &&
            legacyCompletedStart &&
            legacyCompletedEnd &&
            !Number.isNaN(legacyCompletedStart.getTime()) &&
            !Number.isNaN(legacyCompletedEnd.getTime()) &&
            this.settings.completedTasksLastFetchedAt
        ) {
            this.settings.completedTaskCacheSegments = [buildCompletedTaskCacheSegment({
                startDate: legacyCompletedStart,
                endDate: legacyCompletedEnd
            }, this.settings.completedTasksLastFetchedAt, false, this.settings.completedTasksQuery.projectIds)];
        }
        this.settings.tasks.forEach(t => {
            if (t.content === undefined) t.content = "";
            if (t.desc === undefined) t.desc = "";
            if (t.items === undefined) t.items = [];
        });
        if (this.settings.autoCleanCompletedTasks === undefined) this.settings.autoCleanCompletedTasks = false;
        if (this.settings.autoCleanInterval === undefined) this.settings.autoCleanInterval = 1;
        if (this.settings.projectCollapsedStates === undefined) this.settings.projectCollapsedStates = {};
        if (!this.settings.childTaskCollapsedStates || typeof this.settings.childTaskCollapsedStates !== "object") {
            this.settings.childTaskCollapsedStates = {};
        }
        if (!this.settings.projectIcons || typeof this.settings.projectIcons !== "object") this.settings.projectIcons = {};
        if (!Array.isArray(this.settings.hiddenProjectKeys)) this.settings.hiddenProjectKeys = [];
        if (this.settings.showTimelineEntry === undefined) this.settings.showTimelineEntry = true;
        if (this.settings.showPomodoroEntry === undefined) this.settings.showPomodoroEntry = true;
        if (!["all", "visible", "custom"].includes(this.settings.taskNoteSyncProjectScope)) this.settings.taskNoteSyncProjectScope = "all";
        if (!Array.isArray(this.settings.taskNoteSyncProjectKeys)) this.settings.taskNoteSyncProjectKeys = [];
        if (this.settings.enableDidaNoteSync === undefined) this.settings.enableDidaNoteSync = false;
        if (!this.settings.didaNoteSyncFolder) this.settings.didaNoteSyncFolder = DEFAULT_SETTINGS.didaNoteSyncFolder;
        if (!Array.isArray(this.settings.didaNoteSyncProjectIds)) this.settings.didaNoteSyncProjectIds = [];
        if (!Array.isArray(this.settings.didaNoteSyncRecords)) this.settings.didaNoteSyncRecords = [];
        if (!this.settings.didaNoteSyncLastRun || typeof this.settings.didaNoteSyncLastRun !== "object") {
            this.settings.didaNoteSyncLastRun = null;
        } else {
            const lastRun = this.settings.didaNoteSyncLastRun as any;
            this.settings.didaNoteSyncLastRun = {
                source: ["manual", "auto", "recovery"].includes(lastRun.source) ? lastRun.source : "manual",
                startedAt: typeof lastRun.startedAt === "string" ? lastRun.startedAt : "",
                finishedAt: typeof lastRun.finishedAt === "string" ? lastRun.finishedAt : "",
                outcome: ["success", "partial", "failed", "skipped"].includes(lastRun.outcome) ? lastRun.outcome : "skipped",
                fetched: Number.isFinite(lastRun.fetched) ? lastRun.fetched : 0,
                synced: Number.isFinite(lastRun.synced) ? lastRun.synced : 0,
                pushed: Number.isFinite(lastRun.pushed) ? lastRun.pushed : 0,
                conflicts: Number.isFinite(lastRun.conflicts) ? lastRun.conflicts : 0,
                skipped: Number.isFinite(lastRun.skipped) ? lastRun.skipped : 0,
                missing: Number.isFinite(lastRun.missing) ? lastRun.missing : 0,
                errors: Array.isArray(lastRun.errors) ? lastRun.errors.filter((item: unknown) => typeof item === "string") : [],
                summaryText: typeof lastRun.summaryText === "string" ? lastRun.summaryText : ""
            };
        }
        if (!this.settings.taskNoteSyncPathPatterns || typeof this.settings.taskNoteSyncPathPatterns !== "object") {
            this.settings.taskNoteSyncPathPatterns = { ...DEFAULT_SETTINGS.taskNoteSyncPathPatterns };
        } else {
            this.settings.taskNoteSyncPathPatterns = {
                ...DEFAULT_SETTINGS.taskNoteSyncPathPatterns,
                ...this.settings.taskNoteSyncPathPatterns
            };
        }
        if (!Array.isArray(this.settings.projectCatalog)) this.settings.projectCatalog = [];
        if (typeof this.settings.remoteInboxProjectId !== "string") this.settings.remoteInboxProjectId = "";
        this.settings.projectCatalog = this.normalizeProjectCatalog(this.settings.projectCatalog);
        await this.ensureProjectCatalogFromTasks();
        this.sanitizeHiddenProjectKeys();

        if (this.settings.pomodoroSettings && typeof this.settings.pomodoroSettings === "object") {
            this.settings.pomodoroSettings = { ...DEFAULT_SETTINGS.pomodoroSettings, ...this.settings.pomodoroSettings };
        } else {
            this.settings.pomodoroSettings = { ...DEFAULT_SETTINGS.pomodoroSettings };
        }
        this.settings.pomodoroSettings.focusPresetMinutes = normalizePomodoroPresetMinutes(
            this.settings.pomodoroSettings.focusPresetMinutes,
            1,
            90,
            DEFAULT_SETTINGS.pomodoroSettings.focusPresetMinutes
        );
        this.settings.pomodoroSettings.shortBreakMinutes = Math.max(
            1,
            Math.min(
                15,
                parseInt(String(this.settings.pomodoroSettings.shortBreakMinutes), 10) || DEFAULT_SETTINGS.pomodoroSettings.shortBreakMinutes
            )
        );
        this.settings.pomodoroSettings.longBreakMinutes = Math.max(
            15,
            Math.min(
                30,
                parseInt(String(this.settings.pomodoroSettings.longBreakMinutes), 10) || DEFAULT_SETTINGS.pomodoroSettings.longBreakMinutes
            )
        );
        this.settings.pomodoroSettings.longBreakPresetMinutes = normalizePomodoroPresetMinutes(
            this.settings.pomodoroSettings.longBreakPresetMinutes,
            15,
            30,
            DEFAULT_SETTINGS.pomodoroSettings.longBreakPresetMinutes
        );
        this.settings.pomodoroSettings.completionHistory = normalizePomodoroCompletionHistory(
            this.settings.pomodoroSettings.completionHistory
        );
        if (!["localhost", "ipv4"].includes(this.settings.oauthCallbackMode)) this.settings.oauthCallbackMode = "localhost";
        if (!this.isValidTimeZone(this.settings.userTimeZone)) this.settings.userTimeZone = this.detectSystemTimeZone();
        if (this.settings.enableMcpServer === undefined) this.settings.enableMcpServer = false;
        if (this.settings.mcpPort === undefined) this.settings.mcpPort = 35829;
        if (this.settings.mcpToken === undefined) this.settings.mcpToken = "";
        if (this.settings.mcpReadOnly === undefined) this.settings.mcpReadOnly = false;
        if (!this.settings.mcpSkillNotePath) this.settings.mcpSkillNotePath = DEFAULT_SETTINGS.mcpSkillNotePath;
        this.syncTaskStore();
        if (this._settingsWritesBlocked) {
            console.warn("[DidaFocus] data.json could not be loaded while an existing file is present; settings writes are disabled for this session to avoid overwriting data.");
            new Notice(this.t("notice.settingsDataUnreadable"), 10000);
            return;
        }
        // 全新安装（无 data.json）且未进入拦截状态时允许后续保存；已有合法数据时仍按原逻辑保存迁移结果。
        if (hasValidLoadedSettings) {
            await this.saveSettings();
        }
    }

    sanitizeChildTaskCollapsedStates() {
        this.settings.childTaskCollapsedStates = normalizeDidaTaskCollapsedStates(
            Array.isArray(this.settings.tasks) ? this.settings.tasks : [],
            this.settings.childTaskCollapsedStates
        );
    }

    async saveSettings() {
        if (this._settingsWritesBlocked) return;
        this.sanitizeChildTaskCollapsedStates();
        this.syncTaskStore();
        await this.saveData(this.settings);
    }

    /** 把当前任务数组同步进 TaskStore，只向订阅者发布发生变化的键。 */
    syncTaskStore() {
        if (this._taskStoreBatchDepth > 0) {
            this._taskStoreDirtyDuringBatch = true;
            return;
        }
        try {
            const tasks = Array.isArray(this.settings?.tasks) ? this.settings.tasks : [];
            this.taskStore.syncTasks(tasks);
        } catch (error) {
            console.error("[DidaFocus] TaskStore sync failed", error);
        }
    }

    detectSystemTimeZone() {
        try {
            const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
            if (this.isValidTimeZone(timeZone)) return timeZone;
        } catch (e) { }
        return "Asia/Shanghai";
    }

    isValidTimeZone(timeZone: string | null | undefined) {
        if (!timeZone || typeof timeZone !== "string") return false;
        try {
            Intl.DateTimeFormat(undefined, { timeZone });
            return true;
        } catch (e) {
            return false;
        }
    }

    getUserTimeZone() {
        return this.isValidTimeZone(this.settings?.userTimeZone) ? this.settings.userTimeZone : this.detectSystemTimeZone();
    }

    getTimeZoneOffset(date: Date = new Date(), timeZone: string = this.getUserTimeZone()) {
        try {
            const parts = new Intl.DateTimeFormat("en-US", {
                timeZone,
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
                hour12: false
            }).formatToParts(date).reduce((acc: any, part) => {
                if (part.type !== "literal") acc[part.type] = part.value;
                return acc;
            }, {});
            const asUtc = Date.UTC(
                Number(parts.year),
                Number(parts.month) - 1,
                Number(parts.day),
                Number(parts.hour) % 24,
                Number(parts.minute),
                Number(parts.second)
            );
            const offsetMinutes = Math.round((asUtc - date.getTime()) / 60000);
            const sign = offsetMinutes >= 0 ? "+" : "-";
            const abs = Math.abs(offsetMinutes);
            return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
        } catch (e) {
            const offset = date.getTimezoneOffset();
            const sign = offset <= 0 ? "+" : "-";
            const abs = Math.abs(offset);
            return `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
        }
    }

    getUserTimeZoneDateTimeExample() {
        const exampleDate = new Date(Date.UTC(2026, 5, 19, 3, 0, 0));
        return `2026-06-19T11:00:00${this.getTimeZoneOffset(exampleDate, this.getUserTimeZone())}`;
    }

    async exportMcpSkillDocument() {
        const normalizedPath = normalizePath((this.settings.mcpSkillNotePath || DEFAULT_SETTINGS.mcpSkillNotePath).trim());
        if (!normalizedPath) {
            throw new Error(this.t("error.skillPathEmpty"));
        }

        const pathParts = normalizedPath.split("/").filter(Boolean);
        if (pathParts.length === 0) {
            throw new Error(this.t("error.skillPathInvalid"));
        }

        const folderParts = pathParts.slice(0, -1);
        let currentPath = "";
        for (const part of folderParts) {
            currentPath = currentPath ? `${currentPath}/${part}` : part;
            const folderPath = normalizePath(currentPath);
            if (!this.app.vault.getAbstractFileByPath(folderPath)) {
                await this.app.vault.createFolder(folderPath);
            }
        }

        const existingFile = this.app.vault.getAbstractFileByPath(normalizedPath);
        if (existingFile instanceof TFile) {
            await this.app.vault.modify(existingFile, DIDAFOCUS_SKILL_DOC);
        } else {
            await this.app.vault.create(normalizedPath, DIDAFOCUS_SKILL_DOC);
        }

        return normalizedPath;
    }

    normalizeProjectCatalogEntry(entry: any): ProjectCatalogEntry | null {
        if (!entry || typeof entry !== "object") return null;
        const name = typeof entry.name === "string" ? entry.name.trim() : "";
        if (!name) return null;
        const rawId = typeof entry.id === "string" ? entry.id.trim() : "";
        // 收集箱在远端有 inbox 与 inbox<userId> 两种 id，目录里统一收敛成 inbox，
        // 否则同一清单会出现两条条目，无色的那条可能先被匹配到，自定义色就显示不出来。
        const id = rawId.toLowerCase().startsWith("inbox") ? "inbox" : rawId;
        return {
            id,
            name,
            isArchived: entry.isArchived === true,
            isLocalOnly: entry.isLocalOnly === true || (!id && entry.isLocalOnly !== false),
            color: normalizeProjectColor(entry.color) || undefined,
            kind: typeof entry.kind === "string" ? entry.kind : undefined,
            viewMode: typeof entry.viewMode === "string" ? entry.viewMode : undefined
        };
    }

    normalizeProjectCatalog(catalog: any[]): ProjectCatalogEntry[] {
        const normalized: ProjectCatalogEntry[] = [];
        const byKey = new Map<string, ProjectCatalogEntry>();
        (Array.isArray(catalog) ? catalog : []).forEach((entry) => {
            const normalizedEntry = this.normalizeProjectCatalogEntry(entry);
            if (!normalizedEntry) return;
            const key = normalizedEntry.id
                ? `id:${normalizedEntry.id.toLowerCase()}`
                : `name:${normalizedEntry.name.trim().toLowerCase()}`;
            const existing = byKey.get(key);
            if (existing) {
                // 同一清单的重复条目合并：颜色优先保留用户自定义色，默认色不能盖掉它
                const existingColor = normalizeProjectColor(existing.color);
                const incomingColor = normalizeProjectColor(normalizedEntry.color);
                if (incomingColor && (!existingColor || (isDefaultProjectColor(existingColor) && !isDefaultProjectColor(incomingColor)))) {
                    existing.color = incomingColor;
                }
                if (!existing.viewMode && normalizedEntry.viewMode) existing.viewMode = normalizedEntry.viewMode;
                if (!existing.kind && normalizedEntry.kind) existing.kind = normalizedEntry.kind;
                return;
            }
            byKey.set(key, normalizedEntry);
            normalized.push(normalizedEntry);
        });
        return normalized;
    }

    normalizeTagCatalogEntry(entry: any): TagCatalogEntry | null {
        if (!entry || typeof entry !== "object") return null;
        const name = typeof entry.name === "string" ? entry.name.trim().toLowerCase() : "";
        if (!name) return null;
        const label = typeof entry.label === "string" ? entry.label.trim() : "";
        const parent = typeof entry.parent === "string" ? entry.parent.trim().toLowerCase() : "";
        return {
            name,
            label: label || undefined,
            color: normalizeHexColor(entry.color) || undefined,
            parent: parent || undefined,
            sortOrder: Number.isFinite(entry.sortOrder) ? Number(entry.sortOrder) : undefined,
            type: Number.isFinite(entry.type) ? Number(entry.type) : undefined
        };
    }

    normalizeTagCatalog(catalog: any[]): TagCatalogEntry[] {
        const normalized: TagCatalogEntry[] = [];
        const seen = new Set<string>();
        (Array.isArray(catalog) ? catalog : []).forEach((entry) => {
            const normalizedEntry = this.normalizeTagCatalogEntry(entry);
            if (!normalizedEntry) return;
            if (seen.has(normalizedEntry.name)) return;
            seen.add(normalizedEntry.name);
            normalized.push(normalizedEntry);
        });
        return normalized.sort((a, b) =>
            ((a.sortOrder ?? 0) - (b.sortOrder ?? 0)) || a.name.localeCompare(b.name)
        );
    }

    isNoteProjectLike(project: any) {
        const kind = typeof project?.kind === "string" ? project.kind.trim().toUpperCase() : "";
        const viewMode = typeof project?.viewMode === "string" ? project.viewMode.trim().toLowerCase() : "";
        return kind === "NOTE" || viewMode === "note";
    }

    normalizeProjectDisplayId(projectId: unknown) {
        const id = typeof projectId === "string" ? projectId.trim() : "";
        if (!id) return "inbox";
        return id.toLowerCase().startsWith("inbox") ? "inbox" : id;
    }

    areSameDidaProject(projectIdA: unknown, projectIdB: unknown) {
        const a = this.normalizeProjectDisplayId(projectIdA);
        const b = this.normalizeProjectDisplayId(projectIdB);
        return a === b;
    }

    isSelectedDidaNoteSyncProjectId(projectId: unknown) {
        const id = typeof projectId === "string" ? projectId.trim() : "";
        if (!id) return false;
        return (this.settings.didaNoteSyncProjectIds || []).some((selectedId) => this.areSameDidaProject(selectedId, id));
    }

    isDidaNoteSyncProjectId(projectId: unknown) {
        const id = typeof projectId === "string" ? projectId.trim() : "";
        if (!id) return false;
        if (this.isSelectedDidaNoteSyncProjectId(id)) return true;
        const cachedProject = Array.isArray(this.settings.projects)
            ? this.settings.projects.find((project) => project?.id === id)
            : null;
        return !!cachedProject && this.isNoteProjectLike(cachedProject);
    }

    isNoteSyncTaskLike(task: any) {
        if (!task || typeof task !== "object") return false;
        if (task.kind === "NOTE" || task.projectKind === "NOTE") return true;
        if (typeof task.projectViewMode === "string" && task.projectViewMode.trim().toLowerCase() === "note") return true;
        return false;
    }

    isTaskListItem(task: any) {
        return !!task && !this.isNoteSyncTaskLike(task);
    }

    isNoteListItem(task: any, requireSelectedProject = false) {
        if (!task || typeof task !== "object") return false;
        const kind = typeof task.kind === "string" ? task.kind.trim().toUpperCase() : "";
        if (kind !== "NOTE") return false;
        if (!requireSelectedProject) return true;
        return this.isDidaNoteSyncProjectId(task.projectId);
    }

    getProjectCatalog(): ProjectCatalogEntry[] {
        return this.normalizeProjectCatalog(this.settings.projectCatalog || []);
    }

    getTaskDerivedProjects(): ProjectCatalogEntry[] {
        const map = new Map<string, ProjectCatalogEntry>();
        map.set(this.getProjectIconConfigKey("inbox", INBOX_PROJECT_NAME), {
            id: "inbox",
            name: INBOX_PROJECT_NAME,
            isArchived: false,
            isLocalOnly: false
        });
        (Array.isArray(this.settings.tasks) ? this.settings.tasks : []).forEach((task) => {
            if (!task || task.parentId) return;
            if (!this.isTaskListItem(task)) return;
            let name = task.projectName || "";
            let id = task.projectId || "";
            if (!name && id) {
                if (id === "inbox" || id.includes("inbox")) {
                    name = INBOX_PROJECT_NAME;
                    id = "inbox";
                } else {
                    name = id;
                }
            } else if (!id && name) {
                id = task.projectId || "";
            }
            name = name || LOCAL_PROJECT_NAME;
            const key = this.getProjectIconConfigKey(id, name);
            if (!map.has(key)) {
                map.set(key, {
                    id,
                    name,
                    isArchived: task.projectClosed === true,
                    isLocalOnly: !id || id === "local"
                });
            }
        });
        return Array.from(map.values());
    }

    async ensureProjectCatalogFromTasks() {
        const current = this.getProjectCatalog();
        const catalogMap = new Map<string, ProjectCatalogEntry>();
        current.forEach((entry) => {
            const key = entry.id ? `id:${entry.id.toLowerCase()}` : `name:${entry.name.trim().toLowerCase()}`;
            catalogMap.set(key, entry);
        });
        let changed = false;
        this.getTaskDerivedProjects().forEach((entry) => {
            const idKey = entry.id ? `id:${entry.id.toLowerCase()}` : "";
            const nameKey = `name:${entry.name.trim().toLowerCase()}`;
            if (!catalogMap.has(idKey || nameKey) && !catalogMap.has(nameKey)) {
                catalogMap.set(idKey || nameKey, entry);
                changed = true;
            }
        });
        if (changed) {
            this.settings.projectCatalog = Array.from(catalogMap.values());
            await this.saveSettings();
        } else {
            this.settings.projectCatalog = current;
        }
    }

    generateTemporaryProjectId() {
        return `local-project-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }

    isTemporaryProjectId(projectId: string) {
        return typeof projectId === "string" && projectId.startsWith("local-project-");
    }

    findProjectByName(name: string) {
        const target = typeof name === "string" ? name.trim().toLowerCase() : "";
        if (!target) return null;
        return this.getAvailableProjectConfigs().find((entry) => typeof entry?.name === "string" && entry.name.trim().toLowerCase() === target) || null;
    }

    getProjectTaskCount(project: ProjectCatalogEntry) {
        if (!project || !project.name) return 0;
        const id = typeof project.id === "string" ? project.id.trim() : "";
        const name = project.name;
        const hasId = !!id;
        return (Array.isArray(this.settings.tasks) ? this.settings.tasks : []).filter((task) => {
            if (!task) return false;
            if (!this.isTaskListItem(task)) return false;
            if (isTaskAbandoned(task)) return false;
            const byId = hasId && task.projectId === id;
            const byName = task.projectName === name;
            return byId || byName;
        }).length;
    }

    getProjectDeleteState(project: ProjectCatalogEntry) {
        if (!project || !project.name) return { disabled: true, reason: this.t("project.deleteUnavailable") };
        if (this.isInboxProject(project.id, project.name)) return { disabled: true, reason: this.t("project.inboxCannotDelete") };
        if (this.getProjectTaskCount(project) > 0) return { disabled: true, reason: this.t("project.hasTasksCannotDelete") };
        return { disabled: false, reason: this.t("project.deleteTitle") };
    }

    getProjectIconConfigKey(projectId: string, projectName: string) {
        return projectId && typeof projectId === "string" && projectId.trim()
            ? `id:${projectId.trim()}`
            : `name:${(projectName || "").trim()}`;
    }

    getProjectFilterKey(projectId: string, projectName: string) {
        return this.getProjectIconConfigKey(projectId, projectName);
    }

    getProjectFilterKeyAliases(projectId: string, projectName: string) {
        const aliases = new Set<string>();
        const id = typeof projectId === "string" ? projectId.trim() : "";
        const name = typeof projectName === "string" ? projectName.trim() : "";
        if (id) aliases.add(`id:${id}`);
        if (name) aliases.add(`name:${name}`);
        aliases.add(this.getProjectFilterKey(id, name));
        return Array.from(aliases).filter(Boolean);
    }

    isProjectHidden(projectId: string, projectName: string) {
        const hidden = Array.isArray(this.settings.hiddenProjectKeys) ? this.settings.hiddenProjectKeys : [];
        if (hidden.length === 0) return false;
        return this.getProjectFilterKeyAliases(projectId, projectName).some((key) => hidden.includes(key));
    }

    isProjectVisible(projectId: string, projectName: string) {
        return !this.isProjectHidden(projectId, projectName);
    }

    sanitizeHiddenProjectKeys() {
        if (!Array.isArray(this.settings.hiddenProjectKeys)) {
            this.settings.hiddenProjectKeys = [];
            return;
        }
        const inboxKeys = new Set<string>([
            "id:inbox",
            "name:inbox",
            this.getProjectFilterKey("inbox", INBOX_PROJECT_NAME),
            this.getProjectFilterKey("", INBOX_PROJECT_NAME)
        ]);
        this.getAvailableProjectConfigs().forEach((project) => {
            if (!this.isInboxProject(project.id, project.name)) return;
            this.getProjectFilterKeyAliases(project.id, project.name).forEach((key) => inboxKeys.add(key));
        });
        this.settings.hiddenProjectKeys = this.settings.hiddenProjectKeys.filter((key) => {
            if (!key) return false;
            if (inboxKeys.has(key)) return false;
            return true;
        });
    }

    async setProjectHidden(projectId: string, projectName: string, hidden: boolean) {
        if (!Array.isArray(this.settings.hiddenProjectKeys)) this.settings.hiddenProjectKeys = [];
        const aliases = this.getProjectFilterKeyAliases(projectId, projectName);
        const next = new Set(this.settings.hiddenProjectKeys.filter((key) => !aliases.includes(key)));
        if (hidden && !this.isInboxProject(projectId, projectName)) next.add(this.getProjectFilterKey(projectId, projectName));
        this.settings.hiddenProjectKeys = Array.from(next);
        this.sanitizeHiddenProjectKeys();
        this.refreshTaskView();
        await this.saveSettings();
    }

    getTaskProjectFilterKey(task: DidaTask) {
        const info = this.resolveTaskProjectInfo(task);
        return this.getProjectFilterKey(info.id, info.name);
    }

    resolveTaskProjectInfo(task: DidaTask) {
        let projectName = LOCAL_PROJECT_NAME;
        let projectId = "local";

        if (task.projectName && task.projectId) {
            projectName = task.projectName;
            projectId = task.projectId;
        } else if (task.projectId) {
            if (task.projectId === "inbox" || task.projectId.includes("inbox")) {
                projectName = INBOX_PROJECT_NAME;
                projectId = "inbox";
            } else {
                projectName = task.projectId;
                projectId = task.projectId;
            }
        } else if (task.projectName) {
            projectName = task.projectName;
            projectId = task.projectId || "inbox";
        }

        return {
            id: projectId,
            name: projectName,
            isArchived: task.projectClosed === true,
            isLocalOnly: !projectId || projectId === "local"
        };
    }

    /**
     * 收集箱颜色手动覆盖（仅当「启用收集箱颜色显示」开启时生效）。
     * 滴答开放 API 不返回收集箱自定义色（`/project/inbox/data` 无 color 字段、
     * `POST /preference` 只有 timeZone），官方 App 走的是私有用户设置通道，
     * 所以不向云端获取，只用用户在设置里手动指定的颜色。
     */
    private getInboxColorOverride(projectId: string): string | null {
        if (projectId !== "inbox" || this.settings.showInboxColor !== true) return null;
        // 没手动选过颜色时用默认收集箱色（#7BCAD3）
        return normalizeProjectColor(this.settings.inboxColorOverride) || DEFAULT_INBOX_COLOR;
    }

    /**
     * 任务所属清单的自定义颜色（收集箱同样适用）。
     * 未自定义颜色的清单（API 返回默认色 `#F18181`）返回 null，
     * 界面不画颜色条；只有用户真正设置过颜色的清单才返回 `#RRGGBB`。
     * 收集箱颜色只来自手动设置，不读取云端任何来源。
     */
    getProjectColor(projectId: string | undefined | null, projectName: string | undefined | null): string | null {
        const id = this.normalizeProjectDisplayId(projectId);
        if (id === "inbox") return this.getInboxColorOverride(id);
        const name = typeof projectName === "string" ? projectName.trim() : "";
        const catalog = this.getProjectCatalog();
        // 仅按 id 匹配非空 id：本地任务条目的 id 为空，归一化会得到 inbox，不能让它挡住收集箱自定义色
        const matched = catalog.find((entry) => !!entry.id && !!id && this.areSameDidaProject(entry.id, id))
            || catalog.find((entry) => !!name && entry.name === name);
        const color = normalizeProjectColor(matched?.color);
        if (!color || isDefaultProjectColor(color)) return null;
        return color;
    }

    /**
     * 标签真实颜色（`GET /open/v1/tag` 同步到 `tagCatalog`）换算出的色相；
     * 没有颜色（旧缓存 / 新建标签）时返回 null，界面回落按名称哈希的色板。
     */
    getTagHue(tag: string): number | null {
        return findTagHueInCatalog(tag, this.settings.tagCatalog || []);
    }

    // [Deprecated] 项目图标功能已移除，保留方法以保持向后兼容
    getProjectDefaultIconName(projectName: string) {
        return projectName === INBOX_PROJECT_NAME ? "inbox" : "list-checks";
    }

    isInboxProject(projectId: string, projectName: string) {
        const id = typeof projectId === "string" ? projectId.trim().toLowerCase() : "";
        const name = typeof projectName === "string" ? projectName.trim().toLowerCase() : "";
        const normalizedInbox = INBOX_PROJECT_NAME.toLowerCase();
        return !(id !== "inbox" && !id.includes("inbox")) || name === normalizedInbox || name === "inbox";
    }

    getProjectIconName(projectId: string, projectName: string) {
        const icons = this.settings.projectIcons || {};
        const key = this.getProjectIconConfigKey(projectId, projectName);
        return icons[key] || icons[this.getProjectIconConfigKey("", projectName)] || this.getProjectDefaultIconName(projectName);
    }

    async setProjectIconName(projectId: string, projectName: string, iconName: string) {
        if (!this.settings.projectIcons || typeof this.settings.projectIcons !== "object") this.settings.projectIcons = {};
        const key = this.getProjectIconConfigKey(projectId, projectName);
        const next = (iconName || "").trim();
        if (next) this.settings.projectIcons[key] = next;
        else delete this.settings.projectIcons[key];
        await this.saveSettings();
    }

    // [Deprecated] 项目图标渲染功能已移除，保留方法以保持向后兼容
    renderProjectIcon(container: HTMLElement, projectId: string, projectName: string) {
        if (!container) return;
        container.empty();
        const iconName = this.getProjectIconName(projectId, projectName);
        let rendered = false;
        try {
            setIcon(container, iconName);
            rendered = !!container.querySelector("svg");
        } catch (e) { }
        if (!rendered) {
            container.empty();
            try {
                setIcon(container, this.getProjectDefaultIconName(projectName));
            } catch (e) { }
        }
        const svg = container.querySelector("svg");
        if (svg) {
            svg.setAttribute("width", "12");
            svg.setAttribute("height", "12");
            svg.setAttribute("stroke", "#da1b1b");
        }
    }

    openProjectIconPicker(project: ProjectCatalogEntry) {
        if (!project || !project.name) return;
        new ProjectIconPickerModal(this.app, this, project, async (iconName) => {
            await this.setProjectIconName(project.id, project.name, iconName);
            this.refreshTaskView();
        }).open();
    }

    openProjectContextMenu(project: ProjectCatalogEntry, event: MouseEvent) {
        if (!project || !project.name) return;
        const menu = new Menu();
        menu.setUseNativeMenu(false);
        menu.addItem((item) => {
            item.setTitle(this.t("menu.setProjectIcon"))
                .setIcon("folder")
                .onClick(() => this.openProjectIconPicker(project));
        });
        const isInbox = this.isInboxProject(project.id, project.name);
        if (!isInbox) {
            const hidden = this.isProjectHidden(project.id, project.name);
            menu.addItem((item) => {
                item.setTitle(hidden ? this.t("menu.showInSidebar") : this.t("menu.hideFromSidebar"))
                    .setIcon(hidden ? "eye" : "eye-off")
                    .onClick(() => this.setProjectHidden(project.id, project.name, !hidden));
            });
        }
        menu.addItem((item) => {
            item.setTitle(this.t("menu.addProjectTitle"))
                .setIcon("plus")
                .onClick(() => this.openProjectCreateModal());
        });
        menu.addItem((item) => {
            item.setTitle(isInbox ? this.t("menu.inboxCannotRename") : this.t("menu.renameProjectTitle"))
                .setIcon("pencil")
                .setDisabled(isInbox)
                .onClick(() => this.openProjectRenameModal(project));
        });
        const deleteState = this.getProjectDeleteState(project);
        menu.addItem((item) => {
            item.setTitle(deleteState.reason)
                .setIcon("trash")
                .setDisabled(deleteState.disabled)
                .onClick(() => this.openProjectDeleteModal(project));
        });
        menu.showAtMouseEvent(event);
        elevateMenuAboveLayers(menu);
    }

    openProjectCreateModal() {
        new ProjectCreateModal(this.app, this, (name) => {
            this.createProjectInBackground(name);
        }).open();
    }

    openProjectDeleteModal(project: ProjectCatalogEntry) {
        const state = this.getProjectDeleteState(project);
        if (state.disabled) {
            new Notice(state.reason);
            return;
        }
        new ProjectDeleteConfirmModal(this.app, this, project, () => {
            this.deleteProjectInBackground(project);
        }).open();
    }

    createProjectInBackground(name: string) {
        setTimeout(async () => {
            try {
                await this.createProject(name);
            } catch (e: any) {
                new Notice(e?.message || this.t("project.createFailed"));
            }
        }, 0);
    }

    async createProject(name: string) {
        const trimmed = (name || "").trim();
        if (!trimmed) {
            new Notice(this.t("error.projectNameEmpty"));
            return;
        }
        if (this.findProjectByName(trimmed)) throw new Error(this.t("error.projectNameExists"));
        const project: ProjectCatalogEntry = {
            id: this.generateTemporaryProjectId(),
            name: trimmed,
            isArchived: false,
            isLocalOnly: true
        };
        await this.applyLocalProjectCreate(project);
        this.refreshTaskView();
        if (this.settings.accessToken) this.syncCreatedProjectInBackground(project);
        else new Notice(this.t("project.createdLocalOnly"));
    }

    syncCreatedProjectInBackground(project: ProjectCatalogEntry) {
        setTimeout(async () => {
            try {
                await this.ensureRemoteProjectExists(project);
                this.refreshTaskView();
                new Notice(this.t("project.synced"));
            } catch (e: any) {
                new Notice(e?.message || this.t("project.createSyncFailed"));
            }
        }, 0);
    }

    async createRemoteProject(name: string) {
        const res = await this.apiClient.makeAuthenticatedRequest(
            this.apiClient.buildApiUrl("/project"),
            { method: "POST", body: JSON.stringify({ name }) }
        );
        if (!res.ok) {
            const text = await res.text().catch(() => "");
            throw new Error(this.t("error.remoteProjectCreate", { status: res.status, detail: text ? " " + text : "" }));
        }
        const data = await res.json().catch(() => null);
        if (data && data.id) return data;
        throw new Error(this.t("error.remoteProjectCreateNoId"));
    }

    async ensureRemoteProjectExists(project: ProjectCatalogEntry) {
        if (!project || !project.name) throw new Error(this.t("error.projectNameEmpty"));
        const known = (project.id && this.getProjectCatalog().find((item) => item.id === project.id)) || project;
        if (!this.settings.accessToken) throw new Error(this.t("error.oauthRequiredProjectSync"));
        if (!this._projectCreationPromises) this._projectCreationPromises = new Map();
        const key = known.id || `name:${known.name.trim().toLowerCase()}`;
        if (this._projectCreationPromises.has(key)) return this._projectCreationPromises.get(key);
        const task = (async () => {
            const created = await this.createRemoteProject(known.name);
            await this.finalizeLocalProjectCreation(known, created);
            return created;
        })();
        this._projectCreationPromises.set(key, task);
        try {
            return await task;
        } finally {
            this._projectCreationPromises.delete(key);
        }
    }

    async applyLocalProjectCreate(project: ProjectCatalogEntry) {
        if (!Array.isArray(this.settings.projectCatalog)) this.settings.projectCatalog = [];
        this.settings.projectCatalog = this.normalizeProjectCatalog([
            ...this.settings.projectCatalog,
            project
        ]);
        if (!Array.isArray(this.settings.projectOrder)) this.settings.projectOrder = [];
        if (!this.settings.projectOrder.includes(project.name)) this.settings.projectOrder.push(project.name);
        this.refreshTaskView();
        await this.saveSettings();
    }

    async finalizeLocalProjectCreation(project: ProjectCatalogEntry, remote: DidaProject) {
        const id = typeof remote?.id === "string" ? remote.id.trim() : "";
        const name = typeof remote?.name === "string" && remote.name.trim() ? remote.name.trim() : project.name;
        this.settings.projectCatalog = this.getProjectCatalog().map((entry) =>
            entry.id === project.id || entry.name === project.name
                ? { id, name, isArchived: remote?.closed === true, isLocalOnly: false }
                : entry
        );
        (Array.isArray(this.settings.tasks) ? this.settings.tasks : []).forEach((task) => {
            if (!task) return;
            if (task.projectId !== project.id && task.projectName !== project.name) return;
            task.projectId = id;
            task.projectName = name;
        });
        if (this.settings.projectIcons) {
            const oldKey = this.getProjectIconConfigKey(project.id, project.name);
            const newKey = this.getProjectIconConfigKey(id, name);
            if (this.settings.projectIcons[oldKey]) {
                this.settings.projectIcons[newKey] = this.settings.projectIcons[oldKey];
                delete this.settings.projectIcons[oldKey];
            }
        }
        this.refreshTaskView();
        await this.saveSettings();
    }

    createProjectDeletionSnapshot(project: ProjectCatalogEntry) {
        return {
            projectCatalog: this.getProjectCatalog(),
            projectOrder: Array.isArray(this.settings.projectOrder) ? [...this.settings.projectOrder] : [],
            projectCollapsedStates: { ...(this.settings.projectCollapsedStates || {}) },
            projectIcons: { ...(this.settings.projectIcons || {}) },
            projectName: project?.name || "",
            projectId: project?.id || ""
        };
    }

    async restoreDeletedProject(snapshot: any) {
        if (!snapshot) return;
        this.settings.projectCatalog = this.normalizeProjectCatalog(snapshot.projectCatalog || []);
        this.settings.projectOrder = Array.isArray(snapshot.projectOrder) ? [...snapshot.projectOrder] : [];
        this.settings.projectCollapsedStates = { ...(snapshot.projectCollapsedStates || {}) };
        this.settings.projectIcons = { ...(snapshot.projectIcons || {}) };
        this.refreshTaskView();
        await this.saveSettings();
    }

    mergeRemoteProjectsIntoCatalog(projectMap: Map<string, DidaProject>) {
        const current = this.getProjectCatalog();
        const locals = current.filter((entry) => entry.isLocalOnly === true);
        const next = [...locals];
        const seen = new Set(locals.map((entry) => entry.id
            ? `id:${entry.id.toLowerCase()}`
            : `name:${entry.name.trim().toLowerCase()}`));
        if (projectMap instanceof Map) {
            projectMap.forEach((value) => {
                const entry = this.normalizeProjectCatalogEntry({
                    id: value?.id || "",
                    name: value?.name || "",
                    isArchived: value?.closed === true,
                    isLocalOnly: false,
                    color: value?.color,
                    viewMode: value?.viewMode,
                    kind: value?.kind
                });
                if (!entry) return;
                const key = entry.id ? `id:${entry.id.toLowerCase()}` : `name:${entry.name.trim().toLowerCase()}`;
                if (seen.has(key)) return;
                seen.add(key);
                next.push(entry);
            });
        }
        const normalizedCurrent = this.normalizeProjectCatalog(current);
        const normalizedNext = this.normalizeProjectCatalog(next);
        if (JSON.stringify(normalizedCurrent) !== JSON.stringify(normalizedNext)) {
            this.settings.projectCatalog = normalizedNext;
            return true;
        }
        this.settings.projectCatalog = normalizedCurrent;
        return false;
    }

    mergeRemoteTagsIntoSettings(remoteTags: any[]): boolean {
        const current = this.normalizeTagCatalog(this.settings.tagCatalog);
        const next = this.normalizeTagCatalog(Array.isArray(remoteTags) ? remoteTags : []);
        if (JSON.stringify(current) !== JSON.stringify(next)) {
            this.settings.tagCatalog = next;
            return true;
        }
        this.settings.tagCatalog = current;
        return false;
    }

    deleteProjectInBackground(project: ProjectCatalogEntry) {
        setTimeout(async () => {
            try {
                await this.deleteProject(project);
            } catch (e: any) {
                new Notice(e?.message || this.t("project.deleteFailed"));
            }
        }, 0);
    }

    async deleteProject(project: ProjectCatalogEntry) {
        if (!project || !project.name) return;
        const state = this.getProjectDeleteState(project);
        if (state.disabled) throw new Error(state.reason);
        const isTemporary = this.isTemporaryProjectId(project.id) || project.isLocalOnly === true;
        const shouldSync = !isTemporary && !this.isInboxProject(project.id, project.name) && !!this.settings.accessToken;
        const snapshot = this.createProjectDeletionSnapshot(project);
        await this.applyLocalProjectDelete(project);
        this.refreshTaskView();
        if (shouldSync) {
            try {
                let projectId = project.id;
                if (!isTemporary && !projectId) {
                    const created = await this.ensureRemoteProjectExists(project);
                    projectId = created?.id || "";
                }
                if (projectId) await this.deleteRemoteProject(projectId);
            } catch (e) {
                await this.restoreDeletedProject(snapshot);
                this.refreshTaskView();
                throw e;
            }
            new Notice(this.t("project.remoteDeleted"));
            return;
        }
        if (!this.settings.accessToken && project.id && !isTemporary && !this.isInboxProject(project.id, project.name)) {
            await this.restoreDeletedProject(snapshot);
            this.refreshTaskView();
            throw new Error(this.t("error.oauthRequiredProjectDelete"));
        }
        new Notice(this.t("project.deleted"));
    }

    async applyLocalProjectDelete(project: ProjectCatalogEntry) {
        const id = typeof project.id === "string" ? project.id.trim() : "";
        const name = project.name;
        this.settings.projectCatalog = this.getProjectCatalog().filter((entry) => {
            if (!entry) return false;
            if (id && entry.id === id) return false;
            if (entry.name === name) return false;
            return true;
        });
        if (Array.isArray(this.settings.projectOrder)) {
            this.settings.projectOrder = this.settings.projectOrder.filter((value) => value !== name);
        }
        if (this.settings.projectCollapsedStates && Object.prototype.hasOwnProperty.call(this.settings.projectCollapsedStates, name)) {
            delete this.settings.projectCollapsedStates[name];
        }
        if (this.settings.projectIcons) {
            const idKey = this.getProjectIconConfigKey(id, name);
            const nameKey = this.getProjectIconConfigKey("", name);
            delete this.settings.projectIcons[idKey];
            delete this.settings.projectIcons[nameKey];
        }
        if (Array.isArray(this.settings.hiddenProjectKeys)) {
            const idKey = this.getProjectFilterKey(id, name);
            const nameKey = this.getProjectFilterKey("", name);
            this.settings.hiddenProjectKeys = this.settings.hiddenProjectKeys.filter((value) => value !== idKey && value !== nameKey);
        }
        this.refreshTaskView();
        await this.saveSettings();
    }

    async deleteRemoteProject(projectId: string) {
        const res = await this.apiClient.makeAuthenticatedRequest(
            this.apiClient.buildApiUrl(`/project/${projectId}`),
            { method: "DELETE" }
        );
        if (!res.ok) {
            const text = await res.text().catch(() => "");
            throw new Error(this.t("error.remoteProjectDelete", { status: res.status, detail: text ? " " + text : "" }));
        }
    }

    openProjectRenameModal(project: ProjectCatalogEntry) {
        if (!project || !project.name) return;
        new ProjectRenameModal(this.app, this, project, (name) => {
            this.renameProjectInBackground(project, name);
        }).open();
    }

    renameProjectInBackground(project: ProjectCatalogEntry, name: string) {
        setTimeout(async () => {
            try {
                await this.renameProject(project, name);
            } catch (e: any) {
                new Notice(e?.message || this.t("project.renameFailed"));
            }
        }, 0);
    }

    async renameProject(project: ProjectCatalogEntry, name: string) {
        if (!project || !project.name) return;
        const next = (name || "").trim();
        if (!next) {
            new Notice(this.t("error.projectNameEmpty"));
            return;
        }
        if (next === project.name) return;
        const isInbox = this.isInboxProject(project.id, project.name);
        const isTemporary = this.isTemporaryProjectId(project.id) || project.isLocalOnly === true;
        const shouldSync = !!project.id && !isInbox && !isTemporary;
        const previousName = project.name;
        await this.applyLocalProjectRename(project, next);
        this.refreshTaskView();
        if (shouldSync) {
            if (!this.settings.accessToken) {
                await this.applyLocalProjectRename({ ...project, name: next }, previousName);
                this.refreshTaskView();
                throw new Error(this.t("error.oauthRequiredProjectRename"));
            }
            try {
                await this.renameRemoteProject(project.id, next);
            } catch (e) {
                await this.applyLocalProjectRename({ ...project, name: next }, previousName);
                this.refreshTaskView();
                throw e;
            }
            new Notice(this.t("project.synced"));
        } else {
            new Notice(this.t("project.updated"));
        }
    }

    async renameRemoteProject(projectId: string, name: string) {
        const res = await this.apiClient.makeAuthenticatedRequest(
            this.apiClient.buildApiUrl(`/project/${projectId}`),
            { method: "POST", body: JSON.stringify({ name }) }
        );
        if (!res.ok) {
            const text = await res.text().catch(() => "");
            throw new Error(this.t("error.remoteProjectRename", { status: res.status, detail: text ? " " + text : "" }));
        }
    }

    async applyLocalProjectRename(project: ProjectCatalogEntry, nextName: string) {
        const oldName = project.name;
        const id = project.id || "";
        const hasId = !!id && id !== "inbox";
        (Array.isArray(this.settings.tasks) ? this.settings.tasks : []).forEach((task) => {
            if (!task) return;
            const byId = hasId && task.projectId === id;
            const byName = !hasId && task.projectName === oldName;
            if (byId || byName) task.projectName = nextName;
        });
        if (this.settings.projectCollapsedStates && Object.prototype.hasOwnProperty.call(this.settings.projectCollapsedStates, oldName)) {
            this.settings.projectCollapsedStates[nextName] = this.settings.projectCollapsedStates[oldName];
            delete this.settings.projectCollapsedStates[oldName];
        }
        if (Array.isArray(this.settings.projectOrder)) {
            this.settings.projectOrder = this.settings.projectOrder.map((value) => value === oldName ? nextName : value);
        }
        if (!hasId && Array.isArray(this.settings.hiddenProjectKeys)) {
            const oldKey = this.getProjectFilterKey("", oldName);
            const newKey = this.getProjectFilterKey("", nextName);
            this.settings.hiddenProjectKeys = this.settings.hiddenProjectKeys.map((value) => value === oldKey ? newKey : value);
        }
        if (!hasId && this.settings.projectIcons) {
            const oldKey = this.getProjectIconConfigKey("", oldName);
            const newKey = this.getProjectIconConfigKey("", nextName);
            if (this.settings.projectIcons[oldKey]) {
                this.settings.projectIcons[newKey] = this.settings.projectIcons[oldKey];
                delete this.settings.projectIcons[oldKey];
            }
        }
        if (Array.isArray(this.settings.projectCatalog)) {
            this.settings.projectCatalog = this.getProjectCatalog().map((entry) => {
                const matchById = hasId && entry.id === id;
                const matchByName = !hasId && entry.name === oldName;
                return matchById || matchByName ? { ...entry, name: nextName } : entry;
            });
        }
        this.refreshTaskView();
        await this.saveSettings();
    }

    getAvailableProjectConfigs() {
        const map = new Map<string, ProjectCatalogEntry>();
        [...this.getProjectCatalog(), ...this.getTaskDerivedProjects()].forEach((entry) => {
            if (!entry || !entry.name) return;
            if (this.isNoteProjectLike(entry)) return;
            const isInbox = this.isInboxProject(entry.id, entry.name);
            const key = isInbox ? this.getProjectIconConfigKey("inbox", INBOX_PROJECT_NAME) : this.getProjectIconConfigKey(entry.id, entry.name);
            if (!map.has(key)) {
                map.set(key, {
                    id: isInbox ? "inbox" : entry.id || "",
                    name: isInbox ? INBOX_PROJECT_NAME : entry.name,
                    isArchived: entry.isArchived === true,
                    isLocalOnly: entry.isLocalOnly === true,
                    kind: entry.kind,
                    viewMode: entry.viewMode
                });
            }
        });
        return Array.from(map.values()).sort((a, b) =>
            a.name === INBOX_PROJECT_NAME ? -1 : b.name === INBOX_PROJECT_NAME ? 1 : a.name.localeCompare(b.name)
        );
    }

    getNoteSyncProjectConfigs() {
        const map = new Map<string, ProjectCatalogEntry>();
        this.getProjectCatalog().forEach((entry) => {
            if (!entry || !entry.name || !entry.id) return;
            const key = this.getProjectIconConfigKey(entry.id, entry.name);
            if (!map.has(key)) map.set(key, entry);
        });
        return Array.from(map.values()).sort((a, b) =>
            a.name === INBOX_PROJECT_NAME ? -1 : b.name === INBOX_PROJECT_NAME ? 1 : a.name.localeCompare(b.name)
        );
    }

    findProjectById(projectId: string) {
        const target = typeof projectId === "string" ? projectId.trim() : "";
        if (!target) return null;
        return this.getAvailableProjectConfigs().find((entry) => entry?.id === target) || null;
    }

    getProjectDisplayInfo(projectId: string, fallbackName?: string) {
        const normalizedId = this.normalizeProjectDisplayId(projectId);
        const project = this.getProjectCatalog().find((entry) => !!entry?.id && this.areSameDidaProject(entry.id, normalizedId))
            || this.findProjectById(normalizedId);
        const cached = (this.settings.projects || []).find((item) => this.areSameDidaProject(item.id, normalizedId));
        const name = project?.name || cached?.name || fallbackName || (normalizedId === "inbox" ? INBOX_PROJECT_NAME : normalizedId);
        return {
            id: normalizedId,
            name: normalizedId === "inbox" ? INBOX_PROJECT_NAME : name,
            color: normalizedId === "inbox"
                ? (this.getInboxColorOverride(normalizedId) || undefined)
                : (project?.color || cached?.color),
            closed: cached?.closed,
            viewMode: cached?.viewMode,
            kind: cached?.kind,
            permission: cached?.permission,
            isLocalOnly: project?.isLocalOnly === true
        };
    }

    formatDidaDateTime(date: Date) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, "0");
        const d = String(date.getDate()).padStart(2, "0");
        const h = String(date.getHours()).padStart(2, "0");
        const min = String(date.getMinutes()).padStart(2, "0");
        const s = String(date.getSeconds()).padStart(2, "0");
        const ms = String(date.getMilliseconds()).padStart(3, "0");
        const offset = date.getTimezoneOffset();
        const oh = Math.abs(Math.floor(offset / 60));
        const om = Math.abs(offset % 60);
        const tz = (offset <= 0 ? "+" : "-") + String(oh).padStart(2, "0") + String(om).padStart(2, "0");
        return `${y}-${m}-${d}T${h}:${min}:${s}.${ms}${tz}`;
    }

    buildDefaultCompletedTaskQuery(): CompletedTasksQuery {
        const end = new Date();
        const start = new Date(end);
        start.setDate(end.getDate() - 6);
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);
        return {
            startDate: this.formatDidaDateTime(start),
            endDate: this.formatDidaDateTime(end)
        };
    }

    getCompletedTasksFromCache(query: CompletedTasksQuery = {}) {
        const finalQuery = {
            ...this.buildDefaultCompletedTaskQuery(),
            ...(query || {})
        };
        const filtered = filterCompletedTasksByQuery(this.settings.completedTasks || [], finalQuery);
        return filtered
            .slice()
            .sort((a, b) => new Date(b.completedTime || b.updatedAt || b.createdAt || 0 as any).getTime() - new Date(a.completedTime || a.updatedAt || a.createdAt || 0 as any).getTime());
    }

    private getCompletedTaskCacheKey(task: Partial<DidaTask> | null | undefined) {
        if (!task || typeof task !== "object") return "";
        const didaId = String(task.didaId || "").trim();
        if (didaId) return `dida:${didaId}`;
        const id = String(task.id || "").trim();
        if (id) return `local:${id}`;
        return "";
    }

    /** Drops corrupt (non-object) cache entries; a single bad row must not wedge every cache write. */
    private sanitizeCompletedTaskCacheEntries(tasks: DidaTask[] | undefined | null) {
        return (Array.isArray(tasks) ? tasks : []).filter((item) => !!item && typeof item === "object");
    }

    upsertCompletedTaskCache(task: DidaTask) {
        const cacheKey = this.getCompletedTaskCacheKey(task);
        if (!cacheKey) return;
        const nextTask: DidaTask = {
            ...task,
            completed: true,
            status: 2,
            completedTime: task.completedTime || new Date().toISOString()
        };
        const remaining = this.sanitizeCompletedTaskCacheEntries(this.settings.completedTasks)
            .filter((item) => this.getCompletedTaskCacheKey(item) !== cacheKey);
        this.settings.completedTasks = mergeCompletedTasks(remaining, [nextTask]);
    }

    removeCompletedTaskCache(task: Partial<DidaTask>) {
        const cacheKey = this.getCompletedTaskCacheKey(task);
        if (!cacheKey) return;
        this.settings.completedTasks = this.sanitizeCompletedTaskCacheEntries(this.settings.completedTasks)
            .filter((item) => this.getCompletedTaskCacheKey(item) !== cacheKey);
    }

    hasCompletedTasksCache(query: CompletedTasksQuery = {}) {
        const finalQuery = {
            ...this.buildDefaultCompletedTaskQuery(),
            ...(query || {})
        };
        const startDate = finalQuery.startDate ? new Date(finalQuery.startDate) : null;
        const endDate = finalQuery.endDate ? new Date(finalQuery.endDate) : null;
        if (!startDate || !endDate || Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
            return false;
        }
        return isCompletedTaskRangeCovered({
            startDate,
            endDate
        }, this.settings.completedTaskCacheSegments, finalQuery.projectIds);
    }

    async fetchCompletedTaskRange(range: { startDate: Date; endDate: Date }, projectIds?: string[]) {
        const fetchedAt = new Date().toISOString();
        const result = await fetchCompletedTasksByRange(
            range,
            async (query) => {
                const remoteTasks = await this.apiClient.getCompletedTasks(query);
                return Array.isArray(remoteTasks)
                    ? remoteTasks.map((task) => this.normalizeRemoteTask(task))
                    : [];
            },
            { projectIds, fetchedAt }
        );

        this.settings.completedTasks = mergeCompletedTasks(this.settings.completedTasks || [], result.tasks);
        this.settings.completedTaskCacheSegments = mergeCompletedTaskCacheSegments([
            ...(this.settings.completedTaskCacheSegments || []),
            ...result.segments
        ]);
        this.settings.completedTasksLastFetchedAt = fetchedAt;
        this.refreshTaskView();
        await this.saveSettings();
        return result;
    }

    async ensureCompletedTasksRangeCached(range: { startDate: Date; endDate: Date }, projectIds?: string[], force = false) {
        if (!this.settings.accessToken) throw new Error(this.t("error.oauthRequired"));
        const monthlyRanges = getMonthlyCompletedTaskRanges(range);
        const fetchedResults = [];
        const truncatedSegments: CompletedTaskCacheSegment[] = [];

        for (const monthRange of monthlyRanges) {
            if (!force && isCompletedTaskRangeCovered(monthRange, this.settings.completedTaskCacheSegments, projectIds)) {
                continue;
            }
            const result = await this.fetchCompletedTaskRange(monthRange, projectIds);
            fetchedResults.push(result);
            truncatedSegments.push(...result.truncatedSegments);
        }

        this.refreshTaskView();
        await this.saveSettings();
        return { fetchedResults, truncatedSegments };
    }

    normalizeRemoteTask(task: any, project: any = null): DidaTask {
        let content = task.content || "";
        let desc = task.desc || "";
        if (task.items && Array.isArray(task.items) && task.items.length > 0) {
            const merged = content || desc || "";
            content = merged;
            desc = merged;
        }
        const display = this.getProjectDisplayInfo(task.projectId || project?.id || "inbox", task.projectName || project?.name);
        return {
            id: task.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            title: task.title || "",
            content,
            desc,
            didaId: task.id,
            projectId: display.id,
            projectName: display.name,
            createdAt: task.createdTime || new Date().toISOString(),
            updatedAt: task.modifiedTime || task.updatedAt || new Date().toISOString(),
            dueDate: task.dueDate || null,
            startDate: task.startDate || null,
            etag: task.etag || null,
            isAllDay: task.isAllDay === true,
            kind: task.kind || "TEXT",
            reminders: task.reminders || [],
            repeatFlag: task.repeatFlag || null,
            priority: task.priority ?? 0,
            sortOrder: normalizeRemoteSortOrder(task.sortOrder),
            tags: Array.isArray(task.tags) ? task.tags.slice() : [],
            status: task.status || 0,
            abandoned: task.status === DIDA_TASK_STATUS_ABANDONED,
            completed: task.status === 2,
            completedTime: task.completedTime || null,
            projectColor: task.projectColor || project?.color || display.color,
            projectClosed: task.projectClosed ?? project?.closed ?? display.closed,
            projectViewMode: task.projectViewMode || project?.viewMode || display.viewMode,
            projectKind: task.projectKind || project?.kind || display.kind,
            projectPermission: task.projectPermission || project?.permission || display.permission,
            parentId: task.parentId || null,
            items: task.items && Array.isArray(task.items) ? task.items.slice() : []
        };
    }

    async fetchCompletedTasks(query: CompletedTasksQuery = {}) {
        if (!this.settings.accessToken) throw new Error(this.t("error.oauthRequired"));
        const finalQuery = {
            ...this.buildDefaultCompletedTaskQuery(),
            ...(query || {})
        };
        const startDate = finalQuery.startDate ? new Date(finalQuery.startDate) : null;
        const endDate = finalQuery.endDate ? new Date(finalQuery.endDate) : null;
        if (!startDate || !endDate || Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
            throw new Error(this.t("error.completedRangeMissing"));
        }

        this.settings.completedTasksQuery = finalQuery;
        if (this.hasCompletedTasksCache(finalQuery)) {
            const cachedTasks = this.getCompletedTasksFromCache(finalQuery);
            this.refreshTaskView();
            await this.saveSettings();
            return cachedTasks;
        }

        const { truncatedSegments } = await this.ensureCompletedTasksRangeCached({
            startDate,
            endDate
        }, finalQuery.projectIds);
        const filteredTasks = this.getCompletedTasksFromCache(finalQuery);
        this.refreshTaskView();
        await this.saveSettings();

        if (truncatedSegments.length > 0) {
            new Notice(this.t("notice.completedFetchedPartial", { count: filteredTasks.length }));
        } else {
            new Notice(this.t("notice.completedFetched", { count: filteredTasks.length }));
        }

        return filteredTasks;
    }

    showCompletedTasksModal() {
        new CompletedTasksModal(this.app, this).open();
    }

    async showCompletedTasksInline() {
        await this.openTaskViewWithCache();
        const leaves = this.app.workspace.getLeavesOfType(TASK_VIEW_TYPE);
        const leaf = this._cachedTaskLeaf && leaves.includes(this._cachedTaskLeaf) ? this._cachedTaskLeaf : leaves[0];
        const view = leaf?.view;
        if (view instanceof TaskView) {
            view.viewMode = "task";
            view.taskStatusFilter = "completed";
            view.renderTaskList();
        }
    }

    async syncDidaNotes(options: { silent?: boolean; source?: DidaNoteSyncRunSource } = {}) {
        try {
            return await this.noteSyncManager.syncNow({
                silent: options.silent,
                source: options.source || "manual"
            });
        } catch (error: any) {
            if (!options.silent) new Notice(error?.message || this.t("notice.noteSyncFailed"));
            throw error;
        }
    }

    showTaskNoteSyncModal(sourceFile?: TFile | null) {
        new TaskNoteSyncModal(this.app, this, sourceFile || null).open();
    }

    registerTaskNoteSyncMenuEntrypoints() {
        this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
            if (!(file instanceof TFile) || file.extension !== "md") return;
            menu.addItem((item) => {
                item
                    .setTitle(this.t("cmd.syncTasksToNote"))
                    .setIcon("list-plus")
                    .onClick(() => this.showTaskNoteSyncModal(file));
            });
        }));

        this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor, view) => {
            const file = view?.file;
            if (!(file instanceof TFile) || file.extension !== "md") return;
            menu.addItem((item) => {
                item
                    .setTitle(this.t("cmd.syncTasksToNote"))
                    .setIcon("list-plus")
                    .onClick(() => this.showTaskNoteSyncModal(file));
            });
        }));
    }

    async restoreCompletedTask(task: DidaTask) {
        if (!task?.didaId) throw new Error(this.t("error.taskMissingDidaId"));
        if (!this.settings.accessToken) throw new Error(this.t("error.oauthRequired"));

        const didaId = task.didaId;
        const existingIndex = this.settings.tasks.findIndex((item) => item.didaId === didaId);
        const existingTask = existingIndex >= 0 ? this.settings.tasks[existingIndex] : null;
        const project = this.findProjectById(task.projectId || "inbox");
        const display = this.getProjectDisplayInfo(task.projectId || project?.id || "inbox", task.projectName || project?.name);
        const now = new Date().toISOString();

        const restoredTask: DidaTask = existingTask
            ? {
                ...existingTask,
                title: task.title || existingTask.title,
                content: task.content || existingTask.content,
                desc: task.desc || existingTask.desc,
                dueDate: task.dueDate || existingTask.dueDate || null,
                startDate: task.startDate || existingTask.startDate || null,
                reminders: task.reminders || existingTask.reminders || [],
                repeatFlag: task.repeatFlag || existingTask.repeatFlag || null,
                items: task.items || existingTask.items || [],
                isAllDay: task.isAllDay ?? existingTask.isAllDay ?? false,
                status: 0,
                completed: false,
                completedTime: null,
                updatedAt: now,
                projectId: display.id,
                projectName: display.name,
                projectColor: task.projectColor || existingTask.projectColor || display.color,
                projectClosed: task.projectClosed ?? existingTask.projectClosed ?? display.closed,
                projectViewMode: task.projectViewMode || existingTask.projectViewMode || display.viewMode,
                projectKind: task.projectKind || existingTask.projectKind || display.kind,
                projectPermission: task.projectPermission || existingTask.projectPermission || display.permission
            }
            : {
                ...this.normalizeRemoteTask({
                    ...task,
                    id: didaId,
                    status: 0,
                    completedTime: null
                }, project),
                didaId,
                status: 0,
                completed: false,
                completedTime: null,
                updatedAt: now,
                projectId: display.id,
                projectName: display.name,
                projectColor: task.projectColor || display.color,
                projectClosed: task.projectClosed ?? display.closed,
                projectViewMode: task.projectViewMode || display.viewMode,
                projectKind: task.projectKind || display.kind,
                projectPermission: task.projectPermission || display.permission
            };

        if (existingIndex >= 0) {
            this.settings.tasks[existingIndex] = restoredTask;
        } else {
            this.settings.tasks.push(restoredTask);
        }

        this.removeCompletedTaskCache(task);
        this.emitTaskUncompletedEvent(restoredTask);
        this.refreshTaskView();
        await this.saveSettings();
        new Notice(this.t("notice.taskRestored"));
        // 远端恢复放在后台；失败会进入待同步队列，不阻塞本地界面刷新。
        if (this.settings.accessToken && restoredTask.didaId) {
            void this.updateTaskInDidaList(restoredTask).catch((e) => {
                console.warn("[DidaFocus] restore completed task failed", e);
            });
        }
        return restoredTask;
    }

    async moveTaskToProject(task: DidaTask, targetProjectId: string) {
        return this.moveTaskPlacement(task, targetProjectId, null);
    }

    isTaskDescendantOf(task: DidaTask, possibleAncestor: DidaTask) {
        const tasks = this.settings.tasks || [];
        const possibleAncestorKeys = new Set([possibleAncestor.didaId, possibleAncestor.id].filter(Boolean));
        const byKey = new Map<string, DidaTask>();
        tasks.forEach((candidate) => {
            if (candidate.didaId) byKey.set(candidate.didaId, candidate);
            if (candidate.id) byKey.set(candidate.id, candidate);
        });

        let current: DidaTask | undefined = task;
        const seen = new Set<string>();
        while (current && current.parentId) {
            if (possibleAncestorKeys.has(current.parentId)) return true;
            if (seen.has(current.parentId)) return false;
            seen.add(current.parentId);
            current = byKey.get(current.parentId);
        }
        return false;
    }

    private getTaskIdentityKeys(task: DidaTask | null | undefined): string[] {
        if (!task) return [];
        return [task.didaId, task.id].filter((key): key is string => !!key);
    }

    private findTaskByAnyId(id: string | null | undefined): DidaTask | undefined {
        if (!id) return undefined;
        return (this.settings.tasks || []).find((task) => task.id === id || task.didaId === id);
    }

    private collectTaskDescendants(task: DidaTask): DidaTask[] {
        const descendants: DidaTask[] = [];
        const seen = new Set(this.getTaskIdentityKeys(task));
        const queue: DidaTask[] = [task];
        while (queue.length > 0) {
            const current = queue.shift();
            if (!current) continue;
            const parentKeys = new Set(this.getTaskIdentityKeys(current));
            for (const candidate of this.settings.tasks || []) {
                if (!candidate.parentId || !parentKeys.has(candidate.parentId)) continue;
                const keys = this.getTaskIdentityKeys(candidate);
                if (keys.some((key) => seen.has(key))) continue;
                keys.forEach((key) => seen.add(key));
                descendants.push(candidate);
                queue.push(candidate);
            }
        }
        return descendants;
    }

    async reparentTask(task: DidaTask, parentTask: DidaTask) {
        if (!task || !parentTask) throw new Error(this.t("error.taskNotFound"));
        const taskKeys = new Set([task.didaId, task.id].filter(Boolean));
        const parentKeys = new Set([parentTask.didaId, parentTask.id].filter(Boolean));
        if ([...taskKeys].some(key => parentKeys.has(key))) throw new Error(this.t("error.dropOnSelf"));
        if (this.isTaskDescendantOf(parentTask, task)) throw new Error(this.t("error.dropOnDescendant"));

        const parentDisplay = this.resolveTaskProjectInfo(parentTask);
        return this.moveTaskPlacement(task, parentDisplay.id, parentTask);
    }

    private snapshotTaskPlacement(task: DidaTask) {
        return {
            parentId: task.parentId ?? undefined,
            projectId: task.projectId,
            projectName: task.projectName,
            projectColor: task.projectColor,
            projectClosed: task.projectClosed,
            projectViewMode: task.projectViewMode,
            projectKind: task.projectKind,
            projectPermission: task.projectPermission,
            updatedAt: task.updatedAt
        };
    }

    private restoreTaskPlacement(task: DidaTask, snapshot: TaskPlacementSnapshot) {
        task.parentId = snapshot.parentId;
        task.projectId = snapshot.projectId;
        task.projectName = snapshot.projectName;
        task.projectColor = snapshot.projectColor;
        task.projectClosed = snapshot.projectClosed;
        task.projectViewMode = snapshot.projectViewMode;
        task.projectKind = snapshot.projectKind;
        task.projectPermission = snapshot.projectPermission;
        task.updatedAt = snapshot.updatedAt;
    }

    private applyTaskPlacement(task: DidaTask, targetProjectId: string, targetProjectName?: string, parentId: string | null = null) {
        this.applyTaskProject(task, targetProjectId, targetProjectName);
        task.parentId = parentId;
    }

    private applyTaskProject(task: DidaTask, targetProjectId: string, targetProjectName?: string) {
        const display = this.getProjectDisplayInfo(targetProjectId, targetProjectName);
        task.projectId = display.id;
        task.projectName = display.name;
        task.projectColor = display.color;
        task.projectClosed = display.closed;
        task.projectViewMode = display.viewMode;
        task.projectKind = display.kind;
        task.projectPermission = display.permission;
        task.updatedAt = new Date().toISOString();
    }

    private resolvePlacementTarget(targetProjectId: string, parentTask: DidaTask | null = null): TaskPlacementTarget {
        const target = this.findProjectById(targetProjectId);
        const targetName = parentTask ? this.resolveTaskProjectInfo(parentTask).name : target?.name;
        if (!target && targetProjectId !== "inbox" && targetProjectId !== "local") throw new Error(this.t("error.targetProjectMissing"));

        const parentId = parentTask ? (parentTask.didaId || parentTask.id) : null;
        if (parentTask && !parentId) throw new Error(this.t("error.parentNoId"));

        return {
            projectId: targetProjectId,
            projectName: targetName,
            parentId,
            parentTaskId: parentTask?.id,
            parentDidaId: parentTask?.didaId
        };
    }

    private validatePlacementMove(task: DidaTask, target: TaskPlacementTarget, parentTask: DidaTask | null = null) {
        const targetProject = this.findProjectById(target.projectId);
        const isSyncedTask = !!(task.didaId && this.settings.accessToken);
        if (!isSyncedTask) return;

        if (parentTask && (!parentTask.didaId || this.resolveTaskProjectInfo(parentTask).isLocalOnly)) {
            throw new Error(this.t("error.syncedTaskLocalParent"));
        }

        if (targetProject?.isLocalOnly || target.projectId === "local") {
            throw new Error(this.t("error.syncedTaskLocalProject"));
        }
    }

    private async moveTaskPlacement(task: DidaTask, targetProjectId: string, parentTask: DidaTask | null = null) {
        if (!task) throw new Error(this.t("error.taskNotFound"));

        const sourceProjectId = task.projectId || "inbox";
        const target = this.resolvePlacementTarget(targetProjectId, parentTask);
        this.validatePlacementMove(task, target, parentTask);

        const previous = this.snapshotTaskPlacement(task);
        const descendants = this.collectTaskDescendants(task);
        const descendantSnapshots = descendants.map((descendant) => ({
            task: descendant,
            snapshot: this.snapshotTaskPlacement(descendant)
        }));
        const nextParentId = target.parentId ?? null;
        const previousParentId = previous.parentId ?? null;
        if (sourceProjectId === target.projectId && previousParentId === nextParentId) return task;

        task.syncPlacementError = undefined;
        const shouldSyncPlacement = !!this.settings.accessToken && (!!task.didaId || !!parentTask);
        task.syncPlacementPending = shouldSyncPlacement;
        this.applyTaskPlacement(task, target.projectId, target.projectName, nextParentId);
        for (const descendant of descendants) {
            descendant.syncPlacementError = undefined;
            descendant.syncPlacementPending = !!(this.settings.accessToken && descendant.didaId);
            this.applyTaskProject(descendant, target.projectId, target.projectName);
        }
        // 先刷新界面，保存与远端同步在后台继续
        this.refreshTaskView();
        await this.saveSettings();

        if (!shouldSyncPlacement) {
            task.syncPlacementPending = false;
            for (const descendant of descendants) descendant.syncPlacementPending = false;
            this.refreshTaskView();
            await this.saveSettings();
            return task;
        }

        await this.syncManager.queueOperation(task, "placement", {
            fromProjectId: sourceProjectId,
            fromProjectName: previous.projectName,
            fromParentId: previousParentId,
            toProjectId: target.projectId,
            toProjectName: target.projectName,
            toParentId: nextParentId,
            parentTaskId: target.parentTaskId,
            parentDidaId: target.parentDidaId
        });

        for (const { task: descendant, snapshot } of descendantSnapshots) {
            if (!descendant.didaId || snapshot.projectId === target.projectId) continue;
            const parent = this.findTaskByAnyId(descendant.parentId);
            await this.syncManager.queueOperation(descendant, "placement", {
                fromProjectId: snapshot.projectId || "inbox",
                fromProjectName: snapshot.projectName,
                fromParentId: snapshot.parentId ?? null,
                toProjectId: target.projectId,
                toProjectName: target.projectName,
                toParentId: descendant.parentId ?? null,
                parentTaskId: parent?.id,
                parentDidaId: parent?.didaId
            });
        }

        const flushed = await this.syncManager.flushPendingOperations();
        if (flushed.failed.length > 0) throw new Error(flushed.failed[0]);
        return task;
    }

    getLucideIconNames() {
        return DIDA_LUCIDE_ICON_NAMES.slice();
    }

    createStatusBarItem() {
        if (Platform.isMobile) return;
        if (!this.statusBarItem) {
            this.statusBarItem = this.addStatusBarItem();
            this.statusBarItem.addClass("dida-status-bar-item");
            this.updateStatusBar(this.t("status.disconnected"));
            this.statusBarItem.addEventListener("click", () => {
                if (this.settings.accessToken) {
                    if (this.lastSyncResult && this.lastSyncResult.outcome !== "success" && (this.lastSyncResult.failedDetails?.length || this.lastSyncResult.failedScopes?.length || this.lastSyncResult.colorFetchFailures?.length)) {
                        this.showSyncFailureDetails(this.lastSyncResult);
                    } else {
                        this.openTaskViewWithCache();
                    }
                } else {
                    this.apiClient.startOAuthFlow();
                }
            });
        }
    }

    updateStatusBar(text: string) {
        if (this.statusBarItem) {
            let displayText = text;
            try {
                if (typeof navigator !== "undefined" && navigator && navigator.onLine === false) {
                    displayText = this.t("status.offline");
                }
            } catch (e) { }
            const warningStates = [
                this.t("status.partialFailure"),
                this.t("notice.syncFailedShort"),
                this.t("status.offline"),
                this.t("status.syncTimeout")
            ];
            this.statusBarItem.toggleClass("is-warning", warningStates.includes(text));
            this.statusBarItem.setAttribute("aria-label", displayText);
            this.statusBarItem.setText(this.t("status.bar", { text: displayText }));
        }
    }

    setupAutoSync() {
        this.clearAutoSync();
        if (this.settings.autoSync && this.settings.accessToken) {
            if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
            try {
                if (typeof navigator !== "undefined" && navigator && navigator.onLine === false) return;
            } catch (e) { }
            this.scheduleNextAutoSync(this.getAutoSyncIntervalMs());
        }
    }

    /** 认证成功等后台状态变化后，刷新已打开的设置页（未打开则什么都不做）。 */
    refreshOpenSettingsTab(tabId?: string) {
        this.settingTab?.refreshIfOpen(tabId);
    }

    initializeChinaHolidays() {
        applyChinaHolidayCache(this.settings.chinaHolidayCache);
        void this.refreshChinaHolidays(false).catch((error) => {
            console.warn("[DidaFocus] failed to refresh China holiday data", error);
        });
        try {
            this.registerInterval(window.setInterval(() => {
                void this.refreshChinaHolidays(false).catch((error) => {
                    console.warn("[DidaFocus] failed to refresh China holiday data", error);
                });
            }, 60 * 60 * 1000));
        } catch (e) { }
    }

    /** 订阅节假日数据更新（用于重绘打开着的重复规则日历预览）；返回取消订阅函数。 */
    onChinaHolidaysUpdated(listener: () => void): () => void {
        this._chinaHolidayListeners.add(listener);
        return () => {
            this._chinaHolidayListeners.delete(listener);
        };
    }

    private notifyChinaHolidaysUpdated() {
        this._chinaHolidayListeners.forEach((listener) => {
            try {
                listener();
            } catch (error) {
                console.warn("[DidaFocus] failed to refresh holiday calendar preview", error);
            }
        });
    }

    async refreshChinaHolidays(force: boolean = false): Promise<ChinaHolidayRefreshOutcome> {
        if (this._chinaHolidayRefreshPromise) return this._chinaHolidayRefreshPromise;
        const run = this.runChinaHolidayRefresh(force);
        this._chinaHolidayRefreshPromise = run;
        try {
            return await run;
        } finally {
            if (this._chinaHolidayRefreshPromise === run) this._chinaHolidayRefreshPromise = null;
        }
    }

    private async runChinaHolidayRefresh(force: boolean): Promise<ChinaHolidayRefreshOutcome> {
        const fetchImpl: ChinaHolidayHttpFetch = async (url: string) => {
            const response = await requestUrl({ url, method: "GET", throw: false });
            return { status: response.status, text: response.text };
        };
        const outcome = await refreshChinaHolidayCache({
            cache: this.settings.chinaHolidayCache,
            now: new Date(),
            fetch: fetchImpl,
            force
        });
        if (!outcome.checked) return outcome;
        // 先更新内存并通知已打开的预览，再落盘；保存失败不影响本次会话的使用。
        this.settings.chinaHolidayCache = outcome.cache;
        applyChinaHolidayCache(outcome.cache);
        if (outcome.changed) this.notifyChinaHolidaysUpdated();
        try {
            await this.saveSettings();
        } catch (error) {
            console.warn("[DidaFocus] failed to save China holiday cache", error);
        }
        return outcome;
    }

    getAutoSyncIntervalMs() {
        const configured = 60 * this.settings.syncInterval * 1000;
        return Platform.isMobile ? configured : Math.min(configured, 60000);
    }

    scheduleNextAutoSync(delayMs: number) {
        if (this.autoSyncTimeout) {
            clearTimeout(this.autoSyncTimeout);
            this.autoSyncTimeout = null;
        }
        if (this.settings.autoSync && this.settings.accessToken) {
            const safeDelay = Math.max(0, Number(delayMs) || 0);
            this.autoSyncTimeout = window.setTimeout(() => {
                this.handleAutoSyncTick();
            }, safeDelay);
        }
    }

    isFocusedTaskDetailsEditorActive() {
        try {
            const active = document.activeElement;
            if (!active || !(active instanceof HTMLElement)) return false;
            if (!active.closest(".dida-task-details")) return false;
            if (typeof document.hasFocus === "function" && !document.hasFocus()) return false;
            if (active.tagName === "TEXTAREA") return true;
            if (active.tagName === "INPUT") {
                const type = (active.getAttribute("type") || "text").toLowerCase();
                return !["checkbox", "button", "submit", "reset", "radio", "range", "color"].includes(type);
            }
            if (active.isContentEditable) return true;
        } catch (e) { }
        return false;
    }

    async handleAutoSyncTick() {
        this.autoSyncTimeout = null;
        if (this.settings.autoSync && this.settings.accessToken) {
            if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
            try {
                if (typeof navigator !== "undefined" && navigator && navigator.onLine === false) {
                    this._autoSyncDeferredSince = null;
                    return;
                }
            } catch (e) { }
            const now = Date.now();
            if (this.isFocusedTaskDetailsEditorActive()) {
                if (!this._autoSyncDeferredSince) this._autoSyncDeferredSince = now;
                let elapsed = now - this._autoSyncDeferredSince;
                if (elapsed < AUTO_SYNC_EDIT_PAUSE_MAX_MS) {
                    elapsed = AUTO_SYNC_EDIT_PAUSE_MAX_MS - elapsed;
                    this.scheduleNextAutoSync(Math.min(AUTO_SYNC_EDIT_RECHECK_MS, elapsed));
                    return;
                }
            }
            this._autoSyncDeferredSince = null;
            try {
                await this.runIntegratedSync({ silentNotes: true, noteSyncSource: "auto" });
            } catch (e) {
            } finally {
                if (this.settings.autoSync && this.settings.accessToken) {
                    this.scheduleNextAutoSync(this.getAutoSyncIntervalMs());
                }
            }
        } else {
            this._autoSyncDeferredSince = null;
        }
    }

    clearAutoSync() {
        if (this.autoSyncTimeout) {
            window.clearTimeout(this.autoSyncTimeout);
            this.autoSyncTimeout = null;
        }
        this._autoSyncDeferredSince = null;
    }

    async autoCleanCompletedTasks() {
        if (this.settings.autoCleanCompletedTasks) {
            const now = new Date();
            const months = this.settings.autoCleanInterval;
            const threshold = new Date(now);
            threshold.setMonth(threshold.getMonth() - months);
            const before = this.settings.tasks.filter(t => t.status === 2 && t.completedTime).filter(t => new Date(t.completedTime as string) < threshold);
            if (before.length > 0) {
                this.settings.tasks = this.settings.tasks.filter(t => t.status !== 2 || !t.completedTime || new Date(t.completedTime) >= threshold);
                this.refreshTaskView();
                await this.saveSettings();
            }
        }
    }

    async resetTaskData() {
        try {
            const count = this.settings.tasks.length;
            this.settings.tasks = [];
            this.settings.pendingSyncOperations = [];
            this.refreshTaskView();
            await this.saveSettings();
            new Notice(this.t("notice.resetCleared", { count }));
            setTimeout(async () => {
                try {
                    new Notice(this.t("notice.fetchingRemote"));
                    const result = await this.syncManager.syncFromDidaList();
                    if (result.outcome === "success") {
                        const newCount = this.settings.tasks.length;
                        new Notice(this.t("notice.resetDone", { count: newCount }));
                    } else {
                        new Notice(this.t("notice.remoteFetchIncomplete"));
                    }
                } catch (e) { }
            }, 1000);
        } catch (e) { }
    }

    /** 启动时检测旧版 DidaSync 残留：插件目录、data.json、旧默认设置。 */
    async checkLegacyInstallation() {
        if (this.legacyCheckStarted) return;
        this.legacyCheckStarted = true;
        const info = await this.detectLegacyInstallation();
        if (!info) return;
        new LegacyInstallModal(this, info).open();
    }

    private async detectLegacyInstallation(): Promise<LegacyInstallInfo | null> {
        try {
            const adapter = this.app.vault.adapter;
            if (!adapter || typeof adapter.list !== "function") return null;
            const pluginsDir = `${this.app.vault.configDir}/plugins`;
            const listing = await adapter.list(pluginsDir);
            const folders: string[] = Array.isArray(listing?.folders) ? listing.folders : [];
            const manager: any = (this.app as any).plugins;
            // 只把“旧插件正在启用/加载”视为冲突；仅目录残留（已禁用）不再提示。
            const legacyEnabled = !!(manager?.getPlugin?.("didasync") || manager?.enabledPlugins?.has?.("didasync"));
            let currentFolder: string | null = null;
            const legacyFolders: string[] = [];
            for (const folder of folders) {
                const manifestPath = `${folder}/manifest.json`;
                if (!(await adapter.exists(manifestPath))) continue;
                try {
                    const manifest = JSON.parse(await adapter.read(manifestPath));
                    const id = typeof manifest?.id === "string" ? manifest.id : "";
                    if (id === "didafocus") currentFolder = folder;
                    else if (legacyEnabled && (id === "didasync" || id === "DidaSync")) legacyFolders.push(folder);
                } catch (e) { }
            }
            const legacyDataPaths: string[] = [];
            for (const folder of legacyFolders) {
                const dataPath = `${folder}/data.json`;
                if (await adapter.exists(dataPath)) legacyDataPaths.push(dataPath);
            }
            const currentDataExists = !!(currentFolder && await adapter.exists(`${currentFolder}/data.json`));
            const settingsIssues = findLegacySettingsIssues(this.settings as any);
            if (!legacyEnabled && settingsIssues.length === 0) return null;
            return { legacyEnabled, legacyFolders, legacyDataPaths, currentFolder, currentDataExists, settingsIssues };
        } catch (error) {
            console.warn("[DidaFocus] legacy installation check failed", error);
            return null;
        }
    }

    /** 用户确认后：迁移旧设置/旧 data.json，并把旧插件目录移出 plugins（等同改名禁用）。 */
    async applyLegacyMigration(info: LegacyInstallInfo): Promise<boolean> {
        const adapter = this.app.vault.adapter;
        try {
            let imported = false;
            // 旧默认的“任务写入笔记”目录：跟设置一起把 Vault 里的文件夹改名（Obsidian 会更新链接）
            const folderIssue = info.settingsIssues.find(issue => issue.key === "taskNoteSyncFolder");
            if (folderIssue) {
                const oldPath = normalizePath(folderIssue.from);
                const newPath = normalizePath(folderIssue.to);
                const oldFolder = this.app.vault.getAbstractFileByPath(oldPath);
                if (oldFolder instanceof TFolder) {
                    if (this.app.vault.getAbstractFileByPath(newPath)) {
                        new Notice(this.t("modal.legacy.folderConflict", { old: oldPath, next: newPath }));
                        return false;
                    }
                    await this.app.fileManager.renameFile(oldFolder, newPath);
                }
            }
            const changed = applyLegacySettingsMigration(this.settings as any);
            if (info.legacyDataPaths.length > 0 && !info.currentDataExists) {
                if (!info.currentFolder) return false;
                try {
                    const raw = JSON.parse(await adapter.read(info.legacyDataPaths[0]));
                    applyLegacySettingsMigration(raw);
                    await adapter.write(`${info.currentFolder}/data.json`, JSON.stringify(raw, null, 2));
                    imported = true;
                } catch (error) {
                    console.warn("[DidaFocus] failed to import legacy data.json", error);
                    return false;
                }
            }
            if (changed > 0 && !imported) await this.saveSettings();

            if (info.legacyEnabled) {
                // 先把正在运行的旧插件禁用（同时从 community-plugins.json 移除）
                try { await (this.app as any).plugins?.disablePluginAndSave?.("didasync"); } catch (e) { }
            }
            if (info.legacyFolders.length > 0) {
                const legacyRoot = `${this.app.vault.configDir}/legacy-plugins`;
                try {
                    if (!(await adapter.exists(legacyRoot))) await adapter.mkdir(legacyRoot);
                } catch (e) { }
                for (const folder of info.legacyFolders) {
                    const base = folder.split("/").pop() || "dida-sync-legacy";
                    try {
                        await adapter.rename(folder, `${legacyRoot}/${base}-${Date.now()}`);
                    } catch (error) {
                        // 文件夹移动失败时退一步：重命名 manifest，让 Obsidian 不再加载旧插件
                        try {
                            await adapter.rename(`${folder}/manifest.json`, `${folder}/manifest.json.disabled`);
                        } catch (e) { }
                    }
                }
            }
            return true;
        } catch (error) {
            console.warn("[DidaFocus] legacy migration failed", error);
            return false;
        }
    }

    initializePluginFeatures() {
        this.initializeMarkdownTaskLink();
        this.initializeDidaLinkIndex();
        this.createStatusBarItem();
        this.setupAutoSync();

        this._handleOnlineForAutoSync = () => {
            try {
                if (this.settings.autoSync && this.settings.accessToken) {
                    this.setupAutoSync();
                    this.updateStatusBar(this.t("status.connected"));
                    this.refreshTaskView();
                    void this.requestRecoverySync();
                }
            } catch (e) { }
        };
        this._handleOfflineForAutoSync = () => {
            try {
                this.clearAutoSync();
                this.updateStatusBar(this.t("status.offline"));
                this.refreshTaskView();
            } catch (e) { }
        };
        window.addEventListener("online", this._handleOnlineForAutoSync);
        window.addEventListener("offline", this._handleOfflineForAutoSync);
        this._handleVisibilityChangeForAutoSync = () => {
            if (document.visibilityState === "hidden") {
                this.clearAutoSync();
                return;
            }
            this.setupAutoSync();
            void this.requestRecoverySync();
        };
        document.addEventListener("visibilitychange", this._handleVisibilityChangeForAutoSync);

        this.registerEvent(this.app.workspace.on("layout-change", () => {
            const leaves = this.app.workspace.getLeavesOfType(TASK_VIEW_TYPE);
            if (this._cachedTaskLeaf && !leaves.includes(this._cachedTaskLeaf)) this._cachedTaskLeaf = null;
        }));

        this.registerEvent(this.app.vault.on("modify", async (file) => {
            const targetFile = file as TFile;
            if (!this._isUpdatingNativeTaskStatus && this.settings.enableNativeTaskSync && targetFile.extension === "md") {
                const path = targetFile.path;
                if (!this._nativeTaskSyncTimeouts) this._nativeTaskSyncTimeouts = new Map();
                if (this._nativeTaskSyncTimeouts.has(path)) {
                    clearTimeout(this._nativeTaskSyncTimeouts.get(path)!);
                }
                const timeoutId = window.setTimeout(async () => {
                    this._nativeTaskSyncTimeouts!.delete(path);
                    if (this._isUpdatingNativeTaskStatus) return;
                    try {
                        const content = await this.app.vault.read(targetFile);
                        const nativeTasks = this.nativeTaskSyncManager.detectNativeTasks(content, targetFile.path);
                        let changed = false;
                        for (const nativeTask of nativeTasks) {
                            if (nativeTask.hasLink && nativeTask.didaId) {
                                const task = this.settings.tasks.find(t => t.didaId === nativeTask.didaId);
                                if (task) {
                                    const newStatus = nativeTask.isCompleted ? 2 : 0;
                                    if (task.status !== newStatus) {
                                        if (newStatus === 2 && RRuleParser.hasRepeatRule(task)) {
                                            const idx = this.settings.tasks.findIndex(t => t.didaId === task.didaId);
                                            if (idx !== -1) {
                                                try {
                                                    this._isUpdatingNativeTaskStatus = true;
                                                    await this.toggleTask(idx);
                                                    changed = true;
                                                } catch (e) {
                                                    this.updateTaskStatusDirectly(task, newStatus);
                                                    changed = true;
                                                } finally {
                                                    this._isUpdatingNativeTaskStatus = false;
                                                }
                                            }
                                        } else {
                                            this.updateTaskStatusDirectly(task, newStatus);
                                            changed = true;
                                            if (this.settings.accessToken) {
                                                setTimeout(async () => {
                                                    try {
                                                        await this.toggleTaskInDidaList(task);
                                                    } catch (e) { }
                                                }, 0);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if (changed) {
                            this.refreshTaskView();
                            await this.saveSettings();
                        }
                    } catch (e) {
                        if (!this._lastErrorTime || Date.now() - this._lastErrorTime > 30000) {
                            this._lastErrorTime = Date.now();
                        }
                    }
                }, 2000);
                this._nativeTaskSyncTimeouts.set(path, timeoutId);
            }
        }));

        if (this.settings.accessToken) {
            setTimeout(async () => {
                try {
                    await this.runIntegratedSync({ silentNotes: true, noteSyncSource: "auto" });
                } catch (e) { }
            }, 2000);
        }
        if (this.settings.autoCleanCompletedTasks) {
            setTimeout(async () => {
                try {
                    await this.autoCleanCompletedTasks();
                } catch (e) { }
            }, 30000);
        }
    }

    async checkPluginStatusAndNotify(): Promise<boolean> {
        if (!this.settings.accessToken) {
            new Notice(this.t("notice.configurePlugin"));
            return false;
        }
        return true;
    }

    async runIntegratedSync(options: { silentNotes?: boolean; noteSyncSource?: DidaNoteSyncRunSource } = {}): Promise<SyncResult> {
        this.beginTaskStoreBatch();
        try {
            const result = this.unifiedSyncEngine
                ? await this.unifiedSyncEngine.run({
                    source: options.noteSyncSource || "manual",
                    scope: "all",
                    silent: options.silentNotes === true
                })
                : await this.syncManager.runBidirectionalSync() || {
                    outcome: "success",
                    uploaded: 0,
                    downloaded: 0,
                    failedScopes: [],
                    failedOperations: [],
                    cleanupPerformed: false
                };
            this.lastSyncResult = result;
            if (options.silentNotes !== true && this.localDeletionTracker) this.openPendingDeletionReview();
            const hasColorFetchFailures = (result.colorFetchFailures?.length || 0) > 0;
            const hasSyncFailure = !!((result.failedDetails?.length || result.failedScopes?.length));
            if (options.silentNotes !== true && result.outcome !== "success" && (hasSyncFailure || hasColorFetchFailures)) {
                if (hasColorFetchFailures) this._colorFetchFailureModalShown = true;
                this.showSyncFailureDetails(result);
            } else if (hasColorFetchFailures && !this._colorFetchFailureModalShown) {
                // 自动 / 后台同步没有用户触发界面，颜色接口失败只在本会话第一次弹出，避免反复打扰
                this._colorFetchFailureModalShown = true;
                this.showSyncFailureDetails(result);
            }
            return result;
        } finally {
            this.endTaskStoreBatch();
        }
    }

    openPendingDeletionReview() {
        if (this._deletionReviewOpen) return;
        const candidate = this.localDeletionTracker.list()[0];
        if (!candidate) return;
        this._deletionReviewOpen = true;
        new SyncDeletionReviewModal(
            this.app,
            this,
            candidate,
            action => this.resolveSyncDeletionCandidate(candidate.id, action),
            () => { this._deletionReviewOpen = false; }
        ).open();
    }

    async resolveSyncDeletionCandidate(candidateId: string, action: "delete_remote" | "detach") {
        const candidate = this.localDeletionTracker.list().find(item => item.id === candidateId);
        if (!candidate) return;
        if (action === "detach") {
            await this.localDeletionTracker.detach(candidate);
            this.refreshTaskView();
            return;
        }
        await this.syncManager.deleteTaskInDidaList(candidate.remoteId, candidate.projectId || "inbox", false);
        if (candidate.entityKind === "note") await this.noteSyncManager.deleteLocalRecord(candidate.remoteId);
        await this.localDeletionTracker.complete(candidate.id);
        this.refreshTaskView();
    }

    showSyncFailureDetails(result: SyncResult) {
        new SyncFailureModal(this.app, this, result).open();
    }

    /** 同步失败明细里的“重试失败项”：重置卡住的队列后立刻再同步一次。 */
    async retryFailedSyncOperations(): Promise<number> {
        const count = await this.syncManager.retryFailedOperations();
        if (count === 0) return 0;
        this.refreshTaskView();
        const result = await this.syncManager.flushPendingOperations();
        this.refreshTaskView();
        if (result.failures.length > 0) {
            this.showSyncFailureDetails({
                uploaded: result.uploaded,
                downloaded: 0,
                failed: result.failures.length,
                failedDetails: result.failures,
                failedScopes: [],
                failedOperations: result.failed,
                outcome: "partial"
            } as any);
        }
        return count;
    }

    async manualSync() {
        if (await this.checkPluginStatusAndNotify()) {
            return this.runIntegratedSync({ silentNotes: false, noteSyncSource: "manual" });
        }
    }

    async safeManualSync() {
        if (!(await this.checkPluginStatusAndNotify())) return;
        if (this.isManualSyncing) return;
        this.isManualSyncing = true;
        try {
            this.refreshTaskView();
            return await this.runIntegratedSync({ silentNotes: false, noteSyncSource: "manual" });
        } catch (error: any) {
            // 未捕获异常时也要给用户反馈，不能表现为“点了没反应”。
            const message = error?.message || String(error);
            this.updateStatusBar(this.t("notice.syncFailedShort"));
            new Notice(this.t("notice.syncFailedDetail", { message }));
        } finally {
            this.isManualSyncing = false;
            this.refreshTaskView();
        }
    }

    async requestRecoverySync(options: { requireAutoSync?: boolean } = {}) {
        const requireAutoSync = options.requireAutoSync !== false;
        if ((requireAutoSync && !this.settings.autoSync) || !this.settings.accessToken) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        try {
            if (typeof navigator !== "undefined" && navigator.onLine === false) return;
        } catch (_error) { }
        if (this._recoverySyncPromise) return this._recoverySyncPromise;
        const now = Date.now();
        if (now - this._lastRecoverySyncAt < 1500) return;
        this._lastRecoverySyncAt = now;
        this._recoverySyncPromise = this.runIntegratedSync({ silentNotes: true, noteSyncSource: "recovery" })
            .finally(() => { this._recoverySyncPromise = null; });
        return this._recoverySyncPromise;
    }

    // Proxy methods to SyncManager
    async syncFromDidaList() {
        await this.syncManager.syncFromDidaList();
    }

    async syncToDidaList() {
        await this.syncManager.syncToDidaList();
    }

    async syncNewTasksToDidaList() {
        await this.syncManager.syncNewTasksToDidaList();
    }

    async createTaskInDidaList(task: DidaTask) {
        return this.syncManager.createTaskInDidaList(task);
    }

    async updateTaskInDidaList(task: DidaTask) {
        return this.syncManager.updateTaskInDidaList(task);
    }

    async deleteTaskInDidaList(task: DidaTask) {
        return this.syncManager.deleteTaskInDidaList(task.didaId as string, task.projectId || "inbox");
    }

    async toggleTaskInDidaList(task: DidaTask) {
        return this.syncManager.toggleTaskInDidaList(task);
    }

    async syncTaskToDidaListInBackground(task: DidaTask) {
        if (task.didaId) {
            await this.syncManager.queueOperation(task, task.status === 2 ? "complete" : "upsert");
            if (!this.settings.accessToken) return;
            try {
                if (task.status === 2) await this.syncManager.toggleTaskInDidaList(task, false);
                else await this.syncManager.updateTaskInDidaList(task, false);
            } catch (e) {
                await this.syncManager.markOperationFailed(task, e);
            }
        }
    }

    // View Management
    /** 任务视图所在侧边栏变化时记录，供「Reload without saving」后恢复。 */
    onTaskViewOpened(view: TaskView) {
        if (view?.getViewType?.() !== TASK_VIEW_TYPE) return;
        this.scheduleTaskViewDockPersist();
    }

    onTaskViewClosed(view: TaskView) {
        if (this.taskViewDockPluginUnloading || this.taskViewDockAppReloading) return;
        if (view?.getViewType?.() !== TASK_VIEW_TYPE) return;
        this.scheduleTaskViewDockPersist();
    }

    /** 记住侧边栏任务视图最近一次的模式、日历粒度与列表日期筛选（主编辑区视图不参与记忆）。 */
    rememberTaskViewState(viewMode: string, calendarMode: string, dateFilter: string | null) {
        const mode = viewMode === "timeblock" || viewMode === "note" ? viewMode : "task";
        const granularity: "day" | "week" | "month" | "year" =
            calendarMode === "week" || calendarMode === "month" || calendarMode === "year"
                ? calendarMode
                : "day";
        const filter = typeof dateFilter === "string" && dateFilter && (TASK_DATE_FILTER_TAB_VALUES as string[]).includes(dateFilter)
            ? dateFilter
            : null;
        if (this.settings.taskViewLastMode === mode
            && this.settings.taskViewLastCalendarMode === granularity
            && this.settings.taskViewLastDateFilter === filter) return;
        this.settings.taskViewLastMode = mode;
        this.settings.taskViewLastCalendarMode = granularity;
        this.settings.taskViewLastDateFilter = filter;
        void this.saveSettings();
    }

    private scheduleTaskViewDockPersist() {
        if (this.taskViewDockPersistTimer !== null) window.clearTimeout(this.taskViewDockPersistTimer);
        this.taskViewDockPersistTimer = window.setTimeout(() => {
            this.taskViewDockPersistTimer = null;
            void this.persistTaskViewDockState();
        }, 250);
    }

    private resolveTaskViewDockSide(leaf: any): "left" | "right" | null {
        try {
            const root = leaf?.getRoot?.();
            const workspace: any = this.app.workspace;
            if (root && root === workspace.leftSplit) return "left";
            if (root && root === workspace.rightSplit) return "right";
        } catch (e) { }
        return null;
    }

    private async persistTaskViewDockState() {
        if (!this.taskViewDockReady || this.taskViewDockAppReloading || this.taskViewDockPluginUnloading) return;
        const leaves = this.app.workspace.getLeavesOfType(TASK_VIEW_TYPE);
        let side: "left" | "right" | null = null;
        for (const leaf of leaves) {
            side = this.resolveTaskViewDockSide(leaf);
            if (side) break;
        }
        let changed = false;
        if (side) {
            if (this.settings.taskViewDockSide !== side) {
                this.settings.taskViewDockSide = side;
                changed = true;
            }
            if (this.settings.taskViewRememberOpen !== true) {
                this.settings.taskViewRememberOpen = true;
                changed = true;
            }
        } else if (leaves.length === 0) {
            if (this.settings.taskViewRememberOpen) {
                this.settings.taskViewRememberOpen = false;
                changed = true;
            }
        } else {
            // 视图在主区域（不是侧边栏）时不参与恢复
            if (this.settings.taskViewDockSide) {
                this.settings.taskViewDockSide = null;
                changed = true;
            }
            if (this.settings.taskViewRememberOpen) {
                this.settings.taskViewRememberOpen = false;
                changed = true;
            }
        }
        if (changed) {
            try { await this.saveSettings(); } catch (e) { }
        }
    }

    private async restoreTaskViewDockState() {
        const side = this.settings.taskViewDockSide;
        const workspace = this.app.workspace;
        try {
            if (!this.settings.taskViewRememberOpen || !side) return;
            if (workspace.getLeavesOfType(TASK_VIEW_TYPE).length > 0) return;
            let leaf = side === "left" ? workspace.getLeftLeaf(false) : workspace.getRightLeaf(false);
            if (!leaf) leaf = side === "left" ? workspace.getLeftLeaf(true) : workspace.getRightLeaf(true);
            if (!leaf) return;
            await leaf.setViewState({ type: TASK_VIEW_TYPE, active: false });
            try {
                (side === "left" ? (workspace as any).leftSplit : (workspace as any).rightSplit)?.expand?.();
            } catch (e) { }
            this._cachedTaskLeaf = leaf;
            workspace.revealLeaf(leaf);
        } finally {
            // 恢复完成前不要让 layout-change 把“还没有视图”误判成用户关闭
            this.taskViewDockReady = true;
        }
    }

    async openTaskViewWithCache() {
        const workspace = this.app.workspace;
        const cachedLeafAvailable = this._cachedTaskLeaf && workspace.getLeavesOfType(TASK_VIEW_TYPE).includes(this._cachedTaskLeaf);
        if (cachedLeafAvailable && this._cachedTaskLeaf) {
            workspace.revealLeaf(this._cachedTaskLeaf);
        } else {
            let leaf = null;
            const leaves = workspace.getLeavesOfType(TASK_VIEW_TYPE);
            if (leaves.length > 0) {
                leaf = leaves[0];
            } else {
                const preferredSide = this.settings.taskViewDockSide;
                leaf = preferredSide === "left" ? workspace.getLeftLeaf(false) : workspace.getRightLeaf(false);
                if (!leaf) leaf = workspace.getRightLeaf(false);
                if (leaf) {
                    await leaf.setViewState({ type: TASK_VIEW_TYPE, active: true });
                }
            }
            if (leaf) {
                this._cachedTaskLeaf = leaf;
                workspace.revealLeaf(leaf);
                this.registerEvent(leaf.on("close", () => {
                    if (this._cachedTaskLeaf === leaf) this._cachedTaskLeaf = null;
                }));
            }
        }
        await this.requestRecoverySync({ requireAutoSync: false });
    }

    refreshTaskView() {
        this.syncTaskStore();
        [TASK_VIEW_TYPE, TIME_BLOCK_VIEW_TYPE].forEach((viewType) => {
            this.app.workspace.getLeavesOfType(viewType).forEach(leaf => {
                if (leaf.view instanceof TaskView) {
                    // 同步 / 完成等原地刷新不应把列表视角拉回顶部
                    leaf.view.renderTaskList();
                    // 固定外壳不会重建头部按钮，手动同步结束 / 阶段变化后需要主动同步旋转与禁用状态
                    leaf.view.updateSyncButtonState();
                }
            });
        });

        // Also refresh recent tasks view if open (it's a modal, handled internally or via re-render)
    }

    /**
     * 同步阶段推进时只刷新头部同步按钮。
     * 不要在这里重建列表：每个阶段全量重建会让悬停行的 background-color 过渡反复淡入（hover 闪烁）。
     */
    refreshSyncState() {
        this.app.workspace.getLeavesOfType(TASK_VIEW_TYPE).forEach(leaf => {
            if (leaf.view instanceof TaskView) leaf.view.updateSyncButtonState();
        });
    }

    updateOptionalEntryVisibility() {
        if (this.timelineRibbonIconEl) {
            this.timelineRibbonIconEl.style.display = (!Platform.isMobile && this.settings.showTimelineEntry !== false) ? "" : "none";
        }
    }

    showTimelineView() {
        if (this.isPluginActivated) {
            try {
                if (typeof navigator !== "undefined" && navigator && navigator.onLine === false) {
                    new Notice(this.t("notice.timelineOffline"));
                    return;
                }
            } catch (e) { }
            new TimelineViewModal(this.app, this).open();
        } else {
            this.checkPluginStatusAndNotify();
        }
    }

    showQuadrantView() {
        if (this.isPluginActivated) {
            try {
                if (typeof navigator !== "undefined" && navigator && navigator.onLine === false) {
                    new Notice(this.t("notice.quadrantOffline"));
                    return;
                }
            } catch (e) { }
            new QuadrantViewModal(this.app, this).open();
        } else {
            this.checkPluginStatusAndNotify();
        }
    }

    /**
     * 打开番茄钟独立窗口。计时状态挂在任务视图上（关闭窗口不会停表），
     * 所以这里先确保任务视图存在，再交给它开窗。
     */
    async showPomodoroView() {
        let view = this.getTaskViewSafely();
        if (!view) {
            await this.openTaskViewWithCache();
            view = this.getTaskViewSafely();
        }
        if (!view) return;
        await view.pomodoro.openPomodoroWindow();
    }

    async showAddTaskToProjectModal(projectName?: string, projectId?: string, target?: HTMLElement) {
        if (this.isPluginActivated) {
            await this.openTaskViewWithCache();
            const view = this.getTaskViewSafely();
            if (view) {
                view.showAddTaskModal(projectName || INBOX_PROJECT_NAME, projectId || "inbox", target || null);
                return;
            }
            const projects = this.getAvailableProjectConfigs().map(entry => ({ id: entry.id, name: entry.name }));
            new AddTaskModal(this.app, async (title, project, schedule) => {
                await this.addTask(title, project.name, project.id, true, null, schedule);
            }, {
                plugin: this,
                projects,
                defaultProjectId: projectId || "inbox",
                defaultDate: new Date(),
                triggerElement: target || null
            }).open();
        } else {
            this.checkPluginStatusAndNotify();
        }
    }

    // Task Management
    async addTask(title: string, projectName: string = INBOX_PROJECT_NAME, projectId: string = "inbox", shouldSync: boolean = true, dueDate: string | null = null, schedule?: TaskScheduleInput, priority: number = 0, tags: string[] = []): Promise<DidaTask> {
        const newTask: DidaTask = {
            id: Date.now().toString(),
            title: title,
            content: "",
            completed: false,
            status: 0,
            didaId: null,
            projectId: projectId,
            projectName: projectName,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            items: [],
            startDate: schedule?.startDate || undefined,
            dueDate: schedule?.dueDate || dueDate || undefined,
            kind: "TEXT",
            priority: priority || 0,
            tags: tags.length > 0 ? tags.slice() : undefined,
            timeZone: this.getUserTimeZone(),
            isFloating: false,
            isAllDay: schedule?.isAllDay ?? false,
            repeatFlag: schedule?.repeatFlag || undefined
        };

        this.settings.tasks = this.settings.tasks || [];
        this.settings.tasks.push(newTask);
        this.refreshTaskView();
        await this.saveSettings();

        if (shouldSync && this.settings.accessToken) {
            try {
                await this.createTaskInDidaList(newTask);
                this.refreshTaskView();
            } catch (e) {
                this.refreshTaskView();
            }
        }

        return newTask;
    }

    async updateTaskContent(index: number, content: string) {
        if (this.settings.tasks && !(index >= this.settings.tasks.length)) {
            const task = this.settings.tasks[index];
            task.content = content;
            task.updatedAt = new Date().toISOString();
            await this.saveSettings();
            if (task.didaId) {
                setTimeout(() => {
                    this.syncTaskToDidaListInBackground(task);
                }, 0);
            }
        }
    }

    async updateTaskContentInDidaList(task: DidaTask) {
        return this.syncManager.updateTaskInDidaList(task);
    }

    async toggleTask(index: number) {
        const task = this.settings.tasks[index];
        if (task) {
            const wasCompleted = task.status === 2;
            if (task.status === 2) {
                task.status = 0;
                task.completedTime = null;
                task.completed = false;
                this.removeCompletedTaskCache(task);
            } else {
                task.status = 2;
                ensureTaskCompletedTime(task);
                task.completed = true;
                this.upsertCompletedTaskCache(task);

            }

            task.updatedAt = new Date().toISOString();

            if (task.status === 2) {
                const parentKeys = new Set([task.id, task.didaId].filter(Boolean));
                for (const sub of this.settings.tasks.filter(t => !!t.parentId && parentKeys.has(t.parentId))) {
                    if (sub.status !== 2) {
                        sub.status = 2;
                        ensureTaskCompletedTime(sub);
                        sub.completed = true;
                        sub.updatedAt = new Date().toISOString();
                        this.upsertCompletedTaskCache(sub);
                        if (this.settings.accessToken && sub.didaId) {
                            setTimeout(() => {
                                this.toggleTaskInDidaList(sub).catch(() => { });
                            }, 0);
                        }
                    }
                }
            }

            // Broadcast the local completion so other plugins (e.g. the Done
            // list mover) can mirror it. Sub-tasks are included in the payload,
            // so they are not broadcast individually.
            if (wasCompleted) {
                this.emitTaskUncompletedEvent(task);
            } else if (task.status === 2) {
                this.emitTaskCompletedEvent(task, {
                    origin: "local",
                    completedTime: task.completedTime || null,
                    completionTimeKnown: true
                });
                playTaskCompletionSound(this.app, this.settings);
            }

            this.refreshTaskView();
            await this.saveSettings();
            const completedRepeatTask = task.status === 2 && RRuleParser.hasRepeatRule(task);
            if (this.settings.accessToken && task.didaId) {
                setTimeout(async () => {
                    try {
                        await this.toggleTaskInDidaList(task);
                        if (completedRepeatTask) {
                            await this.syncManager.syncFromDidaList();
                            setTimeout(() => {
                                this.syncManager.syncFromDidaList().catch(() => { });
                            }, 2000);
                        }
                    } catch (e) {
                        if (completedRepeatTask) {
                            new Notice(this.t("notice.repeatCompleteSyncFailed"));
                        }
                    }
                }, 0);
            } else if (completedRepeatTask) {
                new Notice(this.t("notice.repeatCompleteOffline"));
            }
            if (task.didaId) {
                setTimeout(() => {
                    const leaves = this.app.workspace.getLeavesOfType(TASK_VIEW_TYPE);
                    if (leaves.length > 0) {
                        const view = leaves[0].view as TaskView;
                        if (view && (view as any).updateNativeTaskStatus) {
                            (view as any).updateNativeTaskStatus(task, task.status === 2).catch(() => { });
                        }
                    }
                }, 500);
            }
        }
    }

    /**
     * Generic broadcaster for the DidaFocus integration contract.
     *
     * Every event is emitted on the workspace (so companion plugins subscribe
     * with `workspace.on`) and carries a `version` for forward compatibility.
     * Failing to broadcast must never break the triggering feature.
     */
    broadcastEvent(eventName: string, payload: unknown) {
        try {
            this.app.workspace.trigger(eventName, payload);
        } catch (e) {
            console.warn(`[DidaFocus] failed to emit ${eventName}`, e);
        }
    }

    /** Broadcasts a completed task so integration plugins can mirror it. */
    emitTaskCompletedEvent(task: DidaTask, options: { origin: "local" | "remote"; completedTime?: string | null; completionTimeKnown: boolean }) {
        const didaId = task.didaId || task.id;
        if (!didaId) return;
        const payload: DidaTaskCompletedEvent = {
            version: 1,
            origin: options.origin,
            didaId,
            completedTime: options.completedTime ? options.completedTime : undefined,
            completionTimeKnown: options.completionTimeKnown,
            task: buildCompletedTaskNode(task, this.settings.tasks)
        };
        this.broadcastEvent(DIDAFOCUS_TASK_COMPLETED_EVENT, payload);
    }

    /** Broadcasts an un-completed task so integration plugins can remove it. */
    emitTaskUncompletedEvent(task: DidaTask) {
        const didaId = task.didaId || task.id;
        if (!didaId) return;
        // 与远端完成对称：取消完成（本地恢复或远端取消）也要从「已完成」缓存移除。
        // 缓存维护失败绝不能挡住广播（广播是给 mover 等外部插件的契约）。
        try {
            this.removeCompletedTaskCache(task);
        } catch (e) {
            console.warn("[DidaFocus] failed to remove a completed cache entry", e);
        }
        const payload: DidaTaskUncompletedEvent = { version: 1, didaId };
        this.broadcastEvent(DIDAFOCUS_TASK_UNCOMPLETED_EVENT, payload);
    }

    /** Broadcasts the start of a focus session (resuming a pause is not a start). */
    emitPomodoroStartedEvent(minutes: number) {
        this.broadcastEvent(DIDAFOCUS_POMODORO_STARTED_EVENT, buildPomodoroStartedEvent(minutes));
    }

    /**
     * Notifies listeners about a task completed on the Dida side. Uses the
     * remote completion time when the API provided one; silently skips events
     * older than 24h, and flags events without a known time so the receiver
     * can ask the user.
     */
    notifyRemoteTaskCompleted(task: DidaTask, remoteCompletedTime: string | null) {
        if (this.isNoteSyncTaskLike(task) || (task.kind || "").toUpperCase() === "NOTE") return;
        // 排查「远端完成后要等很久才同步」：对比完成时间与本地检测时间。
        // completedTime 很新但检测很晚 = 滴答接口/云端才把数据放出来；completedTime 本身就晚 = 手机端上传延迟。
        console.info("[DidaFocus] remote completion detected", {
            didaId: task.didaId || task.id,
            completedTime: remoteCompletedTime,
            detectedAt: new Date().toISOString()
        });
        // 远端完成同样要写进本地「已完成」缓存：已完成视图只读这个缓存，
        // 而区间覆盖记录会让它不再重新拉取，不补就会缺这条任务（广播只管 mover）。
        // 写缓存失败绝不能挡住下面的广播：TaskSyncService 的调用点会吞异常，
        // 这里一旦抛出，mover 会静默收不到完成事件。
        try {
            this.upsertCompletedTaskCache(task);
        } catch (e) {
            console.warn("[DidaFocus] failed to cache a remote completion", e);
        }
        if (remoteCompletedTime) {
            const time = new Date(remoteCompletedTime).getTime();
            if (!Number.isFinite(time)) {
                console.warn("[DidaFocus] remote completion skipped: unparsable completedTime", remoteCompletedTime);
                return;
            }
            if (Date.now() - time > 24 * 60 * 60 * 1000) {
                console.debug("[DidaFocus] remote completion broadcast skipped (older than 24h)", task.didaId || task.id);
                return;
            }
            this.emitTaskCompletedEvent(task, {
                origin: "remote",
                completedTime: remoteCompletedTime,
                completionTimeKnown: true
            });
        } else {
            this.emitTaskCompletedEvent(task, {
                origin: "remote",
                completedTime: null,
                completionTimeKnown: false
            });
        }
    }

    /**
     * 官方 Open API 没有回收站接口，这里只保留与滴答关联（有 didaId）的任务，
     * 原生/纯本地任务仍然直接移除，不进入“已删除”视图。
     */
    archiveDeletedTask(task: DidaTask, source: "local" | "remote") {
        if (!task || !task.didaId) return;
        if (this.isTaskListItem && !this.isTaskListItem(task)) return;
        this.settings.deletedTasks = archiveDeletedTaskInto(
            Array.isArray(this.settings.deletedTasks) ? this.settings.deletedTasks : [],
            task,
            source
        );
    }

    async deleteTask(index: number, options: { archive?: boolean; deleteRemote?: boolean } = {}) {
        const task = this.settings.tasks[index];
        if (!task) return;
        const archive = options.archive !== false;
        const deleteRemote = options.deleteRemote !== false;
        if (archive) this.archiveDeletedTask(task, "local");
        this.settings.tasks.splice(index, 1);
        this.refreshTaskView();
        await this.saveSettings();

        if (deleteRemote && this.settings.accessToken && task.didaId) {
            this.deleteTaskInDidaList(task).catch(console.error);
        }
    }

    async restoreAbandonedTask(task: DidaTask) {
        const index = this.settings.tasks.findIndex(candidate =>
            candidate === task || (candidate.id === task.id && candidate.didaId === task.didaId)
        );
        if (index === -1) return null;
        const live = this.settings.tasks[index];
        live.status = 0;
        live.abandoned = false;
        live.completedTime = null;
        live.updatedAt = new Date().toISOString();
        this.refreshTaskView();
        await this.saveSettings();

        if (this.settings.accessToken && live.didaId) {
            try {
                await this.updateTaskInDidaList(live);
            } catch (e) {
                // updateTaskInDidaList 已把操作放入待同步队列，后续同步会重试。
            }
        }
        return live;
    }

    async restoreDeletedTask(task: DidaTask) {
        const list = Array.isArray(this.settings.deletedTasks) ? this.settings.deletedTasks : [];
        const index = list.findIndex(candidate =>
            candidate === task
            || (candidate.id === task.id && candidate.didaId === task.didaId && candidate.deletedAt === task.deletedAt)
        );
        if (index === -1) return null;
        const restored = { ...list[index] };
        list.splice(index, 1);

        restored.id = Date.now().toString() + Math.random().toString(36).substr(2, 9);
        restored.didaId = undefined;
        restored.status = 0;
        restored.abandoned = false;
        restored.completedTime = null;
        restored.remoteDeleted = false;
        restored.deletedAt = undefined;
        restored.deletedFrom = undefined;
        restored.parentId = null;
        restored.updatedAt = new Date().toISOString();
        this.settings.tasks.push(restored);
        this.refreshTaskView();
        await this.saveSettings();

        if (this.settings.accessToken) {
            try {
                await this.createTaskInDidaList(restored);
            } catch (e) {
                // 失败的操作已进入待同步队列。
            }
        }
        return restored;
    }

    async purgeDeletedTask(task: DidaTask) {
        const list = Array.isArray(this.settings.deletedTasks) ? this.settings.deletedTasks : [];
        const index = list.findIndex(candidate =>
            candidate === task
            || (candidate.id === task.id && candidate.didaId === task.didaId && candidate.deletedAt === task.deletedAt)
        );
        if (index === -1) return;
        const [removed] = list.splice(index, 1);
        this.refreshTaskView();
        await this.saveSettings();

        if (removed?.deletedFrom !== "remote" && this.settings.accessToken && removed?.didaId) {
            try {
                await this.deleteTaskInDidaList(removed);
            } catch (e) {
                // 云端可能已经删除，忽略即可。
            }
        }
    }

    async purgeAbandonedTask(task: DidaTask) {
        const index = this.settings.tasks.findIndex(candidate =>
            candidate === task || (candidate.id === task.id && candidate.didaId === task.didaId)
        );
        if (index === -1) return;
        await this.deleteTask(index, { archive: false, deleteRemote: true });
    }

    // Native Task Sync & Editor Integration
    initializeMarkdownTaskLink() {
        this.registerEvent(this.app.workspace.on("editor-change", (editor, info) => {
            this.handleEditorChange(editor, info);
        }));
        this.registerEvent((this.app.workspace as any).on("click", (evt: MouseEvent) => {
            this.handleTaskLinkClick(evt);
        }));
        this.registerEvent(this.app.workspace.on("file-open", () => {
            this.setupDidaLinkHandler();
        }));
        this.setupDidaLinkHandler();
        this.registerObsidianProtocolHandler("dida-task", (params) => {
            let didaId: string | null = null;
            if (params.didaId) didaId = params.didaId;
            else if ((params as any).action) didaId = (params as any).action.split("/")[1];
            else if (typeof params === "string") didaId = (params as any).split("/").pop();
            if (didaId) this.openTaskDetails(didaId);
        });
        this.registerObsidianProtocolHandler("dida-oauth", (params) => {
            const code = typeof params.code === "string" ? params.code : "";
            const error = typeof params.error === "string" ? params.error : "";
            if (error) {
                this.apiClient.handleOAuthError(error);
            } else if (code) {
                this.apiClient.handleOAuthCallback(code);
            } else {
                new Notice(this.t("error.oauthCallbackNoCode"));
            }
        });
    }

    handleEditorChange(editor: Editor, info: any) {
        try {
            if (editor && editor.getCursor && editor.getLine && !this._isUpdatingNativeTaskStatus) {
                const cursor = editor.getCursor();
                const line = editor.getLine(cursor.line);
                const prefix = line.substring(0, cursor.ch);
                if (prefix.endsWith("@@")) {
                    setTimeout(() => {
                        this.showTaskSuggestions(editor, cursor);
                    }, 10);
                }
                if (this.settings.enableNativeTaskSync) {
                    const parsedCalloutLine = parseTaskLine(line);
                    if (parsedCalloutLine && parsedCalloutLine.quotePrefix && parsedCalloutLine.didaId) {
                        const didaId = parsedCalloutLine.didaId;
                        const isCompleted = parsedCalloutLine.checkbox === "x";
                        const task = this.settings.tasks.find(t => t.didaId === didaId);
                        if (task) {
                            const status = isCompleted ? 2 : 0;
                            if (task.status !== status) {
                                if (this._taskStatusChangeTimeout) {
                                    clearTimeout(this._taskStatusChangeTimeout);
                                    this._taskStatusChangeTimeout = null;
                                }
                                this._taskStatusChangeTimeout = window.setTimeout(async () => {
                                    try {
                                        this._isUpdatingNativeTaskStatus = true;
                                        if (status === 2 && RRuleParser.hasRepeatRule(task)) {
                                            const idx = this.settings.tasks.findIndex(t => t.didaId === didaId);
                                            if (idx !== -1) await this.toggleTask(idx);
                                        } else {
                                            this.updateTaskStatusDirectly(task, status);
                                            this.refreshTaskView();
                                            await this.saveSettings();
                                            if (this.settings.accessToken) {
                                                setTimeout(async () => {
                                                    try {
                                                        await this.toggleTaskInDidaList(task);
                                                    } catch (e) { }
                                                }, 0);
                                            }
                                        }
                                    } catch (e) { }
                                    finally {
                                        this._isUpdatingNativeTaskStatus = false;
                                        this._taskStatusChangeTimeout = null;
                                    }
                                }, 300);
                            }
                        }
                    }
                    const completedMatch = line.match(/^(\s*)-\s\[x\]\s.*\[🔗Dida\]\(obsidian:\/\/dida-task\?didaId=([a-f0-9]+)\)/i);
                    const incompleteMatch = line.match(/^(\s*)-\s\[\s\]\s.*\[🔗Dida\]\(obsidian:\/\/dida-task\?didaId=([a-f0-9]+)\)/);
                    if (completedMatch || incompleteMatch) {
                        const didaId = (completedMatch || incompleteMatch)![2];
                        const isCompleted = !!completedMatch;
                        const task = this.settings.tasks.find(t => t.didaId === didaId);
                        if (task) {
                            const status = isCompleted ? 2 : 0;
                            if (task.status !== status) {
                                if (this._taskStatusChangeTimeout) {
                                    clearTimeout(this._taskStatusChangeTimeout);
                                    this._taskStatusChangeTimeout = null;
                                }
                                this._taskStatusChangeTimeout = window.setTimeout(async () => {
                                    try {
                                        this._isUpdatingNativeTaskStatus = true;
                                        if (status === 2 && RRuleParser.hasRepeatRule(task)) {
                                            const idx = this.settings.tasks.findIndex(t => t.didaId === didaId);
                                            if (idx !== -1) await this.toggleTask(idx);
                                        } else {
                                            this.updateTaskStatusDirectly(task, status);
                                            this.refreshTaskView();
                                            await this.saveSettings();
                                            if (this.settings.accessToken) {
                                                setTimeout(async () => {
                                                    try {
                                                        await this.toggleTaskInDidaList(task);
                                                    } catch (e) { }
                                                }, 0);
                                            }
                                        }
                                    } catch (e) { }
                                    finally {
                                        this._isUpdatingNativeTaskStatus = false;
                                        this._taskStatusChangeTimeout = null;
                                    }
                                }, 300);
                            }
                        }
                    }
                }
                if (this.dateChangeDebounceTimer) {
                    clearTimeout(this.dateChangeDebounceTimer);
                    this.dateChangeDebounceTimer = null;
                }
                const dateRegex = /^(\s*)-\s\[\s\]\s*(.+)📅\s*(\d{4}-\d{2}-\d{2})(.*)$/;
                const match = line.match(dateRegex);
                if (match) {
                    const title = parseTaskLine(line)?.title || match[2].trim();
                    const dateStr = match[3];
                    const linkMatch = line.match(/\[🔗Dida\]\(obsidian:\/\/dida-task\?didaId=([a-f0-9]+)\)/);
                    if (linkMatch) {
                        const didaId = linkMatch[1];
                        if (!this.isTaskActionInProgress) {
                            this.dateChangeDebounceTimer = window.setTimeout(() => {
                                this.handleDateChange(didaId, dateStr, title);
                                this.dateChangeDebounceTimer = null;
                            }, 500);
                        }
                    }
                }
            }
        } catch (e) { }
    }

    showTaskSuggestions(editor: Editor, cursor: EditorPosition, onSelect?: (task: DidaTask) => void) {
        try {
            const popup = new TaskSuggestionPopup(this.app, this, editor, cursor, (task) => {
                if (onSelect) {
                    onSelect(task);
                } else {
                    this.insertTaskLink(editor, cursor, task);
                }
            });
            const el = popup.element!;
            el.setCssStyles({
                position: "fixed",
                width: "400px",
                maxHeight: "300px",
                overflowY: "auto",
                backgroundColor: "var(--background-primary)",
                border: "1px solid var(--background-modifier-border)",
                borderRadius: "8px",
                boxShadow: "0 8px 32px rgba(0, 0, 0, 0.15)",
                padding: "16px"
            });

            const editorAny = editor as any;
            let editorDom: HTMLElement | null = editorAny.cm?.dom || null;
            if (!editorDom && typeof editorAny.getInputField === "function") editorDom = editorAny.getInputField();
            if (!editorDom) editorDom = editorAny.dom || null;
            if (!editorDom) {
                const activeView: any = (this.app.workspace as any).getActiveViewOfType("markdown");
                editorDom = activeView?.editor?.cm?.dom || activeView?.editor?.dom || null;
            }

            const normalizeCoords = (coords: any) => {
                if (!coords || typeof coords.left !== "number" || typeof coords.top !== "number") return null;
                const pageLike = coords.top > window.innerHeight + 80 && coords.top - (window.scrollY || 0) < window.innerHeight + 80;
                const offsetX = pageLike ? (window.scrollX || 0) : 0;
                const offsetY = pageLike ? (window.scrollY || 0) : 0;
                const left = coords.left - offsetX;
                const top = coords.top - offsetY;
                const right = typeof coords.right === "number" ? coords.right - offsetX : left;
                const bottom = typeof coords.bottom === "number" ? coords.bottom - offsetY : top + 22;
                return { left, top, right, bottom };
            };

            let anchor = null as ReturnType<typeof normalizeCoords> | DOMRect | null;
            try {
                if (typeof editorAny.coordsAtPos === "function") anchor = normalizeCoords(editorAny.coordsAtPos(cursor));
            } catch (e) { }
            if (!anchor && editorAny.cm?.coordsAtPos && typeof editorAny.posToOffset === "function") {
                try { anchor = normalizeCoords(editorAny.cm.coordsAtPos(editorAny.posToOffset(cursor))); } catch (e) { }
            }
            if (!anchor && editorAny.cm?.cursorCoords) {
                try { anchor = normalizeCoords(editorAny.cm.cursorCoords(cursor, "page")); } catch (e) { }
            }
            if (!anchor && typeof editorAny.cursorCoords === "function") {
                try { anchor = normalizeCoords(editorAny.cursorCoords(true, "page")); } catch (e) { }
            }
            if (!anchor && editorDom) anchor = editorDom.getBoundingClientRect();

            const popupRect = el.getBoundingClientRect();
            const margin = 10;
            let nextLeft = anchor ? anchor.left : margin;
            let nextTop = anchor ? anchor.bottom + 5 : 100;
            if (nextTop + popupRect.height > window.innerHeight - margin) {
                nextTop = (anchor ? anchor.top : 100) - popupRect.height - 5;
            }
            if (nextTop < margin) nextTop = margin;
            if (nextLeft + popupRect.width > window.innerWidth - margin) nextLeft = window.innerWidth - popupRect.width - margin;
            if (nextLeft < margin) nextLeft = margin;
            el.setCssStyles({
                left: `${Math.round(nextLeft)}px`,
                top: `${Math.round(nextTop)}px`
            });
        } catch (e) { }
    }

    insertTaskLink(editor: Editor, cursor: EditorPosition, task: DidaTask) {
        const line = editor.getLine(cursor.line);
        let before = line.substring(0, cursor.ch);

        // Check if triggered by @@
        if (before.endsWith("@@")) {
            before = before.substring(0, cursor.ch - 2);
        }

        const after = line.substring(cursor.ch);
        const linkText = `[@@${task.title || this.t("common.untitledTask")}](obsidian://dida-task?didaId=${task.didaId})`;
        editor.setLine(cursor.line, before + linkText + after);
        editor.setCursor({ line: cursor.line, ch: before.length + linkText.length });
    }

    linkTaskToLine(editor: Editor, cursor: EditorPosition, task: DidaTask) {
        const existingLine = editor.getLine(cursor.line);
        const existingParsed = parseTaskLine(existingLine);
        const fullTaskLine = formatTaskLineFromTask(task, existingParsed?.indent || "", existingParsed?.quotePrefix || "", this.t("common.untitledTask"));
        editor.setLine(cursor.line, fullTaskLine);
        editor.setCursor({ line: cursor.line, ch: fullTaskLine.length });
    }

    showTaskActionMenu(editor: Editor, cursor: EditorPosition) {
        try {
            if (!this.settings.enableNativeTaskSync) return;
            if (this.currentTaskActionMenu && this.currentTaskActionMenu.isOpen && this.currentTaskActionMenu.isSamePosition(editor, cursor)) {
                this.currentTaskActionMenu.close();
                return;
            }
            if (this.currentTaskActionMenu) {
                this.currentTaskActionMenu.close();
                this.currentTaskActionMenu = null;
            }
            const menu = new TaskActionMenu(this.app, this, editor, cursor, (action, data) => {
                this.handleTaskAction(editor, cursor, action, data);
            });
            this.currentTaskActionMenu = menu;
            menu.open();
        } catch (e) { }
    }

    async handleTaskAction(editor: Editor, cursor: EditorPosition, action: string, data: any) {
        try {
            this.isTaskActionInProgress = true;
            // 取消可能还在防抖中的手动编辑日期同步，避免它随后用旧日期覆盖这次动作写入的新日期。
            if (this.dateChangeDebounceTimer) {
                clearTimeout(this.dateChangeDebounceTimer);
                this.dateChangeDebounceTimer = null;
            }
            const line = editor.getLine(cursor.line);
            if (action === "date") {
                const startDate = data?.startDate instanceof Date ? this.formatDidaDateTime(data.startDate) : null;
                const dueDate = data?.dueDate instanceof Date ? this.formatDidaDateTime(data.dueDate) : null;
                const hasSchedule = !!(startDate || dueDate);
                await this.updateTaskLineMetadata(editor, cursor, line, {
                    startDate,
                    dueDate,
                    isAllDay: hasSchedule ? data?.isAllDay === true : false,
                    repeatFlag: hasSchedule ? (data?.repeatFlag ?? null) : null
                });
            } else if (action === "priority") {
                await this.updateTaskLineMetadata(editor, cursor, line, {
                    priority: data.priority
                });
            } else if (action === "repeat") {
                await this.updateTaskLineMetadata(editor, cursor, line, {
                    repeatFlag: data.repeatFlag
                });
            } else if (action === "unlink" || action === "unlinkDelete") {
                const parsed = parseTaskLine(line);
                if (parsed?.didaId) {
                    const didaId = parsed.didaId;
                    const newLine = formatTaskLine(line, { didaId: null, disconnected: false }, this.t("common.untitledTask"));
                    if (newLine !== line) editor.setLine(cursor.line, newLine);
                    if (action === "unlinkDelete") {
                        const index = this.settings.tasks.findIndex(t => t.didaId === didaId);
                        if (index !== -1) {
                            await this.deleteTask(index);
                        } else if (this.settings.accessToken) {
                            try {
                                await this.deleteTaskInDidaList({ didaId, projectId: parsed.projectName ? (this.findProjectByName(parsed.projectName)?.id || "inbox") : "inbox" } as DidaTask);
                            } catch (e: any) {
                                new Notice(e?.message || this.t("notice.syncFailedShort"));
                            }
                        }
                    }
                }
            } else if (action === "search") {
                this.showTaskSuggestions(editor, cursor, (task) => {
                    this.linkTaskToLine(editor, cursor, task);
                });
            } else if (action === "selectTask") {
                if (data && data.task) {
                    this.linkTaskToLine(editor, cursor, data.task);
                }
            }
            setTimeout(() => {
                this.isTaskActionInProgress = false;
            }, 500);
        } catch (e) {
            setTimeout(() => {
                this.isTaskActionInProgress = false;
            }, 100);
        }
    }

    async syncTaskToDidaList(editor: Editor, cursor: EditorPosition, line: string) {
        try {
            if (this.settings.accessToken) {
                const parsedLine = parseTaskLine(line);
                if (parsedLine) {
                    if (!parsedLine.title) {
                        new Notice(this.t("notice.taskContentEmpty"));
                        return;
                    }
                    if (parsedLine.didaId) {
                        new Notice(this.t("notice.taskAlreadySynced"), 3000);
                        return;
                    }
                    const activeFilePath = this.app.workspace.getActiveFile()?.path || "";
                    const parentTask = this.settings.enableIndentedSubtasks
                        ? this.nativeTaskSyncManager.findParentTask(editor.getValue(), activeFilePath, cursor.line)
                        : null;
                    if (parentTask && !parentTask.didaId) {
                        new Notice(this.t("error.parentNotSynced"));
                        return;
                    }
                    const parentId = parentTask?.didaId || null;
                    const cachedParent = parentId
                        ? this.settings.tasks.find(task => task.didaId === parentId || task.id === parentId) || null
                        : null;
                    let project = parsedLine.projectName
                        ? this.findProjectByName(parsedLine.projectName) || this.findProjectById(parsedLine.projectName)
                        : null;
                    if (parsedLine.projectName && !project) {
                        new Notice(this.t("error.projectNotFound", { name: parsedLine.projectName }));
                        return;
                    }
                    if (cachedParent?.projectId && project?.id && !this.areSameDidaProject(cachedParent.projectId, project.id)) {
                        new Notice(this.t("error.subtaskProjectMismatch"));
                        return;
                    }
                    if (project?.isLocalOnly || (project && !project.id)) {
                        const remote = await this.ensureRemoteProjectExists(project);
                        project = { ...project, id: remote.id, name: remote.name || project.name, isLocalOnly: false };
                    }
                    const projectId = project?.id || cachedParent?.projectId || undefined;
                    const projectName = project?.name || cachedParent?.projectName || INBOX_PROJECT_NAME;
                    const created = await this.createTaskDirectly(parsedLine.title, {
                        startDate: parsedLine.startDate as any,
                        dueDate: parsedLine.dueDate as any,
                        isAllDay: parsedLine.isAllDay,
                        priority: parsedLine.priority,
                        repeatFlag: parsedLine.repeatFlag as any,
                        projectId,
                        parentId
                    });
                    if (created && created.id) {
                        editor.setLine(cursor.line, formatTaskLine(line, { didaId: created.id, disconnected: false }, this.t("common.untitledTask")));
                        const task: DidaTask = {
                            id: Date.now().toString(),
                            title: parsedLine.title,
                            content: "",
                            completed: false,
                            status: 0,
                            didaId: created.id,
                            projectId: created.projectId || projectId || "inbox",
                            projectName,
                            createdAt: new Date().toISOString(),
                            updatedAt: new Date().toISOString(),
                            items: [],
                            dueDate: created.dueDate || parsedLine.dueDate as any,
                            etag: created.etag || "",
                            completedTime: null,
                            startDate: created.startDate || parsedLine.startDate as any,
                            isAllDay: created.isAllDay ?? parsedLine.isAllDay,
                            kind: created.kind || "TEXT",
                            projectViewMode: "list",
                            projectKind: "TASK",
                            reminders: [],
                            repeatFlag: created.repeatFlag || parsedLine.repeatFlag as any,
                            priority: created.priority ?? parsedLine.priority,
                            desc: "",
                            projectColor: "#F18181",
                            projectClosed: false,
                            projectPermission: "write",
                            parentId: created.parentId !== undefined ? created.parentId || null : parentId
                        };
                        this.settings.tasks.push(task);
                        await this.saveSettings();
                        new Notice(this.t("notice.taskSynced"), 3000);
                        this.refreshTaskView();
                    } else {
                        new Notice(this.t("notice.syncFailed"));
                    }
                    return;
                }
                const match = line.match(/^(\s*)-\s\[\s\]\s*(.+)$/);
                if (match) {
                    const indent = match[1];
                    let content = match[2].trim();
                    if (content) {
                        const linkRegex = /\[🔗Dida\]\(obsidian:\/\/dida-task\?didaId=([^)]+)\)/;
                        const linkMatch = content.match(linkRegex);
                        if (linkMatch) {
                            new Notice(this.t("notice.taskAlreadySyncedInfo"), 3000);
                        } else {
                            let title = content;
                            title = title.replace(/📅\s*\d{4}-\d{2}-\d{2}/g, "").trim();
                            title = title.replace(/\[🔗[^\]]*\]\([^)]*\)/g, "").trim();
                            title = title.replace(/\[[^\]]*\]\([^)]*\)/g, "").trim();
                            title = title.replace(/\s+/g, " ").trim();
                            if (title) {
                                const created = await this.createTaskDirectly(title);
                                if (created && created.id) {
                                    const newLine = indent + `- [ ] ${content} [🔗Dida](${`obsidian://dida-task?didaId=${created.id}`}) `;
                                    editor.setLine(cursor.line, newLine);
                                    const task: DidaTask = {
                                        id: Date.now().toString(),
                                        title: title,
                                        content: "",
                                        completed: false,
                                        status: 0,
                                        didaId: created.id,
                                        projectId: created.projectId || "inbox",
                                        projectName: INBOX_PROJECT_NAME,
                                        createdAt: new Date().toISOString(),
                                        updatedAt: new Date().toISOString(),
                                        items: [],
                                        dueDate: null as any,
                                        etag: created.etag || "",
                                        completedTime: null,
                                        startDate: null as any,
                                        isAllDay: false,
                                        kind: "TEXT",
                                        projectViewMode: "list",
                                        projectKind: "TASK",
                                        reminders: [],
                                        repeatFlag: null as any,
                                        desc: "",
                                        projectColor: "#F18181",
                                        projectClosed: false,
                                        projectPermission: "write",
                                        parentId: null
                                    };
                                    this.settings.tasks.push(task);
                                    await this.saveSettings();
                                    new Notice(this.t("notice.taskSyncedCheck"), 3000);
                                    this.refreshTaskView();
                                } else {
                                    new Notice("❌ " + this.t("notice.syncFailed"));
                                }
                            }
                        }
                    } else {
                        new Notice(this.t("notice.taskContentEmptyCross"));
                    }
                } else {
                    new Notice(this.t("notice.taskFormatUnrecognizedCross"));
                }
            } else {
                new Notice(this.t("notice.oauthRequiredCross"));
            }
        } catch (e: any) {
            let msg = this.t("notice.syncFailedShort");
            if (e.message?.includes("401")) msg = this.t("error.unauthorized");
            else if (e.message?.includes("403")) msg = this.t("error.forbidden");
            else if (e.message?.includes("404")) msg = this.t("error.notFound");
            else if (e.message) msg = this.t("notice.syncFailedDetail", { message: e.message });
            new Notice("❌ " + msg, 5000);
        }
    }

    async createTaskDirectly(title: string, metadata: Partial<DidaTask> = {}) {
        const data: any = {
            title: title,
            content: "",
            desc: ""
        };
        if (metadata.startDate !== undefined) data.startDate = metadata.startDate;
        if (metadata.dueDate !== undefined) data.dueDate = metadata.dueDate;
        if (metadata.isAllDay !== undefined) data.isAllDay = metadata.isAllDay;
        if (metadata.priority !== undefined) data.priority = metadata.priority;
        if (typeof metadata.repeatFlag === "string") data.repeatFlag = metadata.repeatFlag;
        if (metadata.projectId && metadata.projectId !== "inbox") data.projectId = metadata.projectId;
        if (metadata.parentId) data.parentId = metadata.parentId;
        try {
            const res = await this.apiClient.makeAuthenticatedRequest(this.apiClient.buildApiUrl("/task"), {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(data)
            } as any);
            if (res.ok) return await res.json();
            const errText = await res.text();
            throw new Error(this.t("error.apiCallFailed", { status: res.status, detail: errText }));
        } catch (e) {
            throw e;
        }
    }

    async addDateToTask(editor: Editor, cursor: EditorPosition, line: string, date: string) {
        try {
            const parsedLine = parseTaskLine(line);
            if (parsedLine) {
                await this.updateTaskLineMetadata(editor, cursor, line, {
                    dueDate: makeLocalDateTime(date, 0, 0),
                    isAllDay: true
                });
                return;
            }
            const match = line.match(/^(\s*)-\s\[\s\]\s*(.+)$/);
            if (match) {
                const indent = match[1];
                const content = match[2].trim();
                const dateRegex = /📅\s*\d{4}-\d{2}-\d{2}/;
                const hasDate = dateRegex.test(content);
                const linkRegex = /\[🔗Dida\]\(obsidian:\/\/dida-task\?didaId=([^)]+)\)/;
                const linkMatch = content.match(linkRegex);
                if (linkMatch) {
                    const newLine = hasDate ? indent + "- [ ] " + content.replace(dateRegex, `📅 ${date} `) : indent + `- [ ] ${content} 📅 ${date} `;
                    editor.setLine(cursor.line, newLine);
                    const didaId = linkMatch[1];
                    const task = this.settings.tasks.find(t => t.didaId === didaId);
                    if (task) {
                        const baseDate = date.includes("T") ? date : (() => {
                            const now = new Date();
                            const parts = date.split("-");
                            const y = parseInt(parts[0]);
                            const m = parseInt(parts[1]) - 1;
                            const d = parseInt(parts[2]);
                            return new Date(y, m, d, now.getHours(), now.getMinutes(), now.getSeconds()).toISOString();
                        })();
                        if (task.startDate && task.dueDate && task.startDate !== task.dueDate) {
                            const parts = date.split("-");
                            const y = parseInt(parts[0]);
                            const m = parseInt(parts[1]) - 1;
                            const d = parseInt(parts[2]);
                            const adjust = (t: string) => {
                                try {
                                    const dt = new Date(t);
                                    if (isNaN(dt.getTime())) return baseDate;
                                    return new Date(y, m, d, dt.getHours(), dt.getMinutes(), dt.getSeconds()).toISOString();
                                } catch (e) {
                                    return baseDate;
                                }
                            };
                            task.startDate = adjust(task.startDate);
                            task.dueDate = adjust(task.dueDate);
                        } else {
                            task.dueDate = baseDate;
                            task.startDate = baseDate;
                            task.isAllDay = true;
                        }
                        task.updatedAt = new Date().toISOString();
                        this.refreshTaskView();
                        await this.saveSettings();
                        await this.updateTaskInDidaList(task);
                    }
                } else {
                    new Notice(this.t("notice.syncBeforeDueDate"));
                }
            } else {
                new Notice(this.t("notice.taskFormatUnrecognized"));
            }
        } catch (e: any) {
            let msg = this.t("notice.addDateFailed");
            if (e.message?.includes("401")) msg = this.t("error.unauthorized");
            else if (e.message?.includes("403")) msg = this.t("error.forbiddenConnection");
            else if (e.message?.includes("404")) msg = this.t("error.notFound");
            else if (e.message) msg = this.t("notice.addDateFailedDetail", { message: e.message });
            new Notice("❌ " + msg);
        }
    }

    async updateTaskLineMetadata(editor: Editor, cursor: EditorPosition, line: string, metadata: TaskLineMetadata) {
        const parsed = parseTaskLine(line);
        if (!parsed) {
            new Notice(this.t("notice.taskFormatUnrecognized"));
            return;
        }
        const newLine = formatTaskLine(line, metadata, this.t("common.untitledTask"));
        editor.setLine(cursor.line, newLine);
        const next = parseTaskLine(newLine);
        if (!next) return;
        if (!next.didaId) {
            if (metadata.startDate || metadata.dueDate) {
                await this.syncTaskToDidaList(editor, cursor, newLine);
            }
            return;
        }

        const task = this.settings.tasks.find(t => t.didaId === next.didaId);
        if (!task) return;
        applyParsedLineToTask(task, next);
        task.updatedAt = new Date().toISOString();
        this.refreshTaskView();
        await this.saveSettings();
        if (this.settings.accessToken) {
            await this.updateTaskInDidaList(task);
        }
    }

    async handleDateChange(didaId: string, newDate: string, newTitle?: string) {
        try {
            const task = this.settings.tasks.find(t => t.didaId === didaId);
            if (task) {
                let baseDate = newDate.includes("T") ? newDate : (() => {
                    const now = new Date();
                    const parts = newDate.split("-");
                    const y = parseInt(parts[0]);
                    const m = parseInt(parts[1]) - 1;
                    const d = parseInt(parts[2]);
                    return new Date(y, m, d, now.getHours(), now.getMinutes(), now.getSeconds()).toISOString();
                })();
                if (task.startDate && task.dueDate && task.startDate !== task.dueDate) {
                    const parts = newDate.split("-");
                    const y = parseInt(parts[0]);
                    const m = parseInt(parts[1]) - 1;
                    const d = parseInt(parts[2]);
                    const adjust = (t: string) => {
                        try {
                            const dt = new Date(t);
                            if (isNaN(dt.getTime())) return baseDate;
                            return new Date(y, m, d, dt.getHours(), dt.getMinutes(), dt.getSeconds()).toISOString();
                        } catch (e) {
                            return baseDate;
                        }
                    };
                    const start = adjust(task.startDate);
                    const due = adjust(task.dueDate);
                    if (task.startDate === start && task.dueDate === due) return;
                    task.startDate = start;
                    task.dueDate = due;
                } else {
                    if (task.dueDate === baseDate && task.startDate === baseDate) return;
                    task.dueDate = baseDate;
                    task.startDate = baseDate;
                    task.isAllDay = true;
                }
                if (newTitle) {
                    let cleanTitle = newTitle;
                    // 去除 [🔗Dida](obsidian://...) 链接
                    cleanTitle = cleanTitle.replace(/\s*\[🔗Dida\]\(obsidian:\/\/dida-task\?didaId=[a-zA-Z0-9]+\)\s*/g, "").trim();
                    // 去除 📅 日期后缀（防万一）
                    cleanTitle = cleanTitle.replace(/\s*📅\s*\d{4}-\d{2}-\d{2}\s*/g, "").trim();
                    cleanTitle = cleanTitle.replace(/\s*\[[0-9]{1,2}:[0-9]{2}\s*-\s*[0-9]{1,2}:[0-9]{2}\]\s*/g, "").trim();
                    cleanTitle = cleanTitle.replace(/\s*🔁\s*every.*?(?=\s+(?:📅|🔴|🟡|🔵|⚪|🚩|\^)|$)/g, "").trim();
                    cleanTitle = cleanTitle.replace(/🔴|🟡|🔵|⚪/g, "").trim();
                    cleanTitle = cleanTitle.replace(/\s+\^(?:\[[^\]]+\]|[^\s]+)/g, "").replace(/\s+/g, " ").trim();
                    task.title = cleanTitle;
                }
                task.updatedAt = new Date().toISOString();
                this.refreshTaskView();
                await this.saveSettings();
                await this.updateTaskInDidaList(task);
            }
        } catch (e: any) {
            let msg = this.t("notice.syncDateChangeFailed");
            if (e.message?.includes("401")) msg = this.t("error.unauthorized");
            else if (e.message?.includes("403")) msg = this.t("error.forbiddenConnection");
            else if (e.message?.includes("404")) msg = this.t("error.notFound");
            else if (e.message) msg = this.t("notice.syncDateChangeFailedDetail", { message: e.message });
            new Notice("❌ " + msg);
        }
    }

    async handleTitleChange(didaId: string, newTitle: string) {
        try {
            const task = this.settings.tasks.find(t => t.didaId === didaId);
            if (task && task.title !== newTitle) {
                task.title = newTitle;
                task.updatedAt = new Date().toISOString();
                this.refreshTaskView();
                await this.saveSettings();
                await this.updateTaskInDidaList(task);
                new Notice(this.t("notice.titleSyncedCheck"));
            }
        } catch (e: any) {
            let msg = this.t("notice.titleSyncFailed");
            if (e.message?.includes("401")) msg = this.t("error.unauthorized");
            else if (e.message?.includes("403")) msg = this.t("error.forbiddenConnection");
            else if (e.message?.includes("404")) msg = this.t("error.notFound");
            else if (e.message) msg = this.t("notice.titleSyncFailedDetail", { message: e.message });
            new Notice("❌ " + msg);
        }
    }

    handleTaskLinkClick(evt: MouseEvent) {
        const target = evt.target as HTMLElement;
        if (target.tagName === "A" && (target as HTMLAnchorElement).href && (target as HTMLAnchorElement).href.includes("obsidian://dida-task/")) {
            const didaId = (target as HTMLAnchorElement).href.split("obsidian://dida-task/")[1];
            this.openTaskDetails(didaId);
            evt.preventDefault();
            evt.stopPropagation();
        } else {
            let el: HTMLElement | null = target;
            while (el && el !== document.body) {
                const match = (el.textContent || el.innerText || "").match(/@@([a-zA-Z0-9]+)/);
                if (match) {
                    const didaId = match[1];
                    this.openTaskDetails(didaId);
                    evt.preventDefault();
                    evt.stopPropagation();
                    return;
                }
                el = el.parentElement;
            }
        }
    }

    // File Operations
    private extractDidaIdsFromMarkdown(content: string): Set<string> {
        const ids = new Set<string>();
        const regex = /\[[^\]]*\]\(obsidian:\/\/dida-task\?didaId=([A-Za-z0-9]+)\)/g;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(content))) {
            if (match[1]) ids.add(match[1]);
        }
        return ids;
    }

    private replaceDidaLinkIndexForPath(path: string, nextIds: Set<string>): boolean {
        const prev = this.didaLinkPathToIds.get(path);
        if (!prev && nextIds.size === 0) return false;
        let changed = false;
        if (prev) {
            for (const id of prev) {
                if (nextIds.has(id)) continue;
                const paths = this.didaLinkIdToPaths.get(id);
                if (paths) {
                    paths.delete(path);
                    if (paths.size === 0) this.didaLinkIdToPaths.delete(id);
                }
                changed = true;
            }
        }
        for (const id of nextIds) {
            if (prev && prev.has(id)) continue;
            let paths = this.didaLinkIdToPaths.get(id);
            if (!paths) {
                paths = new Set<string>();
                this.didaLinkIdToPaths.set(id, paths);
            }
            paths.add(path);
            changed = true;
        }
        if (nextIds.size > 0) this.didaLinkPathToIds.set(path, new Set(nextIds));
        else this.didaLinkPathToIds.delete(path);
        return changed;
    }

    private ensureDidaLinkIndex(): Promise<void> {
        if (this.didaLinkIndexReady) return Promise.resolve();
        if (this.didaLinkIndexPromise) return this.didaLinkIndexPromise;
        const build = (async () => {
            const idToPaths = new Map<string, Set<string>>();
            const pathToIds = new Map<string, Set<string>>();
            const files = this.app.vault.getMarkdownFiles();
            await Promise.all(files.map(async (file) => {
                try {
                    const content = await this.app.vault.cachedRead(file);
                    const ids = this.extractDidaIdsFromMarkdown(content);
                    if (ids.size === 0) return;
                    pathToIds.set(file.path, ids);
                    for (const id of ids) {
                        let paths = idToPaths.get(id);
                        if (!paths) {
                            paths = new Set<string>();
                            idToPaths.set(id, paths);
                        }
                        paths.add(file.path);
                    }
                } catch (e) { }
            }));
            this.didaLinkIdToPaths = idToPaths;
            this.didaLinkPathToIds = pathToIds;
            this.didaLinkIndexReady = true;
        })();
        this.didaLinkIndexPromise = build.finally(() => {
            this.didaLinkIndexPromise = null;
        });
        return this.didaLinkIndexPromise;
    }

    private ensureDidaLinkIndexWithRefresh(): void {
        if (this.didaLinkIndexReady) return;
        void this.ensureDidaLinkIndex()
            .then(() => this.refreshTaskView())
            .catch(() => { });
    }

    hasLinkedMarkdownFile(didaId?: string | null): boolean {
        if (!didaId) return false;
        if (!this.didaLinkIndexReady) {
            this.ensureDidaLinkIndexWithRefresh();
            return false;
        }
        return this.didaLinkIdToPaths.has(didaId);
    }

    private scheduleDidaLinkIndexUpdate(file: TAbstractFile): void {
        if (!this.didaLinkIndexReady) return;
        if (!(file instanceof TFile) || file.extension !== "md") return;
        const path = file.path;
        const existing = this.didaLinkIndexUpdateTimers.get(path);
        if (existing) window.clearTimeout(existing);
        const timer = window.setTimeout(() => {
            this.didaLinkIndexUpdateTimers.delete(path);
            void this.updateDidaLinkIndexForFile(file);
        }, 200);
        this.didaLinkIndexUpdateTimers.set(path, timer);
    }

    private async updateDidaLinkIndexForFile(file: TFile): Promise<void> {
        if (!this.didaLinkIndexReady) return;
        let content = "";
        try {
            content = await this.app.vault.cachedRead(file);
        } catch (e) {
            content = "";
        }
        if (!this.didaLinkIndexReady) return;
        const ids = this.extractDidaIdsFromMarkdown(content);
        if (this.replaceDidaLinkIndexForPath(file.path, ids)) {
            this.refreshTaskView();
        }
    }

    private removeDidaLinkIndexFile(file: TAbstractFile): void {
        if (!this.didaLinkIndexReady) return;
        if (!(file instanceof TFile) || file.extension !== "md") return;
        const timer = this.didaLinkIndexUpdateTimers.get(file.path);
        if (timer) {
            window.clearTimeout(timer);
            this.didaLinkIndexUpdateTimers.delete(file.path);
        }
        if (this.replaceDidaLinkIndexForPath(file.path, new Set())) {
            this.refreshTaskView();
        }
    }

    private renameDidaLinkIndexFile(file: TAbstractFile, oldPath: string): void {
        if (!this.didaLinkIndexReady) return;
        const timer = this.didaLinkIndexUpdateTimers.get(oldPath);
        if (timer) {
            window.clearTimeout(timer);
            this.didaLinkIndexUpdateTimers.delete(oldPath);
        }
        if (this.replaceDidaLinkIndexForPath(oldPath, new Set())) {
            this.refreshTaskView();
        }
        this.scheduleDidaLinkIndexUpdate(file);
    }

    private initializeDidaLinkIndex(): void {
        this.registerEvent(this.app.vault.on("modify", (file) => this.scheduleDidaLinkIndexUpdate(file)));
        this.registerEvent(this.app.vault.on("create", (file) => this.scheduleDidaLinkIndexUpdate(file)));
        this.registerEvent(this.app.vault.on("delete", (file) => this.removeDidaLinkIndexFile(file)));
        this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.renameDidaLinkIndexFile(file, oldPath)));
        this.ensureDidaLinkIndexWithRefresh();
    }

    /**
     * 按 didaId 找回绑定它的 markdown 文件。
     * 必须走常驻的 didaLink 索引：旧实现每次调用都会 `getMarkdownFiles()` + `vault.read()`
     * 全库扫描一遍，手机上打开任务详情会卡半秒。索引在启动时构建，并随
     * create/modify/delete/rename 增量更新；这里只等待索引就绪后查表。
     */
    async findFilesWithDidaId(didaId: string): Promise<TFile[]> {
        if (!didaId) return [];
        await this.ensureDidaLinkIndex();
        const paths = this.didaLinkIdToPaths.get(didaId);
        if (!paths || paths.size === 0) return [];
        const files: TFile[] = [];
        for (const path of paths) {
            const file = this.app.vault.getAbstractFileByPath(path);
            if (file instanceof TFile && file.extension === "md") files.push(file);
        }
        return files;
    }

    async jumpToDidaIdInFile(didaId: string, button: HTMLElement | null = null) {
        const files = await this.findFilesWithDidaId(didaId);
        if (files.length === 0) return;
        if (files.length === 1) {
            await this.openFileAndLocateDidaId(files[0], didaId);
        } else {
            if (button) this.showFileSelectionDropdown(files, didaId, button);
            else this.showFileSelectionModal(files, didaId);
        }
    }

    async openFileAndLocateDidaId(file: TFile, didaId: string) {
        try {
            let targetLeaf: any = null;
            for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
                const view = leaf.view as any;
                if (view && view.file && view.file.path === file.path) {
                    targetLeaf = leaf;
                    break;
                }
            }
            if (targetLeaf) this.app.workspace.setActiveLeaf(targetLeaf);
            else targetLeaf = await this.app.workspace.openLinkText(file.path, "", true);
            setTimeout(async () => {
                const view = targetLeaf.view;
                if (view && view.editor) {
                    const content = view.editor.getValue();
                    const lines = content.split("\n");
                    let foundLine = -1;
                    let indent = 0;
                    for (let i = 0; i < lines.length; i++) {
                        const line = lines[i];
                        const match = line.match(/^(\s*)-\s*\[([ x])\]\s*(.+)/);
                        if (match) {
                            const escaped = didaId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                            if (new RegExp(`\\[[^\\]]*\\]\\(obsidian://dida-task\\?didaId=${escaped}\\)`).test(line)) {
                                foundLine = i;
                                indent = match[1].length;
                                break;
                            }
                        }
                    }
                    if (foundLine !== -1) {
                        const cursor = { line: foundLine, ch: indent };
                        view.editor.setCursor(cursor);
                        view.editor.scrollIntoView(cursor, true);
                        const len = lines[foundLine].length;
                        if (view.editor.addHighlights) {
                            view.editor.addHighlights([{ line: foundLine, from: 0, to: len }]);
                            setTimeout(() => {
                                if (view.editor.removeHighlights) view.editor.removeHighlights();
                            }, 3000);
                        }
                    } else {
                        const escaped = didaId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                        const match = new RegExp(`\\[[^\\]]*\\]\\(obsidian://dida-task\\?didaId=${escaped}\\)`, "g").exec(content);
                        if (match) {
                            const pos = match.index;
                            const before = content.substring(0, pos).split("\n");
                            const line = before.length - 1;
                            const ch = before[before.length - 1].length;
                            view.editor.setCursor({ line, ch });
                            view.editor.scrollIntoView({ line, ch }, true);
                        }
                    }
                }
            }, 100);
        } catch (e) { }
    }

    showFileSelectionDropdown(files: TFile[], didaId: string, button: HTMLElement) {
        const dropdown = document.createElement("div");
        dropdown.className = "dida-file-dropdown";
        let layer: ReturnType<typeof layerManager.open> | null = null;
        const closeDropdown = () => {
            if (layer) {
                layer.dispose();
                layer = null;
            }
            dropdown.remove();
        };
        const list = dropdown.createDiv("dida-file-list");
        files.forEach(file => {
            const item = list.createDiv("dida-file-item");
            item.createEl("span", { text: file.basename, cls: "dida-file-name" });
            item.createEl("span", { text: file.path, cls: "dida-file-path" });
            item.onclick = async () => {
                closeDropdown();
                await this.openFileAndLocateDidaId(file, didaId);
            };
        });
        const rect = button.getBoundingClientRect();
        dropdown.setCssStyles({
            position: "absolute",
            top: `${rect.bottom + 5}px`,
            left: `${rect.left}px`
        });
        document.body.appendChild(dropdown);
        layer = layerManager.open({
            kind: "menu",
            name: "file-selection-dropdown",
            zIndex: LAYER_Z.menu,
            elements: () => [dropdown],
            anchors: () => [button],
            outsidePointer: "dismiss",
            escape: "dismiss",
            onDismiss: closeDropdown
        });
    }

    showFileSelectionModal(files: TFile[], didaId: string) {
        const modal = new Modal(this.app);
        modal.titleEl.setText(this.t("notice.chooseLinkFiles"));
        const container = modal.contentEl.createDiv();
        container.createEl("p", { text: this.t("notice.foundLinkFiles", { count: files.length }) });
        const list = container.createDiv("file-selection-list");
        files.forEach(file => {
            const item = list.createDiv("file-item");
            item.createEl("span", { text: file.basename, cls: "file-name" });
            item.createEl("span", { text: file.path, cls: "file-path" });
            item.onclick = async () => {
                modal.close();
                await this.openFileAndLocateDidaId(file, didaId);
            };
        });
        modal.open();
    }

    async deleteDidaIdFromMarkdown(didaId: string) {
        try {
            this._isUpdatingNativeTaskStatus = true;
            const files = await this.findFilesWithDidaId(didaId);
            if (files.length > 0) {
                for (const file of files) {
                    try {
                        const content = await this.app.vault.read(file);
                        const lines = content.split("\n");
                        const escaped = didaId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                        const regex = new RegExp(`\\[🔗Dida\\]\\(obsidian://dida-task\\?didaId=${escaped}\\)`);
                        const newContent = lines.filter(line => !regex.test(line)).join("\n");
                        if (newContent !== content) await this.app.vault.modify(file, newContent);
                    } catch (e) { }
                }
            }
        } catch (e) { }
        finally {
            this._isUpdatingNativeTaskStatus = false;
        }
    }

    openTaskDetails(didaId: string) {
        const task = this.settings.tasks.find(t => t.didaId === didaId);
        if (task) {
            this.openTaskViewWithCache().then(() => {
                this.showTaskDetailsInView(task);
            }).catch(() => {
                this.showTaskDetailsInView(task);
            });
        } else {
            new Notice(this.t("notice.taskAlreadyCompleted"));
        }
    }

    showTaskDetailsInView(task: DidaTask, retried = false) {
        const el = document.querySelector(`[data-task-id="${task.id}"]`) as HTMLElement | null;
        if (!el) {
            if (retried) return;
            this.refreshTaskView();
            requestAnimationFrame(() => this.showTaskDetailsInView(task, true));
            return;
        }
        if (el.classList.contains("dida-timeline-task-item")) {
            const modal = this.getTimelineModalSafely();
            if (modal && modal.toggleTimelineTaskDetails) {
                modal.toggleTimelineTaskDetails(el, task);
            } else {
                (el.querySelector(".dida-timeline-task-title, .dida-task-title-clickable") as HTMLElement | null)?.click();
            }
            this.scrollToTaskItem(el);
            return;
        }
        const view = this.getTaskViewSafely();
        if (view && view.toggleTaskDetails) view.toggleTaskDetails(el, task);
        this.scrollToTaskItem(el);
    }

    getTaskViewSafely(): TaskView | null {
        try {
            const leaves = this.app.workspace.getLeavesOfType(TASK_VIEW_TYPE);
            if (leaves.length > 0) {
                const view = leaves[0].view as TaskView;
                if (view && typeof (view as any).toggleTaskDetails === "function") return view;
            }
            const cachedLeafAvailable = this._cachedTaskLeaf && this.app.workspace.getLeavesOfType(TASK_VIEW_TYPE).includes(this._cachedTaskLeaf);
            if (cachedLeafAvailable && this._cachedTaskLeaf) {
                const view = this._cachedTaskLeaf.view as TaskView;
                if (view && typeof (view as any).toggleTaskDetails === "function") return view;
            }
            return null;
        } catch (e) {
            return null;
        }
    }

    getTimelineModalSafely(): any | null {
        try {
            for (const modalEl of document.querySelectorAll(".modal")) {
                if (modalEl.querySelector(".dida-timeline-modal") || modalEl.querySelector(".dida-timeline-container")) {
                    const modal = (this.app.workspace as any).getActiveModal();
                    if (modal && typeof (modal as any).toggleTimelineTaskDetails === "function") return modal;
                }
            }
            return null;
        } catch (e) {
            return null;
        }
    }

    clearTaskViewCache() {
        this._cachedTaskLeaf = null;
    }

    scrollToTaskItem(el: HTMLElement) {
        if (el) {
            try {
                el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
                el.classList.add("dida-scroll-highlight");
                setTimeout(() => {
                    el.classList.remove("dida-scroll-highlight");
                }, 3000);
            } catch (e) { }
        }
    }

    setupDidaLinkHandler() {
        new MutationObserver(mutations => {
            mutations.forEach(mutation => {
                mutation.addedNodes.forEach(node => {
                    if (node.nodeType === Node.ELEMENT_NODE) {
                        (node as HTMLElement).querySelectorAll('a[href*="obsidian://dida-task/"]').forEach(link => {
                            link.addEventListener("click", evt => {
                                const didaId = (link as HTMLAnchorElement).href.split("obsidian://dida-task/")[1];
                                this.openTaskDetails(didaId);
                                evt.preventDefault();
                                evt.stopPropagation();
                            });
                        });
                    }
                });
            });
        }).observe(document.body, { childList: true, subtree: true });
    }

    async saveTaskDetails(index: number, title: string, content: string, contentField: string, startDate?: Date | string, dueDate?: boolean) {
        const task = this.settings.tasks[index];
        if (task) {
            const trimmed = title.trim();
            if (trimmed) {
                const titleChanged = task.title !== trimmed;
                const oldTitle = task.title;
                const oldDueDate = task.dueDate;
                let dateChanged = false;
                let due = startDate as any;
                if (startDate !== undefined) {
                    if (startDate instanceof Date) {
                        const d = startDate;
                        const y = d.getFullYear();
                        const m = String(d.getMonth() + 1).padStart(2, "0");
                        const day = String(d.getDate()).padStart(2, "0");
                        const h = String(d.getHours()).padStart(2, "0");
                        const min = String(d.getMinutes()).padStart(2, "0");
                        const s = String(d.getSeconds()).padStart(2, "0");
                        const offset = d.getTimezoneOffset();
                        const oh = Math.abs(Math.floor(offset / 60));
                        const om = Math.abs(offset % 60);
                        const tz = (offset <= 0 ? "+" : "-") + String(oh).padStart(2, "0") + String(om).padStart(2, "0");
                        due = `${y}-${m}-${day}T${h}:${min}:${s}${tz}`;
                    }
                    dateChanged = oldDueDate !== due;
                }
                task.title = trimmed;
                if (startDate !== undefined) task.dueDate = due;
                if (dueDate !== undefined) task.isAllDay = dueDate as any;
                if (contentField === "desc") task.desc = content;
                else task.content = content;
                task.updatedAt = new Date().toISOString();
                await this.saveSettings();
                if (titleChanged && task.didaId) {
                    const leaves = this.app.workspace.getLeavesOfType(TASK_VIEW_TYPE);
                    if (leaves.length > 0) {
                        const view = leaves[0].view as any;
                        if (view.updateNativeTaskTitle) await view.updateNativeTaskTitle(task, oldTitle, trimmed);
                    }
                }
                if (dateChanged && task.didaId) {
                    const leaves = this.app.workspace.getLeavesOfType(TASK_VIEW_TYPE);
                    if (leaves.length > 0) {
                        const view = leaves[0].view as any;
                        if (view.updateNativeTaskDueDate) await view.updateNativeTaskDueDate(task, oldDueDate, due);
                    }
                }
                if (task.didaId) {
                    this.syncTaskToDidaListInBackground(task);
                }
            } else {
                new Notice(this.t("notice.taskTitleEmpty"));
            }
        }
    }

    updateTaskStatusDirectly(task: DidaTask, status: number) {
        task.status = status;
        if (status === 2) {
            task.completed = true;
            ensureTaskCompletedTime(task);
            this.upsertCompletedTaskCache(task);
        } else {
            task.completed = false;
            task.completedTime = null;
            this.removeCompletedTaskCache(task);
        }
        task.updatedAt = new Date().toISOString();
    }
}
