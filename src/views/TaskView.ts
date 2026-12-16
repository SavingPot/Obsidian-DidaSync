import { App, Component, ItemView, Notice, WorkspaceLeaf } from 'obsidian';
import DidaFocusPlugin from '../main';
import { Menu, Platform, setTooltip } from 'obsidian';
import { DatePickerModal } from '../modals/DatePickerModal';
import { DeleteConfirmModal } from '../modals/DeleteConfirmModal';
import { CompactRepeatSettings } from '../modals/CompactRepeatSettings';
import { TaskScheduleValue, createAllDayScheduleValueFromTimedTask } from '../taskSchedule';
import { TaskContextMenu } from './TaskContextMenu';
import { duplicateTaskFromHost } from './taskDuplicate';
import { openAddTaskModal } from '../modals/addTaskModalHost';
import { TaskComposerMenu } from './TaskComposerMenu';
import { TaskTagMenu, collectExistingTags } from './TaskTagMenu';
import { TaskDetailsPanel, TaskDetailsPopup } from './TaskDetailsPanel';
import { PomodoroController } from './PomodoroController';
import { NoteSyncPanel } from './NoteSyncPanel';
import { TimeBlockGestureController } from './TimeBlockGestureController';
import { TaskSelectionController } from './TaskSelectionController';
import { getCalendarCompletedFetchDecision, hasCalendarCompletedCacheForRange } from '../calendarCompletedFetch';
import { buildCalendarMonthGrid, CalendarMode, dedupeCalendarTasks, getCalendarDateKey, getCalendarMonthRange, getCalendarTaskDates, getCalendarWeekRange, getCalendarYearRange, groupTasksByCalendarDate } from '../calendarMonth';
import { resolveTaskIndex } from '../taskIndex';
import { formatTaskLine, parseTaskLine } from '../taskLineFormat';
import { buildDidaTaskDragPayload, buildDidaTaskFilterSets, buildDidaTaskTreeIndex, getDidaTaskPath, getDidaTaskTreeKey, getDidaTaskTreeKeys, orderDidaTaskChildrenUnderParents, resolveDidaTaskCollapsedState, sortDidaTasksForTree } from '../taskTree';
import { isTaskAbandoned } from '../taskStatus';
import { applyTagHue, getTagColorClass } from '../tagColor';
import { CalendarColorMode, getCalendarPriorityPaint, getCalendarProjectPaint, getCalendarTagPaint, getCalendarTaskPaint, normalizeCalendarColorMode } from '../calendarColor';
import { getTaskDateFilterDate, getTaskDateFilterDefaultDate, getTaskDateFilterTabOptions, TASK_DATE_FILTER_TAB_VALUES, taskMatchesDateFilter } from '../taskDateFilter';
import { buildTaskDateGroups, TaskDateGroup } from '../taskDateGroups';
import { CompletedTasksQuery, DEFAULT_SETTINGS, DidaTask, INBOX_PROJECT_NAME, LOCAL_PROJECT_NAME, TaskScheduleInput } from '../types';
import { formatMonthDay, formatMonthName, formatMonthShort, formatWeekdayNarrow, formatWeekdayShort, MessageKey, MessageParams, ResolvedLanguage, weekdayDate } from '../i18n';
import { formatRelativeDayLabel } from '../relativeDate';
import { clampMinutes, computeTimeGridResizeDates, dateAtMinutes, getTimeGridDay, getTimeGridNowIndicator, getTimeGridRange, getTimeGridTaskRange, getTimeGridTaskRangeLabel, getTimeGridTaskSegment, getTimeGridTaskTimeLabel, getTimeGridTaskVisualInterval, gridStartMinutes, isAllDayTimeGridTask, isPointTimeGridTask, layoutTimeGridColumns, POINT_TIME_BLOCK_VISUAL_HALF_MINUTES, snapMinutes, taskBelongsToTimeGridDate, TIME_GRID_BASE_COLUMN_COUNT, TIME_GRID_COLUMN_GAP_PX, TIME_GRID_COLUMN_LEFT_OFFSET_PX, TIME_GRID_STEP_MINUTES, TimeGridColumnLayoutOptions } from '../timeGrid';
import { compareProjectGroups, debounce, elevateMenuAboveLayers, setIconElement, setTextWithIcon, translateRepeatFlag } from '../utils';
import { LAYER_Z, LayerHandle, layerManager } from '../layerManager';
import { TaskStore, TaskStoreDelta, buildTaskSignature } from '../taskStore';
import { applyTaskPriorityClass, clearElement, renderTaskCheckItemsProgress, renderTaskTagChips as renderSharedTaskTagChips, renderTaskTitleContent as renderSharedTaskTitleContent } from '../taskCardRenderer';
import { formatTaskCalendarDateLabel as formatSharedTaskCalendarDateLabel, formatTaskRowScheduleLabel as formatSharedTaskRowScheduleLabel, getTaskCheckItemsProgress, getTaskChildSummary, getTaskDateSpan as getSharedTaskDateSpan, getTaskParentLabel as getSharedTaskParentLabel, getTaskPathLabel as getSharedTaskPathLabel, getTaskRowDateState as getSharedTaskRowDateState, getTaskRowTimeLabel, isTaskAllDay } from '../taskViewModel';
import { KeyedNodeEntry, reconcileKeyedChildren } from '../domReconciler';
import { applyTaskChipContent, createTaskCheckbox, createTaskChipElement, renderTaskTitleElement } from '../taskPresenter';
import { applyTaskScheduleValueToTask } from '../taskHostActions';

export const TASK_VIEW_TYPE = "dida-task-view";

/** 时间块列定位参数：日视图沿用默认值（左侧刻度 50px、间距 5px、子任务缩进 12px），周视图单日列内传 0/2/6。 */
interface TimeGridColumnStyleOptions {
    leftOffsetPx?: number;
    gapPx?: number;
    subtaskIndentPx?: number;
}

/** 周视图单日时间列：无左侧刻度占位、列间距更紧、子任务缩进更小，适配 7 天并排的窄列。 */
const WEEK_TIME_BLOCK_COLUMN_STYLE: TimeGridColumnStyleOptions = {
    leftOffsetPx: 0,
    gapPx: 2,
    subtaskIndentPx: 6
};

const WEEK_TIME_BLOCK_LAYOUT_OPTIONS: Omit<TimeGridColumnLayoutOptions, "availableWidth"> = {
    baseColumns: 1,
    minimumCapacity: 2,
    maxColumns: 2,
    minColumnWidth: 80,
    leftOffsetPx: 0,
    gapPx: 2
};

export class TaskViewSurface extends Component {
    app: App;
    plugin: DidaFocusPlugin;
    containerEl: HTMLElement;
    scrollHost: HTMLElement;
    private initialViewMode: string | null;
    private rememberedViewMode: string | null;
    private hideTitle: boolean;
    private useDefaultViewMode: boolean;
    private onViewStateChanged: ((viewMode: string, calendarMode: CalendarMode, dateFilter: string | null) => void) | null;
    private surfaceClosed = false;
    searchQuery: string;
    taskStatusFilter: "active" | "completed";
    completedDateFilter: "last7" | "last30" | "last90";
    isComposing: boolean;
    viewMode: string;
    debouncedSearch: (query: string) => void;
    dateFilter: string | null;
    /** 按日期筛选时日期分组的折叠状态（键：overdue / nodate / date:YYYY-MM-DD），默认全展开。 */
    private taskDateGroupCollapsed = new Set<string>();
    eventCleanupHandlers: (() => void)[];
    selectedDate: Date | null;
    calendarMode: CalendarMode;
    showCompletedInCalendar: boolean;
    calendarDisplayDate: Date;
    calendarCompletedLoading: boolean;
    calendarCompletedMonthKey: string;
    calendarCompletedError: string;
    taskDetailsPopup: TaskDetailsPopup | null = null;
    taskContextMenu: TaskContextMenu | null = null;
    /** 同步按钮引用：同步阶段变化时只原位更新它，不重建列表。 */
    private syncButtonEl: HTMLButtonElement | null = null;
    /** 详情浮层当前对应的任务（重建后按它重新挂载，实现「刷新而不是关闭」）。 */
    private taskDetailsTask: DidaTask | null = null;
    private taskDetailsTab = "task-tab";
    private lastPopupClose: { anchor: HTMLElement | null; at: number } = { anchor: null, at: 0 };
    /** 当前渲染过的固定外壳签名（视图模式 / 状态页等）：变化时才重建外壳与输入框。 */
    private taskListShellKey = "";
    /** 列表外壳内只负责任务内容区域的容器：增量协调只作用于它，不动筛选栏与输入框。 */
    private taskListBodyEl: HTMLElement | null = null;
    /** 固定外壳里控件的原位同步回调（清空/重置创建任务输入框等）。 */
    private composerShellSyncHandlers: Array<() => void> = [];
    /** 外壳里日期快捷筛选标签节点的原位重建回调。 */
    private quickDateTabsSync: (() => void) | null = null;
    /** 日历/时间块视图的结构签名（不含任务数据）：相同时只增量刷新任务内容，不整树重建。 */
    private calendarViewKey = "";
    private calendarViewEl: HTMLElement | null = null;
    /** 日视图网格布局快照：整块拖动时用它在目标时间点实时重算预览块所在列。 */
    private timeGridLayouts = new WeakMap<HTMLElement, {
        tasks: any[];
        intervals: Map<any, { start: number; end: number }>;
        startHour: number;
    }>();
    /** TaskStore 订阅取消函数：视图打开期间接收按任务 key 的增量变更。 */
    private taskStoreUnsubscribe: (() => void) | null = null;
    /** 正在响应 TaskStore 增量刷新时，忽略 renderTaskList 再次触发的同步。 */
    private isApplyingTaskStoreDelta = false;
    private elementAbortControllers = new WeakMap<Element, AbortController>();
    selection: TaskSelectionController;
    pomodoro: PomodoroController;
    completedTasksQuery: CompletedTasksQuery;
    completedTasksLoading: boolean;
    completedTasksError: string;
    taskComposerTitle: string;
    taskComposerProjectId: string;
    taskComposerSchedule: TaskScheduleInput | null;
    taskComposerPriority: number;
    taskComposerTags: string[];
    isTaskComposerSubmitting: boolean;
    composerMenu: TaskComposerMenu | null = null;
    composerTagMenu: TaskTagMenu | null = null;
    /** 日历「显示方式」浮层（body 级）：打开时参与 layerManager 层栈，视图重建/关闭时清理。 */
    private calendarColorPanel: HTMLElement | null = null;
    private calendarColorPanelAnchor: HTMLElement | null = null;
    private calendarColorPanelLayer: LayerHandle | null = null;
    noteSyncPanel: NoteSyncPanel;
    gestures: TimeBlockGestureController;

    constructor(
        plugin: DidaFocusPlugin,
        containerEl: HTMLElement,
        scrollHost: HTMLElement = containerEl,
        options: {
            viewMode?: string | null;
            hideTitle?: boolean;
            /** 侧边栏恢复用：上次的视图模式、日历粒度和列表日期筛选（不传则用插件默认设置）。 */
            rememberedViewMode?: string | null;
            rememberedCalendarMode?: CalendarMode | null;
            /** undefined = 没有记忆；null = 记忆为「不限」。 */
            rememberedDateFilter?: string | null;
            /** 只有笔记代码块等「新视图」才使用插件里的默认视图模式。 */
            useDefaultViewMode?: boolean;
            onViewStateChanged?: (viewMode: string, calendarMode: CalendarMode, dateFilter: string | null) => void;
        } = {}
    ) {
        super();
        this.app = plugin.app;
        this.plugin = plugin;
        this.containerEl = containerEl;
        this.scrollHost = scrollHost;
        this.initialViewMode = options.viewMode ?? null;
        this.rememberedViewMode = options.rememberedViewMode ?? null;
        this.hideTitle = options.hideTitle === true;
        this.useDefaultViewMode = options.useDefaultViewMode === true;
        this.onViewStateChanged = options.onViewStateChanged ?? null;
        this.searchQuery = "";
        this.taskStatusFilter = "active";
        this.completedDateFilter = "last7";
        this.isComposing = false;
        this.viewMode = "task";
        const view = this;
        this.pomodoro = new PomodoroController({
            get app() { return (view as any).app; },
            plugin,
            t: (key, params) => view.t(key, params),
            getLanguage: () => view.getLanguage()
        });
        this.noteSyncPanel = new NoteSyncPanel({
            plugin,
            t: (key, params) => view.t(key, params),
            renderTaskList: () => view.renderTaskList()
        });
        this.selection = new TaskSelectionController({
            plugin,
            get app() { return (view as any).app; },
            getContainerEl: () => view.containerEl,
            t: (key, params) => view.t(key, params),
            renderTaskList: () => view.renderTaskList(),
            buildTaskKeyMap: () => view.buildTaskKeyMap(),
            resolveTaskOriginalIndex: (task) => view.resolveTaskOriginalIndex(task),
            applyTaskScheduleValue: (task, value) => view.applyTaskScheduleValue(task, value),
            updateNativeTaskDueDatesBatch: (tasks) => view.updateNativeTaskDueDatesBatch(tasks),
            setTaskPriority: (index, priority) => view.setTaskPriority(index, priority),
            closeTaskContextMenu: () => view.closeTaskContextMenu()
        });
        this.gestures = new TimeBlockGestureController({
            plugin,
            getContainerEl: () => view.containerEl,
            getSelectedDate: () => view.selectedDate,
            getRelativeDayLabelOptions: () => view.getRelativeDayLabelOptions(),
            formatClockMinutes: (minutes) => view.formatClockMinutes(minutes),
            t: (key, params) => view.t(key, params),
            renderTaskList: () => view.renderTaskList()
        });
        const isAllowedDateFilter = (value: string | null | undefined): value is string =>
            typeof value === "string" && !!value && (TASK_DATE_FILTER_TAB_VALUES as string[]).includes(value);
        this.dateFilter = options.rememberedDateFilter !== undefined
            ? (isAllowedDateFilter(options.rememberedDateFilter) ? options.rememberedDateFilter : null)
            : (isAllowedDateFilter(plugin.settings.defaultDateFilter) ? plugin.settings.defaultDateFilter : null);
        this.eventCleanupHandlers = [];
        this.selectedDate = null;
        const rememberedCalendarMode = options.rememberedCalendarMode;
        this.calendarMode = rememberedCalendarMode === "week"
            || rememberedCalendarMode === "month"
            || rememberedCalendarMode === "year"
            || rememberedCalendarMode === "day"
            ? rememberedCalendarMode
            : plugin.settings.defaultCalendarMode === "week"
                || plugin.settings.defaultCalendarMode === "month"
                || plugin.settings.defaultCalendarMode === "year"
                ? plugin.settings.defaultCalendarMode
                : "day";
        this.showCompletedInCalendar = plugin.settings.defaultShowCompletedInCalendar === true;
        this.calendarDisplayDate = new Date();
        this.calendarCompletedLoading = false;
        this.calendarCompletedMonthKey = "";
        this.calendarCompletedError = "";
        this.completedTasksQuery = {
            ...this.plugin.buildDefaultCompletedTaskQuery(),
            ...(this.plugin.settings.completedTasksQuery || {})
        };
        this.completedTasksLoading = false;
        this.completedTasksError = "";
        this.taskComposerTitle = "";
        this.taskComposerProjectId = "inbox";
        this.taskComposerSchedule = null;
        this.taskComposerPriority = 0;
        this.taskComposerTags = [];
        this.isTaskComposerSubmitting = false;

        this.debouncedSearch = debounce((query: string) => {
            if (this.searchQuery !== query) {
                this.searchQuery = query;
                this.renderTaskList();
            }
        }, 300);

        // Esc 退出多选；有弹窗 / 菜单打开时让它们先消费 Esc。
        // （Node 测试环境没有 document / registerDomEvent，跳过绑定）
        if (typeof document !== "undefined" && typeof (this as any).registerDomEvent === "function") {
            this.registerDomEvent(document, "keydown", (event: KeyboardEvent) => {
                if (event.key !== "Escape") return;
                if (!this.selection.hasSelectionState()) return;
                if (document.querySelector(".modal-container, .menu") || layerManager.hasOpenLayers()) return;
                event.stopPropagation();
                this.selection.exitTaskSelection();
            });
        }
    }

    private subscribeTaskStore(): void {
        this.unsubscribeTaskStore();
        const store = (this.plugin as any)?.taskStore as TaskStore | undefined;
        if (!store || typeof store.subscribe !== "function") return;
        this.taskStoreUnsubscribe = store.subscribe((delta) => {
            this.handleTaskStoreDelta(delta);
        });
    }

    private unsubscribeTaskStore(): void {
        if (this.taskStoreUnsubscribe) {
            this.taskStoreUnsubscribe();
            this.taskStoreUnsubscribe = null;
        }
    }

    /** TaskStore 发布差异：按 key 增量协调任务内容，并在原地刷新打开的详情浮层。 */
    private handleTaskStoreDelta(delta: TaskStoreDelta): void {
        if (this.isApplyingTaskStoreDelta) return;
        if (this.viewMode === "note") return;
        if (!this.scrollHost) return;
        if (this.viewMode === "task" && !this.taskListBodyEl) return;
        if (this.viewMode === "timeblock" && !this.calendarViewEl) return;
        this.isApplyingTaskStoreDelta = true;
        try {
            this.renderTaskListContent();
            if (this.viewMode === "task") {
                this.refreshOpenDetailsFromStore(delta);
            }
            this.selection.pruneTaskSelection();
            this.closeOrphanedTaskContextMenu();
            this.syncTaskActiveHighlight();
        } finally {
            this.isApplyingTaskStoreDelta = false;
        }
    }

    /** 打开的详情浮层跟随 TaskStore 增量原位更新：编辑中保持 DOM/焦点/草稿不动，空闲时按最新任务重绘。 */
    private refreshOpenDetailsFromStore(delta: TaskStoreDelta): void {
        const popup = this.taskDetailsPopup;
        const current = this.taskDetailsTask;
        if (!popup || !current) return;
        const key = getDidaTaskTreeKey(current);
        if (!key || !delta.changedKeys.has(key)) return;
        const liveIndex = this.resolveTaskOriginalIndex(current);
        if (liveIndex === -1) return;
        const liveTask = this.plugin.settings.tasks[liveIndex];
        if (!liveTask) return;
        this.taskDetailsTask = liveTask;
        const anchor = this.findTaskRowElement(liveTask);
        if (!anchor) {
            this.closeTaskDetailsPopup();
            return;
        }
        if (popup.isEditing()) {
            if (!popup.isAnchoredTo(anchor)) popup.retarget(anchor);
            return;
        }
        if (!popup.isAnchoredTo(anchor)) popup.retarget(anchor);
        const previousScrollTop = popup.el.scrollTop;
        if (popup.el.classList.contains("dida-completed-task-details")) {
            popup.el.empty();
            this.mountCompletedTaskDetailsContent(popup, liveTask);
        } else {
            popup.el.empty();
            this.mountTaskDetailsPanel(popup, anchor, liveTask, this.taskDetailsTab);
        }
        popup.el.scrollTop = previousScrollTop;
        popup.reposition();
    }

    resolveTaskOriginalIndex(task: { id?: string; didaId?: string | null; originalIndex?: number }) {
        return resolveTaskIndex(
            this.plugin.settings.tasks,
            task,
            typeof task.originalIndex === "number" ? task.originalIndex : undefined
        );
    }

    private getTaskChildTasks(task: DidaTask): DidaTask[] {
        return getTaskChildSummary(task, this.plugin.settings.tasks || [], this.plugin.settings.childTaskCollapsedStates).children;
    }

    private buildTaskKeyMap(): Map<string, DidaTask> {
        const map = new Map<string, DidaTask>();
        (this.plugin.settings.tasks || []).forEach((task) => {
            getDidaTaskTreeKeys(task).forEach((key) => map.set(key, task));
        });
        return map;
    }

    /** 放弃父任务后，子任务也不应作为根任务单独出现在列表/日历里。 */
    private isTaskHiddenByAbandonedAncestor(task: DidaTask, taskByKey: Map<string, DidaTask>): boolean {
        let parentId = task.parentId;
        const seen = new Set<string>();
        while (parentId && !seen.has(parentId)) {
            seen.add(parentId);
            const parent = taskByKey.get(parentId);
            if (!parent) return false;
            if (isTaskAbandoned(parent)) return true;
            parentId = parent.parentId;
        }
        return false;
    }

    private async toggleTaskChildrenCollapsed(task: DidaTask) {
        const taskKey = getDidaTaskTreeKey(task);
        if (!taskKey) return;
        const childTasks = this.getTaskChildTasks(task);
        if (childTasks.length === 0) return;
        const states = this.plugin.settings.childTaskCollapsedStates || {};
        const hasExplicitState = Object.prototype.hasOwnProperty.call(states, taskKey);
        const collapsed = resolveDidaTaskCollapsedState(task, childTasks.length, states);
        // 有筛选时列表会强制展开匹配项（即使没有显式状态）；此时按钮要基于「眼下看到的样子」取反，
        // 否则第一次点击看起来毫无效果。
        const forcedExpanded = !hasExplicitState && this.viewMode === "task" && this.hasActiveTaskFilter();
        const visibleExpanded = !collapsed || forcedExpanded;
        this.plugin.settings.childTaskCollapsedStates = {
            ...states,
            [taskKey]: visibleExpanded
        };
        this.renderTaskList();
        await this.plugin.saveSettings();
    }

    private renderChildCountControl(element: HTMLElement, completedCount: number, totalCount: number, collapsed: boolean, interactive: boolean) {
        element.empty();
        element.classList.toggle("is-collapsed", collapsed);
        element.classList.toggle("is-interactive", interactive);
        element.classList.toggle("dida-child-task-count-static", !interactive);
        element.setAttribute("data-collapsed", collapsed ? "true" : "false");

        const branchIcon = element.createSpan({ cls: "dida-child-task-count-icon" });
        setIconElement(branchIcon, "git-branch");

        element.createSpan({
            cls: "dida-child-task-count-label",
            text: `${completedCount}/${totalCount}`
        });

        if (interactive) {
            const chevron = element.createSpan({ cls: "dida-child-task-count-chevron" });
            setIconElement(chevron, collapsed ? "chevron-right" : "chevron-down");
        }
    }

    private getTaskPathLabel(task: DidaTask): string {
        return getSharedTaskPathLabel(task, this.plugin.settings.tasks || [], this.t("common.untitledTask"));
    }

    private getTaskParentLabel(task: DidaTask): string {
        return getSharedTaskParentLabel(task, this.plugin.settings.tasks || [], this.t("common.untitledTask"));
    }

    async checkPluginStatusAndNotify() {
        return this.plugin.checkPluginStatusAndNotify();
    }

    private t(key: MessageKey, params?: MessageParams): string {
        return this.plugin.t(key, params);
    }

    private getLanguage(): ResolvedLanguage {
        return this.plugin.getUiLanguage();
    }

    private getRelativeDayLabelOptions() {
        return {
            language: this.getLanguage(),
            translate: (key: MessageKey, params?: MessageParams) => this.t(key, params),
            style: this.plugin.settings.relativeDateStyle === "days" ? "days" as const : "weekday" as const
        };
    }

    /** `周一` / `Mon` — matches the wording used in date summaries. */
    private getWeekdayTitle(date: Date): string {
        const language = this.getLanguage();
        return language === "zh"
            ? "周" + formatWeekdayNarrow(date, language)
            : formatWeekdayShort(date, language);
    }

    /** Compact weekday header labels. */
    private getWeekdayHeaderLabels(startOnMonday: boolean): string[] {
        const language = this.getLanguage();
        return Array.from({ length: 7 }, (_, index) =>
            formatWeekdayNarrow(weekdayDate((index + (startOnMonday ? 1 : 0)) % 7), language));
    }

    /** Title for the week range header, e.g. `Sep 14–20, 2026` or `9月28日–10月4日`. */
    private getWeekRangeTitle(startDate: Date, endDate: Date, sameMonth: boolean): string {
        const language = this.getLanguage();
        if (sameMonth) {
            return this.t("taskView.weekRangeSameMonth", {
                month: formatMonthShort(startDate.getMonth(), language),
                start: startDate.getDate(),
                end: endDate.getDate(),
                year: startDate.getFullYear()
            });
        }
        return this.t("taskView.weekRangeCrossMonth", {
            startMonth: formatMonthShort(startDate.getMonth(), language),
            startDay: startDate.getDate(),
            endMonth: formatMonthShort(endDate.getMonth(), language),
            endDay: endDate.getDate()
        });
    }

    /**
     * 任务行下方的彩色标签 pill。
     * 颜色优先用滴答同步下来的真实颜色，缺失时按名称在本地生成（见 src/tagColor.ts）。
     */
    renderTaskTagChips(container: HTMLElement, task: DidaTask) {
        renderSharedTaskTagChips(container, task, (tag) => this.plugin.getTagHue(tag));
    }

    renderTaskTitleContent(container: HTMLElement, content: string) {
        renderSharedTaskTitleContent(container, content);
    }

    async open() {
        // Component 生命周期：registerDomEvent 等注册项在 close() 的 unload() 里统一清理。
        this.surfaceClosed = false;
        this.load();
        const container = this.scrollHost;
        container.empty();
        container.addClass("dida-task-view");
        if (this.hideTitle) container.addClass("dida-task-title-hidden");
        this.viewMode = this.initialViewMode
            || this.rememberedViewMode
            || (this.useDefaultViewMode ? this.plugin.settings.defaultViewMode : null)
            || "task";
        const handleVisibilityChange = () => this.pomodoro.handleVisibilityChange();
        document.addEventListener("visibilitychange", handleVisibilityChange);
        this.eventCleanupHandlers.push(() => document.removeEventListener("visibilitychange", handleVisibilityChange));
        this.subscribeTaskStore();
        try { (this.plugin as any).syncTaskStore?.(); } catch (e) { }
        this.renderTaskList();
    }

    async close() {
        if (this.surfaceClosed) return;
        this.surfaceClosed = true;
        this.unsubscribeTaskStore();
        this.closeTaskDetailsPopup();
        this.closeTaskContextMenu();
        this.closeCalendarColorPanel();
        this.closeComposerMenu();
        this.closeComposerTagMenu();
        this.pomodoro.dispose();
        if (this.eventCleanupHandlers) {
            this.eventCleanupHandlers.forEach((cleanup) => cleanup());
            this.eventCleanupHandlers = [];
        }
        this.unload();
    }

    taskMatchesCurrentFilters(task: DidaTask, projectName: string) {
        if (!taskMatchesDateFilter(task, this.dateFilter, {
            includeOverdueInToday: this.plugin.settings.includeOverdueInTodayFilter !== false
        })) {
            return false;
        }

        if (this.searchQuery && this.searchQuery.trim()) {
            const query = this.searchQuery.toLowerCase().trim();
            const title = (task.title || "").toLowerCase();
            const content = (task.content || task.desc || "").toLowerCase();
            const pName = projectName.toLowerCase();
            if (!title.includes(query) && !content.includes(query) && !pName.includes(query)) return false;
        }

        return true;
    }

    hasActiveTaskFilter() {
        return !!((this.searchQuery && this.searchQuery.trim()) || this.dateFilter);
    }

    applyTaskDateFilter(value: string) {
        if (this.taskStatusFilter === "completed") {
            this.completedDateFilter = value === "last90" || value === "last30" ? value : "last7";
            this.completedTasksQuery = this.buildCompletedTaskQueryFromDateFilter();
            this.renderTaskList();
            void this.refreshCompletedTasksInline();
            return;
        }
        this.dateFilter = value || null;
        this.taskDateGroupCollapsed.clear();
        this.renderTaskList();
    }

