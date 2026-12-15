import { App } from "obsidian";
import DidaSyncPlugin from "../main";
import { formatMonthDay, MessageKey } from "../i18n";
import { resolveTaskIndex } from "../taskIndex";
import { isTaskAbandoned } from "../taskStatus";
import { getTaskDateFilterTabOptions, TaskDateFilterValue, taskMatchesDateFilter } from "../taskDateFilter";
import { DidaTask, INBOX_PROJECT_NAME } from "../types";
import { setIconElement, setTextWithIcon } from "../utils";
import { applyTagHue, getTagColorClass } from "../tagColor";
import { TaskScheduleValue } from "../taskSchedule";
import { TaskDetailsPanel, TaskDetailsPopup } from "../views/TaskDetailsPanel";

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
    /** 按日期筛选，取值与任务列表的快捷筛选一致（空 = 不限）。 */
    private dateFilter: TaskDateFilterValue = "";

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
        this.render();
        document.addEventListener("keydown", this.handleKeydown);
    }

    close() {
        this.taskDetailsPopup?.close();
        this.taskDetailsPopup = null;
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

    private render(options: { preserveScroll?: boolean } = {}) {
        const scrollState = options.preserveScroll === true ? this.captureScrollState() : null;
        // 重绘会替换任务行，详情浮层的锚点随之失效。
        this.taskDetailsPopup?.close();
        this.taskDetailsPopup = null;
        if (!this.contentEl) return;
        this.contentEl.empty();

        const intro = this.contentEl.createDiv("dida-quadrant-intro");
        intro.createSpan({ cls: "dida-quadrant-intro-text", text: this.plugin.t("quadrant.ruleHint") });
        this.renderDateFilterTabs(intro.createDiv("dida-quick-date-filter-tabs dida-quadrant-date-filter-tabs"));

        const grid = this.contentEl.createDiv("dida-quadrant-grid");
        const tasks = this.getActiveTasks();
        this.quadrants.forEach((quadrant) => {
            this.renderQuadrant(grid, quadrant, tasks.filter(task => this.getTaskPriority(task) === quadrant.priority));
        });
        if (scrollState) this.restoreScrollState(scrollState);
    }

    private captureScrollState(): { gridScrollTop: number; listScrollTops: Map<string, number> } | null {
        if (!this.contentEl) return null;
        const grid = this.contentEl.querySelector(".dida-quadrant-grid") as HTMLElement | null;
        const listScrollTops = new Map<string, number>();
        this.contentEl.querySelectorAll(".dida-quadrant").forEach((section) => {
            const key = (section as HTMLElement).dataset.priority;
            const list = section.querySelector(".dida-quadrant-list") as HTMLElement | null;
            if (key !== undefined && list) listScrollTops.set(key, list.scrollTop);
        });
        return { gridScrollTop: grid ? grid.scrollTop : 0, listScrollTops };
    }

    private restoreScrollState(state: { gridScrollTop: number; listScrollTops: Map<string, number> }) {
        if (!this.contentEl) return;
        const grid = this.contentEl.querySelector(".dida-quadrant-grid") as HTMLElement | null;
        if (grid) grid.scrollTop = state.gridScrollTop;
        this.contentEl.querySelectorAll(".dida-quadrant").forEach((section) => {
            const key = (section as HTMLElement).dataset.priority;
            const list = section.querySelector(".dida-quadrant-list") as HTMLElement | null;
            if (key !== undefined && list && state.listScrollTops.has(key)) {
                list.scrollTop = state.listScrollTops.get(key)!;
            }
        });
    }

    /** 按日期筛选标签：与任务列表的「不限 / 今天 / 明天 / 三天内 / 一周内」一致。 */
    private renderDateFilterTabs(container: HTMLElement): void {
        const activeValue = this.dateFilter;
        getTaskDateFilterTabOptions((key) => this.plugin.t(key)).forEach((option) => {
            const btn = container.createEl("button", {
                text: option.label,
                cls: option.value === ""
                    ? "dida-quick-date-filter-tab dida-quick-date-filter-all"
                    : "dida-quick-date-filter-tab"
            });
            btn.type = "button";
            btn.classList.toggle("is-active", activeValue === option.value);
            btn.onclick = () => {
                // 再次点击已选中的日期标签回到「不限」（与任务列表一致）。
                this.dateFilter = activeValue === option.value ? "" : option.value;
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

    private getTaskPriority(task: DidaTask): number {
        const priority = Number(task.priority || 0);
        if (priority >= 5) return 5;
        if (priority >= 3) return 3;
        if (priority >= 1) return 1;
        return 0;
    }

    private sortTasks(tasks: DidaTask[]): DidaTask[] {
        const time = (task: DidaTask) => {
            const raw = task.startDate || task.dueDate;
            const value = raw ? new Date(raw).getTime() : NaN;
            return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
        };
        return tasks.slice().sort((a, b) => {
            const byDate = time(a) - time(b);
            if (byDate !== 0) return byDate;
            return (a.sortOrder || 0) - (b.sortOrder || 0);
        });
    }

    private renderQuadrant(grid: HTMLElement, quadrant: QuadrantDefinition, quadrantTasks: DidaTask[]) {
        const section = grid.createDiv(`dida-quadrant dida-quadrant-${quadrant.key}`);
        section.dataset.priority = String(quadrant.priority);

        const header = section.createDiv("dida-quadrant-header");
        const titleWrap = header.createDiv("dida-quadrant-title-wrap");
        const icon = titleWrap.createSpan({ cls: "dida-quadrant-icon" });
        setIconElement(icon, quadrant.icon as any);
        titleWrap.createSpan({ cls: "dida-quadrant-title", text: this.plugin.t(quadrant.titleKey) });
        titleWrap.createSpan({ cls: "dida-quadrant-count", text: String(quadrantTasks.length) });

        const addBtn = header.createEl("button", { cls: "dida-quadrant-add" });
        addBtn.type = "button";
        addBtn.setAttribute("aria-label", this.plugin.t("quadrant.addTask"));
        setIconElement(addBtn, "plus");
        addBtn.onclick = () => this.showAddTask(section, quadrant);

        const list = section.createDiv("dida-quadrant-list");
        if (quadrantTasks.length === 0) {
            list.createDiv({ cls: "dida-quadrant-empty", text: this.plugin.t("quadrant.empty") });
        } else {
            this.sortTasks(quadrantTasks).forEach(task => this.renderTaskRow(list, task));
        }

        section.addEventListener("dragover", (event) => {
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
            section.addClass("is-drop-target");
        });
        section.addEventListener("dragleave", (event) => {
            if (event.relatedTarget instanceof Node && section.contains(event.relatedTarget)) return;
            section.removeClass("is-drop-target");
        });
        section.addEventListener("drop", (event) => {
            event.preventDefault();
            section.removeClass("is-drop-target");
            const taskId = event.dataTransfer?.getData("application/x-dida-quadrant-task") || "";
            if (taskId) void this.moveTaskToQuadrant(taskId, quadrant.priority);
        });
    }

    private renderTaskRow(list: HTMLElement, task: DidaTask) {
        const item = list.createDiv("dida-quadrant-task");
        item.setAttribute("draggable", "true");
        item.dataset.taskId = task.id;
        item.addEventListener("dragstart", (event) => {
            item.addClass("is-dragging");
            if (event.dataTransfer) {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("application/x-dida-quadrant-task", task.id);
            }
        });
        item.addEventListener("dragend", () => item.removeClass("is-dragging"));

        const checkbox = item.createEl("input", { type: "checkbox", cls: "dida-quadrant-checkbox" });
        checkbox.checked = false;
        checkbox.setAttribute("aria-label", this.plugin.t("quadrant.completeTask"));
        checkbox.onchange = async () => {
            const index = this.resolveIndex(task);
            if (index === -1) {
                checkbox.checked = false;
                return;
            }
            checkbox.disabled = true;
            // 先按本地状态立刻重绘，保存与远端同步在后台继续
            const pending = this.plugin.toggleTask(index);
            this.render({ preserveScroll: true });
            this.plugin.refreshTaskView();
            await pending;
        };

        const body = item.createDiv("dida-quadrant-task-body");
        const titleRow = body.createDiv("dida-quadrant-task-title-row");
        const title = titleRow.createSpan({
            cls: "dida-quadrant-task-title",
            text: task.title || this.plugin.t("common.untitledTask")
        });
        title.onclick = () => this.openTaskDetails(item, task);

        const projectName = this.plugin.getProjectDisplayName(task.projectName || INBOX_PROJECT_NAME);
        titleRow.createSpan({ cls: "dida-quadrant-task-project", text: projectName });

        const dueRaw = task.dueDate || task.startDate;
        if (dueRaw) {
            const due = new Date(dueRaw);
            if (!isNaN(due.getTime())) {
                const dateEl = titleRow.createSpan({ cls: "dida-quadrant-task-date" });
                setIconElement(dateEl.createSpan({ cls: "dida-quadrant-task-date-icon" }), "calendar-days");
                dateEl.createSpan({ text: formatMonthDay(due, this.plugin.getUiLanguage()) });
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const compare = new Date(due);
                compare.setHours(0, 0, 0, 0);
                if (compare.getTime() < today.getTime()) dateEl.addClass("is-overdue");
            }
        }

        const tags = (task.tags || []).filter(tag => !!tag && tag.trim().length > 0);
        if (tags.length > 0) {
            const tagsRow = body.createDiv("dida-quadrant-task-tags");
            tags.forEach(tag => {
                const chip = tagsRow.createSpan({
                    cls: `dida-task-tag-chip ${getTagColorClass(tag)}`,
                    text: tag
                });
                applyTagHue(chip, this.plugin.getTagHue(tag));
            });
        }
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
            // addTask 在首个 await 前同步加入任务，先重绘象限并移掉输入行，不等保存/远端创建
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
            this.render({ preserveScroll: true });
            this.plugin.refreshTaskView();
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
        // 先重绘象限与任务视图，保存/远端同步在后台继续
        this.render({ preserveScroll: true });
        this.plugin.refreshTaskView();
        await this.plugin.saveSettings();
        if (this.plugin.settings.accessToken && task.didaId) {
            setTimeout(async () => {
                try { await this.plugin.updateTaskInDidaList(task); } catch (error) { }
            }, 0);
        }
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
                if (this.taskDetailsPopup === popup) this.taskDetailsPopup = null;
            }
        });
        this.taskDetailsPopup = popup;

        const panel = new TaskDetailsPanel({
            app: this.app,
            plugin: this.plugin,
            task: currentTask,
            container: popup.el,
            tab: "task-tab",
            onLayout: () => popup.reposition(),
            onTitleSaved: (title) => {
                const titleEl = item.querySelector(".dida-quadrant-task-title") as HTMLElement | null;
                if (titleEl) titleEl.setText(title);
                this.plugin.refreshTaskView();
            },
            onCheckItemsChanged: () => this.plugin.refreshTaskView(),
            onProjectChanged: () => {
                this.render({ preserveScroll: true });
                this.plugin.refreshTaskView();
            },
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

    private async updateTaskSchedule(index: number, value: TaskScheduleValue | null) {
        const taskView = this.plugin.getTaskViewSafely();
        if (taskView) {
            const pending = taskView.updateTaskSchedule(index, value);
            this.render({ preserveScroll: true });
            await pending;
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
        this.render({ preserveScroll: true });
        this.plugin.refreshTaskView();
        await this.plugin.saveSettings();
        if (this.plugin.settings.accessToken && task.didaId) {
            setTimeout(async () => {
                try { await this.plugin.updateTaskInDidaList(task); } catch (error) { }
            }, 0);
        }
    }
}
