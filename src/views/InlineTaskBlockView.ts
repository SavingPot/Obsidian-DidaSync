import { MarkdownRenderChild } from "obsidian";
import type { App, WorkspaceLeaf } from "obsidian";
import type DidaSyncPlugin from "../main";
import { MessageKey, MessageParams } from "../i18n";
import { resolveTaskIndex } from "../taskIndex";
import { getDidaTaskTreeKey } from "../taskTree";
import { buildTaskSignature, TaskStore, TaskStoreDelta } from "../taskStore";
import { renderTaskCheckItemsProgress, renderTaskTagChips } from "../taskCardRenderer";
import { createTaskCheckbox, renderTaskTitleElement } from "../taskPresenter";
import { formatTaskRowScheduleLabel, getTaskRowDateState, getTaskRowTimeLabel } from "../taskViewModel";
import { KeyedNodeEntry, reconcileKeyedChildren } from "../domReconciler";
import { setIconElement, setTextWithIcon } from "../utils";
import {
    InlineTaskBlockConfig,
    parseInlineTaskBlockConfig,
    resolveInlineTaskBlockTitle,
    selectInlineTaskBlockTasks
} from "../inlineTaskBlock";
import { updateTaskPriorityFromHost, updateTaskScheduleFromHost } from "../taskHostActions";
import { TaskScheduleValue } from "../taskSchedule";
import { DidaTask, INBOX_PROJECT_NAME } from "../types";
import { TaskDetailsPanel, TaskDetailsPopup } from "./TaskDetailsPanel";
import { TaskContextMenu, TaskContextMenuHost } from "./TaskContextMenu";
import { TaskView } from "./TaskView";
import { PomodoroController } from "./PomodoroController";
import { openAddTaskModal } from "../modals/addTaskModalHost";
import { duplicateTaskFromHost } from "./taskDuplicate";

const MOBILE_MENU_LONG_PRESS_MS = 480;

/**
 * 笔记正文里的内嵌任务块（```didasync）。
 *
 * 与四象限 / 时间线一样是「脱离 TaskView 的独立任务面」：数据走 TaskStore，
 * 完成勾选框、标题、标签、检查项进度全部复用 taskPresenter / taskCardRenderer，
 * 详情浮层复用 TaskDetailsPopup + TaskDetailsPanel，不另写一套渲染。
 */
export class InlineTaskBlockChild extends MarkdownRenderChild {
    private readonly plugin: DidaSyncPlugin;
    private readonly source: string;
    private config: InlineTaskBlockConfig = { range: { kind: "filter", filter: "today" }, projects: [], title: "" };
    private configError: string | null = null;
    private headerEl: HTMLElement | null = null;
    private listEl: HTMLElement | null = null;
    private emptyEl: HTMLElement | null = null;
    private errorEl: HTMLElement | null = null;
    private storeUnsubscribe: (() => void) | null = null;
    private applyingStoreDelta = false;
    private taskDetailsPopup: TaskDetailsPopup | null = null;
    private taskDetailsTask: DidaTask | null = null;
    private taskDetailsTab = "task-tab";
    private contextMenu: TaskContextMenu | null = null;
    private menuLongPressTimer: number | null = null;
    private menuLongPressOrigin: { x: number; y: number; item: HTMLElement; task: DidaTask } | null = null;
    private menuLongPressActivated = false;
    private suppressRowClickUntil = 0;
    private mountedTaskView: TaskView | null = null;
    private disposed = false;

    constructor(containerEl: HTMLElement, source: string, plugin: DidaSyncPlugin) {
        super(containerEl);
        this.source = source;
        this.plugin = plugin;
    }