    formatDateOnly(date: Date) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, "0");
        const d = String(date.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
    }

    private getDefaultTaskCreationDate(): Date | null {
        return getTaskDateFilterDefaultDate(this.dateFilter);
    }

    private createDefaultTaskComposerSchedule(): TaskScheduleInput | null {
        const date = this.getDefaultTaskCreationDate();
        if (!date) return null;
        const iso = date.toISOString();
        return { startDate: iso, dueDate: iso, isAllDay: true, repeatFlag: null };
    }

    private getTaskComposerScheduleLabel(): string {
        const schedule = this.taskComposerSchedule;
        const startValue = schedule?.startDate || schedule?.dueDate || null;
        const start = startValue ? new Date(startValue) : null;
        if (!start || Number.isNaN(start.getTime())) return this.t("taskView.noDateSet");

        const dueValue = schedule?.dueDate ? new Date(schedule.dueDate) : null;
        if (dueValue && !Number.isNaN(dueValue.getTime()) && dueValue.toDateString() !== start.toDateString()) {
            return `${formatMonthDay(start, this.getLanguage())}–${formatMonthDay(dueValue, this.getLanguage())}`;
        }

        const dateLabel = formatRelativeDayLabel(start, this.getRelativeDayLabelOptions());
        if (schedule?.isAllDay) return dateLabel;
        return `${dateLabel} ${String(start.getHours()).padStart(2, "0")}:${String(start.getMinutes()).padStart(2, "0")}`;
    }

    private isTaskComposerScheduleOverdue(): boolean {
        const value = this.taskComposerSchedule?.dueDate || this.taskComposerSchedule?.startDate || null;
        const start = value ? new Date(value) : null;
        if (!start || Number.isNaN(start.getTime())) return false;
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        start.setHours(0, 0, 0, 0);
        return start.getTime() < today.getTime();
    }

    private resetTaskComposer() {
        this.taskComposerTitle = "";
        this.taskComposerProjectId = "inbox";
        this.taskComposerSchedule = null;
        this.taskComposerPriority = 0;
        this.taskComposerTags = [];
        this.isTaskComposerSubmitting = false;
        this.closeComposerMenu();
        this.closeComposerTagMenu();
        this.renderTaskList();
    }

    /**
     * 创建任务输入框和标题栏一样吸顶：标题栏自己是 `position: sticky; top: -16px`，
     * 这里量出它滚动后实际露出的高度写进 CSS 变量，让输入框接在它下面，不被标题栏盖住。
     */
    private syncTaskHeaderStickyOffset() {
        const viewContainer = this.scrollHost as HTMLElement | undefined;
        const header = viewContainer?.querySelector(".dida-task-header") as HTMLElement | null;
        if (!viewContainer || !header) return;
        const height = Math.round(header.getBoundingClientRect().height);
        if (height > 0) {
            viewContainer.style.setProperty("--dida-task-header-height", `${Math.max(0, height - 16)}px`);
        }
    }

    extractDateValue(value?: string) {
        if (!value) return "";
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return "";
        return this.formatDateOnly(date);
    }

    openCompletedDatePicker(kind: "start" | "end", trigger: HTMLElement) {
        const currentValue = kind === "start" ? this.completedTasksQuery.startDate : this.completedTasksQuery.endDate;
        new DatePickerModal(
            this.app,
            currentValue || null,
            (value) => {
                const date = value.dueDate;
                if (!date) return;
                const dateOnly = this.formatDateOnly(date);
                this.completedTasksQuery = {
                    ...this.completedTasksQuery,
                    [kind === "start" ? "startDate" : "endDate"]: this.plugin.formatDidaDateTime(
                        new Date(`${dateOnly}T${kind === "start" ? "00:00:00" : "23:59:59.999"}`)
                    )
                };
                this.renderTaskList();
            },
            trigger,
            this.plugin,
            undefined,
            { dateOnly: true }
        ).open();
    }

    async refreshCompletedTasksInline() {
        this.completedTasksLoading = true;
        this.completedTasksError = "";
        this.renderTaskList();
        try {
            await this.plugin.fetchCompletedTasks(this.completedTasksQuery);
        } catch (error: any) {
            this.completedTasksError = error?.message || this.t("completed.fetchFailed");
        } finally {
            this.completedTasksLoading = false;
            this.renderTaskList();
        }
    }

    buildCompletedTaskQueryFromDateFilter(filter: "last7" | "last30" | "last90" = this.completedDateFilter) {
        const end = new Date();
        const start = new Date(end);
        const days = filter === "last90" ? 89 : filter === "last30" ? 29 : 6;
        start.setDate(end.getDate() - days);
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);
        return {
            startDate: this.plugin.formatDidaDateTime(start),
            endDate: this.plugin.formatDidaDateTime(end)
        };
    }

    hasCompletedTasksCache(query: CompletedTasksQuery = this.completedTasksQuery) {
        return this.plugin.hasCompletedTasksCache(query);
    }

    toggleCompletedTaskDetails(taskItem: HTMLElement, task: DidaTask) {
        if (this.taskDetailsPopup && (this.taskDetailsPopup.isAnchoredTo(taskItem)
            || this.isSameTaskForDetails(this.taskDetailsTask, task))) {
            this.closeTaskDetailsPopup();
            return;
        }
        // 同 toggleTaskDetails：先建浮层（内部 close 会清 taskDetailsTask）再记任务。
        const popup = this.openTaskDetailsPopup(taskItem, "dida-completed-task-details");
        this.taskDetailsTask = task;
        this.taskDetailsTab = "task-tab";
        this.mountCompletedTaskDetailsContent(popup, task);
        popup.reposition();
        this.syncTaskActiveHighlight();
    }

    /** 完成信息浮层内容（只读快照；首次打开与同步刷新原位重绘共用，容器需已清空）。 */
    private mountCompletedTaskDetailsContent(popup: TaskDetailsPopup, task: DidaTask) {
        const fields = [
            {
                label: this.t("taskView.details.completedAt"),
                value: task.completedTime ? this.extractDateValue(String(task.completedTime)) : this.t("taskView.notRecorded")
            },
            {
                label: this.t("taskView.details.plannedAt"),
                value: task.dueDate ? this.extractDateValue(String(task.dueDate)) : this.t("taskView.notSet")
            },
            {
                label: this.t("taskView.details.project"),
                value: task.projectName
                    ? this.plugin.getProjectDisplayName(task.projectName)
                    : (task.projectId === "inbox"
                        ? this.plugin.getProjectDisplayName(INBOX_PROJECT_NAME)
                        : (task.projectId ? String(task.projectId) : this.t("taskView.notRecorded")))
            }
        ];

        fields.forEach((field) => {
            const row = popup.el.createDiv("dida-completed-task-detail-row");
            row.createEl("span", {
                cls: "dida-completed-task-detail-label",
                text: field.label
            });
            row.createEl("span", {
                cls: "dida-completed-task-detail-value",
                text: field.value
            });
        });
    }

    renderQuickDateFilterTabs(container: HTMLElement) {
        const tabs = container.createDiv("dida-quick-date-filter-tabs");
        const isCompleted = this.taskStatusFilter === "completed";
        const options: { label: string; value: string }[] = isCompleted
            ? [
                { label: this.t("completed.last7"), value: "last7" },
                { label: this.t("completed.last30"), value: "last30" },
                { label: this.t("completed.last90"), value: "last90" }
            ]
            : getTaskDateFilterTabOptions((key) => this.t(key));
        const activeValue = isCompleted ? this.completedDateFilter : (this.dateFilter || "");
        options.forEach((option) => {
            const btn = tabs.createEl("button", {
                text: option.label,
                cls: option.value === "" ? "dida-quick-date-filter-tab dida-quick-date-filter-all" : "dida-quick-date-filter-tab"
            });
            btn.classList.toggle("is-active", activeValue === option.value);
            btn.onclick = () => {
                // 未完成列表里再次点击已选日期可回到“所有”；
                // 已完成列表的时间范围固定为近 7/30/90 天，不做反选。
                if (activeValue === option.value) {
                    if (!isCompleted && option.value) this.applyTaskDateFilter("");
                    return;
                }
                this.applyTaskDateFilter(option.value);
            };
        });
    }

    renderTaskSearchBar(container: HTMLElement) {
        const searchRow = container.createDiv("dida-task-search-row");

        const statusBtn = searchRow.createEl("button", {
            cls: this.taskStatusFilter === "completed" ? "dida-task-status-toggle is-completed" : "dida-task-status-toggle"
        });
        statusBtn.type = "button";
        statusBtn.setAttribute("aria-label", this.taskStatusFilter === "completed" ? this.t("taskView.toggleToActive") : this.t("taskView.toggleToCompleted"));
        setIconElement(statusBtn, this.taskStatusFilter === "completed" ? "check-check" : "circle");
        statusBtn.onclick = () => {
            const nextStatus = this.taskStatusFilter === "completed" ? "active" : "completed";
            this.taskStatusFilter = nextStatus;
            if (nextStatus === "completed") {
                // 查询范围会随设置持久化，跨天后可能停留在上一次会话（endDate 早于今天），
                // 今天刚完成的任务会被过滤掉；MCP 等入口还可能留下 projectIds 限定。
                // 进入已完成视图时按当前日期筛选重建范围，保证刚完成的任务可见。
                const queryEnd = this.completedTasksQuery.endDate ? new Date(this.completedTasksQuery.endDate) : null;
                const todayStart = new Date();
                todayStart.setHours(0, 0, 0, 0);
                if (!this.completedTasksQuery.startDate || !this.completedTasksQuery.endDate
                    || (this.completedTasksQuery.projectIds && this.completedTasksQuery.projectIds.length > 0)
                    || !queryEnd || Number.isNaN(queryEnd.getTime())
                    || queryEnd.getTime() < todayStart.getTime()) {
                    this.completedTasksQuery = this.buildCompletedTaskQueryFromDateFilter();
                }
                this.renderTaskList();
                if (!this.hasCompletedTasksCache(this.completedTasksQuery)) {
                    void this.refreshCompletedTasksInline();
                }
                return;
            }
            this.renderTaskList();
        };

        const searchField = searchRow.createDiv("dida-task-search-field");
        const searchInput = searchField.createEl("input", {
            type: "text",
            cls: "dida-task-search-input",
            placeholder: this.taskStatusFilter === "completed" ? this.t("taskView.searchCompleted") : this.t("taskView.searchTasks")
        });
        searchInput.value = this.searchQuery;
        searchInput.addEventListener("compositionstart", () => { this.isComposing = true; });
        searchInput.addEventListener("compositionend", (e: any) => {
            this.isComposing = false;
            this.debouncedSearch((e.target as HTMLInputElement).value);
        });
        searchInput.addEventListener("input", (e: any) => {
            if (!this.isComposing) this.debouncedSearch((e.target as HTMLInputElement).value);
        });
        const clearBtn = searchField.createEl("button", { cls: "dida-task-search-clear" });
        clearBtn.type = "button";
        clearBtn.setAttribute("aria-label", this.t("taskView.clearFilters"));
        setIconElement(clearBtn, "x");
        clearBtn.onclick = () => {
            searchInput.value = "";
            this.debouncedSearch("");
        };

    }

    renderTaskFilterBar(container: HTMLElement) {
        this.syncTaskHeaderStickyOffset();
        const filterBar = container.createDiv("dida-task-filter-bar");
        filterBar.addClass("is-task-composer-open");
        const searchContainer = filterBar.createDiv("dida-task-list-search");
        const searchInputWrap = searchContainer.createDiv("dida-search-input-wrap");
        const searchInput = searchInputWrap.createEl("input", {
            type: "text",
            cls: "dida-search-input",
            placeholder: this.t("taskView.composerPlaceholder")
        });
        searchInput.value = this.taskComposerTitle;

        // 输入框左侧的浅色加号：提示这里是"新建任务"，不是搜索框。
        const leadingIcon = searchInputWrap.createSpan({ cls: "dida-task-composer-leading" });
        leadingIcon.setAttribute("aria-hidden", "true");
        setIconElement(leadingIcon, "plus");
        searchInputWrap.insertBefore(leadingIcon, searchInput);

        const clearBtn = searchInputWrap.createEl("button", {
            cls: "dida-search-clear-btn"
        });
        clearBtn.type = "button";
        clearBtn.setAttribute("aria-label", this.t("taskView.clearComposerInput"));
        setIconElement(clearBtn, "x");

        // 清空按钮只在输入框有内容时出现
        const shellSyncers: Array<() => void> = [];
        const updateClearButton = () => {
            clearBtn.setCssStyles({ display: searchInput.value.length > 0 ? "flex" : "none" });
        };
        updateClearButton();
        shellSyncers.push(() => {
            if (searchInput.value !== this.taskComposerTitle) searchInput.value = this.taskComposerTitle;
            updateClearButton();
        });

        searchInput.addEventListener("compositionstart", () => {
            this.isComposing = true;
        });
        searchInput.addEventListener("compositionend", (e: any) => {
            this.isComposing = false;
            this.taskComposerTitle = (e.target as HTMLInputElement).value;
            updateClearButton();
        });
        searchInput.addEventListener("input", (e: any) => {
            if (!this.isComposing) this.taskComposerTitle = (e.target as HTMLInputElement).value;
            updateClearButton();
        });
        // 只清空输入框（取消新增是旧版本的功能，Esc 仍然保留取消行为）
        clearBtn.addEventListener("click", () => {
            this.taskComposerTitle = "";
            searchInput.value = "";
            updateClearButton();
            searchInput.focus();
        });

        // 样式可以在设置里分别给电脑端 / 移动端选「简略」或「详细」（默认电脑端简略、移动端详细）。
        // 简略：保持一行矮输入框，日期/更多选项图标固定在右侧，没有发送按钮；
        // 详细：始终展开，显示日期、分类、标签和发送按钮。
        const isDesktopComposer = !Platform.isMobile;
        const configuredComposerStyle = isDesktopComposer
            ? this.plugin.settings.taskComposerStyleDesktop
            : this.plugin.settings.taskComposerStyleMobile;
        const isCompactComposer = configuredComposerStyle
            ? configuredComposerStyle === "compact"
            : isDesktopComposer;
        if (isCompactComposer) {
            searchInputWrap.addClass("is-composer-inline");
        } else {
            searchInputWrap.addClass("is-composer-expanded");
        }

        // 输入框固定用于创建任务，项目/日期/提交按钮始终可用
        {
            const projects = this.plugin.getAvailableProjectConfigs().map(project => ({ id: project.id, name: project.name }));
            const availableProjects = projects.length > 0 ? projects : [{ id: "inbox", name: INBOX_PROJECT_NAME }];
            if (!availableProjects.some(project => project.id === this.taskComposerProjectId)) {
                this.taskComposerProjectId = availableProjects[0].id;
            }

            const composerActions = searchInputWrap.createDiv(
                isCompactComposer ? "dida-task-composer-inline-actions" : "dida-task-composer-actions"
            );
            // 简略：向下箭头打开「优先级 / 分类 / 标签」菜单；详细：文件夹图标直接选分类。
            const projectBtn = composerActions.createEl("button", {
                cls: isCompactComposer ? "dida-task-composer-chevron" : "dida-task-composer-project"
            });
            projectBtn.type = "button";
            if (isCompactComposer) {
                projectBtn.setAttribute("aria-label", this.t("taskView.composerMoreOptions"));
                setIconElement(projectBtn, "chevron-down");
                projectBtn.onclick = () => {
                    if (this.composerMenu) {
                        this.closeComposerMenu();
                        return;
                    }
                    this.openComposerMenu(projectBtn, availableProjects);
                };
            } else {
                const updateProjectButton = () => {
                    const project = availableProjects.find(item => item.id === this.taskComposerProjectId) || availableProjects[0];
                    projectBtn.setAttribute("aria-label", this.t("taskView.addToProjectLabel", { name: this.plugin.getProjectDisplayName(project.name) }));
                    setIconElement(projectBtn, "folder");
                };
                updateProjectButton();
                shellSyncers.push(updateProjectButton);
                projectBtn.onclick = () => {
                    if (this.composerMenu) {
                        this.closeComposerMenu();
                        return;
                    }
                    this.openComposerMenu(projectBtn, availableProjects, {
                        sections: { priority: false, project: true, tags: false },
                        inlineProject: true,
                        onProjectChange: updateProjectButton
                    });
                };
            }

            // 详细样式：标签按钮（选中的标签随新任务一起提交）。
            if (!isCompactComposer) {
                const tagsBtn = composerActions.createEl("button", { cls: "dida-task-composer-tags" });
                tagsBtn.type = "button";
                const updateTagsButton = () => {
                    const tags = this.taskComposerTags;
                    tagsBtn.empty();
                    setIconElement(tagsBtn, "tag");
                    tagsBtn.toggleClass("is-active", tags.length > 0);
                    tagsBtn.setAttribute("aria-label", tags.length
                        ? `${this.t("taskContextMenu.tags")}: ${tags.join(", ")}`
                        : this.t("taskContextMenu.tags"));
                };
                updateTagsButton();
                shellSyncers.push(updateTagsButton);
                tagsBtn.onclick = () => {
                    if (this.composerTagMenu) {
                        this.closeComposerTagMenu();
                        return;
                    }
                    const menu = new TaskTagMenu({
                        plugin: this.plugin,
                        anchorRect: tagsBtn.getBoundingClientRect(),
                        align: "right",
                        anchorEl: tagsBtn,
                        centerOnPhone: false,
                        initialTags: this.taskComposerTags,
                        existingTags: collectExistingTags(this.plugin),
                        onChange: (tags) => {
                            this.taskComposerTags = tags.slice();
                            updateTagsButton();
                        },
                        onClose: () => {
                            if (this.composerTagMenu === menu) this.composerTagMenu = null;
                        }
                    });
                    this.composerTagMenu = menu;
                    menu.open();
                };
            }

            const dateBtn = composerActions.createEl("button", { cls: "dida-task-composer-date" });
            dateBtn.type = "button";
            composerActions.insertBefore(dateBtn, projectBtn);
            // 简略只显示圆形日历图标（设置过日期就变蓝）；详细仍带日期文字。
            const updateDateButton = () => {
                const overdue = this.isTaskComposerScheduleOverdue();
                const scheduled = !!(this.taskComposerSchedule?.startDate || this.taskComposerSchedule?.dueDate);
                dateBtn.empty();
                if (isCompactComposer) {
                    setIconElement(dateBtn, "calendar-days");
                    dateBtn.toggleClass("is-scheduled", scheduled && !overdue);
                    dateBtn.setAttribute("aria-label", scheduled ? this.getTaskComposerScheduleLabel() : this.t("taskView.setDateAndTime"));
                } else {
                    setTextWithIcon(dateBtn, this.getTaskComposerScheduleLabel(), "calendar-days");
                    dateBtn.removeClass("is-scheduled");
                    dateBtn.setAttribute("aria-label", this.t("taskView.setDateAndTime"));
                }
                dateBtn.toggleClass("is-overdue", overdue);
            };
            updateDateButton();
            shellSyncers.push(updateDateButton);
            dateBtn.onclick = () => {
                if (this.shouldSkipReopen(dateBtn)) return;
                new DatePickerModal(
                    this.app,
                    this.taskComposerSchedule?.startDate || this.taskComposerSchedule?.dueDate || null,
                    async (value) => {
                        this.taskComposerSchedule = {
                            startDate: value.startDate ? value.startDate.toISOString() : null,
                            dueDate: value.dueDate ? value.dueDate.toISOString() : null,
                            isAllDay: value.isAllDay,
                            repeatFlag: value.repeatFlag || null
                        };
                        updateDateButton();
                    },
                    dateBtn,
                    this.plugin,
                    null,
                    {
                        initialSchedule: this.taskComposerSchedule,
                        scopeElement: this.containerEl,
                        popupClass: "dida-sidebar-date-popup",
                        withOverlay: false,
                        onClose: () => {
                            this.lastPopupClose = { anchor: dateBtn, at: Date.now() };
                        }
                    }
                ).open();
            };

            // 详细样式：优先级按钮（旗帜颜色与右键菜单一致）。
            if (!isCompactComposer) {
                const priorityBtn = composerActions.createEl("button", { cls: "dida-task-composer-priority" });
                priorityBtn.type = "button";
                const getComposerPriorityLabel = () => {
                    switch (this.taskComposerPriority) {
                        case 5: return this.t("taskContextMenu.priorityHigh");
                        case 3: return this.t("taskContextMenu.priorityMedium");
                        case 1: return this.t("taskContextMenu.priorityLow");
                        default: return this.t("taskContextMenu.priorityNone");
                    }
                };
                const updatePriorityButton = () => {
                    const priority = this.taskComposerPriority;
                    priorityBtn.empty();
                    setIconElement(priorityBtn, "flag");
                    priorityBtn.removeClass("is-priority-high", "is-priority-medium", "is-priority-low", "is-priority-none");
                    priorityBtn.addClass(priority === 5
                        ? "is-priority-high"
                        : priority === 3
                            ? "is-priority-medium"
                            : priority === 1
                                ? "is-priority-low"
                                : "is-priority-none");
                    priorityBtn.setAttribute("aria-label", `${this.t("taskContextMenu.priority")}: ${getComposerPriorityLabel()}`);
                };
                updatePriorityButton();
                shellSyncers.push(updatePriorityButton);
                priorityBtn.onclick = () => {
                    if (this.composerMenu) {
                        this.closeComposerMenu();
                        return;
                    }
                    this.openComposerMenu(priorityBtn, availableProjects, {
                        sections: { priority: true, project: false, tags: false },
                        onPriorityChange: updatePriorityButton
                    });
                };
                composerActions.insertBefore(priorityBtn, projectBtn);
            }

            let submitBtn: HTMLButtonElement | null = null;
            const submitTask = async () => {
                const title = this.taskComposerTitle.trim();
                if (!title) {
                    new Notice(this.t("modal.addTask.titleEmpty"));
                    searchInput.focus();
                    return;
                }
                if (this.isTaskComposerSubmitting) return;
                const project = availableProjects.find(item => item.id === this.taskComposerProjectId) || availableProjects[0];
                this.isTaskComposerSubmitting = true;
                if (submitBtn) submitBtn.disabled = true;
                try {
                    // addTask 在首个 await 前同步加入任务并刷新列表，输入框立即重置，不等保存/远端创建
                    const pending = this.plugin.addTask(title, project.name, project.id, true, null, this.taskComposerSchedule || this.createDefaultTaskComposerSchedule(), this.taskComposerPriority, this.taskComposerTags);
                    this.resetTaskComposer();
                    await pending;
                } catch (error: any) {
                    this.isTaskComposerSubmitting = false;
                    if (submitBtn) submitBtn.disabled = false;
                    new Notice(error?.message || this.t("taskView.addTaskFailed"));
                }
            };

            // 简略样式没有"添加"按钮：输入框里按 Enter 提交（详细样式保留按钮）。
            if (!isCompactComposer) {
                submitBtn = composerActions.createEl("button", { text: this.t("modal.addTask.primary"), cls: "dida-task-composer-submit mod-cta" });
                submitBtn.type = "button";
                submitBtn.onclick = () => void submitTask();
            }
            searchInput.addEventListener("keydown", event => {
                if (event.key === "Escape") {
                    event.preventDefault();
                    this.resetTaskComposer();
                } else if (event.key === "Enter" && !event.isComposing && !this.isComposing) {
                    event.preventDefault();
                    void submitTask();
                }
            });
            shellSyncers.push(() => {
                if (submitBtn) submitBtn.disabled = this.isTaskComposerSubmitting;
            });
        }
        this.composerShellSyncHandlers = shellSyncers;
    }

    /** 任务行左侧的清单颜色条：只画滴答里用户真正设置过颜色的清单（含自定义颜色的收集箱），默认色清单不画。 */
    private appendTaskProjectColorStrip(item: HTMLElement, task: DidaTask) {
        const info = this.plugin.resolveTaskProjectInfo(task);
        const color = this.plugin.getProjectColor(info.id, info.name);
        if (!color) return;
        item.style.setProperty("--dida-task-project-color", color);
        const strip = item.createSpan({ cls: "dida-task-project-strip" });
        strip.setAttribute("aria-hidden", "true");
    }

    private getAbandonedTasksForArchive(): DidaTask[] {
        return (this.plugin.settings.tasks || [])
            .filter((task): task is DidaTask => {
                if (!task || !this.plugin.isTaskListItem(task) || !isTaskAbandoned(task)) return false;
                const projectInfo = this.plugin.resolveTaskProjectInfo(task);
                if (!this.plugin.settings.showArchivedProjects && projectInfo.isArchived) return false;
                if (!this.plugin.isProjectVisible(projectInfo.id, projectInfo.name)) return false;
                return true;
            })
            .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0 as any).getTime()
                - new Date(a.updatedAt || a.createdAt || 0 as any).getTime());
    }

    private getDeletedTasksForArchive(): DidaTask[] {
        return (this.plugin.settings.deletedTasks || [])
            .filter((task): task is DidaTask => !!task && this.plugin.isTaskListItem(task))
            .sort((a, b) => new Date(b.deletedAt || b.updatedAt || 0 as any).getTime()
                - new Date(a.deletedAt || a.updatedAt || 0 as any).getTime());
    }

    private filterArchivedTasksForSearch(tasks: DidaTask[]): DidaTask[] {
        if (!this.searchQuery || !this.searchQuery.trim()) return tasks;
        const query = this.searchQuery.toLowerCase().trim();
        return tasks.filter(task => [task.title, task.content, task.desc, task.projectName]
            .some(value => String(value || "").toLowerCase().includes(query)));
    }

    resolveVisibleRootTask(task: DidaTask, taskByKey: Map<string, DidaTask>) {
        let current = task;
        const seen = new Set<string>();
        while (current.parentId) {
            const key = getDidaTaskTreeKey(current);
            if (key) {
                if (seen.has(key)) break;
                seen.add(key);
            }
            const parent = taskByKey.get(current.parentId);
            if (!parent || parent.status === 2) break;
            current = parent;
        }
        return current;
    }

    /** 收集容器内由 keyed 协调管理的直接子节点（用于复用已有组/行根节点）。 */
    private collectKeyedChildren(container: HTMLElement): Map<string, HTMLElement> {
        const map = new Map<string, HTMLElement>();
        for (const child of Array.from(container.children || [])) {
            const el = child as HTMLElement;
            if (!el.hasAttribute("data-keyed-managed")) continue;
            const key = el.getAttribute("data-keyed-key");
            if (key) map.set(key, el);
        }
        return map;
    }

    /** 重新绑定元素上的监听器：先 abort 上一轮，避免增量 patch 反复叠加监听。 */
    private rebindElement(element: Element, binder: (signal: AbortSignal) => void): void {
        this.elementAbortControllers.get(element)?.abort();
        const controller = new AbortController();
        this.elementAbortControllers.set(element, controller);
        binder(controller.signal);
    }

    /** 给复用根节点发一个新的 abort 控制器信号：重建内部前先中止上一轮根级监听。 */
    private nextElementAbortController(element: Element): AbortSignal {
        this.elementAbortControllers.get(element)?.abort();
        const controller = new AbortController();
        this.elementAbortControllers.set(element, controller);
        return controller.signal;
    }

    /** 列表 / 日视图共用：任务已关联 Markdown 笔记时显示可点击的链接图标。 */
    private createLinkedMarkdownButton(task: DidaTask): HTMLButtonElement | null {
        if (!task?.didaId || !this.plugin.hasLinkedMarkdownFile(task.didaId)) return null;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "dida-linked-markdown-btn";
        const label = this.t("taskView.linkedMarkdown");
        button.setAttribute("aria-label", label);
        if (typeof setTooltip === "function") setTooltip(button, label);
        setIconElement(button, "link");
        button.onmousedown = (event) => event.stopPropagation();
        button.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            void this.plugin.jumpToDidaIdInFile(task.didaId!, button);
        };
        return button;
    }

    private buildTaskRowSignature(
        task: DidaTask,
        taskKey: string,
        depth: number,
        scope: string,
        children: DidaTask[],
        matchedTaskKeys: Set<string> | null,
        forceExpandedTaskKeys: Set<string> | null
    ): string {
        let projectColor = "";
        try {
            const info = this.plugin.resolveTaskProjectInfo(task);
            projectColor = this.plugin.getProjectColor(info.id, info.name) || "";
        } catch (e) { }
        const collapsedStates = this.plugin.settings.childTaskCollapsedStates || {};
        const collapsed = resolveDidaTaskCollapsedState(task, children.length, collapsedStates);
        const explicitlyCollapsed = !!taskKey
            && Object.prototype.hasOwnProperty.call(collapsedStates, taskKey)
            && collapsedStates[taskKey] === true;
        const expanded = !collapsed || (!explicitlyCollapsed && !!taskKey && !!forceExpandedTaskKeys?.has(taskKey));
        return JSON.stringify([
            buildTaskSignature(task),
            taskKey,
            depth,
            scope,
            matchedTaskKeys ? matchedTaskKeys.has(taskKey) : true,
            expanded,
            this.plugin.hasLinkedMarkdownFile(task.didaId),
            children.map((child) => `${getDidaTaskTreeKey(child)}:${child.status === 2 ? 2 : 0}`).join("|"),
            projectColor,
            this.plugin.settings.hideAllDayTimeRange === true,
            this.getLanguage()
        ]);
    }

    /** 构建/更新一条任务行：只重建行内内容，行根节点保留（详情浮层锚点、滚动位置不丢）。 */
    private renderTaskRowRoot(
        taskItem: HTMLElement,
        task: DidaTask,
        taskKey: string,
        depth: number,
        scope: string,
        matchedTaskKeys: Set<string> | null
    ): void {
        taskItem.className = "dida-task-item dida-task-tree-item";
        taskItem.empty();
        this.appendTaskProjectColorStrip(taskItem, task);
        if (depth > 0) taskItem.addClass("dida-task-tree-child");
        taskItem.setAttribute("data-task-id", task.id);
        taskItem.setAttribute("data-task-depth", String(depth));
        if (scope) taskItem.setAttribute("data-task-row-scope", scope);
        else taskItem.removeAttribute("data-task-row-scope");
        if (taskKey) {
            taskItem.setAttribute("data-task-key", taskKey);
        }
        const visualDepth = Math.min(depth, 8);
        taskItem.style.setProperty("--dida-task-depth", String(visualDepth));
        if (visualDepth === 0) taskItem.style.setProperty("--dida-task-project-inset", "8px");
        taskItem.style.paddingLeft = `calc(${visualDepth * 18}px + var(--dida-task-project-inset, 0px))`;
        if (!Platform.isMobile) taskItem.setAttribute("draggable", "true");
        else taskItem.removeAttribute("draggable");
        if (matchedTaskKeys && taskKey && !matchedTaskKeys.has(taskKey)) {
            taskItem.addClass("dida-task-filter-context");
        }
        if (taskKey && this.selection.isSelected(taskKey)) taskItem.addClass("is-task-selected");

        this.rebindElement(taskItem, (signal) => {
            taskItem.addEventListener("contextmenu", (event) => {
                if (event.target instanceof Element && event.target.closest("input, textarea, button")) return;
                event.preventDefault();
                event.stopPropagation();
                if (Platform.isMobile) {
                    // 长按 = 进入多选；吞掉长按后续的合成 click，避免刚选中的行又被取消。
                    this.selection.beginLongPressSelection(task);
                    return;
                }
                this.selection.selectFromContextMenu(task);
                this.openTaskContextMenu(task, taskItem, event);
            }, { signal });
            taskItem.addEventListener("click", (event) => this.selection.handleTaskRowSelectionClick(event, task), { capture: true, signal });
            taskItem.addEventListener("dragstart", (e) => {
                e.stopPropagation();
                taskItem.classList.add("dragging");
                if (e.dataTransfer) {
                    e.dataTransfer.effectAllowed = "copyMove";
                    e.dataTransfer.setData("application/x-dida-task", task.id);
                    if (!Platform.isMobile && task.didaId) {
                        const payload = this._buildDidaTaskDragPayload(task);
                        if (payload) {
                            e.dataTransfer.setData("text/plain", payload);
                            taskItem.classList.add("dida-task-dragging");
                        }
                    }
                }
            }, { signal });
            taskItem.addEventListener("dragend", (e) => {
                e.stopPropagation();
                taskItem.classList.remove("dragging");
                if (taskItem.classList.contains("dida-task-dragging")) {
                    taskItem.classList.remove("dida-task-dragging");
                    setTimeout(() => this._collapseActiveMarkdownEditorSelectionAfterSidebarTaskDrop(), 0);
                }
                taskItem.classList.remove("dida-task-drop-parent-target");
                document.querySelectorAll(".dida-project-header").forEach((h) => h.classList.remove("drag-over"));
                document.querySelectorAll(".dida-task-drop-parent-target").forEach((h) => h.classList.remove("dida-task-drop-parent-target"));
            }, { signal });
            taskItem.addEventListener("dragover", (e) => {
                if (!e.dataTransfer?.types.includes("application/x-dida-task")) return;
                const draggedTaskId = e.dataTransfer.getData("application/x-dida-task");
                if (!draggedTaskId || draggedTaskId === task.id || draggedTaskId === task.didaId) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "move";
                taskItem.classList.add("dida-task-drop-parent-target");
            }, { signal });
            taskItem.addEventListener("dragleave", (e) => {
                e.stopPropagation();
                if (e.target === taskItem || !taskItem.contains(e.relatedTarget as Node | null)) {
                    taskItem.classList.remove("dida-task-drop-parent-target");
                }
            }, { signal });
            taskItem.addEventListener("drop", async (e) => {
                const draggedTaskId = e.dataTransfer?.getData("application/x-dida-task");
                if (!draggedTaskId) return;
                e.preventDefault();
                e.stopPropagation();
                taskItem.classList.remove("dida-task-drop-parent-target");
                const draggedTask = (this.plugin.settings.tasks || []).find((item) => item.id === draggedTaskId || item.didaId === draggedTaskId);
                if (!draggedTask) return;
                try {
                    await this.plugin.reparentTask(draggedTask, task);
                    new Notice(this.t("taskView.setAsSubtaskOf", { title: task.title || this.t("taskView.targetTask") }));
                } catch (error: any) {
                    new Notice(error?.message || this.t("taskView.subtaskSetFailed"));
                }
            }, { signal });
        });

        const mainRow = taskItem.createDiv("dida-task-main-row");
        const leftContent = mainRow.createDiv("dida-task-left-content");
        const rightButtons = mainRow.createDiv("dida-task-right-buttons");

        // 多选模式下替代完成勾选框（仿滴答原版：未选为空圈，选中为蓝色勾）。
        const selectMarker = leftContent.createSpan({ cls: "dida-task-select-marker" });
        setIconElement(selectMarker, "check");

        const checkbox = createTaskCheckbox(task, {
            onChange: debounce(() => {
                const idx = this.resolveTaskOriginalIndex(task);
                if (idx === -1) {
                    new Notice(this.t("taskView.notFoundToggle"));
                    return;
                }
                this.toggleTask(idx);
            }, 200)
        });
        leftContent.appendChild(checkbox);

        const titleSpan = renderTaskTitleElement(leftContent, task, {
            completedClass: "dida-task-completed",
            titleClass: "dida-task-title",
            clickable: true,
            onClick: () => this.toggleTaskDetails(taskItem, task)
        });

        this.updateTaskRowRepeatRule(taskItem, task);
        (taskItem as any).__didaTask = task;

        const reminderInfo = getTaskRowTimeLabel(task, {
            allDayLabel: this.t("schedule.allDay"),
            hideAllDayTimeRange: this.plugin.settings.hideAllDayTimeRange
        });
        if (reminderInfo) {
            const reminderSpan = document.createElement("span");
            reminderSpan.className = "dida-task-reminder-inline";
            reminderSpan.addClass("dida-inline-flex-center");
            setTextWithIcon(reminderSpan, reminderInfo, "timer", { textFirst: true });
            const repeatDiv = taskItem.querySelector(".dida-task-repeat-rule");
            const timeMetaDiv = repeatDiv || document.createElement("div");
            if (!repeatDiv) {
                timeMetaDiv.className = "dida-task-repeat-rule";
                taskItem.appendChild(timeMetaDiv);
            }
            timeMetaDiv.appendChild(reminderSpan);
            reminderSpan.setAttribute("role", "button");
            reminderSpan.onclick = (event) => {
                event.stopPropagation();
                const idx = this.resolveTaskOriginalIndex(task);
                if (idx === -1) {
                    new Notice(this.t("taskView.notFoundTime"));
                    return;
                }
                new DatePickerModal(this.app, task.startDate || task.dueDate || null, async (value) => {
                    await this.updateTaskSchedule(idx, value);
                }, reminderSpan, this.plugin, idx, { popupClass: "dida-sidebar-date-popup" }).open();
            };
            const dateState = getSharedTaskRowDateState(task);
            timeMetaDiv.classList.toggle("is-overdue", dateState === "overdue");
            timeMetaDiv.classList.toggle("is-today", dateState === "today");
        }

        this.updateTaskRowSubtaskCount(taskItem, task);
        this.updateTaskRowChildCount(taskItem, task);
        this.renderTaskTagChips(taskItem, task);

        // 无日期的任务不显示日期按钮，避免每行右侧多出一个“点击设置开始时间”的图标
        const rowDateValue = task.dueDate || task.startDate;
        if (rowDateValue) {
            const dateSpan = rightButtons.createEl("span", { cls: "dida-task-due-date" });
            try {
                dateSpan.textContent = this.formatTaskRowScheduleLabel(task);
                const dateState = getSharedTaskRowDateState(task);
                if (dateState === "overdue") dateSpan.classList.add("overdue");
                else if (dateState === "today") dateSpan.classList.add("today");
            } catch (e) {
                dateSpan.textContent = "";
            }

            dateSpan.addClass("dida-clickable-date");
            dateSpan.setAttribute("aria-label", this.t("taskView.setStartTime"));
            dateSpan.onclick = (e) => {
                e.stopPropagation();
                const idx = this.resolveTaskOriginalIndex(task);
                if (idx === -1) {
                    new Notice(this.t("taskView.notFoundTime"));
                    return;
                }
                new DatePickerModal(this.app, task.startDate || task.dueDate || null, async (value) => {
                    await this.updateTaskSchedule(idx, value);
                }, e.currentTarget as HTMLElement, this.plugin, idx, { popupClass: "dida-sidebar-date-popup" }).open();
            };
        }

        const linkedMarkdownBtn = this.createLinkedMarkdownButton(task);
        if (linkedMarkdownBtn) rightButtons.appendChild(linkedMarkdownBtn);

        // 同步状态图标只在异常时显示：已绑定滴答的正常任务不渲染，避免每行右侧多一个常驻图标
        if (task.syncPlacementPending) {
            const syncStatusSpan = rightButtons.createEl("span", { cls: "dida-focus-status pending" });
            syncStatusSpan.setAttribute("aria-label", this.t("taskView.placementSyncing"));
            setIconElement(syncStatusSpan, "git-branch-plus");
        } else if (task.syncPlacementError) {
            const syncStatusSpan = rightButtons.createEl("span", { cls: "dida-focus-status error" });
            syncStatusSpan.setAttribute("aria-label", task.syncPlacementError);
            setIconElement(syncStatusSpan, "cloud-alert");
        } else if (!task.didaId) {
            const syncStatusSpan = rightButtons.createEl("span", { cls: "dida-focus-status unsynced" });
            syncStatusSpan.setAttribute("aria-label", this.t("taskView.status.unsynced"));
            setIconElement(syncStatusSpan, "cloud-alert");
        }
    }

    private collectTaskRowEntries(
        container: HTMLElement,
        existingRows: Map<string, HTMLElement>,
        rootTasks: DidaTask[],
        childrenByParentId: Map<string, DidaTask[]>,
        renderableTaskKeys: Set<string> | null,
        matchedTaskKeys: Set<string> | null,
        forceExpandedTaskKeys: Set<string> | null,
        depth: number = 0,
        ancestors: Set<string> = new Set()
    ): KeyedNodeEntry[] {
        const entries: KeyedNodeEntry[] = [];
        const scope = container.getAttribute("data-task-row-scope") || "";
        const visit = (task: DidaTask, currentDepth: number, currentAncestors: Set<string>) => {
            const taskKey = getDidaTaskTreeKey(task);
            if (!taskKey) return;
            if (renderableTaskKeys && !renderableTaskKeys.has(taskKey)) return;
            if (currentAncestors.has(taskKey)) return;
            const nextAncestors = new Set(currentAncestors);
            nextAncestors.add(taskKey);
            const children = (childrenByParentId.get(taskKey) || []).filter((child) => {
                const childKey = getDidaTaskTreeKey(child);
                return !renderableTaskKeys || (!!childKey && renderableTaskKeys.has(childKey));
            });
            const composite = `row::${taskKey}`;
            let taskItem = existingRows.get(composite) || null;
            if (!taskItem) {
                taskItem = this.containerEl.ownerDocument.createElement("div");
                existingRows.set(composite, taskItem);
            }
            const signature = this.buildTaskRowSignature(
                task,
                taskKey,
                currentDepth,
                scope,
                children,
                matchedTaskKeys,
                forceExpandedTaskKeys
            );
            if (taskItem.getAttribute("data-render-signature") !== signature || !taskItem.classList.contains("dida-task-tree-item")) {
                this.renderTaskRowRoot(taskItem, task, taskKey, currentDepth, scope, matchedTaskKeys);
                taskItem.setAttribute("data-render-signature", signature);
            }
            entries.push({ key: taskKey, kind: "row", element: taskItem });
            this.selection.recordRenderedRowKey(taskKey);

            const collapsedStates = this.plugin.settings.childTaskCollapsedStates || {};
            const collapsed = resolveDidaTaskCollapsedState(task, children.length, collapsedStates);
            const explicitlyCollapsed = Object.prototype.hasOwnProperty.call(collapsedStates, taskKey)
                && collapsedStates[taskKey] === true;
            const shouldExpandChildren = !collapsed || (!explicitlyCollapsed && !!forceExpandedTaskKeys?.has(taskKey));
            if (!shouldExpandChildren) return;
            for (const child of children) {
                visit(child, currentDepth + 1, nextAncestors);
            }
        };
        rootTasks.forEach((task) => visit(task, depth, ancestors));
        return entries;
    }

    /** 渲染/协调项目分组、日期分组、归档区或"所有任务"虚拟清单，全部按 key 复用根节点。 */
    private renderTaskRowsIntoContainer(
        container: HTMLElement,
        rootTasks: DidaTask[],
        childrenByParentId: Map<string, DidaTask[]>,
        renderableTaskKeys: Set<string>,
        matchedTaskKeys: Set<string>,
        forceExpandedTaskKeys: Set<string> | null
    ): void {
        const existingRows = this.collectKeyedChildren(container);
        const entries = this.collectTaskRowEntries(
            container,
            existingRows,
            rootTasks,
            childrenByParentId,
            renderableTaskKeys,
            matchedTaskKeys,
            forceExpandedTaskKeys
        );
        reconcileKeyedChildren(container, entries);
    }

    private buildKeyedHeader(existing: Map<string, HTMLElement>, kind: string, key: string, className: string): HTMLElement {
        const composite = `${kind}::${key}`;
        let header = existing.get(composite);
        if (!header) {
            header = this.containerEl.ownerDocument.createElement("div");
            existing.set(composite, header);
        }
        header.className = className;
        header.empty();
        return header;
    }

    private buildKeyedTaskContainer(existing: Map<string, HTMLElement>, kind: string, key: string, className: string, scope: string): HTMLElement {
        const composite = `${kind}::${key}`;
        let container = existing.get(composite);
        if (!container) {
            container = this.containerEl.ownerDocument.createElement("div");
            existing.set(composite, container);
        }
        container.className = className;
        container.setAttribute("data-task-row-scope", scope);
        return container;
    }

    private buildEmptyStateEntry(existing: Map<string, HTMLElement>, kind: string, text: string): KeyedNodeEntry {
        const composite = `${kind}::state`;
        let el = existing.get(composite);
        if (!el) {
            el = this.containerEl.ownerDocument.createElement("p");
            existing.set(composite, el);
        }
        el.className = "dida-empty-state";
        el.textContent = text;
        return { key: "state", kind, element: el };
    }

    private renderTaskHeader(container: HTMLElement): void {
        const header = container.createDiv("dida-task-header");
        // 关闭后连同图标与「滴答清单 / TickTick」标题一起隐藏，只保留右侧按钮。
        if (this.plugin.settings.showTaskViewHeaderLogo !== false) {
            const headerTitle = header.createEl("h3");
            setTextWithIcon(headerTitle, this.t("taskView.headerTitle"), "circle-check-big");
        }

        const headerControls = header.createDiv("dida-task-header-controls");

        const viewToggleBtn = headerControls.createEl("button", {
            cls: "dida-timeline-btn dida-time-block-toggle-btn"
        });

        if (this.viewMode === "note") {
            setIconElement(viewToggleBtn, "list-checks");
            viewToggleBtn.setAttribute("aria-label", this.t("taskView.switchToList"));
        } else if (this.viewMode === "timeblock") {
            setIconElement(viewToggleBtn, "list-checks");
            viewToggleBtn.setAttribute("aria-label", this.t("taskView.switchToList"));
        } else {
            setIconElement(viewToggleBtn, "align-start-vertical");
            viewToggleBtn.setAttribute("aria-label", this.t("taskView.switchToTimeBlock"));
        }
        viewToggleBtn.onclick = async () => {
            if (this.viewMode === "note") {
                this.viewMode = "task";
                this.renderTaskList();
            } else {
                this.toggleViewMode();
            }
        };

        if (this.plugin.settings.enableDidaNoteSync) {
            const noteSyncBtn = headerControls.createEl("button", {
                cls: "dida-focus-btn dida-note-sync-btn"
            });
            setIconElement(noteSyncBtn, "notebook-tabs");
            noteSyncBtn.setAttribute("aria-label", this.t("taskView.viewNotes"));
            noteSyncBtn.onclick = async () => {
                if (this.plugin.isPluginActivated) {
                    this.viewMode = "note";
                    await this.renderTaskList();
                } else {
                    await this.checkPluginStatusAndNotify();
                }
            };
        }

        const syncBtn = headerControls.createEl("button", {
            cls: "dida-focus-btn"
        });
        setIconElement(syncBtn, "refresh-cw");
        this.syncButtonEl = syncBtn;
        this.applySyncButtonState(syncBtn);
        syncBtn.onclick = async () => {
            await this.plugin.safeManualSync();
        };

        if (!Platform.isMobile && this.plugin.settings.showTimelineEntry !== false) {
            const timelineBtn = headerControls.createEl("button", {
                cls: "dida-timeline-btn"
            });
            setIconElement(timelineBtn, "calendar-check");
            timelineBtn.setAttribute("aria-label", this.t("taskView.openTimeline"));
            timelineBtn.onclick = async () => {
                this.plugin.showTimelineView();
            };
        }

        if (!Platform.isMobile) {
            const quadrantBtn = headerControls.createEl("button", {
                cls: "dida-timeline-btn dida-quadrant-toggle-btn"
            });
            setIconElement(quadrantBtn, "layout-grid");
            quadrantBtn.setAttribute("aria-label", this.t("taskView.openQuadrant"));
            quadrantBtn.onclick = async () => {
                this.plugin.showQuadrantView();
            };
        }

        if (!Platform.isMobile && this.plugin.settings.showPomodoroEntry !== false) {
            const pomodoroToggleBtn = headerControls.createEl("button", {
                cls: "dida-timeline-btn dida-pomodoro-toggle-btn"
            });
            setIconElement(pomodoroToggleBtn, "circle-star");
            pomodoroToggleBtn.addEventListener("click", () => {
                void this.pomodoro.togglePomodoroWindow();
            });
            this.pomodoro.bindToggleButton(pomodoroToggleBtn);
        } else {
            this.pomodoro.bindToggleButton(null);
        }
    }

    private getTaskListShellKey(): string {
        const settings = this.plugin.settings;
        return JSON.stringify([
            this.viewMode,
            this.taskStatusFilter,
            !!settings.enableDidaNoteSync,
            !!Platform.isMobile,
            settings.showQuickDateFilters !== false,
            settings.showTimelineEntry !== false,
            settings.showPomodoroEntry !== false,
            settings.showTaskViewHeaderLogo !== false,
            settings.taskComposerStyleDesktop || "",
            settings.taskComposerStyleMobile || "",
            this.getLanguage()
        ]);
    }

    /** 固定外壳里的输入框/按钮原位同步（重置创建框、切换日期筛选时刷新标签与按钮状态）。 */
    private syncTaskShellState(): void {
        for (const handler of this.composerShellSyncHandlers) {
            try { handler(); } catch (e) { }
        }
        try { this.quickDateTabsSync?.(); } catch (e) { }
        this.syncTaskActiveHighlight();
        // 外壳复用后按钮不再随 renderTaskHeader 重建，必须在这里同步旋转/禁用状态。
        this.updateSyncButtonState();
    }

    /** 任务列表固定外壳：标题栏 + 筛选栏 + 快捷日期标签 + 搜索栏只建一次，之后只协调内部任务内容。 */
    private ensureTaskListShell(container: HTMLElement): HTMLElement {
        const shellKey = this.getTaskListShellKey();
        const existingList = container.querySelector(".dida-task-list") as HTMLElement | null;
        if (this.taskListShellKey === shellKey
            && existingList
            && existingList.parentElement === container
            && this.taskListBodyEl
            && this.taskListBodyEl.isConnected) {
            this.syncTaskShellState();
            return this.taskListBodyEl;
        }
        this.closeTaskDetailsPopup();
        this.closeComposerMenu();
        this.closeComposerTagMenu();
        container.empty();
        this.renderTaskHeader(container);
        const taskListContainer = container.createDiv("dida-task-list");
        this.composerShellSyncHandlers = [];
        this.quickDateTabsSync = null;
        this.renderTaskFilterBar(taskListContainer);
        if (this.plugin.settings.showQuickDateFilters !== false) {
            this.renderQuickDateFilterTabs(taskListContainer);
            this.quickDateTabsSync = () => {
                const oldTabs = Array.from(taskListContainer.children).find((child) => child.classList.contains("dida-quick-date-filter-tabs"));
                if (!oldTabs) return;
                const temp = this.containerEl.ownerDocument.createElement("div");
                this.renderQuickDateFilterTabs(temp);
                const fresh = temp.firstElementChild;
                if (fresh) oldTabs.replaceWith(fresh);
            };
        }
        this.renderTaskSearchBar(taskListContainer);
        const body = taskListContainer.createDiv("dida-task-list-body");
        this.taskListBodyEl = body;
        this.taskListShellKey = shellKey;
        this.syncTaskShellState();
        return body;
    }

    async renderTaskList() {
        // 外壳固定、任务内容按 key 增量协调：不再需要排队 / 焦点恢复 / 滚动补偿 / 浮层 park-restore。
        await this.renderTaskListContent();
        this.selection.pruneTaskSelection();
        this.closeOrphanedTaskContextMenu();
        this.syncTaskActiveHighlight();
        // 侧边栏视图据此记住当前模式、日历粒度与列表日期筛选（主编辑区不传回调）。
        this.onViewStateChanged?.(this.viewMode, this.calendarMode, this.dateFilter);
    }

    /** 日历/时间块结构签名：只包含会影响外壳结构的视图状态，不含任务数据。 */
    private buildCalendarStructureKey(): string {
        return JSON.stringify([
            this.selectedDate ? this.selectedDate.getTime() : 0,
            this.calendarDisplayDate ? this.calendarDisplayDate.getTime() : 0,
            this.calendarMode,
            this.showCompletedInCalendar,
            normalizeCalendarColorMode(this.plugin.settings.calendarColorMode),
            this.plugin.settings.tagCatalog || [],
            this.plugin.settings.projectCatalog || [],
            this.plugin.settings.timeBlockStartHour || 0,
            this.calendarCompletedLoading,
            this.calendarCompletedError,
            this.calendarCompletedMonthKey,
            this.getLanguage(),
            this.plugin.settings.hideAllDayTimeRange === true,
            this.plugin.settings.relativeDateStyle || ""
        ]);
    }

    /** 任务节点复用后详情浮层锚点通常还在；只有锚点真的被移除时才关闭，位置变化时重定位。 */
    private syncOpenDetailsAfterCalendarRender(): void {
        const popup = this.taskDetailsPopup;
        if (!popup) return;
        const anchor = popup.getAnchorElement();
        if (!anchor.isConnected) {
            if (!popup.isEditing()) this.closeTaskDetailsPopup();
            return;
        }
        popup.reposition();
    }

    private renderTaskListContent(): void {
        if (this.viewMode === "note" && !this.plugin.settings.enableDidaNoteSync) {
            this.viewMode = "task";
        }
        // 离开日历/时间块视图时关闭「显示方式」浮层，避免挂在 body 的旧锚点上
        if (this.viewMode !== "timeblock") this.closeCalendarColorPanel();
        const container = this.scrollHost;
        container.removeClass("dida-calendar-grid-layout");

        if (this.viewMode === "note" || this.viewMode === "timeblock") {
            const auxShellKey = `aux:${this.getTaskListShellKey()}`;
            const existingList = container.querySelector(".dida-task-list") as HTMLElement | null;
            if (this.taskListShellKey === auxShellKey
                && existingList
                && existingList.parentElement === container) {
                if (this.viewMode === "note") {
                    this.calendarViewEl = null;
                    this.calendarViewKey = "";
                    this.noteSyncPanel.render(existingList);
                } else {
                    this.renderTimeBlockView(existingList);
                }
                return;
            }
            this.taskListShellKey = auxShellKey;
            this.taskListBodyEl = null;
            this.composerShellSyncHandlers = [];
            this.quickDateTabsSync = null;
            this.calendarViewEl = null;
            this.calendarViewKey = "";
            container.empty();
            this.renderTaskHeader(container);
            const listContainer = container.createDiv("dida-task-list");
            if (this.viewMode === "note") {
                this.noteSyncPanel.render(listContainer);
            } else {
                this.renderTimeBlockView(listContainer);
            }
            return;
        }

        const body = this.ensureTaskListShell(container);
        this.renderTaskBody(body);
    }

    private renderTaskBody(body: HTMLElement): void {
        this.selection.beginRenderRows();
        const existing = this.collectKeyedChildren(body);
        const entries: KeyedNodeEntry[] = [];
        const finish = () => reconcileKeyedChildren(body, entries);

        if (this.taskStatusFilter === "completed") {
            this.buildCompletedTasksBodyEntries(existing, entries);
            finish();
            return;
        }

        try {
            if (typeof navigator !== "undefined" && navigator && navigator.onLine === false) {
                entries.push(this.buildEmptyStateEntry(existing, "offline", this.t("taskView.offlineUnavailable")));
                finish();
                return;
            }
        } catch (e) { }

        const taskByKey = this.buildTaskKeyMap();
        const tasks = (this.plugin.settings.tasks || [])
            .map((task, index) => task ? { ...task, originalIndex: index } : task)
            .filter((task) => task
                && this.plugin.isTaskListItem(task)
                && task.status !== 2
                && !isTaskAbandoned(task)
                && !this.isTaskHiddenByAbandonedAncestor(task, taskByKey));
        const hasArchivedTasks = !this.dateFilter && (this.getAbandonedTasksForArchive().length > 0
            || this.getDeletedTasksForArchive().length > 0);
        if (tasks.length === 0 && this.plugin.getProjectCatalog().length === 0 && !hasArchivedTasks) {
            entries.push(this.buildEmptyStateEntry(existing, "empty", this.t("taskView.noTasks")));
            finish();
            return;
        }

        const projectMap = new Map<string, any[]>();
        const projectInfoMap = new Map<string, any>();
        const projectOrder = this.plugin.settings.projectOrder || [];

        if (!this.dateFilter) {
            this.plugin.getAvailableProjectConfigs().forEach((project) => {
                if (!project || !project.name) return;
                if (!this.plugin.settings.showArchivedProjects && project.isArchived) return;
                if (!this.plugin.isProjectVisible(project.id, project.name)) return;
                if (this.searchQuery && this.searchQuery.trim()) {
                    const query = this.searchQuery.toLowerCase().trim();
                    if (!project.name.toLowerCase().includes(query)) return;
                }
                if (!projectMap.has(project.name)) {
                    projectMap.set(project.name, []);
                    projectInfoMap.set(project.name, {
                        name: project.name,
                        id: project.id,
                        isArchived: project.isArchived === true,
                        isLocalOnly: project.isLocalOnly === true
                    });
                }
            });
        }

        const taskTreeIndex = buildDidaTaskTreeIndex(tasks as DidaTask[]);
        const taskByKey2 = new Map<string, DidaTask>();
        tasks.forEach((task) => {
            task.content = typeof task.content === "string" ? task.content : (task.content || "");
            for (const key of getDidaTaskTreeKeys(task as DidaTask)) taskByKey2.set(key, task as DidaTask);
        });

        const matchedTasks: DidaTask[] = [];
        const canIncludeTaskInFilteredTree = (task: DidaTask) => {
            if (!this.plugin.isTaskListItem(task)) return false;
            if (isTaskAbandoned(task)) return false;
            const projectInfo = this.plugin.resolveTaskProjectInfo(task);
            if (!this.plugin.settings.showArchivedProjects && projectInfo.isArchived) return false;
            if (!this.plugin.isProjectVisible(projectInfo.id, projectInfo.name)) return false;
            if (task.status === 2) return false;
            return true;
        };

        const visibleRootKeys = new Set<string>();
        tasks.forEach((task) => {
            const projectInfo = this.plugin.resolveTaskProjectInfo(task);
            const projectName = projectInfo.name;
            const projectId = projectInfo.id;
            const isArchived = projectInfo.isArchived;
            if (!this.plugin.settings.showArchivedProjects && isArchived) return;
            if (!this.plugin.isProjectVisible(projectId, projectName)) return;
            if (!this.taskMatchesCurrentFilters(task as DidaTask, projectName)) return;
            matchedTasks.push(task as DidaTask);
        });

        const filterSets = buildDidaTaskFilterSets(tasks as DidaTask[], matchedTasks, canIncludeTaskInFilteredTree);
        const matchedTaskKeys = filterSets.matchedTaskKeys;
        const renderableTaskKeys = filterSets.renderableTaskKeys;
        const shouldForceExpandMatches = this.hasActiveTaskFilter();
        const forceExpandedTaskKeys = shouldForceExpandMatches ? renderableTaskKeys : null;

        matchedTasks.forEach((task) => {
            const root = this.resolveVisibleRootTask(task as DidaTask, taskByKey2);
            const rootKey = getDidaTaskTreeKey(root);
            if (!rootKey || visibleRootKeys.has(rootKey)) return;
            if (!renderableTaskKeys.has(rootKey)) return;
            visibleRootKeys.add(rootKey);

            const rootProjectInfo = this.plugin.resolveTaskProjectInfo(root);
            const rootProjectName = rootProjectInfo.name;
            if (!projectMap.has(rootProjectName)) {
                projectMap.set(rootProjectName, []);
                projectInfoMap.set(rootProjectName, {
                    name: rootProjectName,
                    id: rootProjectInfo.id,
                    isArchived: rootProjectInfo.isArchived,
                    isLocalOnly: rootProjectInfo.isLocalOnly
                });
            }
            projectMap.get(rootProjectName).push(root);
        });

        if (projectMap.size === 0) {
            if (!this.buildArchivedTaskSectionsEntries(existing, entries, tasks as DidaTask[])) {
                entries.push(this.buildEmptyStateEntry(existing, "empty", this.t("taskView.noTasks")));
            }
            finish();
            return;
        }

        const sortedProjects = Array.from(projectMap.entries()).sort(([nameA, tasksA], [nameB, tasksB]) => {
            return compareProjectGroups(
                { name: nameA, taskCount: tasksA.length },
                { name: nameB, taskCount: tasksB.length },
                projectOrder
            );
        });

        // 按日期筛选：仿滴答按日分组（已过期 / 今天 / 明天 / 日期…），默认全部展开。
        if (this.dateFilter) {
            this.buildDateGroupedEntries(existing, entries, sortedProjects.flatMap(([, projectTasks]) => projectTasks as DidaTask[]), taskTreeIndex.childrenByParentId, renderableTaskKeys, matchedTaskKeys, forceExpandedTaskKeys);
            finish();
            return;
        }

        const allTaskListsKey = "__didafocus_all_task_lists__";
        const allProjectTasks = sortedProjects.flatMap(([, projectTasks]) => projectTasks);
        const showAllTaskLists = this.plugin.settings.showAllTaskLists !== false;
        if (showAllTaskLists && allProjectTasks.length > 0) {
            const allTasksContainer = this.buildKeyedTaskContainer(existing, "group-tasks", allTaskListsKey, "dida-project-tasks", allTaskListsKey);
            const allProjectHeader = this.buildKeyedHeader(existing, "group-header", allTaskListsKey, "dida-project-header dida-all-lists-header");
            const allTitleEl = allProjectHeader.createEl("h4", { cls: "dida-project-title" });
            const allIcon = allTitleEl.createSpan({ cls: "dida-project-title-icon" });
            setIconElement(allIcon, "layers");

            const allRootTaskKeys = new Set(allProjectTasks.map(task => getDidaTaskTreeKey(task)).filter(Boolean) as string[]);
            const allVisibleSubtaskCount = tasks.filter((t) => {
                const key = getDidaTaskTreeKey(t as DidaTask);
                return !!key && matchedTaskKeys.has(key) && !!t.parentId && !allRootTaskKeys.has(key);
            }).length;
            const allDisplayName = this.t("taskView.allTaskLists");
            const allCountText = allVisibleSubtaskCount > 0
                ? `${allDisplayName} (${allProjectTasks.length}+${allVisibleSubtaskCount})`
                : `${allDisplayName} (${allProjectTasks.length})`;
            allTitleEl.createEl("span", { text: allCountText });

            const collapsed = !this.searchQuery && !this.dateFilter && this.plugin.settings.projectCollapsedStates[allTaskListsKey];
            allTasksContainer.classList.toggle("collapsed", !!collapsed);
            allProjectHeader.classList.toggle("collapsed", !!collapsed);
            allTitleEl.onclick = () => this.toggleProjectCollapse(allProjectHeader, allTasksContainer, allTaskListsKey);
            entries.push({ key: allTaskListsKey, kind: "group-header", element: allProjectHeader });
            entries.push({ key: allTaskListsKey, kind: "group-tasks", element: allTasksContainer });
            this.renderTaskRowsIntoContainer(
                allTasksContainer,
                sortDidaTasksForTree(allProjectTasks as DidaTask[]),
                taskTreeIndex.childrenByParentId,
                renderableTaskKeys,
                matchedTaskKeys,
                forceExpandedTaskKeys
            );
        }

        let isFirstProjectGroup = true;
        for (const [projectName, projectTasks] of sortedProjects) {
            const projectInfo = projectInfoMap.get(projectName) || { name: projectName, id: "inbox" };
            const groupKey = String(projectInfo.id || projectName);
            const scope = "project:" + groupKey;
            const tasksContainer = this.buildKeyedTaskContainer(existing, "group-tasks", groupKey, "dida-project-tasks", scope);
            const projectHeader = this.buildKeyedHeader(
                existing,
                "group-header",
                groupKey,
                isFirstProjectGroup ? "dida-project-header dida-group-start" : "dida-project-header"
            );
            isFirstProjectGroup = false;

            const titleEl = projectHeader.createEl("h4", {
                cls: projectInfo.isArchived ? "dida-project-title archived" : "dida-project-title"
            });

            const tasksInProject = tasks.filter(t => {
                let pName = LOCAL_PROJECT_NAME;
                if (t.projectName && t.projectId) {
                    pName = t.projectName;
                } else if (t.projectId) {
                    pName = (t.projectId === "inbox" || t.projectId.includes("inbox")) ? INBOX_PROJECT_NAME : t.projectId;
                } else if (t.projectName) {
                    pName = t.projectName;
                }
                return pName === projectName;
            });

            const rootTaskKeys = new Set(projectTasks.map(task => getDidaTaskTreeKey(task)).filter(Boolean) as string[]);
            const visibleSubtaskCount = tasksInProject.filter((t) => {
                const key = getDidaTaskTreeKey(t as DidaTask);
                return !!key && matchedTaskKeys.has(key) && !!t.parentId && !rootTaskKeys.has(key);
            }).length;
            const displayProjectName = this.plugin.getProjectDisplayName(projectName);
            const countText = visibleSubtaskCount > 0 ? `${displayProjectName} (${projectTasks.length}+${visibleSubtaskCount})` : `${displayProjectName} (${projectTasks.length})`;

            const projectIcon = titleEl.createSpan({ cls: "dida-project-title-icon" });
            setIconElement(projectIcon, this.plugin.getProjectIconName(projectInfo.id, projectName));
            titleEl.createEl("span", { text: countText });
            if (projectInfo.isArchived) {
                const archived = titleEl.createSpan({ cls: "dida-project-archived-icon" });
                setIconElement(archived, "archive");
            }
            titleEl.onclick = () => this.toggleProjectCollapse(projectHeader, tasksContainer, projectName);
            titleEl.addEventListener("contextmenu", (event) => {
                event.preventDefault();
                event.stopPropagation();
                this.plugin.openProjectContextMenu(projectInfo, event);
            });
            titleEl.setAttribute("draggable", "true");
            titleEl.setAttribute("data-project-name", projectName);

            titleEl.addEventListener("dragstart", (e) => {
                e.stopPropagation();
                projectHeader.classList.add("dragging");
                if (e.dataTransfer) {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("application/x-dida-project", projectName);
                }
            });
            titleEl.addEventListener("dragend", (e) => {
                e.stopPropagation();
                projectHeader.classList.remove("dragging");
                document.querySelectorAll(".dida-project-header").forEach(h => {
                    h.classList.remove("drag-over");
                });
            });

            this.rebindElement(projectHeader, (signal) => {
                projectHeader.addEventListener("dragover", (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                    const dragging = document.querySelector(".dragging");
                    if (dragging && dragging !== projectHeader) {
                        projectHeader.classList.add("drag-over");
                    }
                }, { signal });
                projectHeader.addEventListener("dragleave", (e) => {
                    e.stopPropagation();
                    if (e.target === projectHeader) {
                        projectHeader.classList.remove("drag-over");
                    }
                }, { signal });
                projectHeader.addEventListener("drop", (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    projectHeader.classList.remove("drag-over");
                    if (e.dataTransfer) {
                        const draggedTaskId = e.dataTransfer.getData("application/x-dida-task");
                        if (draggedTaskId) {
                            const draggedTask = (this.plugin.settings.tasks || []).find((item) => item.id === draggedTaskId || item.didaId === draggedTaskId);
                            if (draggedTask) {
                                void this.plugin.moveTaskToProject(draggedTask, projectInfo.id)
                                    .then(() => new Notice(this.t("taskView.taskMovedTo", { name: this.plugin.getProjectDisplayName(projectInfo.name) })))
                                    .catch((error: any) => new Notice(error?.message || this.t("taskView.moveFailed")));
                            }
                            return;
                        }
                        const draggedProject = e.dataTransfer.getData("application/x-dida-project") || e.dataTransfer.getData("text/plain");
                        if (draggedProject && draggedProject !== projectName) {
                            this.reorderProjects(draggedProject, projectName);
                        }
                    }
                }, { signal });
                tasksContainer.addEventListener("dragover", (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.dataTransfer?.types.includes("application/x-dida-task")) {
                        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                        projectHeader.classList.add("drag-over");
                    }
                }, { signal });
                tasksContainer.addEventListener("dragleave", (e) => {
                    e.stopPropagation();
                    if (e.target === tasksContainer) projectHeader.classList.remove("drag-over");
                }, { signal });
                tasksContainer.addEventListener("drop", (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    projectHeader.classList.remove("drag-over");
                    const draggedTaskId = e.dataTransfer?.getData("application/x-dida-task");
                    if (!draggedTaskId) return;
                    const draggedTask = (this.plugin.settings.tasks || []).find((item) => item.id === draggedTaskId || item.didaId === draggedTaskId);
                    if (!draggedTask) return;
                    void this.plugin.moveTaskToProject(draggedTask, projectInfo.id)
                        .then(() => new Notice(this.t("taskView.taskMovedTo", { name: this.plugin.getProjectDisplayName(projectInfo.name) })))
                        .catch((error: any) => new Notice(error?.message || this.t("taskView.moveFailed")));
                }, { signal });
            });

            const collapsed = !this.searchQuery && !this.dateFilter && this.plugin.settings.projectCollapsedStates[projectName];
            tasksContainer.classList.toggle("collapsed", !!collapsed);
            projectHeader.classList.toggle("collapsed", !!collapsed);
            entries.push({ key: groupKey, kind: "group-header", element: projectHeader });
            entries.push({ key: groupKey, kind: "group-tasks", element: tasksContainer });
            this.renderTaskRowsIntoContainer(
                tasksContainer,
                sortDidaTasksForTree(projectTasks as DidaTask[]),
                taskTreeIndex.childrenByParentId,
                renderableTaskKeys,
                matchedTaskKeys,
                forceExpandedTaskKeys
            );
        }

        this.buildArchivedTaskSectionsEntries(existing, entries, tasks as DidaTask[]);
        finish();
    }

    private buildDateGroupedEntries(
        existing: Map<string, HTMLElement>,
        entries: KeyedNodeEntry[],
        rootTasks: DidaTask[],
        childrenByParentId: Map<string, DidaTask[]>,
        renderableTaskKeys: Set<string>,
        matchedTaskKeys: Set<string>,
        forceExpandedTaskKeys: Set<string> | null
    ): void {
        const infoByTaskKey = new Map<string, { date: Date | null; descendants: number }>();
        const analyzeRoot = (root: DidaTask) => {
            let date: Date | null = getTaskDateFilterDate(root);
            let descendants = 0;
            const seen = new Set<string>();
            const visit = (task: DidaTask) => {
                const key = getDidaTaskTreeKey(task);
                if (key) {
                    if (seen.has(key)) return;
                    seen.add(key);
                    if (!renderableTaskKeys.has(key)) return;
                }
                if (task !== root) descendants += 1;
                if (!date && key && matchedTaskKeys.has(key)) {
                    const matchedDate = getTaskDateFilterDate(task);
                    if (matchedDate && (!date || matchedDate.getTime() < date.getTime())) date = matchedDate;
                }
                (key ? childrenByParentId.get(key) || [] : []).forEach(visit);
            };
            visit(root);
            return { date, descendants };
        };

        const groups = buildTaskDateGroups(rootTasks, (task) => {
            const info = analyzeRoot(task);
            const key = getDidaTaskTreeKey(task);
            if (key) infoByTaskKey.set(key, info);
            return info.date;
        });

        groups.forEach((group) => {
            const groupId = group.key;
            const tasksContainer = this.buildKeyedTaskContainer(existing, "group-tasks", "date:" + groupId, "dida-project-tasks dida-date-group-tasks", "date:" + groupId);
            const header = this.buildKeyedHeader(existing, "group-header", "date:" + groupId, "dida-project-header dida-date-group-header");
            const titleEl = header.createEl("h4", { cls: "dida-project-title dida-date-group-title" });
            titleEl.createSpan({ cls: "dida-date-group-label", text: this.getTaskDateGroupLabel(group) });

            const subtaskCount = group.tasks.reduce((sum, task) => {
                const key = getDidaTaskTreeKey(task);
                return sum + (key ? infoByTaskKey.get(key)?.descendants || 0 : 0);
            }, 0);
            const countText = subtaskCount > 0 ? `${group.tasks.length}+${subtaskCount}` : String(group.tasks.length);
            titleEl.createSpan({ cls: "dida-date-group-count", text: countText });

            titleEl.onclick = () => this.toggleTaskDateGroupCollapse(header, tasksContainer, group.key);
            const collapsed = this.taskDateGroupCollapsed.has(group.key);
            tasksContainer.classList.toggle("collapsed", collapsed);
            header.classList.toggle("collapsed", collapsed);
            entries.push({ key: "date:" + groupId, kind: "group-header", element: header });
            entries.push({ key: "date:" + groupId, kind: "group-tasks", element: tasksContainer });
            this.renderTaskRowsIntoContainer(
                tasksContainer,
                sortDidaTasksForTree(group.tasks),
                childrenByParentId,
                renderableTaskKeys,
                matchedTaskKeys,
                forceExpandedTaskKeys
            );
        });
    }

    private buildCompletedTasksBodyEntries(existing: Map<string, HTMLElement>, entries: KeyedNodeEntry[]): void {
        if (this.completedTasksError) {
            entries.push(this.buildEmptyStateEntry(existing, "completed-error", this.t("taskView.completedRefreshFailed", { message: this.completedTasksError })));
        }
        if (this.completedTasksLoading) {
            entries.push(this.buildEmptyStateEntry(existing, "completed-loading", this.t("taskView.refreshingCompleted")));
            return;
        }

        let tasks = this.plugin.getCompletedTasksFromCache(this.completedTasksQuery) as DidaTask[];
        tasks = tasks
            .slice()
            .sort((a, b) => {
                const left = new Date(a.completedTime || a.updatedAt || a.createdAt || 0 as any).getTime();
                const right = new Date(b.completedTime || b.updatedAt || b.createdAt || 0 as any).getTime();
                return right - left;
            });
        if (this.searchQuery && this.searchQuery.trim()) {
            const query = this.searchQuery.toLowerCase().trim();
            tasks = tasks.filter((task) => {
                const title = (task.title || "").toLowerCase();
                const content = (task.content || task.desc || "").toLowerCase();
                const projectName = (task.projectName || "").toLowerCase();
                return title.includes(query) || content.includes(query) || projectName.includes(query);
            });
        }
        if (tasks.length === 0) {
            entries.push(this.buildEmptyStateEntry(existing, "completed-empty", this.t("taskView.noCompletedInRange")));
            return;
        }

        const list = this.buildKeyedTaskContainer(existing, "completed-list", "all", "dida-completed-inline-list", "");
        list.removeAttribute("data-task-row-scope");
        const existingRows = this.collectKeyedChildren(list);
        const rowEntries: KeyedNodeEntry[] = [];
        tasks.forEach((task) => {
            const taskKey = getDidaTaskTreeKey(task) || task.id;
            const signature = JSON.stringify([buildTaskSignature(task), this.getLanguage(), this.plugin.settings.enableDidaNoteSync === true]);
            const composite = `row::${taskKey}`;
            let item = existingRows.get(composite);
            if (!item) {
                item = this.containerEl.ownerDocument.createElement("div");
                existingRows.set(composite, item);
            }
            if (item.getAttribute("data-render-signature") !== signature) {
                item.className = "dida-task-item dida-completed-task-item";
                item.empty();
                item.setAttribute("data-task-id", task.id);
                item.style.setProperty("--dida-task-project-inset", "8px");
                this.appendTaskProjectColorStrip(item, task);
                const mainRow = item.createDiv("dida-task-main-row");
                const leftContent = mainRow.createDiv("dida-task-left-content");
                const checkbox = createTaskCheckbox(task, {
                    ariaLabel: this.t("taskView.restoreIncomplete"),
                    checked: true,
                    onChange: async (_checked, cb) => {
                        cb.disabled = true;
                        try {
                            await this.plugin.restoreCompletedTask(task);
                            this.renderTaskList();
                        } catch (error: any) {
                            cb.checked = true;
                            cb.disabled = false;
                            new Notice(error?.message || this.t("completed.restoreFailed"));
                        }
                    }
                });
                leftContent.appendChild(checkbox);
                renderTaskTitleElement(leftContent, task, {
                    completedClass: "dida-task-completed",
                    titleClass: "dida-task-title",
                    completed: true,
                    clickable: true,
                    fallbackTitle: this.t("common.untitledTask"),
                    onClick: () => this.toggleCompletedTaskDetails(item, task)
                });
                this.renderTaskTagChips(item, task);
                item.setAttribute("data-render-signature", signature);
            }
            rowEntries.push({ key: taskKey, kind: "row", element: item });
        });
        reconcileKeyedChildren(list, rowEntries);
        entries.push({ key: "all", kind: "completed-list", element: list });
    }

    private buildArchivedTaskSectionsEntries(
        existing: Map<string, HTMLElement>,
        entries: KeyedNodeEntry[],
        visibleTasks: DidaTask[]
    ): boolean {
        if (this.dateFilter) return false;
        const showAbandoned = this.plugin.settings.showAbandonedList !== false;
        const showDeleted = this.plugin.settings.showDeletedList !== false;
        if (!showAbandoned && !showDeleted) return false;
        const abandoned = showAbandoned ? this.filterArchivedTasksForSearch(this.getAbandonedTasksForArchive()) : [];
        const deleted = showDeleted ? this.filterArchivedTasksForSearch(this.getDeletedTasksForArchive()) : [];
        let rendered = false;
        if (abandoned.length > 0) {
            this.buildArchivedSectionEntries(existing, entries, "__didafocus_abandoned_tasks__", "circle-x", this.t("taskView.abandonedList"), abandoned, "abandoned", true);
            rendered = true;
        }
        if (deleted.length > 0) {
            this.buildArchivedSectionEntries(existing, entries, "__didafocus_deleted_tasks__", "trash-2", this.t("taskView.deletedList"), deleted, "deleted", !rendered);
            rendered = true;
        }
        return rendered;
    }

    private buildArchivedSectionEntries(
        existing: Map<string, HTMLElement>,
        entries: KeyedNodeEntry[],
        collapseKey: string,
        iconName: string,
        label: string,
        tasks: DidaTask[],
        kind: "abandoned" | "deleted",
        startsGroup: boolean
    ): void {
        const groupClass = startsGroup ? " dida-group-start" : "";
        const list = this.buildKeyedTaskContainer(existing, "group-tasks", "archive:" + kind, "dida-project-tasks dida-archived-tasks", "archive:" + kind);
        const header = this.buildKeyedHeader(existing, "group-header", "archive:" + kind, `dida-project-header dida-archived-header dida-archived-${kind}${groupClass}`);
        const titleEl = header.createEl("h4", { cls: "dida-project-title dida-archived-title" });
        const icon = titleEl.createSpan({ cls: "dida-project-title-icon" });
        setIconElement(icon, iconName);
        titleEl.createEl("span", { text: `${label} (${tasks.length})` });
        titleEl.onclick = () => this.toggleProjectCollapse(header, list, collapseKey);
        const collapsed = !this.searchQuery && this.plugin.settings.projectCollapsedStates[collapseKey];
        list.classList.toggle("collapsed", !!collapsed);
        header.classList.toggle("collapsed", !!collapsed);

        const existingRows = this.collectKeyedChildren(list);
        const rowEntries: KeyedNodeEntry[] = [];
        tasks.forEach((task) => {
            const taskKey = getDidaTaskTreeKey(task) || task.id;
            const signature = JSON.stringify([buildTaskSignature(task), kind, this.getLanguage()]);
            const composite = `row::${taskKey}`;
            let item = existingRows.get(composite);
            if (!item) {
                item = this.containerEl.ownerDocument.createElement("div");
                existingRows.set(composite, item);
            }
            if (item.getAttribute("data-render-signature") !== signature) {
                item.className = "dida-task-item dida-archived-task-item";
                item.empty();
                item.setAttribute("data-task-id", task.id);
                const mainRow = item.createDiv("dida-task-main-row");
                const left = mainRow.createDiv("dida-task-left-content dida-archived-task-left");
                const taskIcon = left.createSpan({ cls: "dida-archived-task-icon" });
                setIconElement(taskIcon, kind === "abandoned" ? "circle-x" : "trash-2");
                const textWrap = left.createDiv("dida-archived-task-text");
                const title = textWrap.createEl("span", { cls: "dida-task-title dida-archived-task-title" });
                this.renderTaskTitleContent(title, task.title || this.t("common.untitledTask"));

                const metaParts: string[] = [];
                if (task.projectName) metaParts.push(task.projectName);
                if (kind === "deleted") {
                    metaParts.push(this.t(task.deletedFrom === "remote" ? "taskView.deletedSourceRemote" : "taskView.deletedSourceLocal"));
                }
                if (metaParts.length > 0) {
                    textWrap.createDiv({ cls: "dida-archived-task-meta", text: metaParts.join(" · ") });
                }

                const actions = mainRow.createDiv("dida-archived-task-actions");
                const restoreBtn = actions.createEl("button", {
                    cls: "dida-archived-action",
                    text: this.t("taskView.restoreTask"),
                    attr: { type: "button" }
                });
                restoreBtn.onclick = async () => {
                    restoreBtn.disabled = true;
                    try {
                        if (kind === "abandoned") {
                            await this.plugin.restoreAbandonedTask(task);
                            new Notice(this.t("taskView.abandonedRestored"));
                        } else {
                            await this.plugin.restoreDeletedTask(task);
                            new Notice(this.t("taskView.deletedRestored"));
                        }
                        this.renderTaskList();
                    } catch (error: any) {
                        restoreBtn.disabled = false;
                        new Notice(error?.message || this.t("taskView.moveFailed"));
                    }
                };

                const purgeBtn = actions.createEl("button", {
                    cls: "dida-archived-action is-danger",
                    text: this.t("taskView.purgeTask"),
                    attr: { type: "button" }
                });
                purgeBtn.onclick = () => {
                    new DeleteConfirmModal(this.containerEl, {
                        message: this.t("taskView.purgeTaskConfirm", {
                            title: task.title || this.t("common.untitledTask")
                        }),
                        cancelLabel: this.t("common.cancel"),
                        confirmLabel: this.t("common.delete"),
                        anchorRect: purgeBtn.getBoundingClientRect(),
                        onConfirm: async () => {
                            purgeBtn.disabled = true;
                            try {
                                if (kind === "abandoned") await this.plugin.purgeAbandonedTask(task);
                                else await this.plugin.purgeDeletedTask(task);
                                new Notice(this.t("taskView.taskPurged"));
                                this.renderTaskList();
                            } catch (error: any) {
                                purgeBtn.disabled = false;
                                new Notice(error?.message || this.t("taskView.moveFailed"));
                            }
                        }
                    }).open();
                };
                item.setAttribute("data-render-signature", signature);
            }
            rowEntries.push({ key: taskKey, kind: "row", element: item });
        });
        reconcileKeyedChildren(list, rowEntries);
        entries.push({ key: "archive:" + kind, kind: "group-header", element: header });
        entries.push({ key: "archive:" + kind, kind: "group-tasks", element: list });
    }

    toggleViewMode() {
        this.viewMode = this.viewMode === "task" ? "timeblock" : "task";
        this.renderTaskList();
    }

    renderTimeBlockView(container: HTMLElement) {
        if (!this.selectedDate) this.selectedDate = getTimeGridDay(new Date(), this.plugin.settings.timeBlockStartHour || 0);
        this.calendarDisplayDate = new Date(this.selectedDate);
        const structureKey = this.buildCalendarStructureKey();
        const canReuse = this.calendarViewKey === structureKey
            && this.calendarViewEl === container
            && !!container.firstElementChild;
        if (canReuse) {
            this.updateCalendarViewContent(container);
        } else {
            container.empty();
            container.addClass("dida-time-block-view");
            this.renderCalendarToolbar(container);
            container.removeClass("is-calendar-grid");
            if (this.calendarMode === "week") this.renderCalendarWeekView(container);
            else if (this.calendarMode === "month") this.renderCalendarMonthView(container);
            else if (this.calendarMode === "year") this.renderCalendarYearView(container);
            else {
                this.renderTimeBlockDateSelector(container);
                this.renderTimeBlocks(container);
            }
            this.calendarViewKey = structureKey;
            this.calendarViewEl = container;
        }
        this.syncOpenDetailsAfterCalendarRender();
    }

    /** 结构未变时的增量刷新入口：外壳与任务根节点保持不动，只协调任务内容。 */
    private updateCalendarViewContent(container: HTMLElement): void {
        if (this.calendarMode === "week") {
            this.updateCalendarWeekViewContent(container);
            return;
        }
        if (this.calendarMode === "month") {
            this.updateCalendarMonthViewContent(container);
            return;
        }
        if (this.calendarMode === "year") {
            this.updateCalendarYearViewContent(container);
            return;
        }
        this.renderTimeBlockDateSelector(container);
        this.renderTimeBlocks(container);
    }

    renderCalendarToolbar(container: HTMLElement) {
        const toolbar = container.createDiv("dida-calendar-toolbar");
        const modeGroup = toolbar.createDiv("dida-calendar-mode-group");
        const modes: { value: CalendarMode; label: string }[] = [
            { value: "day", label: this.t("taskView.calendarMode.day") },
            { value: "week", label: this.t("taskView.calendarMode.week") },
            { value: "month", label: this.t("taskView.calendarMode.month") },
            { value: "year", label: this.t("taskView.calendarMode.year") }
        ];

        modes.forEach((mode) => {
            const button = modeGroup.createEl("button", {
                text: mode.label,
                cls: "dida-calendar-mode-btn"
            });
            button.classList.toggle("is-active", this.calendarMode === mode.value);
            button.onclick = async () => {
                this.calendarMode = mode.value;
                this.plugin.settings.defaultCalendarMode = mode.value;
                this.renderTaskList();
                await this.plugin.saveSettings();
            };
        });

        const toolbarActions = toolbar.createDiv("dida-calendar-toolbar-actions");
        const completedLabel = toolbarActions.createEl("label", {
            cls: "dida-calendar-completed-toggle"
        });
        const completedInput = completedLabel.createEl("input", { type: "checkbox" });
        completedInput.checked = this.showCompletedInCalendar;
        completedLabel.createEl("span", { text: this.t("taskView.showCompleted") });
        completedInput.onchange = async () => {
            this.showCompletedInCalendar = completedInput.checked;
            this.plugin.settings.defaultShowCompletedInCalendar = this.showCompletedInCalendar;
            this.renderTaskList();
            if (this.showCompletedInCalendar && (this.calendarMode === "week" || this.calendarMode === "month" || this.calendarMode === "year")) {
                this.calendarCompletedMonthKey = "";
                void this.ensureCalendarCompletedTasks();
            }
            await this.plugin.saveSettings();
        };

        const colorModeButton = toolbarActions.createEl("button", {
            cls: "dida-calendar-color-mode-btn",
            attr: { type: "button", "aria-haspopup": "dialog" }
        });
        colorModeButton.setAttribute(
            "aria-label",
            `${this.t("taskView.calendarColorMode.label")}: ${this.t(this.getCalendarColorModeMessageKey())}`
        );
        colorModeButton.createSpan({ text: this.t(this.getCalendarColorModeMessageKey()) });
        const colorModeChevron = colorModeButton.createSpan({ cls: "dida-calendar-color-mode-chevron" });
        setIconElement(colorModeChevron, "chevron-down");
        colorModeButton.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.toggleCalendarColorPanel(colorModeButton);
        };
        // 工具栏重建（切换显示方式 / 同步刷新）时保持面板打开：只换锚点并原位刷新内容与位置
        if (this.calendarColorPanel) {
            this.calendarColorPanelAnchor = colorModeButton;
            this.renderCalendarColorPanelContent(this.calendarColorPanel);
            this.positionCalendarColorPanel(this.calendarColorPanel, colorModeButton);
            this.calendarColorPanelLayer?.refresh();
        }
    }

    private getCalendarColorMode(): CalendarColorMode {
        return normalizeCalendarColorMode(this.plugin.settings.calendarColorMode);
    }

    private getCalendarColorModeMessageKey(mode: CalendarColorMode = this.getCalendarColorMode()): MessageKey {
        if (mode === "priority") return "taskView.calendarColorMode.priority";
        if (mode === "tag") return "taskView.calendarColorMode.tag";
        return "taskView.calendarColorMode.project";
    }

    private getCalendarColorModeDescKey(mode: CalendarColorMode): MessageKey {
        if (mode === "priority") return "taskView.calendarColorMode.priorityDesc";
        if (mode === "tag") return "taskView.calendarColorMode.tagDesc";
        return "taskView.calendarColorMode.projectDesc";
    }

    private closeCalendarColorPanel(): void {
        const layer = this.calendarColorPanelLayer;
        const panel = this.calendarColorPanel;
        this.calendarColorPanelLayer = null;
        this.calendarColorPanel = null;
        this.calendarColorPanelAnchor = null;
        if (layer) layer.dispose();
        if (panel) panel.remove();
    }

    private positionCalendarColorPanel(panel: HTMLElement, anchor: HTMLElement): void {
        const margin = 8;
        const gap = 6;
        const anchorRect = anchor.getBoundingClientRect();
        const panelRect = panel.getBoundingClientRect();
        const maxLeft = Math.max(margin, window.innerWidth - panelRect.width - margin);
        let left = anchorRect.right - panelRect.width;
        left = Math.min(Math.max(left, margin), maxLeft);
        let top = anchorRect.bottom + gap;
        if (top + panelRect.height > window.innerHeight - margin) {
            const above = anchorRect.top - panelRect.height - gap;
            top = above >= margin ? above : Math.max(margin, window.innerHeight - panelRect.height - margin);
        }
        panel.style.left = `${Math.round(left)}px`;
        panel.style.top = `${Math.round(top)}px`;
    }

    private toggleCalendarColorPanel(anchor: HTMLElement): void {
        if (this.calendarColorPanel && this.calendarColorPanelAnchor === anchor) {
            this.closeCalendarColorPanel();
            return;
        }
        this.closeCalendarColorPanel();
        const panel = document.body.createDiv("dida-calendar-color-panel");
        panel.setAttribute("role", "dialog");
        this.renderCalendarColorPanelContent(panel);
        this.calendarColorPanel = panel;
        this.calendarColorPanelAnchor = anchor;
        this.positionCalendarColorPanel(panel, anchor);
        this.calendarColorPanelLayer = layerManager.open({
            kind: "menu",
            name: "calendar-color-panel",
            zIndex: LAYER_Z.menu,
            elements: () => [this.calendarColorPanel],
            anchors: () => [this.calendarColorPanelAnchor],
            outsidePointer: "dismiss",
            escape: "dismiss",
            escapePreventDefault: true,
            scroll: "ignore",
            resize: "dismiss",
            closeOnWindowBlur: true,
            closeOnVisibilityHidden: true,
            onDismiss: () => this.closeCalendarColorPanel()
        });
    }

    private renderCalendarColorPanelContent(panel: HTMLElement): void {
        panel.empty();
        const currentMode = this.getCalendarColorMode();
        const header = panel.createDiv("dida-calendar-color-panel-header");
        header.createSpan({
            cls: "dida-calendar-color-panel-title",
            text: this.t("taskView.calendarColorMode.label")
        });
        const selectWrap = header.createDiv("dida-calendar-color-select");
        const trigger = selectWrap.createEl("button", {
            cls: "dida-calendar-color-select-trigger",
            attr: { type: "button", "aria-haspopup": "listbox", "aria-expanded": "false" }
        });
        trigger.createSpan({ text: this.t(this.getCalendarColorModeMessageKey(currentMode)) });
        const triggerChevron = trigger.createSpan({ cls: "dida-calendar-color-select-chevron" });
        setIconElement(triggerChevron, "chevron-down");

        const options = selectWrap.createDiv("dida-calendar-color-options");
        options.setAttribute("role", "listbox");
        (["priority", "project", "tag"] as CalendarColorMode[]).forEach((mode) => {
            const option = options.createEl("button", {
                cls: "dida-calendar-color-option",
                attr: {
                    type: "button",
                    role: "option",
                    "aria-selected": String(mode === currentMode)
                }
            });
            if (mode === currentMode) option.addClass("is-selected");
            option.createSpan({ text: this.t(this.getCalendarColorModeMessageKey(mode)) });
            if (mode === currentMode) {
                const check = option.createSpan({ cls: "dida-calendar-color-option-check" });
                setIconElement(check, "check");
            }
            option.onclick = (event) => {
                event.preventDefault();
                event.stopPropagation();
                if (mode === this.getCalendarColorMode()) {
                    options.removeClass("is-open");
                    trigger.setAttribute("aria-expanded", "false");
                    return;
                }
                this.plugin.settings.calendarColorMode = mode;
                // 切换后保持面板打开：renderTaskList 会重建工具栏并原位刷新面板内容与图例
                this.renderTaskList();
                void this.plugin.saveSettings();
            };
        });
        trigger.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            const open = !options.hasClass("is-open");
            options.toggleClass("is-open", open);
            trigger.setAttribute("aria-expanded", String(open));
        };

        panel.createDiv({
            cls: "dida-calendar-color-panel-desc",
            text: this.t(this.getCalendarColorModeDescKey(currentMode))
        });

        const legend = panel.createDiv("dida-calendar-color-legend");
        if (currentMode === "priority") {
            this.renderCalendarPriorityColorLegend(legend);
        } else if (currentMode === "tag") {
            this.renderCalendarTagColorLegend(legend);
        } else {
            this.renderCalendarProjectColorLegend(legend);
        }
    }

    private appendCalendarColorLegendRow(container: HTMLElement, iconName: string, label: string, paint: { background: string; swatch: string | null }): void {
        const row = container.createDiv("dida-calendar-color-legend-row");
        const icon = row.createSpan({ cls: "dida-calendar-color-legend-icon" });
        setIconElement(icon, iconName);
        row.createSpan({ cls: "dida-calendar-color-legend-name", text: label });
        if (paint.swatch) {
            const dot = row.createSpan({ cls: "dida-calendar-color-legend-dot" });
            dot.style.backgroundColor = paint.swatch;
        }
    }

    private renderCalendarPriorityColorLegend(legend: HTMLElement): void {
        const entries: { priority: number; labelKey: MessageKey }[] = [
            { priority: 5, labelKey: "taskView.priorityMenuHigh" },
            { priority: 3, labelKey: "taskView.priorityMenuMedium" },
            { priority: 1, labelKey: "taskView.priorityMenuLow" },
            { priority: 0, labelKey: "taskView.priorityNone" }
        ];
        entries.forEach((entry) => {
            this.appendCalendarColorLegendRow(
                legend,
                "flag",
                this.t(entry.labelKey),
                getCalendarPriorityPaint(entry.priority)
            );
        });
    }

    private renderCalendarProjectColorLegend(legend: HTMLElement): void {
        const projects = this.plugin.getAvailableProjectConfigs().filter((project) =>
            !!project
            && !!project.name
            && (this.plugin.settings.showArchivedProjects || !project.isArchived)
            && this.plugin.isProjectVisible(project.id, project.name)
        );
        projects.forEach((project) => {
            const color = this.plugin.getProjectColor(project.id, project.name);
            this.appendCalendarColorLegendRow(
                legend,
                this.plugin.getProjectIconName(project.id, project.name),
                this.plugin.getProjectDisplayName(project.name),
                getCalendarProjectPaint(color)
            );
        });
    }

    private renderCalendarTagColorLegend(legend: HTMLElement): void {
        const catalog = this.plugin.settings.tagCatalog || [];
        this.appendCalendarColorLegendRow(
            legend,
            "tag",
            this.t("taskView.calendarColorMode.noTag"),
            getCalendarTagPaint("", catalog)
        );

        const seen = new Set<string>();
        const entries: { tag: string; label: string }[] = [];
        const addTag = (rawTag: unknown, rawLabel?: unknown) => {
            const tag = typeof rawTag === "string" ? rawTag.trim() : "";
            if (!tag) return;
            const key = tag.toLowerCase();
            if (seen.has(key)) return;
            seen.add(key);
            const label = typeof rawLabel === "string" && rawLabel.trim() ? rawLabel.trim() : tag;
            entries.push({ tag: key, label });
        };
        catalog.forEach((entry) => addTag(entry?.name, entry?.label || entry?.name));

        const extraTags = new Map<string, string>();
        [...(this.plugin.settings.tasks || []), ...(this.plugin.settings.completedTasks || [])].forEach((task) => {
            (task?.tags || []).forEach((rawTag) => {
                const tag = typeof rawTag === "string" ? rawTag.trim() : "";
                if (!tag) return;
                const key = tag.toLowerCase();
                if (seen.has(key) || extraTags.has(key)) return;
                extraTags.set(key, tag);
            });
        });
        Array.from(extraTags.entries())
            .sort((a, b) => a[1].localeCompare(b[1]))
            .forEach(([key, label]) => addTag(key, label));

        entries.forEach((entry) => {
            this.appendCalendarColorLegendRow(
                legend,
                "tag",
                entry.label,
                getCalendarTagPaint(entry.tag, catalog)
            );
        });
    }

    getCalendarCompletedRange() {
        if (this.calendarMode === "year") {
            const range = getCalendarYearRange(this.calendarDisplayDate);
            return {
                ...range,
                key: String(range.startDate.getFullYear())
            };
        }
        if (this.calendarMode === "week") {
            const range = getCalendarWeekRange(this.calendarDisplayDate);
            return {
                ...range,
                key: `week-${getCalendarDateKey(range.startDate)}`
            };
        }
        const range = getCalendarMonthRange(this.calendarDisplayDate);
        return {
            ...range,
            key: `${range.startDate.getFullYear()}-${String(range.startDate.getMonth() + 1).padStart(2, "0")}`
        };
    }

    hasCalendarCompletedCacheForRange(range: { startDate: Date; endDate: Date }) {
        return hasCalendarCompletedCacheForRange(
            range,
            this.plugin.settings.completedTaskCacheSegments
        );
    }

    shouldFetchCalendarCompletedTasks() {
        const range = this.getCalendarCompletedRange();

        const decision = getCalendarCompletedFetchDecision({
            showCompletedInCalendar: this.showCompletedInCalendar,
            calendarCompletedLoading: this.calendarCompletedLoading,
            accessToken: this.plugin.settings.accessToken,
            range,
            calendarCompletedRangeKey: this.calendarCompletedMonthKey,
            calendarCompletedError: this.calendarCompletedError,
            completedTaskCacheSegments: this.plugin.settings.completedTaskCacheSegments
        });

        if (decision.shouldMarkRangeKey) {
            this.calendarCompletedMonthKey = range.key;
        }

        return decision.shouldFetch;
    }

    async ensureCalendarCompletedTasks() {
        const range = this.getCalendarCompletedRange();
        if (!this.shouldFetchCalendarCompletedTasks()) return;

        this.calendarCompletedLoading = true;
        this.calendarCompletedError = "";
        this.renderTaskList();
        try {
            const { truncatedSegments } = await this.plugin.ensureCompletedTasksRangeCached({
                startDate: range.startDate,
                endDate: range.endDate
            });
            this.calendarCompletedMonthKey = range.key;
            if (truncatedSegments.length > 0) {
                new Notice(this.t("taskView.completedLimitReached"));
            }
        } catch (error) {
            this.calendarCompletedError = error instanceof Error ? error.message : this.t("taskView.completedRefreshFailedShort");
            new Notice(this.calendarCompletedError);
        } finally {
            this.calendarCompletedLoading = false;
            this.renderTaskList();
        }
    }

    renderTimeBlockDateSelector(container: HTMLElement) {
        let selector = container.querySelector(":scope > .dida-time-block-date-selector") as HTMLElement | null;
        if (selector) selector.empty();
        else selector = container.createDiv("dida-time-block-date-selector");
        const current = new Date(this.selectedDate!);
        current.setHours(0, 0, 0, 0);

        // Calculate week number
        const onejan = new Date(current.getFullYear(), 0, 1);
        const weekNum = Math.ceil((((current.getTime() - onejan.getTime()) / 86400000) + onejan.getDay() + 1) / 7);

        const weekDays = this.getWeekdayHeaderLabels(true);

        const header = selector.createDiv("dida-time-block-month-header");
        const titleDiv = header.createDiv("dida-time-block-month-title");

        titleDiv.createEl("span", {
            text: formatMonthName(current.getMonth(), this.getLanguage()),
            cls: "dida-time-block-month-text"
        });

        titleDiv.createEl("span", {
            text: " " + current.getFullYear(),
            cls: "dida-time-block-year-text"
        });

        titleDiv.createEl("span", {
            text: " " + this.t("taskView.weekNumber", { number: weekNum }),
            cls: "dida-time-block-week-number-text"
        });

        const controls = header.createDiv("dida-time-block-month-controls");

        controls.createEl("button", {
            text: "‹",
            cls: "dida-timeline-nav-btn"
        }).onclick = () => {
            this.selectedDate!.setDate(this.selectedDate!.getDate() - 1);
            this.renderTaskList();
        };

        controls.createEl("button", {
            text: this.t("schedule.today"),
            cls: "dida-timeline-expand-btn"
        }).onclick = () => {
            this.selectedDate = getTimeGridDay(new Date(), this.plugin.settings.timeBlockStartHour || 0);
            this.renderTaskList();
        };

        controls.createEl("button", {
            text: "›",
            cls: "dida-timeline-nav-btn"
        }).onclick = () => {
            this.selectedDate!.setDate(this.selectedDate!.getDate() + 1);
            this.renderTaskList();
        };

        const weekContainer = selector.createDiv("dida-time-block-date-nav").createDiv("dida-time-block-week");

        // Calculate start of week (Monday)
        const day = current.getDay();
        const diff = current.getDate() - day + (day === 0 ? -6 : 1);
        const monday = new Date(current.setDate(diff));

        for (let i = 0; i < 7; i++) {
            const date = new Date(monday);
            date.setDate(monday.getDate() + i);

            const dayDiv = weekContainer.createDiv("dida-time-block-week-day");
            dayDiv.createDiv("dida-time-block-weekday").textContent = weekDays[i];
            dayDiv.createDiv("dida-time-block-date").textContent = String(date.getDate());

            const tasks = this.getTasksForTimeBlockDate(date);
            const totalTasks = tasks.length;

            if (totalTasks > 0) {
                const completedTasks = tasks.filter(t => t.status === 2 || (t.completedTime && String(t.completedTime).trim() !== ""));
                const incompleteTasks = tasks.filter(t => !completedTasks.includes(t));

                const taskCountDiv = dayDiv.createDiv("dida-timeline-task-count");
                const maxDots = 10;

                if (totalTasks > 10) {
                    taskCountDiv.createEl("span", {
                        text: "+" + totalTasks,
                        cls: "dida-timeline-task-more"
                    }).setAttribute("aria-label", this.t("taskView.taskCountTitle", { count: totalTasks }));
                } else {
                    const rows = Math.ceil(Math.min(totalTasks, maxDots) / 5);
                    let pendingCount = Math.min(incompleteTasks.length, maxDots);
                    let doneCount = Math.min(completedTasks.length, Math.max(0, maxDots - pendingCount));

                    for (let r = 0; r < rows; r++) {
                        const rowDiv = taskCountDiv.createDiv("dida-timeline-task-dots-row");
                        const start = r * 5;
                        const end = Math.min(start + 5, Math.min(totalTasks, maxDots));

                        for (let k = start; k < end; k++) {
                            let cls = "dida-timeline-task-dot";
                            if (pendingCount > 0) {
                                pendingCount--;
                            } else if (doneCount > 0) {
                                doneCount--;
                                cls += " dida-timeline-task-dot-completed";
                            }
                            rowDiv.createEl("span", { text: "•", cls: cls });
                        }
                    }
                    taskCountDiv.setAttribute("aria-label", this.t("taskView.taskCountTitle", { count: totalTasks }));
                }
            }

            if (date.getFullYear() === this.selectedDate!.getFullYear() &&
                date.getMonth() === this.selectedDate!.getMonth() &&
                date.getDate() === this.selectedDate!.getDate()) {
                dayDiv.addClass("is-selected");
            }

            dayDiv.onclick = () => {
                this.selectedDate = new Date(date);
                this.renderTaskList();
            };
        }
    }

    /** 当天时间段视图可见的候选任务（含子任务，未做折叠过滤）。 */
    private getTimeBlockDayCandidates(date: Date): DidaTask[] {
        const tasks = this.plugin.settings.tasks || [];
        const taskByKey = this.buildTaskKeyMap();
        const startHour = this.plugin.settings.timeBlockStartHour || 0;
        return tasks.filter(task => {
            if (!this.plugin.isTaskListItem(task)) return false;
            if (isTaskAbandoned(task)) return false;
            if (this.isTaskHiddenByAbandonedAncestor(task, taskByKey)) return false;
            // 时间段视图遵循日历的“显示已完成任务”开关
            if (!this.showCompletedInCalendar && task.status === 2) return false;
            return taskBelongsToTimeGridDate(task, date, startHour);
        });
    }

    private findTimeBlockParentTask(task: DidaTask): DidaTask | null {
        const parentId = task.parentId;
        if (!parentId) return null;
        return (this.plugin.settings.tasks || []).find(candidate =>
            candidate.id === parentId || candidate.didaId === parentId
        ) || null;
    }

    /** 当天候选里属于 parent 的子任务，保持原数组顺序。 */
    private getTimeBlockChildTasks(task: DidaTask, candidates: DidaTask[]): DidaTask[] {
        const parentKeys = new Set(getDidaTaskTreeKeys(task));
        return candidates.filter(candidate =>
            candidate !== task && !!candidate.parentId && parentKeys.has(candidate.parentId)
        );
    }

    private isTimeBlockChildrenExpanded(task: DidaTask): boolean {
        const childTasks = this.getTaskChildTasks(task);
        if (childTasks.length === 0) return false;
        return !resolveDidaTaskCollapsedState(task, childTasks.length, this.plugin.settings.childTaskCollapsedStates);
    }

    /** 子任务是否作为顶层任务显示：没有父任务，或父任务不在当天。 */
    private isTimeBlockTopLevelTask(task: DidaTask, candidateIds: Set<string>): boolean {
        if (!task.parentId) return true;
        const parent = this.findTimeBlockParentTask(task);
        return !parent || !candidateIds.has(parent.id);
    }

    getTasksForTimeBlockDate(date: Date): any[] {
        const candidates = this.getTimeBlockDayCandidates(date);
        const candidateIds = new Set(candidates.map(task => task.id).filter((id): id is string => !!id));
        const ordered: DidaTask[] = [];
        const emitted = new Set<string>();
        const emitWithChildren = (task: DidaTask) => {
            if (task.id) {
                if (emitted.has(task.id)) return;
                emitted.add(task.id);
            }
            ordered.push(task);
            // 展开时子任务紧跟在父任务之后，避免散落到其他顶层任务之间
            if (!this.isTimeBlockChildrenExpanded(task)) return;
            this.getTimeBlockChildTasks(task, candidates).forEach(child => emitWithChildren(child));
        };

        candidates.filter(task => this.isTimeBlockTopLevelTask(task, candidateIds)).forEach(emitWithChildren);
        // 兜底：只剩父子关系成环等异常情况；父任务已显示但折叠的子任务不应在这里补回来
        candidates.forEach(task => {
            if (task.id && emitted.has(task.id)) return;
            const parent = task.parentId ? this.findTimeBlockParentTask(task) : null;
            if (parent && parent.id && emitted.has(parent.id)) return;
            if (task.id) emitted.add(task.id);
            ordered.push(task);
            if (this.isTimeBlockChildrenExpanded(task)) {
                this.getTimeBlockChildTasks(task, candidates).forEach(child => emitWithChildren(child));
            }
        });
        return ordered;
    }

    /** 时间段视图里的层级缩进（父任务 0，子任务递增，最多 4 级）。 */
    private getTimeBlockDepth(task: DidaTask): number {
        let depth = 0;
        let current: DidaTask | null = task;
        const seen = new Set<string>();
        while (current && current.parentId && depth < 8) {
            if (current.id) {
                if (seen.has(current.id)) break;
                seen.add(current.id);
            }
            const parent = this.findTimeBlockParentTask(current);
            if (!parent) break;
            depth += 1;
            current = parent;
        }
        return Math.min(depth, 4);
    }

    /**
     * 时间段视图里子任务紧跟在父任务后面，默认不再显示「↳ 父任务名」；
     * 只有父任务不在当天（子任务单独出现）时才需要这行标签。
     */
    private shouldShowTimeBlockParentLabel(task: DidaTask, date?: Date | null): boolean {
        if (!task.parentId) return false;
        const parent = this.findTimeBlockParentTask(task);
        if (!parent) return true;
        const targetDate = date || this.selectedDate;
        const dayTasks = targetDate ? this.getTimeBlockDayCandidates(targetDate) : [];
        return !dayTasks.some(candidate => candidate.id === parent.id);
    }

    /** 日视图任务块上的检查项进度（如 1/3 与底部蓝色进度条），与列表行计数样式保持一致。 */
    private renderTimeBlockCheckItemsProgress(host: HTMLElement, task: DidaTask, progressHost: HTMLElement = host): HTMLElement | null {
        const result = renderTaskCheckItemsProgress(host, task, {
            extraClass: "dida-time-block-subtask-count",
            progressHost,
            progressBarClass: "dida-time-block-checklist-progress",
            progressFillClass: "dida-time-block-checklist-progress-fill",
            ariaLabel: (progress) => this.t("taskView.checkItemsProgress", { done: progress.done, total: progress.total }),
            progressAriaLabel: (progress) => this.t("taskView.checkItemsProgress", { done: progress.done, total: progress.total })
        });
        return result ? result.badge : null;
    }

    private renderTimeBlockChildToggle(host: HTMLElement, task: DidaTask, date?: Date | null) {
        // 只统计当天能显示出来的子任务，避免“0/18 点开却是空的”
        const targetDate = date || this.selectedDate;
        const dayTasks = targetDate ? this.getTimeBlockDayCandidates(targetDate) : [];
        const childTasks = this.getTimeBlockChildTasks(task, dayTasks);
        if (childTasks.length === 0) return;
        const completedCount = childTasks.filter(child => child.status === 2).length;
        const collapsed = resolveDidaTaskCollapsedState(task, childTasks.length, this.plugin.settings.childTaskCollapsedStates);
        const control = host.createSpan({ cls: "dida-child-task-count dida-task-count-base dida-task-count-child dida-time-block-child-count" });
        this.renderChildCountControl(control, completedCount, childTasks.length, collapsed, true);
        control.setAttribute("aria-label", collapsed ? this.t("taskView.expandSubtasks") : this.t("taskView.collapseSubtasks"));
        control.setAttribute("aria-expanded", collapsed ? "false" : "true");
        control.onmousedown = (event) => event.stopPropagation();
        control.onclick = async (event) => {
            event.stopPropagation();
            event.preventDefault();
            await this.toggleTaskChildrenCollapsed(task);
        };
    }

    private collectCalendarRangeTasks(range = getCalendarMonthRange(this.calendarDisplayDate)): DidaTask[] {
        const taskByKey = this.buildTaskKeyMap();
        return (this.plugin.settings.tasks || [])
            .map((task, index) => task ? { ...task, originalIndex: index } : task)
            .filter((task) => {
                if (!task) return false;
                if (!this.plugin.isTaskListItem(task)) return false;
                if (isTaskAbandoned(task)) return false;
                if (this.isTaskHiddenByAbandonedAncestor(task, taskByKey)) return false;
                if (!this.showCompletedInCalendar && task.status === 2) return false;
                const projectInfo = this.plugin.resolveTaskProjectInfo(task);
                if (!this.plugin.settings.showArchivedProjects && projectInfo.isArchived) return false;
                if (!this.plugin.isProjectVisible(projectInfo.id, projectInfo.name)) return false;
                const startRaw = task.startDate || task.dueDate;
                const dueRaw = task.dueDate || task.startDate;
                const rawDate = task.status === 2 ? task.completedTime || startRaw : startRaw;
                if (!rawDate) return false;
                const date = new Date(rawDate);
                if (Number.isNaN(date.getTime())) return false;
                if (task.status !== 2) {
                    // 跨天时间段与日期范围有交集就算命中。
                    const start = new Date(startRaw || rawDate);
                    const due = new Date(dueRaw || rawDate);
                    if (Number.isNaN(start.getTime()) || Number.isNaN(due.getTime())) return false;
                    start.setHours(0, 0, 0, 0);
                    due.setHours(0, 0, 0, 0);
                    const from = Math.min(start.getTime(), due.getTime());
                    const to = Math.max(start.getTime(), due.getTime());
                    if (to < range.startDate.getTime() || from > range.endDate.getTime()) return false;
                }
                return true;
            }) as DidaTask[];
    }

    getCalendarTasksForRange(range = getCalendarMonthRange(this.calendarDisplayDate)) {
        const localTasks = this.collectCalendarRangeTasks(range);

        const pendingTasks = localTasks.filter((task) => task.status !== 2);
        const completedTasks = this.showCompletedInCalendar
            ? dedupeCalendarTasks([
                ...localTasks.filter((task) => task.status === 2),
                ...((this.plugin.settings.completedTasks || []) as DidaTask[])
            ]).filter((task) => {
                if (!task) return false;
                const projectInfo = this.plugin.resolveTaskProjectInfo(task);
                if (!this.plugin.settings.showArchivedProjects && projectInfo.isArchived) return false;
                if (!this.plugin.isProjectVisible(projectInfo.id, projectInfo.name)) return false;
                const completedAt = task.completedTime ? new Date(task.completedTime) : null;
                if (!completedAt || Number.isNaN(completedAt.getTime())) return false;
                return completedAt.getTime() >= range.startDate.getTime() && completedAt.getTime() <= range.endDate.getTime();
            })
            : [];

        return {
            pending: groupTasksByCalendarDate(pendingTasks as DidaTask[]),
            completed: groupTasksByCalendarDate(completedTasks, true),
            pendingList: pendingTasks
        };
    }

    /** 月视图格子的静态外壳（日期头 + 添加按钮 + 任务容器）；任务内容随后增量刷新。 */
    private createCalendarMonthCellContent(cellEl: HTMLElement, date: Date): void {
        const dateHeader = cellEl.createDiv("dida-calendar-cell-header");
        const dateButton = dateHeader.createEl("button", {
            text: String(date.getDate()),
            cls: "dida-calendar-cell-date"
        });
        dateButton.setAttribute("aria-label", this.t("taskView.viewDay"));
        dateButton.onclick = () => {
            this.selectedDate = new Date(date);
            this.calendarDisplayDate = new Date(date);
            this.calendarMode = "day";
            this.renderTaskList();
        };

        const addButton = dateHeader.createEl("button", {
            cls: "dida-calendar-cell-add",
            attr: { "aria-label": this.t("taskView.addTaskOnDate", { date: formatMonthDay(date, this.getLanguage()) }) }
        });
        setIconElement(addButton, "plus");
        addButton.onclick = (event) => {
            event.stopPropagation();
            this.selectedDate = new Date(date);
            this.showAddTaskModal(INBOX_PROJECT_NAME, "inbox", addButton, date);
        };
        cellEl.createDiv("dida-calendar-cell-tasks");
    }

    private updateCalendarCellTasks(
        cellEl: HTMLElement,
        pendingTasks: DidaTask[],
        completedTasks: DidaTask[],
        maxVisibleTasks?: number
    ): void {
        const taskList = cellEl.querySelector(":scope > .dida-calendar-cell-tasks") as HTMLElement | null;
        if (!taskList) return;
        // 子任务紧跟父任务显示（父任务不在当天时保持原位置），避免子任务散落在其他任务之间
        const allTasks = [
            ...orderDidaTaskChildrenUnderParents(pendingTasks).map((task) => ({ task, completed: false })),
            ...orderDidaTaskChildrenUnderParents(completedTasks).map((task) => ({ task, completed: true }))
        ];
        const visibleCount = typeof maxVisibleTasks === "number"
            ? Math.min(allTasks.length, maxVisibleTasks)
            : allTasks.length;
        this.updateCalendarChipList(taskList, allTasks.slice(0, visibleCount), allTasks.length - visibleCount);
    }

    private buildCalendarChipSignature(task: DidaTask, completed: boolean): string {
        return JSON.stringify([
            buildTaskSignature(task),
            completed,
            this.getLanguage()
        ]);
    }

    /** 日历 chip 列表（日格 / 周全天格）：按任务 key 复用 chip 根节点。 */
    private updateCalendarChipList(
        container: HTMLElement,
        entries: { task: DidaTask; completed: boolean }[],
        moreCount: number = 0
    ): void {
        const existing = new Map<string, HTMLElement>();
        for (const child of Array.from(container.children || []) as HTMLElement[]) {
            const key = child.getAttribute("data-chip-key");
            if (key) existing.set(key, child);
        }
        const managed: { key: string; element: HTMLElement }[] = [];
        const seen = new Set<string>();
        entries.forEach(({ task, completed }) => {
            const taskKey = getDidaTaskTreeKey(task) || task.id;
            if (!taskKey) return;
            const domKey = taskKey;
            if (seen.has(domKey)) return;
            seen.add(domKey);
            let chip = existing.get(domKey);
            if (!chip) {
                chip = document.createElement("div");
                existing.set(domKey, chip);
            }
            const signature = this.buildCalendarChipSignature(task, completed);
            if (chip.getAttribute("data-render-signature") !== signature
                || !chip.classList.contains("dida-calendar-task-chip")) {
                applyTaskChipContent(chip, task, {
                    completed,
                    paint: completed ? null : this.getTaskPaint(task),
                    pathLabel: this.getTaskPathLabel(task),
                    untitledLabel: this.t("common.untitledTask"),
                    className: completed ? "dida-calendar-task-chip is-completed" : "dida-calendar-task-chip",
                    onClick: (event) => {
                        event.stopPropagation();
                        const anchor = event.currentTarget as HTMLElement;
                        if (this.resolveTaskOriginalIndex(task) !== -1) {
                            this.toggleTaskDetails(anchor, task);
                        } else {
                            new Notice(this.t("taskView.completedOnlyInMonth"));
                        }
                    }
                });
                chip.setAttribute("data-render-signature", signature);
            }
            chip.setAttribute("data-chip-key", domKey);
            managed.push({ key: domKey, element: chip });
        });
        if (moreCount > 0) {
            let moreEl = existing.get("__more__");
            if (!moreEl) {
                moreEl = document.createElement("div");
                existing.set("__more__", moreEl);
            }
            moreEl.className = "dida-calendar-task-more";
            moreEl.textContent = `+${this.t("taskView.taskCountTitle", { count: moreCount })}`;
            moreEl.setAttribute("data-chip-key", "__more__");
            managed.push({ key: "__more__", element: moreEl });
        }
        this.reconcileKeyedElements(container, "data-chip-key", managed);
    }

    private reconcileKeyedElements(
        container: HTMLElement,
        keyAttribute: string,
        managed: { key: string; element: HTMLElement }[]
    ): void {
        const desired = new Set(managed.map((entry) => entry.element));
        for (const child of Array.from(container.children || []) as HTMLElement[]) {
            const key = child.getAttribute(keyAttribute);
            if (key && !desired.has(child)) child.remove();
        }
        let prev: Element | null = null;
        for (const entry of managed) {
            const el = entry.element;
            if (prev) {
                if (prev.nextElementSibling !== el) container.insertBefore(el, prev.nextElementSibling);
            } else if (container.firstElementChild !== el) {
                container.insertBefore(el, container.firstElementChild);
            }
            prev = el;
        }
    }

    private renderCalendarSpanBars(
        host: HTMLElement,
        bars: { task: DidaTask; startCol: number; endCol: number; continuesBefore: boolean; continuesAfter: boolean }[],
        options: { prepend?: boolean } = {}
    ) {
        const BAR_LANE_HEIGHT = 22;
        let barLayer = host.querySelector(":scope > .dida-calendar-month-week-bars") as HTMLElement | null;
        if (bars.length === 0) {
            barLayer?.remove();
            return;
        }
        if (!barLayer) {
            barLayer = document.createElement("div");
            barLayer.className = "dida-calendar-month-week-bars";
            if (options.prepend) host.insertBefore(barLayer, host.firstElementChild);
            else host.appendChild(barLayer);
        }
        const existing = new Map<string, HTMLElement>();
        for (const child of Array.from(barLayer.children || []) as HTMLElement[]) {
            const key = child.getAttribute("data-bar-key");
            if (key) existing.set(key, child);
        }
        const managed: { key: string; element: HTMLElement }[] = [];
        bars.forEach((bar, lane) => {
            const taskKey = getDidaTaskTreeKey(bar.task) || bar.task.id;
            if (!taskKey) return;
            let barEl = existing.get(taskKey);
            if (!barEl) {
                barEl = document.createElement("div");
                existing.set(taskKey, barEl);
            }
            const signature = JSON.stringify([
                buildTaskSignature(bar.task),
                lane,
                bar.startCol,
                bar.endCol,
                bar.continuesBefore,
                bar.continuesAfter,
                bar.task.parentId || ""
            ]);
            if (barEl.getAttribute("data-render-signature") !== signature
                || !barEl.classList.contains("dida-calendar-month-span-bar")) {
                // 跨周/跨月边界的一段在行边缘贴边且不圆角，接上下一行才像同一条；
                // 任务真实起止的那一头留 2px 间距并保留圆角。
                const leftInset = bar.continuesBefore ? 0 : 2;
                const rightInset = bar.continuesAfter ? 0 : 2;
                const className = `dida-calendar-month-span-bar${bar.continuesBefore ? " is-continues-before" : ""}${bar.continuesAfter ? " is-continues-after" : ""}${bar.task.parentId ? " is-subtask" : ""}`;
                applyTaskChipContent(barEl, bar.task, {
                    completed: false,
                    paint: this.getTaskPaint(bar.task),
                    pathLabel: this.getTaskPathLabel(bar.task),
                    untitledLabel: this.t("common.untitledTask"),
                    className,
                    onClick: (event) => {
                        event.stopPropagation();
                        const anchor = event.currentTarget as HTMLElement;
                        if (this.resolveTaskOriginalIndex(bar.task) !== -1) {
                            this.toggleTaskDetails(anchor, bar.task);
                        } else {
                            new Notice(this.t("taskView.completedOnlyInMonth"));
                        }
                    }
                });
                barEl.setCssStyles({
                    left: `calc(${(bar.startCol / 7) * 100}% + ${leftInset}px)`,
                    width: `calc(${((bar.endCol - bar.startCol + 1) / 7) * 100}% - ${leftInset + rightInset}px)`,
                    top: `${lane * BAR_LANE_HEIGHT}px`
                });
                barEl.setAttribute("data-render-signature", signature);
            }
            barEl.setAttribute("data-bar-key", taskKey);
            managed.push({ key: taskKey, element: barEl });
        });
        this.reconcileKeyedElements(barLayer, "data-bar-key", managed);
    }

    renderCalendarWeekView(container: HTMLElement) {
        const weekContainer = container.createDiv("dida-calendar-week-view dida-week-time-view");
        const range = getCalendarWeekRange(this.calendarDisplayDate);
        const startHour = this.plugin.settings.timeBlockStartHour || 0;
        const todayKey = getCalendarDateKey(new Date());
        const selectedKey = this.selectedDate ? getCalendarDateKey(this.selectedDate) : "";
        const weekDays: Date[] = [];
        for (let index = 0; index < 7; index++) {
            const date = new Date(range.startDate);
            date.setDate(date.getDate() + index);
            weekDays.push(date);
        }

        const header = weekContainer.createDiv("dida-calendar-month-header");
        const title = header.createDiv("dida-calendar-month-title");
        title.textContent = range.startDate.getMonth() === range.endDate.getMonth()
            ? this.getWeekRangeTitle(range.startDate, range.endDate, true)
            : this.getWeekRangeTitle(range.startDate, range.endDate, false);

        const controls = header.createDiv("dida-calendar-month-controls");
        controls.createEl("button", { text: "‹", cls: "dida-timeline-nav-btn" }).onclick = () => {
            const previousWeek = new Date(this.calendarDisplayDate);
            previousWeek.setDate(previousWeek.getDate() - 7);
            this.selectedDate = previousWeek;
            this.calendarDisplayDate = new Date(previousWeek);
            this.renderTaskList();
        };
        controls.createEl("button", { text: this.t("schedule.today"), cls: "dida-timeline-expand-btn" }).onclick = () => {
            this.selectedDate = getTimeGridDay(new Date(), this.plugin.settings.timeBlockStartHour || 0);
            this.calendarDisplayDate = new Date(this.selectedDate);
            this.renderTaskList();
        };
        controls.createEl("button", { text: "›", cls: "dida-timeline-nav-btn" }).onclick = () => {
            const nextWeek = new Date(this.calendarDisplayDate);
            nextWeek.setDate(nextWeek.getDate() + 7);
            this.selectedDate = nextWeek;
            this.calendarDisplayDate = new Date(nextWeek);
            this.renderTaskList();
        };

        if (this.calendarCompletedLoading) {
            weekContainer.createDiv("dida-calendar-status").textContent = this.t("taskView.refreshingCompleted");
        } else if (this.calendarCompletedError) {
            weekContainer.createDiv("dida-calendar-status dida-calendar-status-error").textContent = this.t("taskView.completedNotRefreshed", { message: this.calendarCompletedError });
        }

        const weekdayLabels = this.getWeekdayHeaderLabels(true);
        // 日期表头与下方 7 个时间列使用同一套 grid 轨道（左侧刻度 + 7 等分列），保证严格对齐。
        const head = weekContainer.createDiv("dida-week-time-head");
        head.createDiv("dida-week-time-gutter");
        weekDays.forEach((date, index) => {
            const key = getCalendarDateKey(date);
            const dayHeader = head.createDiv("dida-week-time-day-header");
            if (key === todayKey) dayHeader.addClass("is-today");
            if (key === selectedKey) dayHeader.addClass("is-selected");
            dayHeader.createDiv("dida-week-time-weekday").textContent = weekdayLabels[index] || "";
            const dateButton = dayHeader.createEl("button", {
                text: String(date.getDate()),
                cls: "dida-calendar-cell-date dida-week-time-date"
            });
            dateButton.setAttribute("aria-label", this.t("taskView.viewDay"));
            dateButton.onclick = () => {
                this.selectedDate = new Date(date);
                this.calendarDisplayDate = new Date(date);
                this.calendarMode = "day";
                this.renderTaskList();
            };
            const addButton = dayHeader.createEl("button", {
                cls: "dida-calendar-cell-add dida-week-time-add",
                attr: { "aria-label": this.t("taskView.addTaskOnDate", { date: formatMonthDay(date, this.getLanguage()) }) }
            });
            setIconElement(addButton, "plus");
            addButton.onclick = (event) => {
                event.stopPropagation();
                this.selectedDate = new Date(date);
                this.showAddTaskModal(INBOX_PROJECT_NAME, "inbox", addButton, date);
            };
        });

        const body = weekContainer.createDiv("dida-week-time-body");
        const ruler = body.createDiv("dida-week-time-ruler");
        this.renderTimeGridHourRows(ruler, startHour, { showLabels: true, showLines: false });
        weekDays.forEach((date) => {
            const key = getCalendarDateKey(date);
            const column = body.createDiv("dida-week-time-column dida-time-block-time-grid");
            column.setAttribute("data-week-date-key", key);
            if (key === todayKey) column.addClass("is-today");
            if (key === selectedKey) column.addClass("is-selected");
            this.renderTimeGridHourRows(column, startHour, { showLabels: false, showLines: true });
            const anchor = document.createElement("div");
            anchor.className = "dida-time-grid-task-anchor";
            anchor.setAttribute("data-time-grid-task-anchor", "1");
            anchor.style.display = "none";
            column.appendChild(anchor);
        });
        this.updateCalendarWeekViewContent(container);
    }

    /** 周视图任务内容增量刷新：列、刻度、日期头与开关状态保持不动，只协调全天条/芯片与时间块。 */
    private updateCalendarWeekViewContent(container: HTMLElement): void {
        const weekContainer = container.querySelector(":scope > .dida-calendar-week-view") as HTMLElement | null;
        if (!weekContainer) return;
        if (this.shouldFetchCalendarCompletedTasks()) {
            void this.ensureCalendarCompletedTasks();
        }
        const body = weekContainer.querySelector(":scope > .dida-week-time-body") as HTMLElement | null;
        if (!body) return;
        const range = getCalendarWeekRange(this.calendarDisplayDate);
        const startHour = this.plugin.settings.timeBlockStartHour || 0;
        const weekDays: Date[] = [];
        for (let index = 0; index < 7; index++) {
            const date = new Date(range.startDate);
            date.setDate(date.getDate() + index);
            weekDays.push(date);
        }
        const grouped = this.getCalendarTasksForRange(range);
        // 跨天任务继续画成一条连续长条（与官方滴答一致）；单日任务按是否有具体时刻
        // 分到「全天/已完成条带」或下方 24 小时时间网格里（按开始时间纵向定位）。
        const singleDayPending: DidaTask[] = [];
        const multiDayTasks: { task: DidaTask; from: number; to: number }[] = [];
        grouped.pendingList.forEach((task) => {
            const dates = getCalendarTaskDates(task);
            if (dates.length <= 1) {
                singleDayPending.push(task);
                return;
            }
            multiDayTasks.push({
                task,
                from: dates[0].getTime(),
                to: dates[dates.length - 1].getTime()
            });
        });
        multiDayTasks.sort((a, b) => a.from - b.from || (a.task.title || "").localeCompare(b.task.title || ""));
        const singleDayGrouped = groupTasksByCalendarDate(singleDayPending);
        const DAY_MS = 86400000;
        const weekStart = weekDays[0].getTime();
        const weekEnd = weekDays[6].getTime();
        const bars = multiDayTasks.map((entry) => ({
            ...entry,
            startCol: Math.round((Math.max(entry.from, weekStart) - weekStart) / DAY_MS),
            endCol: Math.round((Math.min(entry.to, weekEnd) - weekStart) / DAY_MS),
            continuesBefore: entry.from < weekStart,
            continuesAfter: entry.to > weekEnd
        }));
        const timedByDay = new Map<string, DidaTask[]>();
        const allDayPendingByDay = new Map<string, DidaTask[]>();
        const completedByDay = new Map<string, DidaTask[]>();
        weekDays.forEach((date) => {
            const key = getCalendarDateKey(date);
            timedByDay.set(key, []);
            const pending = singleDayGrouped.get(key) || [];
            const allDayPending = pending.filter(task => this.isAllDayTask(task));
            allDayPendingByDay.set(key, orderDidaTaskChildrenUnderParents(allDayPending));
            pending.forEach((task) => {
                if (this.isAllDayTask(task)) return;
                // 时间网格按「逻辑日」（以 timeBlockStartHour 为一天起点）分列，
                // 与日视图 taskBelongsToTimeGridDate / getTimeGridRange 的口径一致。
                const raw = task.startDate || task.dueDate;
                const rawDate = raw ? new Date(raw) : null;
                const logicalDate = rawDate && !Number.isNaN(rawDate.getTime())
                    ? getTimeGridDay(rawDate, startHour)
                    : date;
                const logicalKey = getCalendarDateKey(logicalDate);
                const bucket = timedByDay.get(logicalKey);
                if (bucket) bucket.push(task);
            });
            completedByDay.set(key, orderDidaTaskChildrenUnderParents(grouped.completed.get(key) || []));
        });
        timedByDay.forEach((tasks, key) => timedByDay.set(key, this.sortTimeGridTasks(tasks)));
        const hasAllDayChips = weekDays.some((date) => {
            const key = getCalendarDateKey(date);
            return (allDayPendingByDay.get(key)?.length || 0) > 0 || (completedByDay.get(key)?.length || 0) > 0;
        });
        const hasAllDayBand = bars.length > 0 || hasAllDayChips;

        // 全天条带：按需创建/移除，内部条与 chip 按 key 复用
        let allDayRow = weekContainer.querySelector(":scope > .dida-week-time-all-day") as HTMLElement | null;
        if (hasAllDayBand) {
            if (!allDayRow) {
                allDayRow = document.createElement("div");
                allDayRow.className = "dida-week-time-all-day";
                allDayRow.createDiv("dida-week-time-gutter");
                allDayRow.createDiv("dida-week-time-all-day-content");
                weekContainer.insertBefore(allDayRow, body);
            }
            const allDayContent = allDayRow.querySelector(":scope > .dida-week-time-all-day-content") as HTMLElement | null;
            if (allDayContent) {
                if (bars.length > 0) {
                    allDayContent.style.setProperty("--dida-week-time-bars", String(bars.length));
                    allDayContent.style.setProperty("--dida-month-week-bars", String(bars.length));
                    this.renderCalendarSpanBars(allDayContent, bars, { prepend: true });
                } else {
                    allDayContent.style.removeProperty("--dida-week-time-bars");
                    allDayContent.style.removeProperty("--dida-month-week-bars");
                    this.renderCalendarSpanBars(allDayContent, []);
                }
                let cells = allDayContent.querySelector(":scope > .dida-week-time-all-day-cells") as HTMLElement | null;
                if (hasAllDayChips) {
                    if (!cells) {
                        cells = document.createElement("div");
                        cells.className = "dida-week-time-all-day-cells";
                        allDayContent.appendChild(cells);
                    }
                    const existingCells = new Map<string, HTMLElement>();
                    for (const child of Array.from(cells.children || []) as HTMLElement[]) {
                        const key = child.getAttribute("data-week-date-key");
                        if (key) existingCells.set(key, child);
                    }
                    const managedCells: { key: string; element: HTMLElement }[] = [];
                    weekDays.forEach((date) => {
                        const key = getCalendarDateKey(date);
                        let cell = existingCells.get(key);
                        if (!cell) {
                            cell = document.createElement("div");
                            cell.className = "dida-week-time-all-day-cell";
                            cell.setAttribute("data-week-date-key", key);
                            existingCells.set(key, cell);
                        }
                        const entries = [
                            ...(allDayPendingByDay.get(key) || []).map((task) => ({ task, completed: false })),
                            ...(completedByDay.get(key) || []).map((task) => ({ task, completed: true }))
                        ];
                        this.updateCalendarChipList(cell, entries, 0);
                        cell.setAttribute("data-week-cell-key", key);
                        managedCells.push({ key, element: cell });
                    });
                    this.reconcileKeyedElements(cells, "data-week-cell-key", managedCells);
                } else if (cells) {
                    cells.remove();
                }
            }
        } else if (allDayRow) {
            allDayRow.remove();
        }

        // 7 个时间列的块按 key 复用并重新分列
        const columnByKey = new Map<string, HTMLElement>();
        for (const column of Array.from(body.querySelectorAll<HTMLElement>(":scope > .dida-week-time-column"))) {
            const key = column.getAttribute("data-week-date-key");
            if (key) columnByKey.set(key, column);
        }
        weekDays.forEach((date) => {
            const key = getCalendarDateKey(date);
            const column = columnByKey.get(key);
            if (!column) return;
            const tasks = timedByDay.get(key) || [];
            this.updateTimeGridTaskBlocks(column, tasks, date, startHour, {
                interactive: false,
                showChildToggle: false,
                columnStyleOptions: WEEK_TIME_BLOCK_COLUMN_STYLE,
                initialColumnCount: 1,
                layoutOptions: WEEK_TIME_BLOCK_LAYOUT_OPTIONS,
                rememberLayout: false
            });
        });

        // 当前时间线覆盖整个周网格（跨刻度与 7 天时间列），与日视图一致；
        // 仅在当前逻辑日落在所展示的这一周内时渲染。
        body.querySelectorAll(":scope > .dida-time-block-now-line").forEach((el) => el.remove());
        const logicalNowDate = getTimeGridDay(new Date(), startHour);
        const logicalNowKey = getCalendarDateKey(logicalNowDate);
        const nowColumnDate = weekDays.find(date => getCalendarDateKey(date) === logicalNowKey);
        if (nowColumnDate) this.renderTimeGridNowLine(body, nowColumnDate, startHour);
    }

    renderCalendarMonthView(container: HTMLElement) {
        const monthContainer = container.createDiv("dida-calendar-month-view");
        const range = getCalendarMonthRange(this.calendarDisplayDate);

        const header = monthContainer.createDiv("dida-calendar-month-header");
        const monthTitle = header.createDiv("dida-calendar-month-title");
        monthTitle.createEl("span", {
            text: formatMonthName(this.calendarDisplayDate.getMonth(), this.getLanguage()),
            cls: "dida-time-block-month-text"
        });
        monthTitle.createEl("span", {
            text: ` ${this.calendarDisplayDate.getFullYear()}`,
            cls: "dida-time-block-year-text"
        });
        const controls = header.createDiv("dida-calendar-month-controls");
        controls.createEl("button", { text: "‹", cls: "dida-timeline-nav-btn" }).onclick = () => {
            this.calendarDisplayDate = new Date(this.calendarDisplayDate.getFullYear(), this.calendarDisplayDate.getMonth() - 1, 1);
            this.selectedDate = new Date(this.calendarDisplayDate);
            this.renderTaskList();
        };
        controls.createEl("button", { text: this.t("schedule.today"), cls: "dida-timeline-expand-btn" }).onclick = () => {
            this.selectedDate = getTimeGridDay(new Date(), this.plugin.settings.timeBlockStartHour || 0);
            this.calendarDisplayDate = new Date(this.selectedDate);
            this.renderTaskList();
        };
        controls.createEl("button", { text: "›", cls: "dida-timeline-nav-btn" }).onclick = () => {
            this.calendarDisplayDate = new Date(this.calendarDisplayDate.getFullYear(), this.calendarDisplayDate.getMonth() + 1, 1);
            this.selectedDate = new Date(this.calendarDisplayDate);
            this.renderTaskList();
        };

        if (this.calendarCompletedLoading) {
            monthContainer.createDiv("dida-calendar-status").textContent = this.t("taskView.refreshingCompleted");
        } else if (this.calendarCompletedError) {
            monthContainer.createDiv("dida-calendar-status dida-calendar-status-error").textContent = this.t("taskView.completedNotRefreshed", { message: this.calendarCompletedError });
        }

        const weekdays = this.getWeekdayHeaderLabels(true);
        const weekdayRow = monthContainer.createDiv("dida-calendar-weekday-row");
        weekdays.forEach((day) => weekdayRow.createDiv("dida-calendar-weekday-cell").textContent = day);

        const grid = monthContainer.createDiv("dida-calendar-month-grid");
        const todayKey = getCalendarDateKey(new Date());
        const selectedKey = this.selectedDate ? getCalendarDateKey(this.selectedDate) : "";
        const cells = buildCalendarMonthGrid(this.calendarDisplayDate);
        for (let index = 0; index < cells.length; index += 7) {
            const weekCells = cells.slice(index, index + 7);
            const weekEl = grid.createDiv("dida-calendar-month-week");
            weekEl.setAttribute("data-week-start-key", weekCells[0].key);
            weekCells.forEach((cell) => {
                const cellEl = weekEl.createDiv("dida-calendar-month-cell");
                cellEl.setAttribute("data-calendar-date-key", cell.key);
                if (!cell.inCurrentMonth) cellEl.addClass("is-outside-month");
                if (cell.key === todayKey) cellEl.addClass("is-today");
                if (cell.key === selectedKey) cellEl.addClass("is-selected");
                this.createCalendarMonthCellContent(cellEl, cell.date);
            });
        }
        this.updateCalendarMonthViewContent(container);
    }

    /** 月视图任务内容增量刷新：格子外壳、芯片与跨周条按 key 复用。 */
    private updateCalendarMonthViewContent(container: HTMLElement): void {
        const monthContainer = container.querySelector(":scope > .dida-calendar-month-view") as HTMLElement | null;
        if (!monthContainer) return;
        if (this.shouldFetchCalendarCompletedTasks()) {
            void this.ensureCalendarCompletedTasks();
        }
        const grid = monthContainer.querySelector(":scope > .dida-calendar-month-grid") as HTMLElement | null;
        if (!grid) return;
        const range = getCalendarMonthRange(this.calendarDisplayDate);
        const grouped = this.getCalendarTasksForRange(range);
        const cells = buildCalendarMonthGrid(this.calendarDisplayDate);
        const weekRows: (typeof cells)[] = [];
        for (let index = 0; index < cells.length; index += 7) {
            weekRows.push(cells.slice(index, index + 7));
        }

        // 跨天任务不再按天拆成多条，而是每个周行画一条连续长条（与官方滴答一致）；
        // 单日任务仍按天显示在各自格子里。
        const singleDayPending: DidaTask[] = [];
        const multiDayTasks: { task: DidaTask; from: number; to: number }[] = [];
        grouped.pendingList.forEach((task) => {
            const dates = getCalendarTaskDates(task);
            if (dates.length <= 1) {
                singleDayPending.push(task);
                return;
            }
            multiDayTasks.push({
                task,
                from: dates[0].getTime(),
                to: dates[dates.length - 1].getTime()
            });
        });
        multiDayTasks.sort((a, b) => a.from - b.from || (a.task.title || "").localeCompare(b.task.title || ""));
        const singleDayGrouped = groupTasksByCalendarDate(singleDayPending);

        const weekEls = Array.from(grid.querySelectorAll<HTMLElement>(":scope > .dida-calendar-month-week"));
        const cellEls = new Map<string, HTMLElement>();
        for (const weekEl of weekEls) {
            for (const cellEl of Array.from(weekEl.querySelectorAll<HTMLElement>(":scope > .dida-calendar-month-cell"))) {
                const key = cellEl.getAttribute("data-calendar-date-key");
                if (key) cellEls.set(key, cellEl);
            }
        }
        cells.forEach((cell) => {
            const cellEl = cellEls.get(cell.key);
            if (!cellEl) return;
            this.updateCalendarCellTasks(
                cellEl,
                singleDayGrouped.get(cell.key) || [],
                grouped.completed.get(cell.key) || [],
                8
            );
        });

        const DAY_MS = 86400000;
        weekRows.forEach((weekCells, weekIndex) => {
            const weekEl = weekEls[weekIndex];
            if (!weekEl) return;
            const weekStart = weekCells[0].date.getTime();
            const weekEnd = weekCells[6].date.getTime();
            const bars = multiDayTasks
                .filter((entry) => entry.to >= weekStart && entry.from <= weekEnd)
                .map((entry) => ({
                    ...entry,
                    startCol: Math.round((Math.max(entry.from, weekStart) - weekStart) / DAY_MS),
                    endCol: Math.round((Math.min(entry.to, weekEnd) - weekStart) / DAY_MS),
                    continuesBefore: entry.from < weekStart,
                    continuesAfter: entry.to > weekEnd
                }));
            if (bars.length > 0) weekEl.style.setProperty("--dida-month-week-bars", String(bars.length));
            else weekEl.style.removeProperty("--dida-month-week-bars");
            this.renderCalendarSpanBars(weekEl, bars);
        });
    }

    renderCalendarYearView(container: HTMLElement) {
        const yearContainer = container.createDiv("dida-calendar-year-view");
        const range = getCalendarYearRange(this.calendarDisplayDate);

        const header = yearContainer.createDiv("dida-calendar-year-header");
        const yearTitle = header.createDiv("dida-calendar-year-title");
        yearTitle.createEl("span", {
            text: `${this.calendarDisplayDate.getFullYear()}`,
            cls: "dida-calendar-year-title-number"
        });
        yearTitle.createEl("span", {
            text: this.t("taskView.yearSuffix"),
            cls: "dida-calendar-year-title-suffix"
        });
        const controls = header.createDiv("dida-calendar-month-controls");
        controls.createEl("button", { text: "‹", cls: "dida-timeline-nav-btn" }).onclick = () => {
            this.calendarDisplayDate = new Date(this.calendarDisplayDate.getFullYear() - 1, 0, 1);
            this.selectedDate = new Date(this.calendarDisplayDate);
            this.renderTaskList();
        };
        controls.createEl("button", { text: this.t("schedule.today"), cls: "dida-timeline-expand-btn" }).onclick = () => {
            this.selectedDate = getTimeGridDay(new Date(), this.plugin.settings.timeBlockStartHour || 0);
            this.calendarDisplayDate = new Date(this.selectedDate);
            this.renderTaskList();
        };
        controls.createEl("button", { text: "›", cls: "dida-timeline-nav-btn" }).onclick = () => {
            this.calendarDisplayDate = new Date(this.calendarDisplayDate.getFullYear() + 1, 0, 1);
            this.selectedDate = new Date(this.calendarDisplayDate);
            this.renderTaskList();
        };

        if (this.calendarCompletedLoading) {
            yearContainer.createDiv("dida-calendar-status").textContent = this.t("taskView.refreshingCompleted");
        } else if (this.calendarCompletedError) {
            yearContainer.createDiv("dida-calendar-status dida-calendar-status-error").textContent = this.t("taskView.completedNotRefreshed", { message: this.calendarCompletedError });
        }

        const monthNames = Array.from({ length: 12 }, (_, monthIndex) => formatMonthName(monthIndex, this.getLanguage()));
        const weekdays = this.getWeekdayHeaderLabels(false);
        const monthsGrid = yearContainer.createDiv("dida-calendar-year-grid");

        for (let month = 0; month < 12; month++) {
            const monthDate = new Date(this.calendarDisplayDate.getFullYear(), month, 1);
            const monthEl = monthsGrid.createDiv("dida-calendar-year-month");
            const title = monthEl.createDiv("dida-calendar-year-month-title");
            title.textContent = monthNames[month];
            title.onclick = () => {
                this.calendarDisplayDate = new Date(monthDate);
                this.selectedDate = new Date(monthDate);
                this.calendarMode = "month";
                this.renderTaskList();
            };

            const weekdayRow = monthEl.createDiv("dida-calendar-year-weekdays");
            weekdays.forEach((day) => weekdayRow.createDiv("dida-calendar-year-weekday").textContent = day);

            const daysGrid = monthEl.createDiv("dida-calendar-year-days");
            buildCalendarMonthGrid(monthDate, "sunday").forEach((cell) => {
                const dayEl = daysGrid.createDiv("dida-calendar-year-day");
                dayEl.setAttribute("data-calendar-date-key", cell.key);
                dayEl.textContent = String(cell.date.getDate());
                if (!cell.inCurrentMonth) dayEl.addClass("is-outside-month");
                dayEl.onclick = () => {
                    this.selectedDate = new Date(cell.date);
                    this.calendarDisplayDate = new Date(cell.date);
                    this.calendarMode = "day";
                    this.renderTaskList();
                };
            });
        }
        this.updateCalendarYearViewContent(container);
    }

    /** 年视图只按日期更新计数/热力类名，不重建 12 个月格子。 */
    private updateCalendarYearViewContent(container: HTMLElement): void {
        const yearContainer = container.querySelector(":scope > .dida-calendar-year-view") as HTMLElement | null;
        if (!yearContainer) return;
        if (this.shouldFetchCalendarCompletedTasks()) {
            void this.ensureCalendarCompletedTasks();
        }
        const range = getCalendarYearRange(this.calendarDisplayDate);
        const grouped = this.getCalendarTasksForRange(range);
        const todayKey = getCalendarDateKey(new Date());
        const selectedKey = this.selectedDate ? getCalendarDateKey(this.selectedDate) : "";
        const monthEls = Array.from(yearContainer.querySelectorAll<HTMLElement>(":scope > .dida-calendar-year-grid > .dida-calendar-year-month"));
        for (let month = 0; month < 12; month++) {
            const monthEl = monthEls[month];
            if (!monthEl) continue;
            const monthDate = new Date(this.calendarDisplayDate.getFullYear(), month, 1);
            const cells = buildCalendarMonthGrid(monthDate, "sunday");
            const dayEls = Array.from(monthEl.querySelectorAll<HTMLElement>(":scope > .dida-calendar-year-days > .dida-calendar-year-day"));
            cells.forEach((cell, index) => {
                const dayEl = dayEls[index];
                if (!dayEl) return;
                const pendingCount = (grouped.pending.get(cell.key) || []).length;
                const completedCount = (grouped.completed.get(cell.key) || []).length;
                const totalCount = pendingCount + completedCount;
                dayEl.classList.toggle("is-today", cell.key === todayKey);
                dayEl.classList.toggle("is-selected", cell.key === selectedKey);
                dayEl.classList.toggle("has-pending", pendingCount > 0);
                dayEl.classList.toggle("has-completed", completedCount > 0);
                const heat = totalCount > 0 ? Math.min(4, totalCount) : 0;
                for (let level = 1; level <= 4; level++) {
                    dayEl.classList.toggle(`heat-${level}`, heat === level);
                }
                if (totalCount > 0) {
                    dayEl.setAttribute("aria-label", this.t("taskView.dayCompletionSummary", { pending: pendingCount, completed: completedCount }));
                } else {
                    dayEl.removeAttribute("aria-label");
                }
            });
        }
    }

    isAllDayTask(task: any): boolean {
        return isTaskAllDay(task);
    }

    private bindTimeBlockContextMenu(el: HTMLElement, task: DidaTask, signal?: AbortSignal) {
        el.addEventListener("contextmenu", (event) => {
            if (Platform.isMobile) return;
            if (event.target instanceof Element && event.target.closest("input, textarea, button")) return;
            event.preventDefault();
            event.stopPropagation();
            this.openTaskContextMenu(task, el, event);
        }, signal ? { signal } : undefined);
    }

    renderTimeBlocks(container: HTMLElement) {
        let blockContainer = container.querySelector(":scope > .dida-time-block-container") as HTMLElement | null;
        if (!blockContainer) blockContainer = container.createDiv("dida-time-block-container");
        const tasks = this.getTasksForTimeBlockDate(this.selectedDate!);
        const allDayTasks = tasks.filter(t => this.isAllDayTask(t));
        const timeTasks = tasks.filter(t => !this.isAllDayTask(t));

        // 全天区：按需创建/移除，块根节点按 key 复用
        let allDaySection = blockContainer.querySelector(":scope > .dida-time-block-all-day-section") as HTMLElement | null;
        if (allDayTasks.length > 0) {
            if (!allDaySection) {
                allDaySection = document.createElement("div");
                allDaySection.className = "dida-time-block-all-day-section";
                allDaySection.createDiv("dida-time-block-all-day-grid");
                blockContainer.insertBefore(allDaySection, blockContainer.firstElementChild);
            }
            const grid = allDaySection.querySelector(":scope > .dida-time-block-all-day-grid") as HTMLElement | null;
            if (grid) this.updateAllDayBlocks(grid, allDayTasks);
        } else if (allDaySection) {
            allDaySection.remove();
        }

        // 空状态：按需创建/移除
        let emptyState = blockContainer.querySelector(":scope > .dida-timeline-empty-state") as HTMLElement | null;
        if (tasks.length === 0) {
            if (!emptyState) {
                emptyState = document.createElement("div");
                emptyState.className = "dida-timeline-empty-state";
                emptyState.createEl("p", { text: this.t("timeline.noTasksToday") });
                const timeSection = blockContainer.querySelector(":scope > .dida-time-block-time-section");
                if (timeSection) blockContainer.insertBefore(emptyState, timeSection);
                else blockContainer.appendChild(emptyState);
            }
        } else if (emptyState) {
            emptyState.remove();
        }

        this.renderTimeGrid(blockContainer, timeTasks);
    }

    private buildAllDayBlockSignature(task: any): string {
        return JSON.stringify([
            buildTaskSignature(task),
            this.getTimeBlockDepth(task),
            this.plugin.hasLinkedMarkdownFile(task.didaId),
            this.getLanguage(),
            this.plugin.settings.hideAllDayTimeRange === true
        ]);
    }

    /** day 视图全天块按任务 key 复用根节点；内容签名变化时才重建内部。 */
    private updateAllDayBlocks(grid: HTMLElement, tasks: any[]): void {
        const existing = new Map<string, HTMLElement>();
        for (const child of Array.from(grid.children || []) as HTMLElement[]) {
            const key = child.getAttribute("data-all-day-key");
            if (key) existing.set(key, child);
        }
        const managed: { key: string; element: HTMLElement }[] = [];
        for (const task of tasks) {
            const taskKey = getDidaTaskTreeKey(task) || task.id;
            if (!taskKey) continue;
            let item = existing.get(taskKey);
            if (!item) {
                item = document.createElement("div");
                existing.set(taskKey, item);
                // 先挂到网格再填充内容：根节点在填充期间就需要能 closest()/量尺寸。
                grid.appendChild(item);
            }
            const signature = this.buildAllDayBlockSignature(task);
            if (item.getAttribute("data-render-signature") !== signature
                || !item.classList.contains("dida-time-block-all-day")) {
                this.populateAllDayBlock(item, task);
                item.setAttribute("data-render-signature", signature);
            }
            item.setAttribute("data-all-day-key", taskKey);
            managed.push({ key: taskKey, element: item });
        }
        const desired = new Set(managed.map((entry) => entry.element));
        for (const child of Array.from(grid.children || []) as HTMLElement[]) {
            if (child.hasAttribute("data-all-day-key") && !desired.has(child)) child.remove();
        }
        let prev: Element | null = null;
        for (const entry of managed) {
            const el = entry.element;
            if (prev) {
                if (prev.nextElementSibling !== el) grid.insertBefore(el, prev.nextElementSibling);
            } else if (grid.firstElementChild !== el) {
                grid.insertBefore(el, grid.firstElementChild);
            }
            prev = el;
        }
    }

    private populateAllDayBlock(item: HTMLElement, task: any): void {
        const signal = this.nextElementAbortController(item);
        item.className = "dida-time-block-item dida-time-block-all-day";
        item.empty();
        item.style.cssText = "";
        item.setAttribute("data-task-id", task.id);
        this.bindTimeBlockContextMenu(item, task, signal);
        item.setCssStyles({ backgroundColor: this.getTaskColor(task) });
        if (task.status === 2) item.addClass("is-completed");
        const depth = this.getTimeBlockDepth(task);
        if (depth > 0) {
            item.classList.add("dida-time-block-subtask");
            item.setCssStyles({ marginLeft: `${18 * depth}px`, width: `calc(100% - ${18 * depth}px)` });
        }

        // 未安排任务拖入时间表改了实现：原生 HTML5 拖放期间浏览器不派发滚轮滚动，
        // 拖拽中没法用滚轮。改为自绘拖拽（attachBlockDrag：鼠标直接拖，触摸长按后拖）：
        // 滚动照常生效，落点按松手时的光标位置计算。
        let suppressDragClickUntil = 0;
        let lastX = 0;
        let lastY = 0;
        let dragOriginX = 0;
        let dragOriginY = 0;
        let grabOffsetX = 0;
        let grabOffsetY = 0;
        let ghost: HTMLElement | null = null;
        let ghostTime: HTMLElement | null = null;
        let timeGrid: HTMLElement | null = null;
        const scrollHost = this.scrollHost as HTMLElement | null;

        const formatRange = (startMins: number) => {
            const fmt = (mins: number) => {
                const wrapped = ((mins % 1440) + 1440) % 1440;
                return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
            };
            return `${fmt(startMins)} - ${fmt(startMins + 60)}`;
        };

        // 落点规则：手指在网格上的位置是 60 分钟区间的「中点」，起点 = 手指 - 30 分钟。
        // 贴住网格窗口上下边缘时把区间压进窗口（不再居中），避免落到窗口外。
        const dropRangeStartAt = (clientY: number, gridRect: DOMRect): number => {
            const startHour = this.plugin.settings.timeBlockStartHour || 0;
            const centerMins = this.gestures.calculateMinutesFromY(clientY, gridRect, startHour);
            const windowStart = startHour * 60;
            return clampMinutes(centerMins - 30, windowStart, windowStart + 1440 - 60);
        };

        const updateGhost = () => {
            if (!ghost) return;
            // 按住的位置在块内保持不动：克隆块相对手指的偏移与按下时一致
            ghost.setCssStyles({ left: `${lastX - grabOffsetX}px`, top: `${lastY - grabOffsetY}px` });
            const rect = timeGrid ? timeGrid.getBoundingClientRect() : null;
            const over = !!rect
                && lastX >= rect.left && lastX <= rect.right
                && lastY >= rect.top && lastY <= rect.bottom;
            if (timeGrid) timeGrid.classList.toggle("is-task-drop-active", over);
            if (ghostTime) ghostTime.classList.toggle("is-hidden", !over);
            if (!over || !rect || !timeGrid) {
                this.gestures.hideTimeDropGuides();
                return;
            }
            const startHour = this.plugin.settings.timeBlockStartHour || 0;
            const startMins = dropRangeStartAt(lastY, rect);
            if (ghostTime) {
                ghostTime.setCssStyles({ left: `${lastX + 14}px`, top: `${lastY + 18}px` });
                ghostTime.textContent = formatRange(startMins);
            }
            // 上下辅助线贴住目标区间（60 分钟）的起止时刻；startMins 已限制在窗口内，无需再环绕
            const relStart = startMins - startHour * 60;
            this.gestures.updateTimeDropGuides(
                timeGrid,
                rect.top + (relStart / 1440) * rect.height,
                rect.top + ((relStart + 60) / 1440) * rect.height,
                startMins,
                startMins + 60
            );
        };

        // 拖拽中滚动会移动网格：按最后一次光标位置重算目标时间与高亮
        const onDragScroll = () => {
            if (ghost) updateGhost();
        };

        const cleanupDrag = () => {
            if (scrollHost) scrollHost.removeEventListener("scroll", onDragScroll);
            item.classList.remove("dragging");
            if (timeGrid) timeGrid.classList.remove("is-task-drop-active");
            if (ghost && ghost.parentElement) ghost.parentElement.removeChild(ghost);
            if (ghostTime && ghostTime.parentElement) ghostTime.parentElement.removeChild(ghostTime);
            ghost = null;
            ghostTime = null;
            this.gestures.hideTimeDropGuides();
        };

        this.gestures.attachBlockDrag(item, {
            allow: (target, event) => {
                if (target.closest("input, button, .dida-task-due-date")) return false;
                // 触摸时标题即使处于编辑态也允许长按拖拽（激活时先失焦提交编辑）；
                // 桌面鼠标仍把编辑中的标题留给光标定位 / 选词。
                if (event.type !== "touchstart" && target.closest('[contenteditable="true"]')) return false;
                return true;
            },
            down: (point) => {
                lastX = point.x;
                lastY = point.y;
                dragOriginX = point.x;
                dragOriginY = point.y;
                if (scrollHost) scrollHost.addEventListener("scroll", onDragScroll, { passive: true });
            },
            move: (point) => {
                lastX = point.x;
                lastY = point.y;
                if (!ghost) {
                    // 跟手预览用任务块克隆：看起来就是任务本身被拎起来拖，
                    // 落点时间单独用小提示条显示。克隆要在 .dragging 变淡前复制。
                    const rect = item.getBoundingClientRect();
                    grabOffsetX = dragOriginX - rect.left;
                    grabOffsetY = dragOriginY - rect.top;
                    timeGrid = this.containerEl.querySelector(".dida-time-block-time-grid") as HTMLElement | null;
                    const clone = item.cloneNode(true) as HTMLElement;
                    clone.classList.add("dida-time-block-drag-clone");
                    clone.classList.remove("is-block-drag-armed");
                    clone.removeAttribute("data-task-id");
                    clone.setCssStyles({
                        left: `${point.x - grabOffsetX}px`,
                        top: `${point.y - grabOffsetY}px`,
                        width: `${rect.width}px`,
                        height: `${rect.height}px`
                    });
                    document.body.appendChild(clone);
                    ghost = clone;
                    ghostTime = document.body.createDiv("dida-time-block-drag-time");
                    item.classList.add("dragging");
                }
                updateGhost();
            },
            up: (point, dragged) => {
                if (dragged) suppressDragClickUntil = Date.now() + 400;
                const rect = timeGrid ? timeGrid.getBoundingClientRect() : null;
                const over = !!rect
                    && point.x >= rect.left && point.x <= rect.right
                    && point.y >= rect.top && point.y <= rect.bottom;
                cleanupDrag();
                if (dragged && over && rect) {
                    const startMins = dropRangeStartAt(point.y, rect);
                    const endMins = startMins + 60;
                    const sDate = dateAtMinutes(this.selectedDate!, startMins);
                    const eDate = dateAtMinutes(this.selectedDate!, endMins);
                    void this.handleTaskTimeRescheduling(task.id, sDate, eDate);
                }
            },
            cancel: cleanupDrag
        }, signal);

        const checkbox = createTaskCheckbox(task, {
            onChange: async () => {
                const idx = this.resolveTaskOriginalIndex(task);
                if (idx !== -1) {
                    // plugin.toggleTask 会同步改状态并在首个 await 前刷新所有任务视图
                    await this.plugin.toggleTask(idx);
                } else {
                    new Notice(this.t("taskView.notFoundToggle"));
                }
            }
        });
        item.appendChild(checkbox);

        const titleStack = item.createDiv("dida-time-block-task-text");
        const titleSpan = renderTaskTitleElement(titleStack, task, {
            completedClass: "dida-task-completed",
            titleClass: "dida-task-title"
        });
        const parentLabel = this.shouldShowTimeBlockParentLabel(task) ? this.getTaskParentLabel(task) : "";
        if (parentLabel) {
            titleStack.createEl("span", {
                cls: "dida-time-block-parent-label",
                text: `↳ ${parentLabel}`
            });
        }
        this.renderTimeBlockCheckItemsProgress(item, task, item);
        this.renderTimeBlockChildToggle(item, task);
        const linkedMarkdownBtn = this.createLinkedMarkdownButton(task);
        if (linkedMarkdownBtn) item.appendChild(linkedMarkdownBtn);
        titleSpan.setCssStyles({ outline: "none", wordBreak: "break-word" });

        // Due Date
        const dateSpan = item.createEl("span", {
            cls: "dida-task-due-date"
        });
        dateSpan.setCssStyles({ marginLeft: "auto", marginRight: "10px" });

        if (task.dueDate || task.startDate) {
            try {
                dateSpan.textContent = this.formatTaskCalendarDateLabel(task);

                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const due = new Date(task.dueDate || task.startDate);
                due.setHours(0, 0, 0, 0);

                if (due < today) dateSpan.classList.add("overdue");
                else if (due.getTime() === today.getTime()) dateSpan.classList.add("today");
            } catch (e) {
                dateSpan.textContent = "";
            }
        } else {
            setIconElement(dateSpan, "calendar-x");
            dateSpan.classList.add("no-date");
        }

        dateSpan.addClass("dida-clickable-date");
        dateSpan.setAttribute("aria-label", this.t("taskView.setTime"));
        dateSpan.onclick = (e) => {
            e.stopPropagation();
            const idx = this.plugin.settings.tasks.findIndex(t => task.didaId ? t.didaId === task.didaId : t.id === task.id);
            if (idx !== -1) {
                const date = task.startDate || task.dueDate || this.selectedDate;
                new DatePickerModal(this.app, date, async (value) => {
                    await this.updateTaskSchedule(idx, value);
                }, e.currentTarget as HTMLElement, this.plugin, idx, { popupClass: "dida-sidebar-date-popup" }).open();
            }
        };

        item.onclick = (e) => {
            if (Date.now() < suppressDragClickUntil) return;
            const target = e.target as HTMLElement | null;
            if (!target) return;
            if (target === checkbox || target.closest("input, button, .dida-task-due-date")) return;
            e.stopPropagation();
            if (this.resolveTaskOriginalIndex(task) !== -1) {
                this.toggleTaskDetails(item, task);
            }
        };    }

    private formatClockMinutes(minutes: number): string {
        const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
        return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
    }

    async handleTaskTimeRescheduling(taskId: string, newStartDate: Date, newEndDate: Date) {
        const idx = this.plugin.settings.tasks.findIndex(t => t.id === taskId || t.didaId === taskId);
        if (idx === -1) return;

        const task = this.plugin.settings.tasks[idx];
        const wasCompleted = task.status === 2;

        task.isAllDay = false;
        task.startDate = newStartDate.toISOString();
        task.dueDate = newEndDate.toISOString();
        task.updatedAt = new Date().toISOString();
        task.status = 0;
        task.completed = false;
        task.completedTime = null;

        // 拖入网格改时间后保持视角；先刷新界面，保存与远端同步在后台继续
        this.renderTaskList();
        await this.plugin.saveSettings();

        // Rescheduling a completed task back into a time slot un-completes it,
        // so integration plugins should remove the mirrored entry too.
        if (wasCompleted) {
            this.plugin.emitTaskUncompletedEvent(task);
        }

        if (this.plugin.settings.accessToken && task.didaId) {
            this.plugin.updateTaskInDidaList(task).catch(console.error);
        }
    }

    /** 把时间任务拖回未设置时间区域：转成全天（保留日期与重复规则），走统一的排期更新链路。 */
    async handleTaskTimeCancel(taskId: string): Promise<void> {
        const idx = this.plugin.settings.tasks.findIndex(t => t.id === taskId || (!!t.didaId && t.didaId === taskId));
        if (idx === -1) return;
        const task = this.plugin.settings.tasks[idx];
        const value = createAllDayScheduleValueFromTimedTask(task, this.selectedDate || new Date());
        await this.updateTaskSchedule(idx, value);
    }

    /** 渲染 24 小时时间刻度行（日视图与周视图共用）。 */
    private renderTimeGridHourRows(
        container: HTMLElement,
        startHour: number,
        options: { showLabels?: boolean; showLines?: boolean } = {}
    ) {
        const showLabels = options.showLabels !== false;
        const showLines = options.showLines !== false;
        for (let i = 0; i < 24; i++) {
            const hour = (startHour + i) % 24;
            const hourDiv = container.createDiv("dida-time-block-hour");
            if (showLabels) {
                hourDiv.createDiv("dida-time-block-hour-label").textContent = hour.toString().padStart(2, "0") + ":00";
            }
            if (!showLines) continue;
            hourDiv.createDiv("dida-time-block-hour-line");
            for (let quarter = 1; quarter < 4; quarter++) {
                const line = hourDiv.createDiv("dida-time-block-quarter-line");
                line.setCssStyles({ top: `${quarter * 25}%` });
            }
        }
    }

    /** 渲染当前时间指示器（日视图与周视图按日期共用）：左侧当前时刻胶囊 + 网格左边界红点 + 向右红线。 */
    private renderTimeGridNowLine(grid: HTMLElement, date: Date, startHour: number): HTMLElement | null {
        const indicator = getTimeGridNowIndicator(date, startHour);
        if (!indicator) return null;
        const line = grid.createDiv("dida-time-block-now-line");
        line.setCssStyles({ top: indicator.topPercent + "%" });
        line.createDiv("dida-time-block-now-bar");
        line.createDiv("dida-time-block-now-dot");
        line.createSpan({
            cls: "dida-time-block-now-label",
            text: indicator.timeLabel
        });
        return line;
    }

    /** 渲染完任务块后按实测块高计算视觉区间、分列布局并应用列样式（日视图与周视图共用）。 */
    private layoutTimeGridTaskBlocks(
        grid: HTMLElement,
        sortedTasks: any[],
        blocksByTask: Map<any, HTMLElement>,
        gridDate: Date | null | undefined,
        startHour: number,
        options: {
            layoutOptions?: Omit<TimeGridColumnLayoutOptions, "availableWidth">;
            columnStyleOptions?: TimeGridColumnStyleOptions;
            rememberLayout?: boolean;
        } = {}
    ) {
        const gridHeight = grid.offsetHeight;
        const visualIntervals = new Map<any, { start: number; end: number }>();
        if (gridDate) {
            const minutesPerPx = gridHeight > 0 ? 1440 / gridHeight : 0;
            sortedTasks.forEach(task => {
                const block = blocksByTask.get(task);
                const measuredHeightMinutes = gridHeight > 0 && block && block.offsetHeight > 0
                    ? block.offsetHeight * minutesPerPx
                    : (isPointTimeGridTask(task) ? POINT_TIME_BLOCK_VISUAL_HALF_MINUTES * 2 : 0);
                const interval = getTimeGridTaskVisualInterval(
                    task,
                    gridDate,
                    startHour,
                    measuredHeightMinutes
                );
                if (interval) visualIntervals.set(task, interval);
            });
        }
        const availableWidth = grid.clientWidth || grid.getBoundingClientRect().width || 0;
        const layout = layoutTimeGridColumns(sortedTasks, visualIntervals, {
            ...(options.layoutOptions || {}),
            availableWidth
        });
        if (options.rememberLayout !== false) {
            this.timeGridLayouts.set(grid, {
                tasks: sortedTasks,
                intervals: visualIntervals,
                startHour
            });
        }
        layout.placements.forEach(({ task, column, columnCount }) => {
            const block = blocksByTask.get(task);
            if (!block) return;
            block.setAttribute("data-column", column.toString());
            block.setAttribute("data-column-count", columnCount.toString());
            this.applyTimeBlockColumnStyles(block, task, column, columnCount, options.columnStyleOptions);
        });
        layout.overflowGroups.forEach((group) => {
            group.tasks.forEach((task) => {
                const block = blocksByTask.get(task);
                if (block) block.remove();
                blocksByTask.delete(task);
            });
            this.renderTimeBlockOverflowCard(grid, group, options.columnStyleOptions);
        });
        return { visualIntervals, layout };
    }

    renderTimeGrid(container: HTMLElement, tasks: any[]) {
        const startHour = this.plugin.settings.timeBlockStartHour || 0;
        const grid = this.ensureTimeGridStructure(container, startHour);
        this.updateTimeGridTaskBlocks(grid, tasks, this.selectedDate, startHour);
    }

    /** 创建或复用时间网格外壳（刻度线 / 当前时间线 / 草稿手势只绑定一次），返回网格容器。 */
    private ensureTimeGridStructure(container: HTMLElement, startHour: number): HTMLElement {
        let timeSection = container.querySelector(":scope > .dida-time-block-time-section") as HTMLElement | null;
        let grid = timeSection
            ? timeSection.querySelector(":scope > .dida-time-block-time-grid") as HTMLElement | null
            : null;
        if (timeSection && grid) {
            grid.querySelectorAll(":scope > .dida-time-block-now-line").forEach((el) => el.remove());
            const nowLine = this.renderTimeGridNowLine(grid, this.selectedDate!, startHour);
            const anchorAlready = grid.querySelector(":scope > [data-time-grid-task-anchor]");
            if (nowLine && anchorAlready) grid.insertBefore(nowLine, anchorAlready);
            return grid;
        }
        timeSection = container.createDiv("dida-time-block-time-section");
        grid = timeSection.createDiv("dida-time-block-time-grid");
        this.renderTimeGridHourRows(grid, startHour);
        this.renderTimeGridNowLine(grid, this.selectedDate!, startHour);
        const taskAnchor = document.createElement("div");
        taskAnchor.className = "dida-time-grid-task-anchor";
        taskAnchor.setAttribute("data-time-grid-task-anchor", "1");
        taskAnchor.style.display = "none";
        grid.appendChild(taskAnchor);
        this.bindTimeGridInteractions(grid, startHour);
        return grid;
    }

    private bindTimeGridInteractions(grid: HTMLElement, startHour: number): void {
        // 未安排任务拖入时间表由全天块的 mousedown 自绘拖拽处理（原生 HTML5 拖放
        // 期间浏览器不派发滚轮，拖拽中无法滚动），这里不再需要 dragover / drop。

        // 空白网格创建草稿：桌面鼠标按下开始，拖动成时间段；双击空白处创建时间点。
        // 手机触摸没有连续 mousemove，改为长按约 280ms 激活后拖动创建时间段，
        // 长按前先滑动仍交给页面滚动；移动端保持长按后松手创建时间点。
        const draftOffsetX = 50; // Label width approx
        let draftMode: "range" | "point" | null = null;
        let tempTask: HTMLElement | null = null;
        let timeLabel: HTMLElement | null = null;
        let titleInput: HTMLElement | null = null;
        let draftStartMins = 0;
        let draftEndMins = TIME_GRID_STEP_MINUTES;
        let removeDraftListeners: (() => void) | null = null;
        let draftColumn = 0;
        let suppressSyntheticGridMouseUntil = 0;

        const cleanup = () => {
            if (removeDraftListeners) {
                const detach = removeDraftListeners;
                removeDraftListeners = null;
                detach();
            }
            if (tempTask && tempTask.parentElement) tempTask.remove();
            tempTask = null;
            timeLabel = null;
            titleInput = null;
            draftMode = null;
            this.gestures.hideTimeDropGuides();
        };

        const createDraftElement = (pointTime: boolean) => {
            tempTask = grid.createDiv("dida-time-block-task dida-time-block-temp");
            if (pointTime) tempTask.addClass("is-point-time-task");
            tempTask.setCssStyles({
                position: "absolute",
                backgroundColor: this.getTaskColor({ priority: 0 })
            });
            // Column positioning
            if (draftColumn === 0) {
                tempTask.setCssStyles({ left: `${draftOffsetX}px`, width: `calc(50% - ${draftOffsetX / 2}px - 2.5px)` }); // Approx
            } else {
                tempTask.setCssStyles({ left: `calc(50% + ${draftOffsetX / 2}px + 2.5px)`, width: `calc(50% - ${draftOffsetX / 2}px - 2.5px)` });
            }

            const contentDiv = tempTask.createDiv("dida-time-block-task-content");
            const cb = contentDiv.createEl("input", { type: "checkbox" });
            cb.disabled = true;

            timeLabel = contentDiv.createDiv("dida-time-block-task-time");
            titleInput = tempTask.createDiv("dida-time-block-task-title");
            titleInput.contentEditable = "true";
            titleInput.dataset.placeholder = this.t("taskView.timeBlockDraftPlaceholder");
            titleInput.setCssStyles({ outline: "none" });
        };

        const createTask = async () => {
            if (draftMode && tempTask && titleInput) {
                const title = titleInput.textContent?.trim();
                if (title) {
                    const startMins = draftStartMins;
                    const sDate = dateAtMinutes(this.selectedDate!, startMins);
                    const isPointDraft = draftMode === "point";
                    const durationMins = Math.max(TIME_GRID_STEP_MINUTES, snapMinutes(draftEndMins - draftStartMins));
                    const endMins = Math.min(startHour * 60 + 1440, startMins + durationMins);
                    const eDate = isPointDraft ? sDate : dateAtMinutes(this.selectedDate!, endMins);

                    const newTask: DidaTask = {
                        id: Date.now().toString(),
                        title: title,
                        content: "",
                        desc: "",
                        completed: false,
                        status: 0,
                        didaId: null,
                        projectId: "inbox",
                        projectName: INBOX_PROJECT_NAME,
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString(),
                        items: [],
                        startDate: isPointDraft ? null : sDate.toISOString(),
                        dueDate: eDate.toISOString(),
                        isAllDay: false,
                        kind: "TEXT",
                        priority: 0,
                        timeZone: this.plugin.getUserTimeZone(),
                        isFloating: false
                    };

                    this.plugin.settings.tasks.push(newTask);
                    cleanup();
                    this.renderTaskList();
                    await this.plugin.saveSettings();
                    if (this.plugin.settings.accessToken) {
                        this.plugin.createTaskInDidaList(newTask).catch(console.error);
                    }
                } else {
                    cleanup();
                }
            } else {
                cleanup();
            }
        };

        const bindDraftDrag = () => {
            if (!tempTask) return;
            const block = tempTask;
            const draftScrollHost = this.scrollHost as HTMLElement | null;
            let dragState: {
                height: number;
                startY: number;
                startTop: number;
                startScrollTop: number;
                stepHeight: number;
                startHeight: number;
                originStartMins: number;
                originEndMins: number;
            } | null = null;
            let dragLastClientY: number | null = null;

            const applyDraftMove = (clientY: number) => {
                if (!dragState) return;
                const { height, startY, startTop, startScrollTop, stepHeight, startHeight, originStartMins, originEndMins } = dragState;
                const scrollDelta = draftScrollHost ? draftScrollHost.scrollTop - startScrollTop : 0;
                const diff = clientY - startY + scrollDelta;
                const maxTop = Math.max(0, height - startHeight);
                let newTop = startTop + Math.round(diff / stepHeight) * stepHeight;
                if (newTop < 0) newTop = 0;
                if (newTop > maxTop) newTop = maxTop;
                const deltaMinutes = Math.round(((newTop - startTop) / height) * 1440 / TIME_GRID_STEP_MINUTES) * TIME_GRID_STEP_MINUTES;
                draftStartMins = originStartMins + deltaMinutes;
                draftEndMins = originEndMins + deltaMinutes;
                block.setCssStyles({ top: `${(newTop / height) * 100}%` });
                if (timeLabel) {
                    timeLabel.textContent = draftMode === "point"
                        ? this.formatClockMinutes(draftStartMins)
                        : `${this.formatClockMinutes(draftStartMins)} - ${this.formatClockMinutes(draftEndMins)}`;
                }
                const gridRect = grid.getBoundingClientRect();
                const topY = gridRect.top + (newTop / height) * gridRect.height;
                if (draftMode === "point") {
                    this.gestures.updateTimeDropGuides(grid, topY, topY, draftStartMins, draftStartMins, { hideStart: false, hideEnd: true });
                } else {
                    const bottomY = gridRect.top + ((newTop + startHeight) / height) * gridRect.height;
                    this.gestures.updateTimeDropGuides(grid, topY, bottomY, draftStartMins, draftEndMins);
                }
            };
            const onDraftScroll = () => {
                if (dragLastClientY !== null) applyDraftMove(dragLastClientY);
            };
            const endDraftDrag = () => {
                if (draftScrollHost) draftScrollHost.removeEventListener("scroll", onDraftScroll);
                dragLastClientY = null;
                dragState = null;
                block.removeClass("is-time-block-dragging");
                this.gestures.hideTimeDropGuides();
            };

            this.gestures.attachBlockDrag(block, {
                allow: (target, event) => {
                    if (titleInput && (target === titleInput || titleInput.contains(target))) {
                        if (event.type === "touchstart") return true;
                        // 桌面端：未命名草稿整块都可拖动（点击松手后仍聚焦标题）；
                        // 已有标题时标题区留给光标定位 / 选字，从其余区域拖动。
                        return !titleInput.textContent?.trim();
                    }
                    return true;
                },
                down: (point) => {
                    const parentHeight = grid.offsetHeight;
                    if (!parentHeight) return;
                    const isPoint = draftMode === "point";
                    const step = parentHeight / (1440 / TIME_GRID_STEP_MINUTES);
                    const blockHeight = isPoint
                        ? step
                        : Math.max(step, ((draftEndMins - draftStartMins) / 1440) * parentHeight);
                    dragState = {
                        height: parentHeight,
                        startY: point.y,
                        startTop: block.offsetTop,
                        startScrollTop: draftScrollHost ? draftScrollHost.scrollTop : 0,
                        stepHeight: step,
                        startHeight: blockHeight,
                        originStartMins: draftStartMins,
                        originEndMins: isPoint ? draftStartMins : draftEndMins
                    };
                    dragLastClientY = point.y;
                    block.addClass("is-time-block-dragging");
                    if (draftScrollHost) draftScrollHost.addEventListener("scroll", onDraftScroll, { passive: true });
                },
                move: (point) => {
                    dragLastClientY = point.y;
                    applyDraftMove(point.y);
                },
                up: () => {
                    endDraftDrag();
                    if (tempTask && titleInput) titleInput.focus();
                },
                cancel: endDraftDrag
            });
        };

        const createGridDraftGesture = (startClientX: number, startClientY: number) => {
            const rect = grid.getBoundingClientRect();
            const height = grid.offsetHeight;
            if (!height) return null;

            const startY = startClientY;
            const gridLeft = rect.left + draftOffsetX;
            const stepHeight = height / (1440 / TIME_GRID_STEP_MINUTES);
            const snapY = (clientY: number) => rect.top + Math.round(clampMinutes(clientY - rect.top, 0, height) / stepHeight) * stepHeight;
            // Source logic for columns: `n = e.clientX < i + (g.right - i) / 2 ? 0 : 1`
            // It splits grid into 2 columns for creation?
            draftColumn = startClientX < gridLeft + (rect.width - draftOffsetX) / 2 ? 0 : 1;

            let isDragging = false;

            const moveTo = (clientY: number) => {
                const snappedStartY = snapY(startY);
                const currentY = snapY(clientY);
                const diff = currentY - startY;

                if (!isDragging && Math.abs(diff) > 5) {
                    isDragging = true;
                    draftMode = "range";
                    createDraftElement(false);
                }

                if (isDragging && tempTask) {
                    const topY = Math.max(rect.top, Math.min(rect.bottom, Math.min(snappedStartY, currentY)));
                    const bottomY = Math.max(rect.top, Math.min(rect.bottom, Math.max(snappedStartY, currentY)));
                    const h = Math.max(stepHeight, bottomY - topY);
                    const relativeTop = topY - rect.top;

                    const topPct = (relativeTop / height) * 100;
                    const heightPct = (h / height) * 100;

                    tempTask.setCssStyles({
                        top: topPct + "%",
                        height: heightPct + "%"
                    });

                    // 用拖动过程中的吸附范围作为落定值：草稿块有 min-height 内容兜底，
                    // 不能靠 offsetHeight 反推（短时间段会被标题高度撑大）。
                    draftStartMins = gridStartMinutes((topPct / 100) * 1440, startHour);
                    const rawEndMins = snapMinutes(((topPct + heightPct) / 100) * 1440 + startHour * 60);
                    draftEndMins = Math.max(draftStartMins + TIME_GRID_STEP_MINUTES, Math.min(startHour * 60 + 1440, rawEndMins));
                    if (timeLabel) {
                        timeLabel.textContent = `${this.formatClockMinutes(draftStartMins)} - ${this.formatClockMinutes(draftEndMins)}`;
                    }
                }
            };

            const finish = (allowPointCreation: boolean = true) => {
                if (!isDragging) {
                    if (!allowPointCreation) return;
                    // 点击空白网格：按点击位置吸附到一个 15 分钟时间点，创建单点任务草稿。
                    const rawSlot = Math.round((snapY(startY) - rect.top) / stepHeight);
                    const maxSlot = 1440 / TIME_GRID_STEP_MINUTES - 1;
                    const slot = Math.max(0, Math.min(maxSlot, rawSlot));
                    draftMode = "point";
                    draftStartMins = gridStartMinutes(slot * TIME_GRID_STEP_MINUTES, startHour);
                    draftEndMins = draftStartMins;
                    createDraftElement(true);
                    if (tempTask && timeLabel) {
                        tempTask.setCssStyles({
                            top: `${((slot * stepHeight) / height) * 100}%`,
                            height: `${(TIME_GRID_STEP_MINUTES / 1440) * 100}%`
                        });
                        timeLabel.textContent = this.formatClockMinutes(draftStartMins);
                    }
                } else if (!tempTask || !titleInput || tempTask.offsetHeight < 10) {
                    cleanup();
                    return;
                }

                if (!tempTask || !titleInput) {
                    cleanup();
                    return;
                }

                bindDraftDrag();
                titleInput.focus();

                const onKeyDown = (kE: KeyboardEvent) => {
                    if (kE.isComposing) return;
                    if (kE.key === "Enter") {
                        kE.preventDefault();
                        createTask();
                    } else if (kE.key === "Escape") {
                        kE.preventDefault();
                        cleanup();
                    }
                };
                // 点击草稿内部（标题、时间、勾选框、空白处）都不应取消草稿或提前提交；
                // 只有 mousedown 落在草稿外部才按「有标题创建 / 无标题取消」收尾。
                const onOutsideMouseDown = (event: MouseEvent) => {
                    if (event.button !== 0) return;
                    const target = event.target as Node | null;
                    if (tempTask && target && tempTask.contains(target)) return;
                    const targetElement = event.target instanceof Element ? event.target : null;
                    if (targetElement && grid.contains(targetElement) && Date.now() < suppressSyntheticGridMouseUntil) {
                        event.stopPropagation();
                        return;
                    }
                    const isEmptyDraft = !titleInput?.textContent?.trim();
                    const onBlankGrid = !!targetElement
                        && grid.contains(targetElement)
                        && !targetElement.closest(".dida-time-block-task");
                    createTask();
                    // 未命名草稿被点空白取消时，不再让这次 mousedown 冒泡到网格触发新建草稿。
                    if (isEmptyDraft && onBlankGrid) event.stopPropagation();
                };
                const detach = () => {
                    titleInput?.removeEventListener("keydown", onKeyDown);
                    document.removeEventListener("mousedown", onOutsideMouseDown, true);
                };
                removeDraftListeners = detach;
                titleInput.addEventListener("keydown", onKeyDown);
                document.addEventListener("mousedown", onOutsideMouseDown, true);
            };

            return {
                moveTo,
                finish,
                isDragging: () => isDragging
            };
        };

        grid.addEventListener("mousedown", (e) => {
            if (Platform.isMobile) return;
            if (e.button !== 0 || (e.target as HTMLElement).closest(".dida-time-block-task")) return;
            if (Date.now() < suppressSyntheticGridMouseUntil) return;
            const gesture = createGridDraftGesture(e.clientX, e.clientY);
            if (!gesture) return;

            const onMouseMove = (moveE: MouseEvent) => gesture.moveTo(moveE.clientY);
            const onMouseUp = () => {
                document.removeEventListener("mousemove", onMouseMove);
                document.removeEventListener("mouseup", onMouseUp);
                // 桌面端单击空白不再创建时间点草稿，等双击事件再创建。
                gesture.finish(false);
            };
            document.addEventListener("mousemove", onMouseMove);
            document.addEventListener("mouseup", onMouseUp);
        });

        grid.addEventListener("dblclick", (e) => {
            if (Platform.isMobile) return;
            if (e.button !== 0 || (e.target as HTMLElement).closest(".dida-time-block-task")) return;
            if (Date.now() < suppressSyntheticGridMouseUntil) return;
            if (tempTask) return;
            e.preventDefault();
            const gesture = createGridDraftGesture(e.clientX, e.clientY);
            gesture?.finish(true);
        });

        let gridTouchTracking = false;
        let gridTouchArmed = false;
        let gridTouchStartX = 0;
        let gridTouchStartY = 0;
        let gridTouchLastY = 0;
        let gridTouchTimer: number | null = null;
        let gridTouchGesture: { moveTo: (clientY: number) => void; finish: () => void; isDragging: () => boolean } | null = null;

        const touchContextMenuBlocker = (event: Event) => {
            if (!grid.isConnected) return;
            event.preventDefault();
            event.stopImmediatePropagation();
        };
        const clearGridTouchTimer = () => {
            if (gridTouchTimer !== null) {
                window.clearTimeout(gridTouchTimer);
                gridTouchTimer = null;
            }
        };
        const clearGridTouchFlags = () => {
            clearGridTouchTimer();
            gridTouchTracking = false;
            gridTouchArmed = false;
            gridTouchGesture = null;
            grid.removeClass("is-draft-drag-armed");
            window.removeEventListener("contextmenu", touchContextMenuBlocker, true);
        };
        const resetGridTouchState = () => {
            const wasTracking = gridTouchTracking;
            clearGridTouchFlags();
        };
        const activateGridTouch = () => {
            gridTouchTimer = null;
            if (!gridTouchTracking) return;
            // 已有草稿时这次长按只负责收尾（有标题提交 / 无标题取消），不再同时新建。
            if (tempTask) {
                createTask();
                suppressSyntheticGridMouseUntil = Date.now() + 400;
                gridTouchArmed = true;
                return;
            }
            gridTouchArmed = true;
            gridTouchGesture = createGridDraftGesture(gridTouchStartX, gridTouchStartY);
            if (!gridTouchGesture) {
                gridTouchTracking = false;
                gridTouchArmed = false;
                return;
            }
            grid.addClass("is-draft-drag-armed");
            try { navigator.vibrate?.(8); } catch (e) { }
            try { window.getSelection()?.removeAllRanges(); } catch (e) { }
            window.addEventListener("contextmenu", touchContextMenuBlocker, true);
        };

        // 长按期间吞掉系统 contextmenu / 起选，避免系统手势把手势抢走。
        grid.addEventListener("contextmenu", (event) => {
            if (!gridTouchTracking) return;
            event.preventDefault();
            event.stopPropagation();
        });
        grid.addEventListener("selectstart", (event) => {
            if (!gridTouchTracking) return;
            event.preventDefault();
        });
        grid.addEventListener("touchstart", (event) => {
            if (gridTouchTracking || event.touches.length !== 1) return;
            const target = event.target as HTMLElement | null;
            if (!target || target.closest(".dida-time-block-task")) return;
            const touch = event.touches[0];
            if (!touch) return;
            gridTouchTracking = true;
            gridTouchArmed = false;
            gridTouchGesture = null;
            gridTouchStartX = touch.clientX;
            gridTouchStartY = touch.clientY;
            gridTouchLastY = touch.clientY;
            clearGridTouchTimer();
            gridTouchTimer = window.setTimeout(activateGridTouch, 280);
        }, { passive: true });
        grid.addEventListener("touchmove", (event) => {
            if (!gridTouchTracking) return;
            const touch = event.touches[0];
            if (!touch) return;
            if (!gridTouchArmed) {
                if (Math.abs(touch.clientX - gridTouchStartX) + Math.abs(touch.clientY - gridTouchStartY) > 10) {
                    // 长按未生效先滑动 = 用户在滚动页面，本次不创建。
                    resetGridTouchState();
                }
                return;
            }
            event.preventDefault();
            gridTouchLastY = touch.clientY;
            gridTouchGesture?.moveTo(touch.clientY);
        }, { passive: false });
        grid.addEventListener("touchend", (event) => {
            if (!gridTouchTracking) return;
            const wasArmed = gridTouchArmed;
            const gesture = gridTouchGesture;
            const touch = event.changedTouches[0];
            if (touch) gridTouchLastY = touch.clientY;
            if (!wasArmed) {
                // 轻点 / 滑动：结束触摸跟踪；移动端不再经由合成鼠标事件创建草稿。
                resetGridTouchState();
                return;
            }
            event.preventDefault();
            suppressSyntheticGridMouseUntil = Date.now() + 400;
            // finish 前保持手势计数，期间排队的重建不会把手势中的旧 grid 换掉。
            clearGridTouchFlags();
            if (gesture) {
                if (gesture.isDragging()) gesture.moveTo(gridTouchLastY);
                gesture.finish();
            }
            this.gestures.suppressNextClickAfterDrag();
        }, { passive: false });
        grid.addEventListener("touchcancel", () => {
            if (!gridTouchTracking) return;
            const wasArmed = gridTouchArmed;
            const wasDragging = !!gridTouchGesture?.isDragging();
            resetGridTouchState();
            if (wasArmed) {
                suppressSyntheticGridMouseUntil = Date.now() + 400;
                if (wasDragging) cleanup();
            }
        });
    }

    private collectTimeGridBlocks(grid: HTMLElement): Map<string, HTMLElement> {
        const map = new Map<string, HTMLElement>();
        for (const child of Array.from(grid.children || []) as HTMLElement[]) {
            const key = child.getAttribute("data-time-block-key");
            if (key) map.set(key, child);
        }
        return map;
    }

    private reconcileTimeGridBlocks(
        grid: HTMLElement,
        anchor: HTMLElement | null,
        managed: { key: string; element: HTMLElement }[]
    ): void {
        const desired = new Set(managed.map((entry) => entry.element));
        for (const child of Array.from(grid.children || []) as HTMLElement[]) {
            if (child.hasAttribute("data-time-block-key") && !desired.has(child)) child.remove();
        }
        let prev: Element | null = anchor;
        for (const entry of managed) {
            const el = entry.element;
            if (prev) {
                if (prev.nextElementSibling !== el) grid.insertBefore(el, prev.nextElementSibling);
            } else if (grid.firstElementChild !== el) {
                grid.insertBefore(el, grid.firstElementChild);
            }
            prev = el;
        }
    }

    private buildTimeGridBlockSignature(
        task: any,
        gridDate: Date | null | undefined,
        startHour: number,
        options: {
            interactive?: boolean;
            showChildToggle?: boolean;
            columnStyleOptions?: TimeGridColumnStyleOptions;
            initialColumnCount?: number;
        }
    ): string {
        const children = this.getTaskChildTasks(task);
        const collapsedStates = this.plugin.settings.childTaskCollapsedStates || {};
        const collapsed = resolveDidaTaskCollapsedState(task, children.length, collapsedStates);
        const showLinkedMarkdown = !options.columnStyleOptions;
        return JSON.stringify([
            buildTaskSignature(task),
            gridDate ? getCalendarDateKey(gridDate) : "",
            startHour,
            options.interactive !== false,
            options.showChildToggle !== false,
            options.columnStyleOptions || null,
            options.initialColumnCount ?? null,
            showLinkedMarkdown ? this.plugin.hasLinkedMarkdownFile(task.didaId) : false,
            this.getLanguage(),
            this.plugin.settings.hideAllDayTimeRange === true,
            this.getTaskParentLabel(task),
            children.length,
            collapsed
        ]);
    }

    /** 按任务 key 复用时间网格里的任务块根节点：仅内容签名变化时重建内部，位置与显隐原地更新。 */
    private updateTimeGridTaskBlocks(
        grid: HTMLElement,
        tasks: any[],
        gridDate: Date | null | undefined,
        startHour: number,
        options: {
            interactive?: boolean;
            showChildToggle?: boolean;
            columnStyleOptions?: TimeGridColumnStyleOptions;
            initialColumnCount?: number;
            layoutOptions?: Omit<TimeGridColumnLayoutOptions, "availableWidth">;
            rememberLayout?: boolean;
        } = {}
    ): void {
        const sortedTasks = this.sortTimeGridTasks(tasks);
        const existing = this.collectTimeGridBlocks(grid);
        const anchor = grid.querySelector<HTMLElement>(":scope > [data-time-grid-task-anchor]");
        grid.querySelectorAll(":scope > .dida-time-block-overflow-card").forEach((el) => el.remove());
        const blocksByTask = new Map<any, HTMLElement>();
        const managed: { key: string; element: HTMLElement }[] = [];
        for (const task of sortedTasks) {
            const taskKey = getDidaTaskTreeKey(task) || task.id;
            if (!taskKey) continue;
            const segment = getTimeGridTaskSegment(task, gridDate, startHour);
            const taskRange = getTimeGridTaskRange(task);
            if (!taskRange || !segment) continue;
            let block = existing.get(taskKey);
            if (!block) {
                block = document.createElement("div");
                existing.set(taskKey, block);
                // 先挂到网格再填充内容：块内拖拽/缩放需要在填充时找到所在网格。
                if (anchor && anchor.parentElement === grid) grid.insertBefore(block, anchor.nextElementSibling);
                else grid.appendChild(block);
            }
            const signature = this.buildTimeGridBlockSignature(task, gridDate, startHour, options);
            if (block.getAttribute("data-render-signature") !== signature
                || !block.classList.contains("dida-time-block-task")) {
                const populated = this.populateTimeTaskBlock(block, task, 0, {
                    date: gridDate || undefined,
                    interactive: options.interactive,
                    showChildToggle: options.showChildToggle,
                    columnStyleOptions: options.columnStyleOptions,
                    initialColumnCount: options.initialColumnCount
                });
                if (!populated) {
                    block.remove();
                    existing.delete(taskKey);
                    continue;
                }
                block.setAttribute("data-render-signature", signature);
            }
            block.setAttribute("data-time-block-key", taskKey);
            managed.push({ key: taskKey, element: block });
            blocksByTask.set(task, block);
        }
        this.reconcileTimeGridBlocks(grid, anchor, managed);
        if (sortedTasks.length > 0) {
            this.layoutTimeGridTaskBlocks(grid, sortedTasks, blocksByTask, gridDate, startHour, {
                layoutOptions: options.layoutOptions,
                columnStyleOptions: options.columnStyleOptions,
                rememberLayout: options.rememberLayout
            });
        }
    }

    sortTimeGridTasks(tasks: any[]): any[] {
        return tasks.slice().sort((a, b) => {
            const aStart = getTimeGridTaskRange(a)?.start.getTime() ?? Number.MAX_SAFE_INTEGER;
            const bStart = getTimeGridTaskRange(b)?.start.getTime() ?? Number.MAX_SAFE_INTEGER;
            return aStart - bStart;
        });
    }

    applyTimeBlockColumnStyles(
        block: HTMLElement,
        task: any,
        column: number,
        columnCount: number = TIME_GRID_BASE_COLUMN_COUNT,
        options: TimeGridColumnStyleOptions = {}
    ) {
        const count = Math.max(1, Math.floor(columnCount || TIME_GRID_BASE_COLUMN_COUNT));
        const safeColumn = Math.max(0, Math.min(count - 1, Math.floor(column || 0)));
        const leftOffsetPx = Math.max(0, options.leftOffsetPx ?? TIME_GRID_COLUMN_LEFT_OFFSET_PX);
        const gapPx = Math.max(0, options.gapPx ?? TIME_GRID_COLUMN_GAP_PX);
        const subtaskIndent = (options.subtaskIndentPx ?? 12) * this.getTimeBlockDepth(task);
        const gapTotal = gapPx * (count - 1);
        // 基于左边标签偏移 50px + 列间距 5px 的等分轨道；与原来两列样式
        // （calc(50% - 27.5px) 等）数值完全一致，避免稀疏日期视觉变化。
        const widthPx = (leftOffsetPx + gapTotal) / count + subtaskIndent;
        const leftPx = leftOffsetPx + subtaskIndent
            + safeColumn * gapPx
            - safeColumn * (leftOffsetPx + gapTotal) / count;
        const fmt = (value: number) => Number(value.toFixed(4)).toString();
        const widthPct = (100 / count).toFixed(6);
        const leftPct = (safeColumn * 100 / count).toFixed(6);
        block.setCssStyles({
            left: safeColumn === 0 ? `${fmt(leftPx)}px` : `calc(${leftPct}% + ${fmt(leftPx)}px)`,
            width: `calc(${widthPct}% - ${fmt(widthPx)}px)`
        });
    }

    /** 重叠簇超出最大可读列数后的聚合卡片：点击展开该簇被收纳的任务列表。 */
    renderTimeBlockOverflowCard(
        grid: HTMLElement,
        group: {
            tasks: any[];
            column: number;
            columnCount: number;
            interval: { start: number; end: number };
        },
        columnStyleOptions: TimeGridColumnStyleOptions = {}
    ): HTMLElement {
        const rawStart = Number.isFinite(group.interval.start) ? group.interval.start : 0;
        const rawEnd = Number.isFinite(group.interval.end)
            ? group.interval.end
            : rawStart + TIME_GRID_STEP_MINUTES;
        const start = Math.max(0, Math.min(1440 - TIME_GRID_STEP_MINUTES, rawStart));
        const end = Math.max(start + TIME_GRID_STEP_MINUTES, Math.min(1440, rawEnd));
        const anchorTask = group.tasks[0] || {};
        const card = grid.createDiv("dida-time-block-task dida-time-block-overflow-card");
        card.setAttribute("role", "button");
        card.tabIndex = 0;
        card.setCssStyles({
            top: `${(start / 1440) * 100}%`,
            height: `${((end - start) / 1440) * 100}%`,
            backgroundColor: this.getTaskColor(anchorTask)
        });
        this.applyTimeBlockColumnStyles(card, anchorTask, group.column, group.columnCount, columnStyleOptions);

        const countLabel = card.createDiv({ cls: "dida-time-block-task-time dida-time-block-overflow-count" });
        countLabel.textContent = this.t("taskView.timeBlockOverflowMore", { count: group.tasks.length });
        const titleLabel = card.createDiv({ cls: "dida-time-block-task-title dida-time-block-overflow-title" });
        const previewTitles = group.tasks
            .slice(0, 2)
            .map(task => task.title || this.t("common.untitledTask"));
        titleLabel.textContent = previewTitles.join(" / ") + (group.tasks.length > 2 ? " …" : "");

        const openMenu = (event?: MouseEvent) => this.openTimeBlockOverflowMenu(card, group.tasks, event);
        card.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            openMenu(event);
        };
        card.onkeydown = (event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            event.stopPropagation();
            openMenu();
        };
        return card;
    }

    openTimeBlockOverflowMenu(card: HTMLElement, tasks: DidaTask[], event?: MouseEvent) {
        const menu = new Menu();
        const labelOptions = this.getRelativeDayLabelOptions();
        tasks.forEach(task => {
            const timeLabel = getTimeGridTaskTimeLabel(task, labelOptions) || "";
            const title = task.title || this.t("common.untitledTask");
            menu.addItem(item => item
                .setTitle(timeLabel ? `${timeLabel} · ${title}` : title)
                .setIcon(task.status === 2 ? "check-circle" : "circle")
                .onClick(() => {
                    this.toggleTaskDetails(card, task);
                }));
        });
        if (event) {
            menu.showAtMouseEvent(event);
        } else {
            const rect = card.getBoundingClientRect();
            menu.showAtPosition({ x: rect.left, y: rect.bottom });
        }
        elevateMenuAboveLayers(menu);
    }

    getTaskPaint(task: any) {
        const mode = this.getCalendarColorMode();
        return getCalendarTaskPaint(task, mode, {
            catalog: this.plugin.settings.tagCatalog || [],
            getProjectColor: (item) => {
                try {
                    const info = this.plugin.resolveTaskProjectInfo(item as DidaTask);
                    return this.plugin.getProjectColor(info?.id, info?.name);
                } catch (e) {
                    return null;
                }
            }
        });
    }

    getTaskColor(task: any) {
        return this.getTaskPaint(task).background;
    }

    /** 把单个时间块内容写进已有根节点：复用根节点时先 abort 上一轮根级监听再重建内部。 */
    populateTimeTaskBlock(
        block: HTMLElement,
        task: any,
        column: number,
        options: {
            date?: Date;
            interactive?: boolean;
            showChildToggle?: boolean;
            columnStyleOptions?: TimeGridColumnStyleOptions;
            initialColumnCount?: number;
        } = {}
    ): boolean {
        const startHour = this.plugin.settings.timeBlockStartHour || 0;
        const blockDate = options.date || this.selectedDate!;
        const columnStyleOptions = options.columnStyleOptions || {};
        const initialColumnCount = options.initialColumnCount ?? TIME_GRID_BASE_COLUMN_COUNT;
        const interactive = options.interactive !== false;
        const segment = getTimeGridTaskSegment(task, blockDate, startHour);
        const taskRange = getTimeGridTaskRange(task);
        if (taskRange && segment) {
            const signal = this.nextElementAbortController(block);
            block.className = "dida-time-block-task";
            block.empty();
            const pointTimeTask = isPointTimeGridTask(task);
            // 单点时间块在 CSS 里用 translateY(-50%) 以块中心对准时刻线，
            // 所以 top 直接取单点时刻（segment.end），而不是合成 15 分钟段的起点；
            // 否则块中心会整体前移半段，看起来时间不对（如 18:30 显示在 18:22 左右）。
            const topPct = ((pointTimeTask ? segment.end : segment.start) / 1440) * 100;
            const heightPct = ((segment.end - segment.start) / 1440) * 100;
            if (pointTimeTask) block.addClass("is-point-time-task");
            block.setAttribute("data-task-id", task.id);
            this.bindTimeBlockContextMenu(block, task, signal);
            block.setAttribute("data-column", column.toString());
            block.setAttribute("data-column-count", initialColumnCount.toString());
            if (task.status === 2) block.addClass("is-completed");
            const subtaskDepth = this.getTimeBlockDepth(task);
            if (subtaskDepth > 0) {
                block.classList.add("dida-time-block-subtask");
            }
            block.setCssStyles({
                top: topPct + "%",
                height: heightPct + "%",
                backgroundColor: this.getTaskColor(task)
            });
            this.applyTimeBlockColumnStyles(block, task, column, initialColumnCount, columnStyleOptions);

            const content = block.createDiv("dida-time-block-task-content");
            const cb = createTaskCheckbox(task, {
                styles: { "margin-right": "8px", "flex-shrink": "0" },
                onChange: async () => {
                    const idx = this.plugin.settings.tasks.findIndex(t => task.didaId === t.didaId);
                    if (idx !== -1) {
                        // plugin.toggleTask 会同步改状态并在首个 await 前刷新所有任务视图
                        await this.plugin.toggleTask(idx);
                    }
                }
            });
            content.appendChild(cb);
            const windowStart = getTimeGridRange(blockDate!, startHour).start.getTime();
            const labelOptions = this.getRelativeDayLabelOptions();
            const timeLabel = content.createDiv("dida-time-block-task-time");
            // 标签显示任务真实起止，不按网格窗口裁剪：日起始 05:00 时 04:15~05:50
            // 的块画在网格顶部（05:00 起），标签仍应是 04:15 - 05:50；跨天任务在开始
            // 时间前带日期（近日期用昨天/前天/周几等相对说法）。
            const timeRangeLabel = getTimeGridTaskTimeLabel(task, labelOptions) || "";
            timeLabel.textContent = timeRangeLabel;
            timeLabel.onclick = (e) => {
                e.stopPropagation();
                const idx = this.plugin.settings.tasks.findIndex(t => task.didaId ? t.didaId === task.didaId : t.id === task.id);
                if (idx !== -1) {
                    const date = task.startDate || task.dueDate || blockDate;
                    new DatePickerModal(this.app, date, async (value) => {
                        await this.updateTaskSchedule(idx, value);
                    }, timeLabel, this.plugin, idx, { popupClass: "dida-sidebar-date-popup" }).open();
                }
            };

            this.renderTimeBlockCheckItemsProgress(content, task, block);
            if (!columnStyleOptions || !Object.keys(columnStyleOptions).length) {
                const linkedMarkdownBtn = this.createLinkedMarkdownButton(task);
                if (linkedMarkdownBtn) content.appendChild(linkedMarkdownBtn);
            }
            const titleDiv = renderTaskTitleElement(block, task, {
                tag: "div",
                completedClass: "dida-time-block-task-title",
                titleClass: "dida-time-block-task-title"
            });
            const parentLabel = this.shouldShowTimeBlockParentLabel(task, blockDate) ? this.getTaskParentLabel(task) : "";
            if (parentLabel) {
                block.createDiv({
                    cls: "dida-time-block-parent-label",
                    text: `↳ ${parentLabel}`
                });
            }
            if (options.showChildToggle !== false) {
                this.renderTimeBlockChildToggle(block, task, blockDate);
            }
            titleDiv.setCssStyles({
                outline: "none",
                wordBreak: "break-word",
                textDecoration: task.status === 2 ? "line-through" : ""
            });
            block.onclick = (e) => {
                const target = e.target as HTMLElement | null;
                if (!target) return;
                if (target.closest("input, button, .dida-time-block-resize-handle, .dida-time-block-task-time")) return;
                e.stopPropagation();
                if (this.resolveTaskOriginalIndex(task) !== -1) {
                    this.toggleTaskDetails(block, task);
                }
            };

            const deleteBtn = block.createEl("button", { cls: "dida-task-delete" });
            setIconElement(deleteBtn, "x");
            deleteBtn.onclick = (e) => {
                e.stopPropagation();
                e.preventDefault();
                new DeleteConfirmModal(this.containerEl, {
                    message: this.t("taskView.deleteTaskConfirm", { title: task.title }),
                    cancelLabel: this.t("common.cancel"),
                    confirmLabel: this.t("common.delete"),
                    anchorRect: deleteBtn.getBoundingClientRect(),
                    onConfirm: async () => {
                        const idx = this.plugin.settings.tasks.findIndex(t => task.didaId ? t.didaId === task.didaId : t.id === task.id);
                        if (idx !== -1) await this.plugin.deleteTask(idx);
                    }
                }).open();
            };

            let tooltip: HTMLElement | null = null;
            let tooltipKeyHandler: ((e: KeyboardEvent) => void) | null = null;
            const hideTooltip = () => {
                if (tooltip && tooltip.parentElement) tooltip.parentElement.removeChild(tooltip);
                tooltip = null;
                if (tooltipKeyHandler) {
                    document.removeEventListener("keyup", tooltipKeyHandler);
                    tooltipKeyHandler = null;
                }
            };
            const moveTooltip = (e: MouseEvent) => {
                if (tooltip) {
                    tooltip.setCssStyles({
                        left: e.clientX + 12 + "px",
                        top: e.clientY + 12 + "px"
                    });
                }
            };
            const showTooltip = (e: MouseEvent) => {
                if (e.ctrlKey || (e as any).metaKey) {
                    if (!tooltip) {
                        const el = document.createElement("div");
                        el.className = "dida-time-block-tooltip";
                        el.textContent = `${timeRangeLabel}  ·  ${task.title || ""}`;
                        document.body.appendChild(el);
                        tooltip = el;
                        tooltipKeyHandler = (evt: KeyboardEvent) => {
                            if (!evt.ctrlKey && !(evt as any).metaKey) hideTooltip();
                        };
                        document.addEventListener("keyup", tooltipKeyHandler);
                    }
                    moveTooltip(e);
                } else {
                    hideTooltip();
                }
            };
            block.addEventListener("mouseenter", showTooltip, { signal });
            block.addEventListener("mousemove", showTooltip, { signal });
            block.addEventListener("mouseleave", hideTooltip, { signal });

            const segmentMinutes = Math.max(TIME_GRID_STEP_MINUTES, segment.end - segment.start);

            // 任务块整块拖动：鼠标直接拖，触摸长按后拖（避免和列表滚动冲突）；
            // 拖拽期间滚动会改变内容坐标，增量并入位移让块跟手。
            let dragState: {
                height: number;
                startY: number;
                startTop: number;
                startScrollTop: number;
                stepHeight: number;
                startHeight: number;
                deltaMinutes: number;
            } | null = null;
            let dragLastClientY: number | null = null;
            let dragLastClientX: number | null = null;
            let dragCancelHint: HTMLElement | null = null;
            const dragScrollHost = this.scrollHost as HTMLElement | null;
            const dragGrid = block.closest(".dida-time-block-time-grid") as HTMLElement | null;
            let dragPreview: HTMLElement | null = null;
            let originPlaceholder: HTMLElement | null = null;
            let dragOriginalHeightPx = 0;
            const originalBlockTop = block.style.top;
            const originalBlockHeight = block.style.height;
            const originalLabelText = timeLabel.textContent || "";
            const hideCancelDropHint = () => {
                if (dragCancelHint) {
                    dragCancelHint.remove();
                    dragCancelHint = null;
                }
                block.removeClass("is-time-block-cancel-target");
                if (dragPreview) dragPreview.classList.remove("is-block-drag-cancel-hidden");
                if (originPlaceholder) originPlaceholder.classList.remove("is-block-drag-cancel-hidden");
            };
            const showCancelDropHint = (clientX: number, clientY: number) => {
                if (!dragGrid) return;
                block.addClass("is-time-block-cancel-target");
                if (dragPreview) dragPreview.classList.add("is-block-drag-cancel-hidden");
                if (originPlaceholder) originPlaceholder.classList.add("is-block-drag-cancel-hidden");
                if (!dragCancelHint) dragCancelHint = this.gestures.createTimeBlockCancelDropHint();
                this.gestures.positionTimeBlockCancelDropHint(dragCancelHint, clientX, clientY);
                this.gestures.hideTimeDropGuides();
            };
            const prepareFrameClone = (clone: HTMLElement, extraClass: string) => {
                clone.classList.remove("is-time-block-dragging", "is-block-drag-armed", "dida-time-block-drag-preview", "dida-time-block-origin-placeholder", "is-completed");
                clone.classList.add(extraClass);
                clone.removeAttribute("data-task-id");
                clone.removeAttribute("data-column");
                clone.removeAttribute("data-column-count");
                clone.removeAttribute("id");
                clone.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
                clone.setCssStyles({ backgroundColor: "transparent" });
                return clone;
            };
            const ensureOriginPlaceholder = (): HTMLElement | null => {
                if (originPlaceholder && originPlaceholder.parentElement === dragGrid) return originPlaceholder;
                if (!dragGrid) return null;
                const clone = prepareFrameClone(block.cloneNode(false) as HTMLElement, "dida-time-block-origin-placeholder");
                const placeholderHeight = dragOriginalHeightPx > 0
                    ? `${dragOriginalHeightPx}px`
                    : originalBlockHeight;
                clone.setCssStyles({ top: originalBlockTop, height: placeholderHeight });
                dragGrid.appendChild(clone);
                originPlaceholder = clone;
                return originPlaceholder;
            };
            const ensureDragPreview = (): HTMLElement | null => {
                if (dragPreview && dragPreview.parentElement === dragGrid) return dragPreview;
                if (!dragGrid) return null;
                const clone = prepareFrameClone(block.cloneNode(false) as HTMLElement, "dida-time-block-drag-preview");
                dragGrid.appendChild(clone);
                dragPreview = clone;
                return dragPreview;
            };

            const applyBlockMove = (clientX: number, clientY: number) => {
                if (!dragState) return;
                if (this.gestures.isTimeBlockCancelDropPoint(dragGrid, clientX, clientY)) {
                    // 进入「未设置时间」区域：停止落点预览与辅助线，提示跟随指针并提示松手即可取消时间
                    dragState.deltaMinutes = 0;
                    showCancelDropHint(clientX, clientY);
                    return;
                }
                if (dragCancelHint || block.hasClass("is-time-block-cancel-target")) hideCancelDropHint();
                const { height, startY, startTop, startScrollTop, stepHeight, startHeight } = dragState;
                const scrollDelta = dragScrollHost ? dragScrollHost.scrollTop - startScrollTop : 0;
                const diff = clientY - startY + scrollDelta;
                // 相对块的初始位置按步长吸附，而不是对绝对 top 取整：单点任务块
                // 以中心对齐时刻线（top 可能落在 15 分钟格线上），相对吸附才能保持手点位。
                let newTop = startTop + Math.round(diff / stepHeight) * stepHeight;
                const maxTop = Math.max(0, height - startHeight);
                if (newTop < 0) newTop = 0;
                if (newTop > maxTop) newTop = maxTop;
                const parentHeight = block.parentElement ? block.parentElement.offsetHeight : 0;
                if (parentHeight > 0) {
                    const startHour = this.plugin.settings.timeBlockStartHour || 0;
                    const idx = this.plugin.settings.tasks.findIndex(t => task.didaId ? t.didaId === task.didaId : t.id === task.id);
                    const currentTask = idx !== -1 ? this.plugin.settings.tasks[idx] : task;
                    const currentRange = getTimeGridTaskRange(currentTask);
                    const currentSegment = getTimeGridTaskSegment(currentTask, blockDate!, startHour);
                    const boundaryVisibility = { hideStart: false, hideEnd: false };
                    const pointTask = isPointTimeGridTask(currentTask);
                    let pointGuideOffset: number | null = null;
                    if (currentRange && currentSegment) {
                        const deltaMinutes = Math.round(((newTop - startTop) / height) * 1440 / TIME_GRID_STEP_MINUTES) * TIME_GRID_STEP_MINUTES;
                        dragState.deltaMinutes = deltaMinutes;
                        const deltaMs = deltaMinutes * 60000;
                        const previewRange = pointTask
                            ? (() => {
                                const shifted = new Date(currentRange.due.getTime() + deltaMs);
                                return { start: shifted, due: new Date(shifted.getTime()) };
                            })()
                            : {
                                start: new Date(currentRange.start.getTime() + deltaMs),
                                due: new Date(currentRange.due.getTime() + deltaMs)
                            };
                        const windowRange = getTimeGridRange(blockDate!, startHour);
                        const windowStartMs = windowRange.start.getTime();
                        const windowEndMs = windowRange.end.getTime();
                        // 真实边界落在当前显示窗口外（跨逻辑日被裁剪）时，该端辅助线隐藏
                        boundaryVisibility.hideStart = previewRange.start.getTime() < windowStartMs || previewRange.start.getTime() > windowEndMs;
                        boundaryVisibility.hideEnd = previewRange.due.getTime() < windowStartMs || previewRange.due.getTime() > windowEndMs;
                        // 预览块必须和落定后重新渲染的裁剪结果一致：跨逻辑日 / 出现在日起始
                        // 时刻之前的任务，平移真实区间后仍要按当前网格窗口裁剪，不能把原来
                        // 的裁剪可见段整体平移（否则 12/6 21:15 - 今天 08:00 这类任务拖 45
                        // 分钟后会显示成 05:45 起，实际落定会裁剪回 05:00 起）。
                        const previewSegment = getTimeGridTaskSegment({
                            startDate: previewRange.start.toISOString(),
                            dueDate: previewRange.due.toISOString(),
                            isAllDay: false
                        }, blockDate!, startHour);
                        if (previewSegment) {
                            if (pointTask) pointGuideOffset = previewSegment.end;
                            // 原位占位预览要在移动原块之前克隆，保持原始位置/高度/时间文字
                            ensureOriginPlaceholder();
                            const preview = ensureDragPreview();
                            // 原任务块跟着指针移动（仍在它原本所在的列）
                            block.setCssStyles({
                                top: `${((pointTask ? previewSegment.end : previewSegment.start) / 1440) * 100}%`,
                                height: `${((previewSegment.end - previewSegment.start) / 1440) * 100}%`
                            });
                            if (timeLabel) {
                                timeLabel.textContent = getTimeGridTaskRangeLabel(previewRange, labelOptions);
                            }
                            if (preview) {
                                // 落点预览是空心虚线框，高度取原块落定后的实际视觉高度（含内容撑高）
                                const actualBlockHeight = block.offsetHeight
                                    || ((previewSegment.end - previewSegment.start) / 1440) * parentHeight;
                                preview.setCssStyles({
                                    top: `${((pointTask ? previewSegment.end : previewSegment.start) / 1440) * 100}%`,
                                    height: `${actualBlockHeight}px`
                                });
                                // 落点预览按落定后的分列结果实时定位：
                                // 用原块落定后的实测高度构造视觉区间，再对所有任务重跑一次分列。
                                const previewTask = {
                                    ...currentTask,
                                    startDate: previewRange.start.toISOString(),
                                    dueDate: previewRange.due.toISOString(),
                                    isAllDay: false
                                };
                                let previewColumn = Number(block.getAttribute("data-column") || "0");
                                const storedColumnCount = Number(block.getAttribute("data-column-count") || TIME_GRID_BASE_COLUMN_COUNT);
                                let previewColumnCount = Number.isFinite(storedColumnCount) && storedColumnCount > 0
                                    ? storedColumnCount
                                    : TIME_GRID_BASE_COLUMN_COUNT;
                                const layout = dragGrid ? this.timeGridLayouts.get(dragGrid) : undefined;
                                if (layout && blockDate) {
                                    const previewInterval = getTimeGridTaskVisualInterval(
                                        previewTask,
                                        blockDate,
                                        startHour,
                                        parentHeight > 0 ? (actualBlockHeight / parentHeight) * 1440 : 0
                                    );
                                    if (previewInterval) {
                                        const hasLayoutTask = layout.tasks.some(t => t === task);
                                        const tasksWithPreview = hasLayoutTask
                                            ? layout.tasks.map(t => t === task ? previewTask : t)
                                            : layout.tasks.concat(previewTask);
                                        const intervalsWithPreview = new Map(layout.intervals);
                                        intervalsWithPreview.delete(task);
                                        intervalsWithPreview.set(previewTask, previewInterval);
                                        const availableWidth = dragGrid!.clientWidth || dragGrid!.getBoundingClientRect().width || 0;
                                        const previewLayout = layoutTimeGridColumns(
                                            tasksWithPreview,
                                            intervalsWithPreview,
                                            { availableWidth }
                                        );
                                        const assigned = previewLayout.placements
                                            .find(item => item.task === previewTask);
                                        if (assigned) {
                                            previewColumn = assigned.column;
                                            previewColumnCount = assigned.columnCount;
                                        } else {
                                            const overflowGroup = previewLayout.overflowGroups
                                                .find(group => group.tasks.includes(previewTask));
                                            if (overflowGroup) {
                                                previewColumn = overflowGroup.column;
                                                previewColumnCount = overflowGroup.columnCount;
                                            }
                                        }
                                    }
                                }
                                this.applyTimeBlockColumnStyles(preview, currentTask, previewColumn, previewColumnCount);
                                preview.setAttribute("data-column", String(previewColumn));
                                preview.setAttribute("data-column-count", String(previewColumnCount));
                            }
                        }
                    }
                    if (pointTask) {
                        if (pointGuideOffset !== null && dragGrid) {
                            const gridRect = dragGrid.getBoundingClientRect();
                            const dueY = gridRect.top + (pointGuideOffset / 1440) * gridRect.height;
                            let dueMin = snapMinutes(pointGuideOffset + startHour * 60);
                            if (dueMin >= 1440) dueMin -= 1440;
                            this.gestures.updateTimeDropGuides(dragGrid, dueY, dueY, dueMin, dueMin, { hideStart: false, hideEnd: true });
                        } else {
                            this.gestures.hideTimeDropGuides();
                        }
                    } else if (dragPreview && dragGrid) {
                        const startPct = dragPreview.offsetTop / parentHeight * 100;
                        const endPct = (startPct + dragPreview.offsetHeight / parentHeight * 100) / 100 * 24 * 60;
                        let startMin = snapMinutes(startPct / 100 * 24 * 60 + 60 * startHour);
                        let endMin = snapMinutes(endPct + 60 * startHour);
                        if (startMin >= 1440) startMin -= 1440;
                        if (endMin >= 1440) endMin -= 1440;
                        if (startMin < 0) startMin = 0;
                        if (endMin < 0) endMin = 0;
                        // 上下辅助线贴住吸附后的预览块边缘：明确显示松手后会被设成的时间
                        const previewRect = dragPreview.getBoundingClientRect();
                        this.gestures.updateTimeDropGuides(dragGrid, previewRect.top, previewRect.bottom, startMin, endMin, boundaryVisibility);
                    } else {
                        this.gestures.hideTimeDropGuides();
                    }
                }
            };
            const onDragScroll = () => {
                if (dragLastClientY === null) return;
                applyBlockMove(dragLastClientX ?? 0, dragLastClientY);
            };
            const endBlockDrag = () => {
                if (dragScrollHost) dragScrollHost.removeEventListener("scroll", onDragScroll);
                hideCancelDropHint();
                dragLastClientY = null;
                dragLastClientX = null;
                dragState = null;
                if (dragPreview && dragPreview.parentElement) {
                    dragPreview.parentElement.removeChild(dragPreview);
                }
                if (originPlaceholder && originPlaceholder.parentElement) {
                    originPlaceholder.parentElement.removeChild(originPlaceholder);
                }
                dragPreview = null;
                originPlaceholder = null;
                block.removeClass("is-time-block-dragging");
                block.setCssStyles({ top: originalBlockTop, height: originalBlockHeight });
                if (timeLabel) timeLabel.textContent = originalLabelText;
                this.gestures.hideTimeDropGuides();
            };

            if (interactive) {
            this.gestures.attachBlockDrag(block, {
                allow: (target) => {
                    if (target === cb || target === deleteBtn || deleteBtn.contains(target)) return false;
                    if (target.closest(".dida-time-block-resize-handle")) return false;
                    return true;
                },
                down: (point) => {
                    const parent = block.parentElement;
                    const height = parent ? parent.offsetHeight : 0;
                    if (!height) return;
                    const stepHeight = height / (1440 / TIME_GRID_STEP_MINUTES);
                    const startTop = block.offsetTop;
                    const startHeight = Math.max(stepHeight, segmentMinutes / 1440 * height);
                    dragOriginalHeightPx = block.offsetHeight;
                    dragState = {
                        height,
                        startY: point.y,
                        startTop,
                        startScrollTop: dragScrollHost ? dragScrollHost.scrollTop : 0,
                        stepHeight,
                        startHeight,
                        deltaMinutes: 0
                    };
                    dragLastClientY = point.y;
                    dragLastClientX = point.x;
                    block.addClass("is-time-block-dragging");
                    block.setCssStyles({ height: `${startHeight / height * 100}%` });
                    if (dragScrollHost) dragScrollHost.addEventListener("scroll", onDragScroll, { passive: true });
                },
                move: (point) => {
                    dragLastClientY = point.y;
                    dragLastClientX = point.x;
                    applyBlockMove(point.x, point.y);
                },
                up: async (point, dragged) => {
                    const parentHeight = block.parentElement ? block.parentElement.offsetHeight : 0;
                    const deltaMinutes = dragState ? dragState.deltaMinutes : 0;
                    const cancelTimeTarget = dragged && this.gestures.isTimeBlockCancelDropPoint(dragGrid, point.x, point.y);
                    endBlockDrag();
                    // 没真正拖动过（纯点击）不落定，避免无谓的保存 + 重建列表
                    if (!dragged) return;
                    if (cancelTimeTarget) {
                        await this.handleTaskTimeCancel(task.id);
                        return;
                    }
                    if (!parentHeight || !deltaMinutes) return;
                    // 拖动整块：多天任务整体平移，保持时长与跨天关系。
                    // 增量取拖动预览阶段按真实区间算出的 delta，而不是 block.offsetTop：
                    // 跨逻辑日被裁剪的任务预览块顶部会贴住网格顶/底，不能反推位移。
                    const idx = this.plugin.settings.tasks.findIndex(t => task.didaId ? t.didaId === task.didaId : t.id === task.id);
                    if (idx === -1) return;
                    // 基准取当前 settings 而不是渲染时快照 `start`/`end`/`segment`：上一次手势
                    // 保存后列表重建可能还在排队（手势期间暂停重建），快照里的日期已过时，
                    // 拿它当基准会把上一次的结果覆盖回去。
                    const current = this.plugin.settings.tasks[idx];
                    const currentRange = getTimeGridTaskRange(current);
                    if (!currentRange) return;
                    const deltaMs = deltaMinutes * 60000;
                    if (isPointTimeGridTask(current)) {
                        // 单点任务拖动后仍是单点：due-only 只平移 dueDate（保持 startDate 为空），
                        // 滴答回传的 start==due 则两个字段一起平移，不能变成 15 分钟区间。
                        const startBase = current.startDate ? new Date(current.startDate) : null;
                        if (startBase && !isNaN(startBase.getTime())) {
                            current.startDate = new Date(startBase.getTime() + deltaMs).toISOString();
                        }
                        const dueBase = current.dueDate ? new Date(current.dueDate) : null;
                        const dueTime = dueBase && !isNaN(dueBase.getTime()) ? dueBase.getTime() : currentRange.due.getTime();
                        current.dueDate = new Date(dueTime + deltaMs).toISOString();
                    } else {
                        current.startDate = new Date(currentRange.start.getTime() + deltaMs).toISOString();
                        current.dueDate = new Date(currentRange.due.getTime() + deltaMs).toISOString();
                    }
                    current.updatedAt = new Date().toISOString();
                    // 重建列表会重置滚动位置：保持视角停留在拖动前的位置；先刷新界面，不等本地保存与远端同步
                    this.renderTaskList();
                    await this.plugin.saveSettings();
                    if (this.plugin.settings.accessToken && task.didaId) {
                        try { await this.plugin.updateTaskInDidaList(current); } catch (e) { }
                    }
                },
                cancel: endBlockDrag
            }, signal);

            this.gestures.makeTaskBlockResizable(block, task, timeLabel, windowStart, segment);
            }
            return true;
        }
        return false;
    }

    async toggleTask(index: number) {
        // plugin.toggleTask 在首个 await 前同步改状态并刷新所有任务视图，这里不再额外重建
        return this.plugin.toggleTask(index);
    }

    async deleteTask(index: number) {
        await this.plugin.deleteTask(index);
    }

    /** 详情浮层 / 右键菜单指向的任务：所在行（或日历 chip / 跨天长条）加深底色。 */
    private syncTaskActiveHighlight() {
        const host = this.containerEl?.children?.[1] as HTMLElement | null;
        if (!host) return;
        const matches = (el: HTMLElement, task: DidaTask | null): boolean => {
            if (!task) return false;
            const key = getDidaTaskTreeKey(task);
            if (key && el.getAttribute("data-task-key") === key) return true;
            const id = task.id || "";
            return !!id && el.getAttribute("data-task-id") === id;
        };
        const detailsTask = this.taskDetailsTask;
        const menuTask: DidaTask | null = this.taskContextMenu ? this.taskContextMenu.getTask() : null;
        host.querySelectorAll<HTMLElement>(".dida-task-item, .dida-calendar-task-chip, .dida-calendar-month-span-bar").forEach((el) => {
            el.classList.toggle("is-task-active", matches(el, detailsTask) || matches(el, menuTask));
        });
    }

    toggleProjectCollapse(header: HTMLElement, container: HTMLElement, projectName: string) {
        if (container.classList.contains("collapsed")) {
            container.classList.remove("collapsed");
            header.classList.remove("collapsed");
            this.plugin.settings.projectCollapsedStates[projectName] = false;
        } else {
            container.classList.add("collapsed");
            header.classList.add("collapsed");
            this.plugin.settings.projectCollapsedStates[projectName] = true;
        }
        this.plugin.saveSettings();
    }

    private getTaskDateGroupLabel(group: TaskDateGroup): string {
        if (group.kind === "overdue") return this.t("taskView.dateGroup.overdue");
        if (group.kind === "nodate" || !group.date) return this.t("taskView.dateGroup.noDate");
        const weekday = this.getWeekdayTitle(group.date);
        if (group.kind === "today") return `${this.t("taskView.quickDateFilter.today")} ${weekday}`;
        if (group.kind === "tomorrow") return `${this.t("taskView.quickDateFilter.tomorrow")} ${weekday}`;
        return `${formatMonthDay(group.date, this.getLanguage())} ${weekday}`;
    }

    private toggleTaskDateGroupCollapse(header: HTMLElement, container: HTMLElement, key: string) {
        const willExpand = container.classList.contains("collapsed");
        container.classList.toggle("collapsed", !willExpand);
        header.classList.toggle("collapsed", !willExpand);
        if (willExpand) {
            this.taskDateGroupCollapsed.delete(key);
        } else {
            this.taskDateGroupCollapsed.add(key);
        }
    }

    async reorderProjects(draggedProject: string, targetProject: string) {
        const projectMap = new Map<string, boolean>();
        this.plugin.settings.tasks.forEach(task => {
            if (!task.parentId && task.status !== 2) {
                const projectInfo = this.plugin.resolveTaskProjectInfo(task);
                const pName = projectInfo.name;
                if ((this.plugin.settings.showArchivedProjects || projectInfo.isArchived !== true) && this.plugin.isProjectVisible(projectInfo.id, projectInfo.name)) {
                    if (!projectMap.has(pName)) {
                        projectMap.set(pName, true);
                    }
                }
            }
        });

        const currentProjects = Array.from(projectMap.keys());
        let order = this.plugin.settings.projectOrder || [];

        // Ensure all current projects are in the order list
        currentProjects.forEach(p => {
            if (!order.includes(p)) order.push(p);
        });

        // Filter out projects that no longer exist
        order = order.filter(p => currentProjects.includes(p));

        const fromIndex = order.indexOf(draggedProject);
        let toIndex = order.indexOf(targetProject);

        if (fromIndex !== -1 && toIndex !== -1) {
            order.splice(fromIndex, 1);
            toIndex = order.indexOf(targetProject);
            order.splice(toIndex, 0, draggedProject);

            this.plugin.settings.projectOrder = order;
            this.renderTaskList();
            await this.plugin.saveSettings();
        }
    }

    showAddTaskModal(
        projectName: string = INBOX_PROJECT_NAME,
        projectId: string = "inbox",
        target: HTMLElement | null = null,
        defaultDate?: Date,
        options: { heading?: string; onCreated?: (task: DidaTask) => void | Promise<void> } = {}
    ) {
        openAddTaskModal({
            app: this.app,
            plugin: this.plugin,
            containerEl: this.containerEl,
            t: (key, params) => this.t(key, params),
            refresh: () => this.renderTaskList(),
            projectName,
            projectId,
            target,
            defaultDate: defaultDate || this.getDefaultTaskCreationDate(),
            heading: options.heading,
            onCreated: options.onCreated
        });
    }

    openTaskContextMenu(task: DidaTask, taskItem: HTMLElement, event: MouseEvent) {
        this.closeTaskContextMenu();
        const menu = new TaskContextMenu(this, task, taskItem, () => {
            if (this.taskContextMenu === menu) this.taskContextMenu = null;
            this.syncTaskActiveHighlight();
        });
        this.taskContextMenu = menu;
        // 菜单打开期间同步刷新只排队（见 renderTaskList 顶部）；关闭路径统一走 close() → onMenuClosed。
        try {
            menu.openAt(event);
        } catch (error) {
            this.closeTaskContextMenu();
            throw error;
        }
        this.syncTaskActiveHighlight();
    }

    openComposerMenu(
        anchor: HTMLElement,
        projects: Array<{ id: string; name: string }>,
        options?: {
            sections?: { priority?: boolean; project?: boolean; tags?: boolean };
            /** 分类直接铺在菜单根层（详细输入框的文件夹按钮用）。 */
            inlineProject?: boolean;
            onPriorityChange?: (priority: number) => void;
            onProjectChange?: (projectId: string) => void;
        }
    ) {
        this.closeComposerMenu();
        const menu = new TaskComposerMenu({
            plugin: this.plugin,
            anchor,
            projects,
            sections: options?.sections,
            inlineProject: options?.inlineProject,
            getPriority: () => this.taskComposerPriority,
            onPriorityChange: (priority) => {
                this.taskComposerPriority = priority;
                options?.onPriorityChange?.(priority);
            },
            getProjectId: () => this.taskComposerProjectId,
            onProjectChange: (projectId) => {
                this.taskComposerProjectId = projectId;
                options?.onProjectChange?.(projectId);
            },
            getTags: () => this.taskComposerTags,
            onTagsChange: (tags) => {
                this.taskComposerTags = tags.slice();
            },
            onClose: () => {
                this.composerMenu = null;
            }
        });
        this.composerMenu = menu;
        menu.open();
    }

    closeComposerMenu() {
        if (!this.composerMenu) return;
        const menu = this.composerMenu;
        this.composerMenu = null;
        menu.close();
    }

    closeComposerTagMenu() {
        if (!this.composerTagMenu) return;
        const menu = this.composerTagMenu;
        this.composerTagMenu = null;
        menu.close();
    }

    closeTaskContextMenu() {
        if (this.taskContextMenu) {
            this.taskContextMenu.close();
            this.taskContextMenu = null;
        }
        this.syncTaskActiveHighlight();
    }

    private closeTaskDetailsPopup() {
        const popup = this.taskDetailsPopup;
        this.taskDetailsPopup = null;
        this.taskDetailsTask = null;
        popup?.close();
        this.syncTaskActiveHighlight();
    }

    /** 任务被远端删除 / 放弃（或被当前筛选排除）后列表里没有它的行，保留的菜单就失去了对象，关掉。 */
    private closeOrphanedTaskContextMenu(): void {
        const menu = this.taskContextMenu;
        if (!menu) return;
        if (this.findTaskRowElement(menu.getTask())) return;
        this.closeTaskContextMenu();
    }

    /** 按任务找当前渲染出来的行/时间块/日历条目（右键菜单锚点、详情浮层恢复共用）。
     *  同一个任务可能同时出现在「所有」虚拟清单和真实清单里，恢复详情时要带 preferredScope 选回原来那一行。 */
    findTaskRowElement(task: DidaTask | null | undefined, preferredScope: string = ""): HTMLElement | null {
        if (!task) return null;
        const host = this.containerEl?.children?.[1] as HTMLElement | null;
        if (!host) return null;
        const pick = (candidates: HTMLElement[]): HTMLElement | null => {
            if (!candidates.length) return null;
            if (preferredScope) {
                const scoped = candidates.find((el) => (el.getAttribute("data-task-row-scope") || "") === preferredScope);
                if (scoped) return scoped;
            }
            return candidates[0];
        };
        const key = getDidaTaskTreeKey(task);
        if (key) {
            const rows = Array.from(host.querySelectorAll<HTMLElement>(".dida-task-item[data-task-key]"))
                .filter((el) => el.getAttribute("data-task-key") === key);
            const found = pick(rows);
            if (found) return found;
        }
        if (task.id) {
            const rows = Array.from(host.querySelectorAll<HTMLElement>(".dida-task-item[data-task-id]"))
                .filter((el) => el.getAttribute("data-task-id") === task.id);
            const found = pick(rows);
            if (found) return found;
            const anyEls = Array.from(host.querySelectorAll<HTMLElement>("[data-task-id]"))
                .filter((el) => el.getAttribute("data-task-id") === task.id);
            const foundAny = pick(anyEls);
            if (foundAny) return foundAny;
        }
        return null;
    }

    private openTaskDetailsPopup(anchor: HTMLElement, extraClass: string = ""): TaskDetailsPopup {
        this.closeTaskDetailsPopup();
        // 构造函数末尾的 reposition() 可能判定锚点已脱离 DOM 而立即自关（onDismiss 会先于赋值执行），
        // 不能直接在回调里引用尚未初始化的 popup；自关时也不要把已关闭的浮层登记为当前浮层。
        let popup: TaskDetailsPopup | null = null;
        let dismissed = false;
        popup = new TaskDetailsPopup(anchor, {
            extraClass,
            onDismiss: () => {
                dismissed = true;
                if (this.taskDetailsPopup === popup) {
                    this.taskDetailsPopup = null;
                    this.taskDetailsTask = null;
                    this.syncTaskActiveHighlight();
                }
            }
        });
        this.taskDetailsPopup = dismissed ? null : popup;
        return popup;
    }

    private isSameTaskForDetails(a: DidaTask | null | undefined, b: DidaTask | null | undefined): boolean {
        if (!a || !b) return false;
        if (a === b) return true;
        if (a.id && b.id && a.id === b.id) return true;
        if (a.didaId && b.didaId && a.didaId === b.didaId) return true;
        const indexA = this.resolveTaskOriginalIndex(a);
        const indexB = this.resolveTaskOriginalIndex(b);
        return indexA !== -1 && indexA === indexB;
    }

    toggleTaskDetails(taskItem: HTMLElement, task: any, tab: string = "task-tab") {
        if (this.taskDetailsPopup && (this.taskDetailsPopup.isAnchoredTo(taskItem)
            || this.isSameTaskForDetails(this.taskDetailsTask, task))) {
            this.closeTaskDetailsPopup();
            return;
        }

        const taskIndex = this.resolveTaskOriginalIndex(task);
        const currentTask = taskIndex !== -1 ? this.plugin.settings.tasks[taskIndex] : null;
        if (!currentTask) return;
        // openTaskDetailsPopup 内部会先 closeTaskDetailsPopup()（把 taskDetailsTask 置空），
        // 所以必须先建浮层再记任务，否则 park/restore 永远拿到 task=null 而放弃恢复。
        const popup = this.openTaskDetailsPopup(taskItem);
        this.taskDetailsTask = currentTask;
        this.taskDetailsTab = tab;
        this.mountTaskDetailsPanel(popup, taskItem, currentTask, tab);
        this.syncTaskActiveHighlight();
    }

    /** 把详情面板内容挂进浮层（首次打开与同步刷新原位重绘共用，容器需已清空）。 */
    private mountTaskDetailsPanel(popup: TaskDetailsPopup, anchorRow: HTMLElement, task: DidaTask, tab: string) {
        const panel = new TaskDetailsPanel({
            app: this.app,
            plugin: this.plugin,
            task,
            container: popup.el,
            tab,
            onLayout: () => popup.reposition(),
            onPriorityChange: async (target, priority) => {
                const index = this.resolveTaskOriginalIndex(target);
                if (index === -1) {
                    new Notice(this.t("taskView.notFoundPriority"));
                    return;
                }
                await this.setTaskPriority(index, priority);
            },
            onScheduleChange: (index, value) => this.updateTaskSchedule(index, value),
            onRequestClose: () => this.closeTaskDetailsPopup(),
            onMoreActions: (event) => {
                // 同上：浮层可能已挂到重建后的新行上，菜单按当前行定位。
                const liveTask = this.taskDetailsTask || task;
                const row = this.findTaskRowElement(liveTask) || anchorRow;
                this.closeTaskDetailsPopup();
                this.openTaskContextMenu(liveTask, row, event);
            }
        });
        popup.setFlushHandler(() => panel.flush());
        popup.reposition();
    }

    private applySyncButtonState(button: HTMLButtonElement) {
        const syncState = this.plugin.syncManager?.getSyncState?.();
        const syncing = this.plugin.isManualSyncing || syncState?.isRunning === true || this.plugin.syncManager?.isSyncing === true;
        button.classList.toggle("is-syncing", syncing);
        button.disabled = this.plugin.isManualSyncing;
        button.setAttribute("aria-label", syncState?.queued
            ? this.t("taskView.queuedAfterSync")
            : syncing
                ? this.t("taskView.syncingClickToQueue", { message: syncState?.message || this.t("taskView.syncing") })
                : this.t("taskView.manualSync"));
    }

    /** 同步阶段推进时调用：只刷新头部按钮，不重建任务列表（重建会让 hover 过渡反复淡入）。 */
    updateSyncButtonState() {
        if (this.syncButtonEl?.isConnected) this.applySyncButtonState(this.syncButtonEl);
    }

    /** 只把日期选择结果写进任务对象（内存），返回原日期；单个与批量更新共用。 */
    private applyTaskScheduleValue(task: DidaTask, value: TaskScheduleValue | null): string | null {
        return applyTaskScheduleValueToTask(this.plugin, task, value);
    }

    async updateTaskSchedule(index: number, value: TaskScheduleValue | null) {
        const task = this.plugin.settings.tasks[index];
        if (!task) return;

        const oldDate = this.applyTaskScheduleValue(task, value);
        // 先刷新界面，保存/原生任务同步/远端同步在后台继续
        this.renderTaskList();
        await this.plugin.saveSettings();
        if (task.didaId) {
            await this.updateNativeTaskDueDate(task, oldDate, task.dueDate || null);
        }
        if (this.plugin.settings.accessToken && task.didaId) {
            setTimeout(async () => {
                try { await this.plugin.updateTaskInDidaList(task); } catch (e) { }
            }, 0);
        }
    }

    async updateTaskStartDate(index: number, date: Date | null, isAllDay: boolean) {
        const task = this.plugin.settings.tasks[index];
        if (task) {
            const oldDate = task.startDate;
            let newDateStr: string | null = null;

            if (date) {
                if (isAllDay) {
                    const dt = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
                    const y = dt.getUTCFullYear();
                    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
                    const d = String(dt.getUTCDate()).padStart(2, "0");
                    const h = String(dt.getUTCHours()).padStart(2, "0");
                    const min = String(dt.getUTCMinutes()).padStart(2, "0");
                    const s = String(dt.getUTCSeconds()).padStart(2, "0");
                    newDateStr = `${y}-${m}-${d}T${h}:${min}:${s}+0000`;
                } else {
                    const y = date.getFullYear();
                    const m = String(date.getMonth() + 1).padStart(2, "0");
                    const d = String(date.getDate()).padStart(2, "0");
                    const h = String(date.getHours()).padStart(2, "0");
                    const min = String(date.getMinutes()).padStart(2, "0");
                    const s = String(date.getSeconds()).padStart(2, "0");
                    const offset = date.getTimezoneOffset();
                    const oh = Math.abs(Math.floor(offset / 60));
                    const om = Math.abs(offset % 60);
                    const tz = (offset <= 0 ? "+" : "-") + String(oh).padStart(2, "0") + String(om).padStart(2, "0");
                    newDateStr = `${y}-${m}-${d}T${h}:${min}:${s}${tz}`;
                }
            }

            const changed = task.startDate !== newDateStr;
            task.startDate = newDateStr;
            task.isAllDay = isAllDay;
            if (!isAllDay && !task.dueDate) task.dueDate = newDateStr;

            task.updatedAt = new Date().toISOString();
            // 先刷新界面，保存/原生任务同步/远端同步在后台继续
            this.renderTaskList();
            await this.plugin.saveSettings();

            if (changed && task.didaId) {
                await this.updateNativeTaskDueDate(task, oldDate, task.dueDate || newDateStr || null);
            }

            if (this.plugin.settings.accessToken && task.didaId) {
                setTimeout(async () => {
                    try {
                        await this.plugin.updateTaskInDidaList(task);
                    } catch (e) { }
                }, 0);
            }
        }
    }

    async updateTaskDueDate(index: number, date: Date | null, isAllDay: boolean) {
        const task = this.plugin.settings.tasks[index];
        if (task) {
            const oldDate = task.dueDate;
            let newDateStr: string | null = null;
            if (date) {
                if (isAllDay) {
                    const y = date.getFullYear();
                    const m = String(date.getMonth() + 1).padStart(2, "0");
                    const d = String(date.getDate()).padStart(2, "0");
                    const h = String(date.getHours()).padStart(2, "0");
                    const min = String(date.getMinutes()).padStart(2, "0");
                    const s = String(date.getSeconds()).padStart(2, "0");
                    const offset = date.getTimezoneOffset();
                    const oh = Math.abs(Math.floor(offset / 60));
                    const om = Math.abs(offset % 60);
                    const tz = (offset <= 0 ? "+" : "-") + String(oh).padStart(2, "0") + String(om).padStart(2, "0");
                    newDateStr = `${y}-${m}-${d}T${h}:${min}:${s}${tz}`;
                } else {
                    const y = date.getFullYear();
                    const m = String(date.getMonth() + 1).padStart(2, "0");
                    const d = String(date.getDate()).padStart(2, "0");
                    const h = String(date.getHours()).padStart(2, "0");
                    const min = String(date.getMinutes()).padStart(2, "0");
                    const s = String(date.getSeconds()).padStart(2, "0");
                    const offset = date.getTimezoneOffset();
                    const oh = Math.abs(Math.floor(offset / 60));
                    const om = Math.abs(offset % 60);
                    const tz = (offset <= 0 ? "+" : "-") + String(oh).padStart(2, "0") + String(om).padStart(2, "0");
                    newDateStr = `${y}-${m}-${d}T${h}:${min}:${s}${tz}`;
                }
            }

            task.dueDate = newDateStr;
            task.isAllDay = isAllDay;
            task.updatedAt = new Date().toISOString();
            // 先刷新界面，保存/原生任务同步/远端同步在后台继续
            this.renderTaskList();
            await this.plugin.saveSettings();

            if (task.didaId) {
                await this.updateNativeTaskDueDate(task, oldDate, newDateStr);
            }

            if (this.plugin.settings.accessToken && task.didaId) {
                setTimeout(async () => {
                    try {
                        await this.plugin.updateTaskInDidaList(task);
                    } catch (e) { }
                }, 0);
            }
        }
    }

    /**
     * 判断这次点击是否就是“关掉同一个弹层”的那一次点击：
     * 弹层在 pointerdown 时先关闭并记录，随后的 click 不应再重开。
     */
    private shouldSkipReopen(anchor: HTMLElement): boolean {
        const now = Date.now();
        const lastClosed = this.lastPopupClose;
        this.lastPopupClose = { anchor: null, at: 0 };
        return lastClosed.anchor === anchor && now - lastClosed.at < 400;
    }


    private applyPriorityClass(element: HTMLElement, priority: number) {
        applyTaskPriorityClass(element, priority);
    }

    private getTaskRowDateState(task: DidaTask): "overdue" | "today" | "future" | "none" {
        return getSharedTaskRowDateState(task);
    }

    formatTaskRowDateLabel(value: string | null | undefined): string {
        return formatRelativeDayLabel(value, this.getRelativeDayLabelOptions());
    }

    /** 任务的日期跨度（都在当天 0 点）；开始日期缺失时视为单日。 */
    private getTaskDateSpan(task: DidaTask): { startTime: number; dueTime: number } | null {
        return getSharedTaskDateSpan(task);
    }

    /** 列表行：跨天显示「起–止」，否则按截止日显示相对日期。 */
    formatTaskRowScheduleLabel(task: DidaTask): string {
        return formatSharedTaskRowScheduleLabel(task, this.getRelativeDayLabelOptions());
    }

    /** 日历/最近事项视图里的小号日期标签：跨天显示「M/D–M/D」。 */
    formatTaskCalendarDateLabel(task: DidaTask): string {
        return formatSharedTaskCalendarDateLabel(task);
    }

    async cycleTaskPriority(index: number) {
        const task = this.plugin.settings.tasks[index];
        if (!task) return;
        const current = task.priority || 0;
        await this.setTaskPriority(index, current === 0 ? 1 : current === 1 ? 3 : current === 3 ? 5 : 0);
    }

    async setTaskPriority(index: number, priority: number) {
        const task = this.plugin.settings.tasks[index];
        if (!task) return;
        task.priority = priority;
        task.updatedAt = new Date().toISOString();
        // 先刷新界面，保存/原生任务同步/远端同步在后台继续
        this.renderTaskList();
        await this.plugin.saveSettings();
        if (task.didaId) {
            await this.updateNativeTaskDueDate(task, task.dueDate, task.dueDate);
        }
        if (this.plugin.settings.accessToken && task.didaId) {
            setTimeout(async () => {
                try {
                    await this.plugin.updateTaskInDidaList(task);
                } catch (e) { }
            }, 0);
        }
    }

    async duplicateTaskFromMenu(index: number) {
        await duplicateTaskFromHost(this.plugin, index, () => this.renderTaskList());
    }

    async updateNativeTaskDueDate(task: DidaTask, oldDueDate: string | null | undefined, newDueDate: string | null | undefined) {
        try {
            this.plugin._isUpdatingNativeTaskStatus = true;
            for (const file of this.app.vault.getMarkdownFiles()) {
                try {
                    const lines = (await this.app.vault.read(file)).split("\n");
                    let updated = false;
                    for (let i = 0; i < lines.length; i++) {
                        const line = lines[i];
                        const parsed = parseTaskLine(line);
                        if (parsed && parsed.didaId === task.didaId) {
                            lines[i] = formatTaskLine(line, {
                                startDate: task.startDate || null,
                                dueDate: newDueDate || null,
                                isAllDay: task.isAllDay,
                                priority: task.priority || 0,
                                repeatFlag: task.repeatFlag || null
                            }, this.t("common.untitledTask"));
                            updated = updated || lines[i] !== line;
                            continue;
                        }
                        if (line.includes(`[🔗Dida](obsidian://dida-task?didaId=${task.didaId})`)) {
                            lines[i] = formatTaskLine(line, {
                                startDate: task.startDate || null,
                                dueDate: newDueDate || null,
                                isAllDay: task.isAllDay,
                                priority: task.priority || 0,
                                repeatFlag: task.repeatFlag || null
                            });
                            updated = lines[i] !== line;
                        }
                    }
                    if (updated) {
                        await this.app.vault.modify(file, lines.join("\n"));
                    }
                } catch (e) { }
            }
        } catch (e) { }
        finally {
            this.plugin._isUpdatingNativeTaskStatus = false;
        }
    }

    /** 批量版：一次扫描 vault 更新多个任务的 markdown 行（多选改日期时避免逐任务全库扫描）。 */
    async updateNativeTaskDueDatesBatch(tasks: DidaTask[]) {
        const tasksByDidaId = new Map<string, DidaTask>();
        for (const task of tasks) {
            if (task.didaId && !tasksByDidaId.has(task.didaId)) tasksByDidaId.set(task.didaId, task);
        }
        if (!tasksByDidaId.size) return;
        try {
            this.plugin._isUpdatingNativeTaskStatus = true;
            for (const file of this.app.vault.getMarkdownFiles()) {
                try {
                    const lines = (await this.app.vault.read(file)).split("\n");
                    let updated = false;
                    for (let i = 0; i < lines.length; i++) {
                        const line = lines[i];
                        const parsed = parseTaskLine(line);
                        const didaId = (parsed && parsed.didaId)
                            || (line.match(/\[🔗Dida\]\(obsidian:\/\/dida-task\?didaId=([^)]+)\)/) || [])[1];
                        const task = didaId ? tasksByDidaId.get(didaId) : undefined;
                        if (!task) continue;
                        lines[i] = formatTaskLine(line, {
                            startDate: task.startDate || null,
                            dueDate: task.dueDate || null,
                            isAllDay: task.isAllDay,
                            priority: task.priority || 0,
                            repeatFlag: task.repeatFlag || null
                        }, this.t("common.untitledTask"));
                        if (lines[i] !== line) updated = true;
                    }
                    if (updated) {
                        await this.app.vault.modify(file, lines.join("\n"));
                    }
                } catch (e) { }
            }
        } catch (e) { }
        finally {
            this.plugin._isUpdatingNativeTaskStatus = false;
        }
    }

    convertDidaDateToNativeFormat(date: string | null) {
        if (!date) return null;
        try {
            const d = new Date(date);
            return d.getFullYear() + `-${String(d.getMonth() + 1).padStart(2, "0")}-` + String(d.getDate()).padStart(2, "0");
        } catch (e) {
            return null;
        }
    }

    async updateNativeTaskTitle(task: DidaTask, oldTitle: string, newTitle: string) {
        try {
            this.plugin._isUpdatingNativeTaskStatus = true;
            for (const file of this.app.vault.getMarkdownFiles()) {
                try {
                    const lines = (await this.app.vault.read(file)).split("\n");
                    let updated = false;
                    for (let i = 0; i < lines.length; i++) {
                        let line = lines[i];
                        const parsed = parseTaskLine(line);
                        if (parsed && parsed.didaId === task.didaId) {
                            lines[i] = formatTaskLine(line, { title: newTitle }, this.t("common.untitledTask"));
                            updated = updated || lines[i] !== line;
                        }
                    }
                    if (updated) {
                        await this.app.vault.modify(file, lines.join("\n"));
                    }
                } catch (e) { }
            }
        } catch (e) { }
        finally {
            this.plugin._isUpdatingNativeTaskStatus = false;
        }
    }

    async updateNativeTaskStatus(task: DidaTask, completed: boolean) {
        try {
            this.plugin._isUpdatingNativeTaskStatus = true;
            for (const file of this.app.vault.getMarkdownFiles()) {
                try {
                    const lines = (await this.app.vault.read(file)).split("\n");
                    let updated = false;
                    for (let i = 0; i < lines.length; i++) {
                        const line = lines[i];
                        const parsed = parseTaskLine(line);
                        if (parsed && parsed.didaId === task.didaId) {
                            lines[i] = formatTaskLine(line, { checkbox: completed ? "x" : " " }, this.t("common.untitledTask"));
                            updated = updated || lines[i] !== line;
                            continue;
                        }
                        if (line.includes(`[🔗Dida](obsidian://dida-task?didaId=${task.didaId})`)) {
                            const indentMatch = line.match(/^(\s*)/);
                            const taskMatch = line.match(/^(\s*)-\s*\[[ x]\]\s*(.*)/);
                            if (taskMatch) {
                                const indent = indentMatch ? indentMatch[1] : "";
                                const rest = taskMatch[2];
                                const newLine = completed ? `${indent}- [x] ${rest}` : `${indent}- [ ] ${rest}`;
                                lines[i] = newLine;
                                updated = true;
                            }
                        }
                    }
                    if (updated) {
                        await this.app.vault.modify(file, lines.join("\n"));
                    }
                } catch (e) { }
            }
        } catch (e) { }
        finally {
            this.plugin._isUpdatingNativeTaskStatus = false;
        }
    }

    updateTaskRowSubtaskCount(taskItem: HTMLElement, task: any) {
        const existing = taskItem.querySelector(".dida-subtask-count") as HTMLSpanElement | null;
        const progress = getTaskCheckItemsProgress(task);
        if (progress.total === 0) {
            existing?.remove();
            return;
        }
        const ariaLabel = this.t("timeline.checkItemsHint");
        if (existing) {
            setTextWithIcon(existing, `${progress.done}/${progress.total}`, "list-todo");
            existing.addClass("dida-task-count-base", "dida-task-count-sub");
            existing.setAttribute("aria-label", ariaLabel);
            existing.onclick = () => this.toggleTaskDetails(taskItem, task, "check-items-tab");
            return;
        }
        const left = taskItem.querySelector(".dida-task-left-content") as HTMLElement | null;
        if (!left) return;
        const result = renderTaskCheckItemsProgress(left, task, { ariaLabel: () => ariaLabel });
        if (result) {
            result.badge.onclick = () => this.toggleTaskDetails(taskItem, task, "check-items-tab");
        }
    }

    updateTaskRowChildCount(taskItem: HTMLElement, task: any) {
        const existing = taskItem.querySelector(".dida-child-task-count") as HTMLSpanElement | null;
        const summary = getTaskChildSummary(task, this.plugin.settings.tasks || [], this.plugin.settings.childTaskCollapsedStates);
        const childTasks = summary.children;
        if (childTasks.length > 0) {
            const completedChilds = summary.completed;
            const span = existing || document.createElement("span");
            span.className = "dida-child-task-count";
            span.addClass("dida-task-count-base", "dida-task-count-child");
            const collapsed = summary.collapsed;
            this.renderChildCountControl(span, completedChilds, childTasks.length, collapsed, true);
            span.setAttribute("aria-label", collapsed ? this.t("taskView.expandSubtasks") : this.t("taskView.collapseSubtasks"));
            span.onmousedown = (event) => event.stopPropagation();
            span.onclick = async (event) => {
                event.stopPropagation();
                event.preventDefault();
                await this.toggleTaskChildrenCollapsed(task);
            };
            span.setAttribute("aria-expanded", collapsed ? "false" : "true");
            if (!existing) taskItem.querySelector(".dida-task-left-content")?.appendChild(span);
        } else if (existing) {
            existing.remove();
        }
    }

    updateTaskRowRepeatRule(taskItem: HTMLElement | any, task?: any) {
        const targetTask = task || taskItem;
        let targetItem: HTMLElement | null = null;
        if (taskItem instanceof HTMLElement) targetItem = taskItem;
        else if (targetTask?.id) {
            const el = this.containerEl.querySelector(`[data-task-id="${targetTask.id}"]`);
            targetItem = el ? el.closest(".dida-task-item") as HTMLElement : null;
        }
        if (!targetItem) return;
        const existing = targetItem.querySelector(".dida-task-repeat-rule") as HTMLElement | null;
        if (targetTask.repeatFlag && targetTask.repeatFlag.trim() !== "") {
            const repeatRule = translateRepeatFlag(targetTask.repeatFlag, this.getLanguage());
            if (repeatRule) {
                const div = existing || document.createElement("div");
                if (!existing) {
                    div.className = "dida-task-repeat-rule";
                    targetItem.appendChild(div);
                }
                // 文字和图标单独放进可点击的 span，点击打开重复菜单快捷修改
                let repeatMeta = div.querySelector(".dida-task-repeat-meta") as HTMLElement | null;
                if (!repeatMeta) {
                    repeatMeta = document.createElement("span");
                    repeatMeta.className = "dida-task-repeat-meta";
                    div.insertBefore(repeatMeta, div.firstChild);
                }
                setTextWithIcon(repeatMeta, repeatRule.label, repeatRule.icon, { textFirst: true });
                repeatMeta.setAttribute("role", "button");
                repeatMeta.onclick = (event) => {
                    event.stopPropagation();
                    this.openTaskRepeatMenu(repeatMeta as HTMLElement, targetTask);
                };
            }
        } else if (existing) {
            existing.querySelector(".dida-task-repeat-meta")?.remove();
            if (!existing.querySelector(".dida-task-reminder-inline")) existing.remove();
        }
    }

    private openTaskRepeatMenu(anchor: HTMLElement, task: any) {
        const index = this.resolveTaskOriginalIndex(task);
        if (index === -1) return;
        const current = this.plugin.settings.tasks[index];
        if (!current) return;
        const baseDate = current.startDate
            ? new Date(current.startDate)
            : current.dueDate ? new Date(current.dueDate) : null;
        new CompactRepeatSettings(this.app, this.plugin, (flag) => {
            void this.updateTaskRepeatFlag(index, flag);
        }, anchor, {
            initialFlag: current.repeatFlag || null,
            baseDate
        }).show();
    }

    async updateTaskRepeatFlag(index: number, repeatFlag: string) {
        const task = this.plugin.settings.tasks[index];
        if (!task) return;
        task.repeatFlag = repeatFlag || undefined;
        task.updatedAt = new Date().toISOString();
        // 先刷新界面，保存/远端同步在后台继续
        this.renderTaskList();
        await this.plugin.saveSettings();
        if (this.plugin.settings.accessToken && task.didaId) {
            setTimeout(async () => {
                try { await this.plugin.updateTaskInDidaList(task); } catch (e) { }
            }, 0);
        }
    }

    // ==================== Drag Task to Markdown ====================

    _enableTaskDragToMarkdown(element: HTMLElement, task: DidaTask) {
        if (!element || !task) return;
        if (Platform.isMobile || !task.didaId) return;
        (element as any).__didaTask = task;
        element.dataset.didaDragBound = "1";
    }

    _buildDidaTaskDragPayload(task: DidaTask): string {
        if (!task || !task.didaId) return "";
        return buildDidaTaskDragPayload(task, this.plugin.settings.tasks || [], "", this.t("common.untitledTask"));
    }

    _collapseActiveMarkdownEditorSelectionAfterSidebarTaskDrop() {
        try {
            const leaves = this.plugin.app.workspace.getLeavesOfType("markdown");
            for (const leaf of leaves) {
                const view = leaf.view;
                if (view && (view as any).editor) {
                    const editor = (view as any).editor as any;
                    if (editor && editor.cm && editor.cm.doc) {
                        const sel = editor.cm.doc.selection;
                        if (!sel.empty()) {
                            editor.cm.dispatch({
                                selection: { anchor: sel.anchor },
                                scrollIntoView: true
                            });
                        }
                    }
                }
            }
        } catch { }
    }

}

