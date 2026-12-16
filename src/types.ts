import { DEFAULT_INBOX_COLOR } from "./projectColor";
import type { ChinaHolidayCache } from "./chinaHolidays";

export interface DidaSubTask {
    id: string;
    title: string;
    status: number; // 0: Normal, 1: Completed (Checklist items use 1 for completed)
    sortOrder?: number;
    startDate?: string;
    isAllDay?: boolean;
    timeZone?: string;
    completedTime?: string | number; // API returns string or number
}

export interface DidaTask {
    id: string;
    title: string;
    content: string;
    completed?: boolean;
    isFloating?: boolean;
    desc?: string;
    isAllDay?: boolean;
    startDate?: string; // ISO String
    dueDate?: string; // ISO String
    timeZone?: string;
    reminders?: any[];
    repeatFlag?: string; // RRULE string
    priority?: number;
    tags?: string[];
    status: number; // -1: Abandoned, 0: Normal, 2: Completed
    completedTime?: string | null;
    projectId: string; // "inbox" or specific project ID
    projectName?: string; // Enriched field for display
    sortOrder?: number;
    items?: DidaSubTask[];
    kind?: "TEXT" | "NOTE" | "CHECKLIST";

    // Project related fields (enriched during sync)
    projectColor?: string;
    projectClosed?: boolean;
    projectViewMode?: string;
    projectKind?: string;
    projectPermission?: string;

    // Local fields
    didaId?: string; // usually same as id
    parentId?: string | null; // For subtasks/items if flattened
    createdAt?: string;
    updatedAt?: string;
    modifiedTime?: string;
    etag?: string;

    // Native Sync fields
    hasLink?: boolean; // If linked to a markdown file
    linkPath?: string;
    remoteDeleted?: boolean;

    // Placement sync UI state
    syncPlacementPending?: boolean;
    syncPlacementError?: string;

    // Local-only view state (the Dida365 open API has no matching fields)
    abandoned?: boolean;   // 与 status === -1 同步的本地读取缓存

    // Local trash archive (the Dida365 open API has no trash endpoint)
    deletedAt?: string;    // 进入本地回收站的时间
    deletedFrom?: "local" | "remote"; // 删除来源：插件内删除 / 云端已不存在
}

export type DidaNoteSyncStatus = "synced" | "conflict" | "error" | "missing";
export type DidaNoteSyncRunSource = "manual" | "auto" | "recovery";
export type DidaNoteSyncRunStatus = "success" | "partial" | "failed" | "skipped";

export interface DidaNoteSyncRecord {
    didaId: string;
    title: string;
    path: string;
    projectId?: string;
    projectName?: string;
    etag?: string | null;
    remoteModifiedTime?: string | null;
    lastSyncedContentHash: string;
    lastSyncedAt: string;
    status: DidaNoteSyncStatus;
    remoteMissing?: boolean;
    error?: string;
}

export interface DidaNoteSyncSummary {
    outcome: DidaNoteSyncRunStatus;
    fetched: number;
    synced: number;
    pushed: number;
    conflicts: number;
    skipped: number;
    missing: number;
    errors: string[];
    summaryText: string;
}

export interface DidaNoteSyncRunState extends DidaNoteSyncSummary {
    source: DidaNoteSyncRunSource;
    startedAt: string;
    finishedAt: string;
}

export interface CompletedTasksQuery {
    projectIds?: string[];
    startDate?: string;
    endDate?: string;
}

export interface CompletedTaskCacheSegment {
    projectIds?: string[];
    startDate: string;
    endDate: string;
    fetchedAt: string;
    complete: boolean;
}

export interface DidaProject {
    id: string;
    name: string;
    color?: string;
    sortOrder?: number;
    closed?: boolean;
    groupId?: string;
    viewMode?: string;
    permission?: string;
    kind?: string;
}

export interface ProjectCatalogEntry {
    id: string;
    name: string;
    isArchived: boolean;
    isLocalOnly: boolean;
    /** 滴答清单颜色（`#RRGGBB`）；缺失时界面按清单名哈希取色。 */
    color?: string;
    kind?: string;
    viewMode?: string;
}