    onload(): void {
        this.disposed = false;
        const root = this.containerEl.createDiv("dida-inline-task-block");
        root.addEventListener("click", (event) => {
            // 内嵌在编辑器里时，点任务不应把光标带进代码块源码。
            event.stopPropagation();
        });
        root.addEventListener("contextmenu", (event) => {
            // 行内的右键菜单已经处理过；别让编辑器再弹一份原生菜单。
            event.stopPropagation();
        });

        // 空块 = 完整任务视图（直接挂载真正的 TaskView，与侧边栏同一份实现）。
        if (!(this.source || "").trim()) {
            root.addClass("is-full");
            void this.mountFullTaskView(root);
            return;
        }

        const parsed = parseInlineTaskBlockConfig(this.source);
        this.config = parsed.config;
        this.configError = parsed.error || null;

        if (this.configError) {
            this.errorEl = root.createDiv("dida-inline-task-block-error");
            this.errorEl.textContent = this.plugin.t(
                this.configError === "invalidRange" ? "inlineBlock.error.invalidRange" : "inlineBlock.error.invalidJson"
            );
            return;
        }

        this.headerEl = root.createDiv("dida-inline-task-header");
        this.listEl = root.createDiv("dida-inline-task-list");
        this.emptyEl = root.createDiv("dida-inline-task-empty");
        this.emptyEl.textContent = this.plugin.t("inlineBlock.empty");

        this.subscribeTaskStore();
        this.render();
    }

    onunload(): void {
        this.disposed = true;
        const mounted = this.mountedTaskView;
        this.mountedTaskView = null;
        if (mounted) {
            try { void (mounted as any).close(); } catch (e) { }
        }
        this.unsubscribeTaskStore();
        this.cancelMenuLongPress();
        this.closeTaskMenu();
        this.taskDetailsPopup?.close();
        this.taskDetailsPopup = null;
        this.taskDetailsTask = null;
        this.headerEl = null;
        this.listEl = null;
        this.emptyEl = null;
        this.errorEl = null;
    }

    /**
     * 把真正的 TaskView（与侧边栏同一个类）挂进笔记块。
     *
     * Obsidian 的 View.open(parentEl) 就是 workspace 用来挂载视图的入口：
     * 把 view.containerEl append 到 parentEl，再 load() + onOpen()。
     * 这里用一个只提供 app / containerEl / history / on 的「无主 leaf」实例化视图，
     * 不注册进 workspace，所以不会出现在标签页或侧边栏里。
     */
    private async mountFullTaskView(root: HTMLElement): Promise<void> {
        const mount = root.createDiv("dida-inline-full-task-view");
        let view: TaskView | null = null;
        try {
            view = new TaskView(createHeadlessLeaf(this.plugin.app), this.plugin);
            this.mountedTaskView = view;
            await (view as any).open(mount);
            if (this.disposed || this.mountedTaskView !== view) {
                try { await (view as any).close(); } catch (e) { }
                return;
            }
            view.containerEl.addClass("dida-inline-task-view-embed");
        } catch (error) {
            console.error("[DidaSync] 在笔记里挂载完整任务视图失败", error);
            if (this.mountedTaskView === view) this.mountedTaskView = null;
            mount.empty();
            mount.addClass("is-error");
            mount.createDiv({
                cls: "dida-inline-task-block-error",
                text: this.plugin.t("inlineBlock.error.mountFailed")
            });
        }
    }

    private subscribeTaskStore(): void {
        this.unsubscribeTaskStore();
        const store: TaskStore | undefined = this.plugin.taskStore;
        if (!store) return;
        this.storeUnsubscribe = store.subscribe((delta) => this.handleTaskStoreDelta(delta));
    }

    private unsubscribeTaskStore(): void {
        if (this.storeUnsubscribe) {
            this.storeUnsubscribe();
            this.storeUnsubscribe = null;
        }
    }

    private handleTaskStoreDelta(delta: TaskStoreDelta): void {
        if (this.applyingStoreDelta) return;
        this.applyingStoreDelta = true;
        try {
            this.render();
            this.refreshOpenDetailsFromStore(delta);
        } finally {
            this.applyingStoreDelta = false;
        }
    }