/**
 * Obsidian 侧边栏视图薄壳：只负责 leaf 生命周期与对外方法转发。
 * 界面、状态与交互全部在 TaskViewSurface；笔记内嵌块直接挂载 surface，
 * 两条路径共用同一份实现，不再依赖无主 leaf。
 */
export class TaskView extends ItemView {
    plugin: DidaFocusPlugin;
    surface: TaskViewSurface | null = null;

    constructor(leaf: WorkspaceLeaf, plugin: DidaFocusPlugin) {
        super(leaf);
        this.plugin = plugin;
    }

    getViewType() {
        return TASK_VIEW_TYPE;
    }

    getDisplayText() {
        return this.plugin.t("taskView.headerTitle");
    }

    getIcon() {
        return "check-square";
    }

    /** 子类可指定初始视图模式（时间块视图覆盖为 timeblock）。 */
    protected getInitialViewMode(): string | null {
        return null;
    }

    /** 侧边栏中的标准任务视图才参与模式记忆（独立时间块视图与主编辑区视图不参与）。 */
    private isDockedInSidebar(): boolean {
        try {
            const root: any = (this.leaf as any)?.getRoot?.() ?? (this as any).getRoot?.();
            const workspace: any = this.app.workspace;
            return !!root && (root === workspace.leftSplit || root === workspace.rightSplit);
        } catch (e) {
            return false;
        }
    }