export interface TagCatalogEntry {
    /** 标签名（小写，任务 `tags` 里存的就是它）。 */
    name: string;
    /** 显示名（官方客户端里的大小写形式）。 */
    label?: string;
    /** 滴答标签颜色（`#RRGGBB`）；缺失时界面按标签名哈希取色。 */
    color?: string;
    parent?: string;
    sortOrder?: number;
    /** 1 个人标签 / 2 团队标签。 */
    type?: number;
}

export interface PomodoroSettings {
    focusMinutes: number;
    shortBreakMinutes: number;
    longBreakMinutes: number;
    focusPresetMinutes: number[];
    longBreakPresetMinutes: number[];
    completionHistory: Record<string, { sessions: number; minutes: number }>;
    selectedSound: string;
    totalFocusSessions: number;
    totalFocusMinutes: number;
}

export interface TaskNoteSyncPathPatterns {
    day: string;
    week: string;
    month: string;
    year: string;
}

export interface TaskScheduleInput {
    startDate?: string | null;
    dueDate?: string | null;
    isAllDay: boolean;
    repeatFlag?: string | null;
}

export interface PendingPlacementOperationPayload {
    fromProjectId: string;
    fromProjectName?: string;
    fromParentId?: string | null;
    toProjectId: string;
    toProjectName?: string;
    toParentId?: string | null;
    parentTaskId?: string;
    parentDidaId?: string;
}

export type PendingSyncOperationType = "upsert" | "complete" | "delete" | "placement";

export interface PendingSyncOperation {
    localTaskId: string;
    didaId?: string;
    projectId?: string;
    type: PendingSyncOperationType;
    payload?: Partial<DidaTask> | PendingPlacementOperationPayload;
    createdAt: string;
    modifiedAt?: string;
    attempts: number;
    lastError?: string;
    requestStartedAt?: string;
    state?: "pending" | "uncertain" | "permanent_failure";
    nextRetryAt?: string;
    fingerprint?: string;
}

export type SyncRunSource = "manual" | "auto" | "recovery";
export type SyncRunScope = "all" | "tasks" | "notes";
export type SyncEntityKind = "task" | "note" | "projection" | "deletion";

export interface SyncRunRequest {
    source: SyncRunSource;
    scope: SyncRunScope;
    silent?: boolean;
}

export interface SyncScopeResult {
    key: string;
    entityKind: SyncEntityKind;
    outcome: "success" | "partial" | "failed" | "skipped";
    pulled: number;
    pushed: number;
    failures: SyncFailureDetail[];
}

export interface SyncDeletionCandidate {
    id: string;
    entityKind: "task" | "note";
    remoteId: string;
    localId?: string;
    path?: string;
    projectId?: string;
    title: string;
    reason: "local_file_missing" | "local_task_line_missing";
    detectedAt: string;
    promptedAt?: string;
}

export interface SyncProjectionOperation {
    id: string;
    entityKind: "task" | "note";
    remoteId: string;
    path?: string;
    operation: "update" | "detach";
    payload?: Record<string, unknown>;
    createdAt: string;
    attempts: number;
    lastError?: string;
}

export interface NativeTaskLinkRecord {
    remoteId: string;
    path: string;
    title: string;
    lastSeenAt: string;
}

export interface ColorFetchFailure {
    target: "projects" | "tags";
    endpoint: string;
    reason: string;
    /** 清单颜色获取失败时，本地已知、颜色可能未能更新的清单名称。 */
    projects?: string[];
}

export interface SyncResult {
    outcome: "success" | "partial" | "failed" | "skipped";
    uploaded: number;
    downloaded: number;
    failedScopes: string[];
    failedOperations: string[];
    failedDetails?: SyncFailureDetail[];
    colorFetchFailures?: ColorFetchFailure[];
    cleanupPerformed: boolean;
    scopeResults?: SyncScopeResult[];
    noteSummary?: DidaNoteSyncSummary;
}