    /** 头部与列表外壳只建一次，任务行按 key 增量协调。 */
    private render(): void {
        const header = this.headerEl;
        const list = this.listEl;
        const empty = this.emptyEl;
        if (!header || !list || !empty) return;

        const entries = selectInlineTaskBlockTasks(this.plugin.settings.tasks, this.config, {
            includeOverdueInToday: this.plugin.settings.includeOverdueInTodayFilter !== false,
            canIncludeTask: (task) => this.plugin.isTaskListItem(task)
        });

        const label = resolveInlineTaskBlockTitle(this.config, (key) => this.plugin.t(key));
        header.empty();
        const titleWrap = header.createDiv("dida-inline-task-header-title");
        setTextWithIcon(titleWrap, label, "check-square");
        header.createSpan({ cls: "dida-inline-task-count", text: String(entries.length) });

        empty.toggleClass("is-visible", entries.length === 0);
        list.toggleClass("is-empty", entries.length === 0);

        const existingRows = new Map<string, HTMLElement>();
        for (const child of Array.from(list.children) as HTMLElement[]) {
            const key = child.getAttribute("data-keyed-key");
            if (key) existingRows.set(key, child);
        }

        const rowEntries: KeyedNodeEntry[] = entries.map(({ task, depth }) => {
            const taskKey = getDidaTaskTreeKey(task) || task.id || "";
            const item = existingRows.get(`row::${taskKey}`) || this.createRowElement();
            const signature = this.buildRowSignature(task, depth);
            if (item.getAttribute("data-render-signature") !== signature) {
                this.renderRow(item, task, depth);
                item.setAttribute("data-render-signature", signature);
            }
            return { key: taskKey, kind: "row", element: item };
        });
        reconcileKeyedChildren(list, rowEntries);
        this.syncDetailsAfterRender();
        this.closeOrphanedMenu();
    }

    private createRowElement(): HTMLElement {
        return this.containerEl.ownerDocument.createElement("div");
    }

    private buildRowSignature(task: DidaTask, depth: number): string {
        let projectName = task.projectName || INBOX_PROJECT_NAME;
        try { projectName = this.plugin.getProjectDisplayName(projectName); } catch (e) { }
        return JSON.stringify([
            buildTaskSignature(task),
            depth,
            projectName,
            this.config.projects.length > 0,
            this.plugin.getUiLanguage()
        ]);
    }

    private renderRow(item: HTMLElement, task: DidaTask, depth: number): void {
        this.cancelMenuLongPress();
        item.className = "dida-inline-task-item";
        item.empty();
        if (task.id) item.dataset.taskId = task.id;
        const taskKey = getDidaTaskTreeKey(task);
        if (taskKey) item.setAttribute("data-task-key", taskKey);
        item.style.setProperty("--dida-inline-task-depth", String(depth));
        item.oncontextmenu = (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.openTaskMenu(item, task, event);
        };
        item.ontouchstart = (event) => this.beginMenuLongPress(item, task, event);
        item.ontouchmove = (event) => this.moveMenuLongPress(event);
        item.ontouchend = (event) => this.endMenuLongPress(event);
        item.ontouchcancel = () => this.cancelMenuLongPress();
        item.onmousedown = (event) => {
            if (event.button !== 0) return;
            const target = event.target as HTMLElement | null;
            if (target?.closest("input, button, a, textarea, [contenteditable='true']")) return;
            // 行不可拖动（不像侧边栏靠 draggable 压住选区）：直接禁止左键起选，
            // 否则在内嵌块里拖一下就会把标题 / 标签选中变蓝。
            event.preventDefault();
        };

        const checkbox = createTaskCheckbox(task, {
            cls: "dida-inline-task-checkbox",
            ariaLabel: this.plugin.t("inlineBlock.completeTask"),
            onChange: async (_checked, cb) => {
                const index = this.resolveIndex(task);
                if (index === -1) {
                    cb.checked = false;
                    return;
                }
                cb.disabled = true;
                await this.plugin.toggleTask(index);
            }
        });
        checkbox.checked = false;
        item.appendChild(checkbox);

        const body = item.createDiv("dida-inline-task-body");
        const titleRow = body.createDiv("dida-inline-task-title-row");
        renderTaskTitleElement(titleRow, task, {
            completedClass: "dida-inline-task-title",
            titleClass: "dida-inline-task-title",
            clickable: true,
            fallbackTitle: this.plugin.t("common.untitledTask"),
            onClick: (event) => {
                event.preventDefault();
                event.stopPropagation();
                if (Date.now() < this.suppressRowClickUntil) return;
                this.toggleTaskDetails(item, task);
            }
        });

        if (this.config.projects.length === 0) {
            const projectName = this.plugin.getProjectDisplayName(task.projectName || INBOX_PROJECT_NAME);
            titleRow.createSpan({ cls: "dida-inline-task-project", text: projectName });
        }

        const scheduleText = this.formatScheduleText(task);
        if (scheduleText) {
            const dateEl = titleRow.createSpan({ cls: "dida-inline-task-date" });
            setIconElement(dateEl.createSpan({ cls: "dida-inline-task-date-icon" }), "calendar-days");
            dateEl.createSpan({ text: scheduleText });
            const dateState = getTaskRowDateState(task);
            if (dateState === "overdue") dateEl.addClass("is-overdue");
            else if (dateState === "today") dateEl.addClass("is-today");
        }

        renderTaskCheckItemsProgress(titleRow, task, {
            extraClass: "dida-inline-task-checkitems"
        });

        renderTaskTagChips(body, task, (tag) => this.plugin.getTagHue(tag), {
            rowClass: "dida-inline-task-tags"
        });
    }

