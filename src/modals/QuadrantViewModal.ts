import { App } from "obsidian";
import DidaSyncPlugin from "../main";
import { formatMonthDay, MessageKey } from "../i18n";
import { resolveTaskIndex } from "../taskIndex";
import { isTaskAbandoned } from "../taskStatus";
import { getTaskDateFilterTabOptions, TaskDateFilterValue, taskMatchesDateFilter } from "../taskDateFilter";
import { DidaTask, INBOX_PROJECT_NAME } from "../types";
import { setIconElement, setTextWithIcon } from "../utils";
import { TaskScheduleValue } from "../taskSchedule";
import { TaskDetailsPanel, TaskDetailsPopup } from "../views/TaskDetailsPanel";
import { TaskStore, TaskStoreDelta, buildTaskSignature } from "../taskStore";
import { renderTaskTagChips } from "../taskCardRenderer";
import { createTaskCheckbox, renderTaskTitleElement } from "../taskPresenter";
import { KeyedNodeEntry, reconcileKeyedChildren } from "../domReconciler";
import { getDidaTaskTreeKey } from "../taskTree";
import { getTaskDateSpan, getTaskRowDateState, getTaskPriorityBucket, sortTasksForQuadrant } from "../taskViewModel";

type QuadrantDefinition = {
    key: "q1" | "q2" | "q3" | "q4";
    priority: number;
    titleKey: MessageKey;
    icon: string;
};

/**
 * 四象限视图。
 *
 * 默认采用滴答清单的「优先级」规则方案：高 / 中 / 低 / 无优先级
 * 分别对应四个象限；拖到其他象限会直接修改任务优先级。
 * 与日历视图一样是独立浮层窗口，不改动任务所在清单。
 */
export class QuadrantViewModal {
    app: App;
    plugin: DidaSyncPlugin;
    windowElement: HTMLElement | null = null;
    overlayElement: HTMLElement | null = null;
    contentEl: HTMLElement | null = null;
    private taskDetailsPopup: TaskDetailsPopup | null = null;
    private taskDetailsTask: DidaTask | null = null;
    private taskDetailsTab = "task-tab";
    /** 按日期筛选，取值与任务列表的快捷筛选一致（空 = 不限）。 */
    private dateFilter: TaskDateFilterValue = "";
    private storeUnsubscribe: (() => void) | null = null;
    private applyingStoreDelta = false;
    private elementAbortControllers = new WeakMap<Element, AbortController>();

    /**
     * 渲染顺序即 2×2 布局顺序（行优先）：
     * 左列不紧急、右列紧急，上排重要、下排不重要。
     */
    private readonly quadrants: QuadrantDefinition[] = [
        { key: "q2", priority: 3, titleKey: "quadrant.q2", icon: "calendar-range" },
        { key: "q1", priority: 5, titleKey: "quadrant.q1", icon: "flame" },
        { key: "q4", priority: 0, titleKey: "quadrant.q4", icon: "coffee" },
        { key: "q3", priority: 1, titleKey: "quadrant.q3", icon: "zap" }
    ];

    constructor(app: App, plugin: DidaSyncPlugin) {
        this.app = app;
        this.plugin = plugin;
        this.handleKeydown = this.handleKeydown.bind(this);
    }

    open() {
        this.createWindow();
        this.subscribeTaskStore();
        try { (this.plugin as any).syncTaskStore?.(); } catch (e) { }
        this.render();
        document.addEventListener("keydown", this.handleKeydown);
    }

    close() {
        this.unsubscribeTaskStore();
        this.taskDetailsPopup?.close();
        this.taskDetailsPopup = null;
        this.taskDetailsTask = null;
        this.windowElement?.remove();
        this.overlayElement?.remove();
        this.windowElement = null;
        this.overlayElement = null;
        this.contentEl = null;
        document.removeEventListener("keydown", this.handleKeydown);
    }

    private handleKeydown(event: KeyboardEvent) {
        if (event.key === "Escape" || event.key === "Esc") this.close();
    }

    private createWindow() {
        this.overlayElement = document.body.createDiv("dida-timeline-custom-window-overlay");
        this.overlayElement.onclick = () => this.close();

        this.windowElement = document.body.createDiv("dida-timeline-custom-window dida-quadrant-window");
        const header = this.windowElement.createDiv("dida-timeline-custom-window-header");
        const title = header.createEl("h2", { cls: "dida-timeline-custom-window-title" });
        setTextWithIcon(title, this.plugin.t("quadrant.title"), "layout-grid");

        const closeBtn = header.createEl("button", { cls: "dida-timeline-custom-window-close" });
        setIconElement(closeBtn, "x");
        closeBtn.setAttribute("aria-label", this.plugin.t("quadrant.close"));
        closeBtn.onclick = () => this.close();

        this.contentEl = this.windowElement.createDiv("dida-timeline-custom-window-content dida-quadrant-content");
        this.windowElement.onclick = (event) => event.stopPropagation();
    }