export type SyncPhase = "idle" | "queued" | "scanning" | "fetching" | "planning" | "uploading" | "downloading" | "reconciling" | "projecting" | "verifying" | "completed" | "failed";

export interface SyncRunState {
    phase: SyncPhase;
    isRunning: boolean;
    queued: boolean;
    startedAt: string | null;
    finishedAt: string | null;
    message: string;
}

export interface SyncFailureDetail {
    localTaskId?: string;
    didaId?: string;
    title?: string;
    projectName?: string;
    operation?: PendingSyncOperationType | string;
    reason: string;
    attempts?: number;
}

export type OAuthCallbackMode = "localhost" | "ipv4";
export type DidaServiceRegion = "dida365" | "ticktick";

/**
 * Internal identity for the locally synthesized Inbox project.
 *
 * This value is persisted in settings and compared by name, so it must never be
 * translated. Use `plugin.getProjectDisplayName()` when rendering it.
 */
export const INBOX_PROJECT_NAME = "收集箱";

/** Internal identity for tasks that only exist locally. Never translate. */
export const LOCAL_PROJECT_NAME = "本地任务";

/**
 * Marker embedded in persisted note-sync errors so duplicates can be detected
 * again on later runs. Never translate: existing vaults already store this text.
 */
export const DUPLICATE_LOCAL_FILE_MARKER = "多个本地 Markdown";

export interface DidaServiceConfig {
    label: string;
    developerUrl: string;
    authUrl: string;
    tokenUrl: string;
    apiBaseUrl: string;
    scope: string;
}

export const DIDA_SERVICE_CONFIGS: Record<DidaServiceRegion, DidaServiceConfig> = {
    dida365: {
        label: "滴答清单（中国区）",
        developerUrl: "https://developer.dida365.com/manage",
        authUrl: "https://dida365.com/oauth/authorize",
        tokenUrl: "https://dida365.com/oauth/token",
        apiBaseUrl: "https://api.dida365.com/open/v1",
        scope: "tasks:write tasks:read"
    },
    ticktick: {
        label: "TickTick（国际版）",
        developerUrl: "https://developer.ticktick.com/manage",
        authUrl: "https://ticktick.com/oauth/authorize",
        tokenUrl: "https://ticktick.com/oauth/token",
        apiBaseUrl: "https://api.ticktick.com/open/v1",
        scope: "tasks:write tasks:read"
    }
};

export interface DidaFocusSettings {
    uiLanguage: "auto" | "en" | "zh";
    serviceRegion: DidaServiceRegion;
    clientId: string;
    clientSecret: string;
    accessToken: string;
    refreshToken: string;
    remoteInboxProjectId?: string;

    tasks: DidaTask[];
    projects: DidaProject[]; // Cache of projects

    projectCatalog: ProjectCatalogEntry[];
    projectIcons: { [key: string]: string };
    hiddenProjectKeys: string[];
    tagCatalog: TagCatalogEntry[];

    autoSync: boolean;
    syncInterval: number; // in minutes
    serverPort: number;
    oauthCallbackMode: OAuthCallbackMode;
    userTimeZone: string;
    enableMcpServer: boolean;
    mcpPort: number;
    mcpToken: string;
    mcpReadOnly: boolean;
    mcpSkillNotePath: string;
    showArchivedProjects: boolean;
    /** 侧栏「所有」虚拟清单是否显示 */
    showAllTaskLists: boolean;
    /** 侧栏「已放弃」分组是否显示 */
    showAbandonedList: boolean;
    /** 侧栏「已删除」分组是否显示 */
    showDeletedList: boolean;

    autoCleanCompletedTasks: boolean;
    autoCleanInterval: number; // in months

    enableNativeTaskSync: boolean;
    enableIndentedSubtasks: boolean;

    completionSoundEnabled: boolean;
    completionSoundPath: string;

    // Task note sync settings
    taskNoteSyncTargetBlockHeader: string;
    taskNoteSyncFolder: string;
    taskNoteSyncPathPatterns: TaskNoteSyncPathPatterns;
    taskNoteSyncCreateNewFile: boolean;
    taskNoteSyncWeekStart: "monday" | "sunday";
    taskNoteSyncUseRemoteQuery: boolean;
    taskNoteSyncProjectScope: "all" | "visible" | "custom";
    taskNoteSyncProjectKeys: string[];