    private formatScheduleText(task: DidaTask): string {
        const dayLabel = formatTaskRowScheduleLabel(task, {
            language: this.plugin.getUiLanguage(),
            translate: (key: MessageKey, params?: MessageParams) => this.plugin.t(key, params),
            style: this.plugin.settings.relativeDateStyle === "days" ? "days" : "weekday"
        });
        const timeLabel = getTaskRowTimeLabel(task, { allDayLabel: "", hideAllDayTimeRange: true });
        return [dayLabel, timeLabel].filter(Boolean).join(" ");
    }

    private resolveIndex(task: DidaTask): number {
        return resolveTaskIndex(this.plugin.settings.tasks, task, (task as any).originalIndex);
    }

    // ------------------------------------------------------------ 右键菜单

    private openTaskMenu(item: HTMLElement, task: DidaTask, event: MouseEvent): void {
        const index = this.resolveIndex(task);
        if (index === -1) return;
        const liveTask = this.plugin.settings.tasks[index];
        if (!liveTask) return;

        this.closeTaskMenu();
        const menu = new TaskContextMenu(this.getMenuHost(), liveTask, item, () => {
            if (this.contextMenu === menu) this.contextMenu = null;
            this.syncRowActive(item);
        });
        this.contextMenu = menu;
        this.syncRowActive(item);
        try {
            menu.openAt(event);
        } catch (error) {
            this.closeTaskMenu();
            throw error;
        }
    }

    private closeTaskMenu(): void {
        const menu = this.contextMenu;
        this.contextMenu = null;
        menu?.close();
    }

    /** 手机端没有右键：长按 480ms 打开同一个菜单（移动端菜单会自动变成底部面板）。 */
    private beginMenuLongPress(item: HTMLElement, task: DidaTask, event: TouchEvent): void {
        this.cancelMenuLongPress();
        if (event.touches.length !== 1) return;
        const touch = event.touches[0];
        this.menuLongPressActivated = false;
        this.menuLongPressOrigin = { x: touch.clientX, y: touch.clientY, item, task };
        this.menuLongPressTimer = window.setTimeout(() => {
            this.menuLongPressTimer = null;
            const origin = this.menuLongPressOrigin;
            this.menuLongPressOrigin = null;
            if (!origin) return;
            this.menuLongPressActivated = true;
            // 触感反馈：不然手指会继续按住，等系统长按菜单/选字把手势抢走
            try { navigator.vibrate?.(8); } catch (e) { }
            this.openTaskMenu(origin.item, origin.task, new MouseEvent("contextmenu", {
                bubbles: true,
                cancelable: true,
                clientX: origin.x,
                clientY: origin.y
            }));
        }, MOBILE_MENU_LONG_PRESS_MS);
    }