    async onOpen() {
        const scrollHost = this.containerEl.children[1] as HTMLElement;
        const isStandardTaskView = this.getViewType() === TASK_VIEW_TYPE;
        const rememberState = isStandardTaskView && this.isDockedInSidebar();
        this.surface = new TaskViewSurface(this.plugin, scrollHost, scrollHost, {
            viewMode: this.getInitialViewMode(),
            rememberedViewMode: rememberState ? this.plugin.settings.taskViewLastMode ?? null : null,
            rememberedCalendarMode: rememberState ? this.plugin.settings.taskViewLastCalendarMode ?? null : null,
            rememberedDateFilter: rememberState ? this.plugin.settings.taskViewLastDateFilter : undefined,
            // 动态判断侧边栏归属：视图从侧边栏拖到主编辑区后不再写入记忆。
            onViewStateChanged: isStandardTaskView
                ? (viewMode, calendarMode, dateFilter) => {
                    if (this.isDockedInSidebar()) this.plugin.rememberTaskViewState(viewMode, calendarMode, dateFilter);
                }
                : undefined
        });
        await this.surface.open();
        this.plugin.onTaskViewOpened(this);
    }

    async onClose() {
        const surface = this.surface;
        this.surface = null;
        await surface?.close();
        this.plugin.onTaskViewClosed(this);
    }