    // Dida NOTE sync settings
    enableDidaNoteSync: boolean;
    didaNoteSyncFolder: string;
    didaNoteSyncProjectIds: string[];
    didaNoteSyncRecords: DidaNoteSyncRecord[];
    didaNoteSyncLastRun: DidaNoteSyncRunState | null;

    // UI Settings
    projectCollapsedStates: { [key: string]: boolean };
    childTaskCollapsedStates: { [key: string]: boolean };
    projectOrder: string[]; // Array of project names/ids to store order
    defaultViewMode: "task" | "timeblock";
    /** 上次任务视图所在的侧边栏（left/right）；仅用于「Reload without saving」后恢复。 */
    taskViewDockSide?: "left" | "right" | null;
    /** 上次关闭时任务视图是否仍在侧边栏打开。 */
    taskViewRememberOpen?: boolean;
    /** 侧边栏任务视图上次使用的视图模式（恢复用，独立于 defaultViewMode）。 */
    taskViewLastMode?: "task" | "timeblock" | "note" | null;
    /** 侧边栏任务视图上次使用的日历粒度（恢复用）。 */
    taskViewLastCalendarMode?: "day" | "week" | "month" | "year" | null;
    /** 侧边栏任务列表上次使用的日期筛选（null = 不限）。 */
    taskViewLastDateFilter?: string | null;
    /** 任务视图标题前是否显示滴答图标。 */
    showTaskViewHeaderLogo?: boolean;
    defaultCalendarMode?: "day" | "week" | "month" | "year";
    defaultShowCompletedInCalendar?: boolean;
    /** 日历视图任务颜色显示方式：按重要度 / 按清单颜色 / 按标签颜色 */
    calendarColorMode?: "priority" | "project" | "tag";
    /** 收集箱颜色手动覆盖（开放 API 不返回收集箱自定义色）；空 = 不覆盖 */
    inboxColorOverride?: string;
    /** 是否显示收集箱颜色（只有开启才应用 inboxColorOverride） */
    showInboxColor?: boolean;
    /** 打开任务详情时自动全选标题（移动端不生效） */
    autoSelectTaskTitleOnOpen?: boolean;
    /** 电脑端创建任务输入框样式：简略（矮行 + 图标）或详细（展开后显示日期/优先级/分类/标签） */
    taskComposerStyleDesktop?: "compact" | "detailed";
    /** 移动端创建任务输入框样式 */
    taskComposerStyleMobile?: "compact" | "detailed";
    showTimelineEntry?: boolean;
    showPomodoroEntry?: boolean;
    hideAllDayTimeRange?: boolean;
    showQuickDateFilters?: boolean;
    includeOverdueInTodayFilter?: boolean;
    /** 任务列表打开时默认选中的日期筛选（"" = 不限） */
    defaultDateFilter?: "" | "today" | "tomorrow" | "next3days" | "next7days";
    timeBlockHourHeight: number;
    timeBlockStartHour: number;
    /** 较近日期的显示方式：周几，或距今天数（几天前/后） */
    relativeDateStyle?: "weekday" | "days";

    // Pomodoro settings
    pomodoroSettings: PomodoroSettings;

    // Reverse completion verification metadata
    reverseCompletionMeta: {
        [didaId: string]: {
            missingStreak: number;
            lastSeenAt: string | null;
            lastMissingAt: string | null;
        }
    };

    completedTasks: DidaTask[];
    deletedTasks: DidaTask[]; // 本地保留的“已删除”任务（官方 API 无回收站接口）
    completedTasksLastFetchedAt: string;
    completedTasksQuery: CompletedTasksQuery;
    completedTaskCacheSegments: CompletedTaskCacheSegment[];
    pendingSyncOperations: PendingSyncOperation[];
    pendingSyncProjections: SyncProjectionOperation[];
    syncDeletionCandidates: SyncDeletionCandidate[];
    detachedSyncEntities: string[];
    nativeTaskLinkIndex: Record<string, NativeTaskLinkRecord>;
    /** 远程拉取的中国法定节假日缓存（按年，仅用于重复规则预览）。 */
    chinaHolidayCache: ChinaHolidayCache;
}