    private subscribeTaskStore(): void {
        this.unsubscribeTaskStore();
        const store = (this.plugin as any)?.taskStore as TaskStore | undefined;
        if (!store || typeof store.subscribe !== "function") return;
        this.storeUnsubscribe = store.subscribe((delta) => this.handleTaskStoreDelta(delta));
    }

    private unsubscribeTaskStore(): void {
        if (this.storeUnsubscribe) {
            this.storeUnsubscribe();
            this.storeUnsubscribe = null;
        }
    }

    private handleTaskStoreDelta(delta: TaskStoreDelta): void {
        if (this.applyingStoreDelta || !this.contentEl) return;
        this.applyingStoreDelta = true;
        try {
            this.render();
            this.refreshOpenDetailsFromStore(delta);
        } finally {
            this.applyingStoreDelta = false;
        }
    }

    /** 象限外壳（说明条 + 筛选标签 + 2×2 网格）只建一次，象限与任务行按 key 增量协调。 */
    private render() {
        if (!this.contentEl) return;
        const content = this.contentEl;
        let intro = content.querySelector<HTMLElement>(".dida-quadrant-intro");
        if (!intro) {
            intro = content.createDiv("dida-quadrant-intro");
            intro.createSpan({ cls: "dida-quadrant-intro-text", text: this.plugin.t("quadrant.ruleHint") });
            this.renderDateFilterTabs(intro.createDiv("dida-quick-date-filter-tabs dida-quadrant-date-filter-tabs"));
        }
        this.syncDateFilterTabs(intro);

        let grid = content.querySelector<HTMLElement>(".dida-quadrant-grid");
        if (!grid) grid = content.createDiv("dida-quadrant-grid");

        const tasks = this.getActiveTasks();
        const existingSections = this.collectKeyedChildren(grid);
        const sectionEntries: KeyedNodeEntry[] = [];
        this.quadrants.forEach((quadrant) => {
            const quadrantTasks = tasks.filter(task => this.getPriorityBucket(task) === quadrant.priority);
            const section = this.ensureQuadrantSection(existingSections, quadrant, grid);
            section.dataset.priority = String(quadrant.priority);
            const countEl = section.querySelector<HTMLElement>(".dida-quadrant-count");
            if (countEl) countEl.textContent = String(quadrantTasks.length);
            const list = section.querySelector<HTMLElement>(".dida-quadrant-list");
            if (list) this.renderQuadrantTasks(list, quadrant, quadrantTasks);
            sectionEntries.push({ key: quadrant.key, kind: "quadrant", element: section });
        });
        reconcileKeyedChildren(grid, sectionEntries);
        this.syncDetailsAfterRender();
    }

    private collectKeyedChildren(container: HTMLElement): Map<string, HTMLElement> {
        const map = new Map<string, HTMLElement>();
        for (const child of Array.from(container.children || []) as HTMLElement[]) {
            if (!child.hasAttribute("data-keyed-managed")) continue;
            const key = child.getAttribute("data-keyed-key");
            if (key) map.set(key, child);
        }
        return map;
    }

    private rebindElement(element: Element, binder: (signal: AbortSignal) => void): void {
        this.elementAbortControllers.get(element)?.abort();
        const controller = new AbortController();
        this.elementAbortControllers.set(element, controller);
        binder(controller.signal);
    }