    private moveMenuLongPress(event: TouchEvent): void {
        if (this.menuLongPressActivated) {
            // 长按已生效：阻止页面继续滚动，菜单才能稳定贴着行打开
            event.preventDefault();
            return;
        }
        const origin = this.menuLongPressOrigin;
        const touch = event.touches[0];
        if (!origin || !touch) return;
        if (Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) > 10) {
            this.cancelMenuLongPress();
        }
    }

    private endMenuLongPress(event: TouchEvent): void {
        const activated = this.menuLongPressActivated;
        this.cancelMenuLongPress();
        this.menuLongPressActivated = false;
        if (activated) {
            // 吞掉长按之后的合成 click，否则会顺手打开详情浮层
            this.suppressRowClickUntil = Date.now() + 400;
            event.preventDefault();
        }
    }

    private cancelMenuLongPress(): void {
        if (this.menuLongPressTimer !== null) {
            window.clearTimeout(this.menuLongPressTimer);
            this.menuLongPressTimer = null;
        }
        this.menuLongPressOrigin = null;
    }

    /** 行底色：详情浮层 / 右键菜单任一指到这一行时加深（对齐任务列表的 is-task-active）。 */
    private syncRowActive(item: HTMLElement): void {
        const detailsActive = !!this.taskDetailsPopup && this.taskDetailsPopup.isAnchoredTo(item);
        const menuTask = this.contextMenu?.getTask();
        const menuActive = !!menuTask && this.findRowElement(menuTask) === item;
        item.toggleClass("is-task-active", detailsActive || menuActive);
    }

    /** 任务被完成/删除后行会消失，菜单留着会指向不存在的任务。 */
    private closeOrphanedMenu(): void {
        const menu = this.contextMenu;
        if (!menu) return;
        if (!this.findRowElement(menu.getTask())) this.closeTaskMenu();
    }

    private getMenuHost(): TaskContextMenuHost {
        const noSelection = {
            isTaskSelectionActive: () => false,
            getSelectedTasksInRowOrder: () => [] as DidaTask[],
            applyScheduleToSelectedTasks: () => { },
            applyPriorityToSelectedTasks: () => { },
            moveSelectedTasksToProject: () => { },
            setSelectedTasksSchedule: () => { },
            deleteSelectedTasks: () => null,
            toggleSelectedTasksCompletion: () => { },
            exitTaskSelection: () => { }
        };
        const host: TaskContextMenuHost = {
            app: this.plugin.app,
            plugin: this.plugin,
            containerEl: this.containerEl,
            pomodoro: getInlinePomodoroController(this.plugin),
            selection: noSelection,
            renderTaskList: () => this.render(),
            resolveTaskOriginalIndex: (task) => this.resolveIndex(task as DidaTask),
            findTaskRowElement: (task) => this.findRowElement(task),
            updateTaskSchedule: (index, value) => this.updateTaskSchedule(index, value),
            setTaskPriority: (index, priority) => this.updateTaskPriority(index, priority),
            showAddTaskModal: (projectName, projectId, target, defaultDate, options) => {
                openAddTaskModal({
                    app: this.plugin.app,
                    plugin: this.plugin,
                    containerEl: this.containerEl,
                    t: (key, params) => this.plugin.t(key, params),
                    refresh: () => this.render(),
                    projectName,
                    projectId,
                    target,
                    defaultDate: defaultDate ?? null,
                    heading: options?.heading,
                    onCreated: options?.onCreated
                });
            },
            duplicateTaskFromMenu: (index) => duplicateTaskFromHost(this.plugin, index, () => this.render()),
            deleteTask: (index) => this.plugin.deleteTask(index)
        };
        return host;
    }

    private toggleTaskDetails(item: HTMLElement, task: DidaTask): void {
        if (this.taskDetailsPopup?.isAnchoredTo(item)) {
            this.taskDetailsPopup.close();
            return;
        }
        const index = this.resolveIndex(task);
        if (index === -1) return;
        const liveTask = this.plugin.settings.tasks[index];
        if (!liveTask) return;

        this.taskDetailsPopup?.close();
        const popup = new TaskDetailsPopup(item, {
            onDismiss: () => {
                if (this.taskDetailsPopup === popup) {
                    this.taskDetailsPopup = null;
                    this.taskDetailsTask = null;
                    this.taskDetailsTab = "task-tab";
                }
                this.syncRowActive(item);
            }
        });
        this.taskDetailsPopup = popup;
        this.syncRowActive(item);
        // AGENTS.md §4 第 23 条：必须在 openTaskDetailsPopup 之后赋值，关闭会把任务置空。
        this.taskDetailsTask = liveTask;
        this.taskDetailsTab = "task-tab";
        this.mountTaskDetails(popup, liveTask, "task-tab");
    }

    private mountTaskDetails(popup: TaskDetailsPopup, task: DidaTask, tab: string): void {
        const panel = new TaskDetailsPanel({
            app: this.plugin.app,
            plugin: this.plugin,
            task,
            container: popup.el,
            tab,
            onLayout: () => popup.reposition(),
            onPriorityChange: (target, priority) => {
                const targetIndex = this.resolveIndex(target);
                if (targetIndex !== -1) return this.updateTaskPriority(targetIndex, priority);
            },
            onScheduleChange: (index, value: TaskScheduleValue) => this.updateTaskSchedule(index, value),
            onRequestClose: () => popup.close()
        });
        popup.setFlushHandler(() => panel.flush());
        popup.reposition();
    }

    private async updateTaskPriority(index: number, priority: number): Promise<void> {
        const pending = updateTaskPriorityFromHost(this.plugin, index, priority);
        this.render();
        await pending;
    }

    private async updateTaskSchedule(index: number, value: TaskScheduleValue | null): Promise<void> {
        const pending = updateTaskScheduleFromHost(this.plugin, index, value);
        this.render();
        await pending;
    }

    private syncDetailsAfterRender(): void {
        const popup = this.taskDetailsPopup;
        if (!popup) return;
        if (!popup.getAnchorElement().isConnected) {
            popup.close();
            return;
        }
        popup.reposition();
    }

    private refreshOpenDetailsFromStore(delta: TaskStoreDelta): void {
        const popup = this.taskDetailsPopup;
        const current = this.taskDetailsTask;
        if (!popup || !current) return;
        const key = getDidaTaskTreeKey(current);
        if (!key || !delta.changedKeys.has(key)) return;
        const liveIndex = this.resolveIndex(current);
        if (liveIndex === -1) return;
        const liveTask = this.plugin.settings.tasks[liveIndex];
        if (!liveTask) return;
        this.taskDetailsTask = liveTask;
        const row = this.findRowElement(liveTask);
        if (!row) {
            if (!popup.isEditing()) popup.close();
            return;
        }
        popup.retarget(row);
        if (popup.isEditing()) return;
        const scrollTop = popup.el.scrollTop;
        popup.el.empty();
        this.mountTaskDetails(popup, liveTask, this.taskDetailsTab);
        popup.el.scrollTop = scrollTop;
        popup.reposition();
    }

    private findRowElement(task: DidaTask | null | undefined): HTMLElement | null {
        const list = this.listEl;
        if (!task || !list) return null;
        const key = getDidaTaskTreeKey(task);
        if (key) {
            const match = Array.from(list.querySelectorAll<HTMLElement>(".dida-inline-task-item"))
                .find((el) => el.getAttribute("data-task-key") === key);
            if (match) return match;
        }
        if (task.id) {
            return Array.from(list.querySelectorAll<HTMLElement>(".dida-inline-task-item"))
                .find((el) => el.dataset.taskId === task.id) || null;
        }
        return null;
    }
}