    get pomodoro(): PomodoroController {
        return this.surface!.pomodoro;
    }

    get selection(): TaskSelectionController {
        return this.surface!.selection;
    }

    get viewMode(): string {
        return this.surface ? this.surface.viewMode : "task";
    }

    set viewMode(value: string) {
        if (this.surface) this.surface.viewMode = value;
    }

    get taskStatusFilter(): "active" | "completed" {
        return this.surface ? this.surface.taskStatusFilter : "active";
    }

    set taskStatusFilter(value: "active" | "completed") {
        if (this.surface) this.surface.taskStatusFilter = value;
    }

    resolveTaskOriginalIndex(task: { id?: string; didaId?: string | null; originalIndex?: number }) {
        return this.surface ? this.surface.resolveTaskOriginalIndex(task) : -1;
    }

    renderTaskList() {
        return this.surface ? this.surface.renderTaskList() : Promise.resolve();
    }

    updateSyncButtonState() {
        this.surface?.updateSyncButtonState();
    }

    toggleTaskDetails(taskItem: HTMLElement, task: any, tab: string = "task-tab") {
        this.surface?.toggleTaskDetails(taskItem, task, tab);
    }

    updateTaskSchedule(index: number, value: TaskScheduleValue | null) {
        return this.surface ? this.surface.updateTaskSchedule(index, value) : Promise.resolve();
    }