    private ensureQuadrantSection(
        existing: Map<string, HTMLElement>,
        quadrant: QuadrantDefinition,
        grid: HTMLElement
    ): HTMLElement {
        const composite = `quadrant::${quadrant.key}`;
        let section = existing.get(composite);
        if (section) return section;
        section = document.createElement("div");
        section.className = `dida-quadrant dida-quadrant-${quadrant.key}`;
        existing.set(composite, section);

        const header = section.createDiv("dida-quadrant-header");
        const titleWrap = header.createDiv("dida-quadrant-title-wrap");
        const icon = titleWrap.createSpan({ cls: "dida-quadrant-icon" });
        setIconElement(icon, quadrant.icon as any);
        titleWrap.createSpan({ cls: "dida-quadrant-title", text: this.plugin.t(quadrant.titleKey) });
        titleWrap.createSpan({ cls: "dida-quadrant-count", text: "0" });

        const addBtn = header.createEl("button", { cls: "dida-quadrant-add" });
        addBtn.type = "button";
        addBtn.setAttribute("aria-label", this.plugin.t("quadrant.addTask"));
        setIconElement(addBtn, "plus");
        addBtn.onclick = () => this.showAddTask(section!, quadrant);

        section.createDiv("dida-quadrant-list");

        section.addEventListener("dragover", (event) => {
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
            section!.addClass("is-drop-target");
        });
        section.addEventListener("dragleave", (event) => {
            if (event.relatedTarget instanceof Node && section!.contains(event.relatedTarget)) return;
            section!.removeClass("is-drop-target");
        });
        section.addEventListener("drop", (event) => {
            event.preventDefault();
            section!.removeClass("is-drop-target");
            const taskId = event.dataTransfer?.getData("application/x-dida-quadrant-task") || "";
            if (taskId) void this.moveTaskToQuadrant(taskId, quadrant.priority);
        });
        return section;
    }

    private renderQuadrantTasks(list: HTMLElement, quadrant: QuadrantDefinition, quadrantTasks: DidaTask[]): void {
        const existing = this.collectKeyedChildren(list);
        const entries: KeyedNodeEntry[] = [];
        if (quadrantTasks.length === 0) {
            let empty = existing.get("quadrant-empty::state");
            if (!empty) {
                empty = document.createElement("div");
                existing.set("quadrant-empty::state", empty);
            }
            empty.className = "dida-quadrant-empty";
            empty.textContent = this.plugin.t("quadrant.empty");
            entries.push({ key: "state", kind: "quadrant-empty", element: empty });
        } else {
            sortTasksForQuadrantDisplay(quadrantTasks).forEach((task) => {
                const taskKey = getDidaTaskTreeKey(task) || task.id;
                const composite = `row::${taskKey}`;
                let item = existing.get(composite);
                if (!item) {
                    item = document.createElement("div");
                    existing.set(composite, item);
                }
                const signature = this.buildRowSignature(task, quadrant);
                if (item.getAttribute("data-render-signature") !== signature) {
                    this.renderTaskRow(item, task);
                    item.setAttribute("data-render-signature", signature);
                }
                entries.push({ key: taskKey, kind: "row", element: item });
            });
        }
        reconcileKeyedChildren(list, entries);
    }

    private buildRowSignature(task: DidaTask, quadrant: QuadrantDefinition): string {
        let projectName = task.projectName || INBOX_PROJECT_NAME;
        try { projectName = this.plugin.getProjectDisplayName(projectName); } catch (e) { }
        return JSON.stringify([
            buildTaskSignature(task),
            quadrant.key,
            projectName,
            this.plugin.getUiLanguage()
        ]);
    }