const inlinePomodoroControllers = new WeakMap<DidaSyncPlugin, PomodoroController>();/** 内嵌块的「开始专注」：优先复用侧栏任务视图的控制器；没有就按插件共享一个。 */
function getInlinePomodoroController(plugin: DidaSyncPlugin): PomodoroController {
    const existing = plugin.getTaskViewSafely()?.pomodoro;
    if (existing) return existing;
    let controller = inlinePomodoroControllers.get(plugin);
    if (!controller) {
        controller = new PomodoroController({
            app: plugin.app,
            plugin,
            t: (key, params) => plugin.t(key, params),
            getLanguage: () => plugin.getUiLanguage()
        });
        inlinePomodoroControllers.set(plugin, controller);
    }
    return controller;
}

interface HeadlessLeafStub {
    app: App;
    containerEl: HTMLElement;
    history: { backHistory: unknown[]; forwardHistory: unknown[] };
    /** ItemView.load() 会 registerEvent(leaf.on(...))，EventRef 形状是 { e: { offref(ref) } }。 */
    on: () => { e: { offref(ref: unknown): void } };
}

/**
 * 不给 workspace 的「无主 leaf」：View / ItemView 构造只用到
 * leaf.app、leaf.containerEl、leaf.history 和 leaf.on（对照 Obsidian app.js 的 View/ItemView）。
 */
function createHeadlessLeaf(app: App): WorkspaceLeaf {
    const emitter = { offref(_ref: unknown) { } };
    const stub: HeadlessLeafStub = {
        app,
        containerEl: document.createElement("div"),
        history: { backHistory: [], forwardHistory: [] },
        on: () => ({ e: emitter })
    };
    return stub as unknown as WorkspaceLeaf;
}