    updateNativeTaskDueDate(task: DidaTask, oldDueDate: string | null | undefined, newDueDate: string | null | undefined) {
        return this.surface ? this.surface.updateNativeTaskDueDate(task, oldDueDate, newDueDate) : Promise.resolve();
    }

    updateNativeTaskDueDatesBatch(tasks: DidaTask[]) {
        return this.surface ? this.surface.updateNativeTaskDueDatesBatch(tasks) : Promise.resolve();
    }

    updateNativeTaskTitle(task: DidaTask, oldTitle: string, newTitle: string) {
        return this.surface ? this.surface.updateNativeTaskTitle(task, oldTitle, newTitle) : Promise.resolve();
    }

    updateNativeTaskStatus(task: DidaTask, completed: boolean) {
        return this.surface ? this.surface.updateNativeTaskStatus(task, completed) : Promise.resolve();
    }

    showAddTaskModal(
        projectName: string = INBOX_PROJECT_NAME,
        projectId: string = "inbox",
        target: HTMLElement | null = null,
        defaultDate?: Date,
        options: { heading?: string; onCreated?: (task: DidaTask) => void | Promise<void> } = {}
    ) {
        this.surface?.showAddTaskModal(projectName, projectId, target, defaultDate, options);
    }

    duplicateTaskFromMenu(index: number) {
        return this.surface ? this.surface.duplicateTaskFromMenu(index) : Promise.resolve();
    }

    deleteTask(index: number) {
        return this.surface ? this.surface.deleteTask(index) : Promise.resolve();
    }

    setTaskPriority(index: number, priority: number) {
        return this.surface ? this.surface.setTaskPriority(index, priority) : Promise.resolve();
    }

    findTaskRowElement(task: DidaTask | null | undefined, preferredScope: string = "") {
        return this.surface ? this.surface.findTaskRowElement(task, preferredScope) : null;
    }

    closeTaskContextMenu() {
        this.surface?.closeTaskContextMenu();
    }
}