    private renderTaskRow(item: HTMLElement, task: DidaTask): void {
        item.className = "dida-quadrant-task";
        item.empty();
        item.setAttribute("draggable", "true");
        item.dataset.taskId = task.id;
        item.setAttribute("data-task-key", getDidaTaskTreeKey(task) || task.id);

        this.rebindElement(item, (signal) => {
            item.addEventListener("dragstart", (event) => {
                item.addClass("is-dragging");
                if (event.dataTransfer) {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("application/x-dida-quadrant-task", task.id);
                }
            }, { signal });
            item.addEventListener("dragend", () => item.removeClass("is-dragging"), { signal });
        });

        const checkbox = createTaskCheckbox(task, {
            cls: "dida-quadrant-checkbox",
            ariaLabel: this.plugin.t("quadrant.completeTask"),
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

        const body = item.createDiv("dida-quadrant-task-body");
        const titleRow = body.createDiv("dida-quadrant-task-title-row");
        renderTaskTitleElement(titleRow, task, {
            completedClass: "dida-quadrant-task-title",
            titleClass: "dida-quadrant-task-title",
            fallbackTitle: this.plugin.t("common.untitledTask"),
            onClick: () => this.openTaskDetails(item, task)
        });

        const projectName = this.plugin.getProjectDisplayName(task.projectName || INBOX_PROJECT_NAME);
        titleRow.createSpan({ cls: "dida-quadrant-task-project", text: projectName });

        const span = getTaskDateSpan(task);
        if (span) {
            const due = new Date(span.dueTime);
            const dateEl = titleRow.createSpan({ cls: "dida-quadrant-task-date" });
            setIconElement(dateEl.createSpan({ cls: "dida-quadrant-task-date-icon" }), "calendar-days");
            dateEl.createSpan({ text: formatMonthDay(due, this.plugin.getUiLanguage()) });
            if (getTaskRowDateState(task) === "overdue") dateEl.addClass("is-overdue");
        }

        renderTaskTagChips(body, task, (tag) => this.plugin.getTagHue(tag), {
            rowClass: "dida-quadrant-task-tags"
        });
    }

    private syncDateFilterTabs(intro: HTMLElement): void {
        const buttons = Array.from(intro.querySelectorAll<HTMLButtonElement>(".dida-quick-date-filter-tab"));
        const options = getTaskDateFilterTabOptions((key) => this.plugin.t(key));
        options.forEach((option, index) => {
            const btn = buttons[index];
            if (btn) btn.classList.toggle("is-active", this.dateFilter === option.value);
        });
    }

    /** 按日期筛选标签：与任务列表的「不限 / 今天 / 明天 / 三天内 / 一周内」一致。 */
    private renderDateFilterTabs(container: HTMLElement): void {
        getTaskDateFilterTabOptions((key) => this.plugin.t(key)).forEach((option) => {
            const btn = container.createEl("button", {
                text: option.label,
                cls: option.value === ""
                    ? "dida-quick-date-filter-tab dida-quick-date-filter-all"
                    : "dida-quick-date-filter-tab"
            });
            btn.type = "button";
            btn.classList.toggle("is-active", this.dateFilter === option.value);
            btn.onclick = () => {
                // 再次点击已选中的日期标签回到「不限」（与任务列表一致）。
                this.dateFilter = this.dateFilter === option.value ? "" : option.value;
                this.render();
            };
        });
    }

    private getActiveTasks(): DidaTask[] {
        const tasks = Array.isArray(this.plugin.settings.tasks) ? this.plugin.settings.tasks : [];
        const includeOverdueInToday = this.plugin.settings.includeOverdueInTodayFilter !== false;
        return tasks.filter(task => !!task
            && this.plugin.isTaskListItem(task)
            && task.status !== 2
            && !task.completed
            && !task.remoteDeleted
            && !task.deletedAt
            && !isTaskAbandoned(task)
            && taskMatchesDateFilter(task, this.dateFilter, { includeOverdueInToday }));
    }

    private getPriorityBucket(task: DidaTask): number {
        return getTaskPriorityBucket(task.priority);
    }

    private showAddTask(section: HTMLElement, quadrant: QuadrantDefinition) {
        const existing = section.querySelector(".dida-quadrant-add-row") as HTMLElement | null;
        if (existing) {
            (existing.querySelector("input") as HTMLInputElement | null)?.focus();
            return;
        }
        const row = section.createDiv("dida-quadrant-add-row");
        const input = row.createEl("input", {
            type: "text",
            cls: "dida-quadrant-add-input",
            attr: { placeholder: this.plugin.t("quadrant.addTaskPlaceholder") }
        });
        const submit = async () => {
            const title = input.value.trim();
            if (!title) {
                row.remove();
                return;
            }
            const projects = this.plugin.getAvailableProjectConfigs();
            const inbox = projects.find(project => this.plugin.isInboxProject(project.id, project.name));
            const pending = this.plugin.addTask(
                title,
                inbox?.name || INBOX_PROJECT_NAME,
                inbox?.id || "inbox",
                true,
                null,
                undefined,
                quadrant.priority,
                []
            );
            row.remove();
            await pending;
        };
        input.addEventListener("keydown", (event) => {
            if (event.key === "Enter" && !event.isComposing) {
                event.preventDefault();
                void submit();
            } else if (event.key === "Escape") {
                event.preventDefault();
                row.remove();
            }
        });
        input.addEventListener("blur", () => {
            if (!input.value.trim()) row.remove();
        });
        setTimeout(() => input.focus(), 30);
    }

    private resolveIndex(task: DidaTask): number {
        return resolveTaskIndex(this.plugin.settings.tasks, task, (task as any).originalIndex);
    }

    private async moveTaskToQuadrant(taskId: string, priority: number) {
        const index = this.plugin.settings.tasks.findIndex(task => task && (task.id === taskId || task.didaId === taskId));
        if (index === -1) return;
        await this.setTaskPriority(index, priority);
    }

    private async setTaskPriority(index: number, priority: number) {
        const task = this.plugin.settings.tasks[index];
        if (!task) return;
        task.priority = priority;
        task.updatedAt = new Date().toISOString();
        await this.plugin.saveSettings();
        if (this.plugin.settings.accessToken && task.didaId) {
            setTimeout(async () => {
                try { await this.plugin.updateTaskInDidaList(task); } catch (error) { }
            }, 0);
        }
    }

    private syncDetailsAfterRender(): void {
        const popup = this.taskDetailsPopup;
        if (!popup) return;
        const anchor = popup.getAnchorElement();
        if (!anchor.isConnected) {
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
        const row = this.findQuadrantRowElement(liveTask);
        if (!row) {
            if (!popup.isEditing()) popup.close();
            return;
        }
        if (popup.isEditing()) {
            popup.retarget(row);
            return;
        }
        popup.retarget(row);
        const scrollTop = popup.el.scrollTop;
        popup.el.empty();
        this.mountTaskDetails(popup, row, liveTask, this.taskDetailsTab);
        popup.el.scrollTop = scrollTop;
        popup.reposition();
    }

    private findQuadrantRowElement(task: DidaTask | null | undefined): HTMLElement | null {
        if (!task || !this.contentEl) return null;
        const rows = Array.from(this.contentEl.querySelectorAll<HTMLElement>(".dida-quadrant-task"));
        const key = getDidaTaskTreeKey(task);
        if (key) {
            const match = rows.find(el => el.getAttribute("data-task-key") === key);
            if (match) return match;
        }
        if (task.id) {
            const match = rows.find(el => el.getAttribute("data-task-id") === task.id);
            if (match) return match;
        }
        return null;
    }

    private mountTaskDetails(popup: TaskDetailsPopup, item: HTMLElement, task: DidaTask, tab: string): void {
        const panel = new TaskDetailsPanel({
            app: this.app,
            plugin: this.plugin,
            task,
            container: popup.el,
            tab,
            onLayout: () => popup.reposition(),
            onPriorityChange: (target, priority) => {
                const targetIndex = this.resolveIndex(target);
                if (targetIndex !== -1) return this.setTaskPriority(targetIndex, priority);
            },
            onScheduleChange: (targetIndex, value) => this.updateTaskSchedule(targetIndex, value),
            onRequestClose: () => popup.close()
        });
        popup.setFlushHandler(() => panel.flush());
        popup.reposition();
    }

    private openTaskDetails(item: HTMLElement, task: DidaTask) {
        if (this.taskDetailsPopup?.isAnchoredTo(item)) {
            this.taskDetailsPopup.close();
            return;
        }
        const index = this.resolveIndex(task);
        if (index === -1) return;
        const currentTask = this.plugin.settings.tasks[index];
        if (!currentTask) return;

        this.taskDetailsPopup?.close();
        const popup = new TaskDetailsPopup(item, {
            onDismiss: () => {
                if (this.taskDetailsPopup === popup) {
                    this.taskDetailsPopup = null;
                    this.taskDetailsTask = null;
                    this.taskDetailsTab = "task-tab";
                }
            }
        });
        this.taskDetailsPopup = popup;
        this.taskDetailsTask = currentTask;
        this.taskDetailsTab = "task-tab";
        this.mountTaskDetails(popup, item, currentTask, "task-tab");
    }

    private async updateTaskSchedule(index: number, value: TaskScheduleValue | null) {
        const taskView = this.plugin.getTaskViewSafely();
        if (taskView) {
            await taskView.updateTaskSchedule(index, value);
            return;
        }
        const task = this.plugin.settings.tasks[index];
        if (!task) return;
        if (!value || (!value.startDate && !value.dueDate)) {
            task.startDate = null as any;
            task.dueDate = null as any;
            task.isAllDay = false;
            task.repeatFlag = undefined;
        } else {
            const start = value.startDate ? new Date(value.startDate) : null;
            const due = new Date(value.dueDate as Date);
            if (value.isAllDay) {
                if (start) start.setHours(0, 0, 0, 0);
                due.setHours(0, 0, 0, 0);
            } else if (start && due.getTime() <= start.getTime()) {
                due.setTime(start.getTime() + 15 * 60 * 1000);
            }
            task.startDate = start ? this.plugin.formatDidaDateTime(start) : null as any;
            task.dueDate = this.plugin.formatDidaDateTime(due);
            task.isAllDay = value.isAllDay;
            task.repeatFlag = value.repeatFlag || undefined;
        }
        task.updatedAt = new Date().toISOString();
        await this.plugin.saveSettings();
        if (this.plugin.settings.accessToken && task.didaId) {
            setTimeout(async () => {
                try { await this.plugin.updateTaskInDidaList(task); } catch (error) { }
            }, 0);
        }
    }
}

/** 象限内任务排序：复用共享的日期 + sortOrder 稳定排序。 */
function sortTasksForQuadrantDisplay(tasks: DidaTask[]): DidaTask[] {
    return sortTasksForQuadrant(tasks);
}