export const DEFAULT_SETTINGS: DidaFocusSettings = {
    uiLanguage: "auto",
    serviceRegion: "dida365",
    clientId: "",
    clientSecret: "",
    accessToken: "",
    refreshToken: "",
    remoteInboxProjectId: "",
    tasks: [],
    projects: [],
    projectCatalog: [],
    projectIcons: {},
    hiddenProjectKeys: [],
    tagCatalog: [],
    autoSync: true,
    syncInterval: 5,
    serverPort: 8080,
    oauthCallbackMode: "localhost",
    userTimeZone: "",
    enableMcpServer: false,
    mcpPort: 35829,
    mcpToken: "",
    mcpReadOnly: false,
    mcpSkillNotePath: "didafocus/SKILL.md",
    showArchivedProjects: false,
    showAllTaskLists: true,
    showAbandonedList: true,
    showDeletedList: true,
    autoCleanCompletedTasks: false,
    autoCleanInterval: 1,
    enableNativeTaskSync: true,
    enableIndentedSubtasks: false,
    completionSoundEnabled: true,
    completionSoundPath: "",
    taskNoteSyncTargetBlockHeader: "> [!todo]",
    taskNoteSyncFolder: "DidaFocus",
    taskNoteSyncPathPatterns: {
        day: "",
        week: "",
        month: "",
        year: ""
    },
    taskNoteSyncCreateNewFile: false,
    taskNoteSyncWeekStart: "monday",
    taskNoteSyncUseRemoteQuery: true,
    taskNoteSyncProjectScope: "all",
    taskNoteSyncProjectKeys: [],
    enableDidaNoteSync: false,
    didaNoteSyncFolder: "DidaNotes",
    didaNoteSyncProjectIds: [],
    didaNoteSyncRecords: [],
    didaNoteSyncLastRun: null,
    projectCollapsedStates: {},
    childTaskCollapsedStates: {},
    projectOrder: [],
    defaultViewMode: "task",
    taskViewDockSide: null,
    taskViewRememberOpen: false,
    taskViewLastMode: null,
    taskViewLastCalendarMode: null,
    taskViewLastDateFilter: null,
    showTaskViewHeaderLogo: true,
    defaultCalendarMode: "day",
    defaultShowCompletedInCalendar: false,
    calendarColorMode: "priority",
    inboxColorOverride: DEFAULT_INBOX_COLOR,
    showInboxColor: false,
    autoSelectTaskTitleOnOpen: false,
    taskComposerStyleDesktop: "compact",
    taskComposerStyleMobile: "detailed",
    showTimelineEntry: true,
    showPomodoroEntry: true,
    showQuickDateFilters: true,
    includeOverdueInTodayFilter: true,
    defaultDateFilter: "",
    timeBlockHourHeight: 80,
    timeBlockStartHour: 5,
    relativeDateStyle: "weekday",
    pomodoroSettings: {
        focusMinutes: 25,
        shortBreakMinutes: 5,
        longBreakMinutes: 15,
        focusPresetMinutes: [15, 25, 40, 60],
        longBreakPresetMinutes: [15, 20, 25, 30],
        completionHistory: {},
        selectedSound: "none",
        totalFocusSessions: 0,
        totalFocusMinutes: 0
    },
    reverseCompletionMeta: {},
    completedTasks: [],
    deletedTasks: [],
    completedTasksLastFetchedAt: "",
    completedTasksQuery: {},
    completedTaskCacheSegments: [],
    pendingSyncOperations: [],
    pendingSyncProjections: [],
    syncDeletionCandidates: [],
    detachedSyncEntities: [],
    nativeTaskLinkIndex: {},
    chinaHolidayCache: {
        years: {},
        lastCheckedAt: ""
    }
};
