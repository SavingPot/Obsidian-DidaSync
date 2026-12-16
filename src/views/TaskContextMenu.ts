import { App, Notice, Platform } from "obsidian";
import { nextMonday, startOfDay } from "../dateUtils";
import type { DidaTask } from "../types";
import { INBOX_PROJECT_NAME } from "../types";
import type { MessageKey, MessageParams } from "../i18n";
import { DIDA_TASK_STATUS_ABANDONED } from "../taskStatus";
import { DatePickerModal } from "../modals/DatePickerModal";
import { hasExplicitSchedule } from "../modals/datePickerSchedule";
import { DeleteConfirmModal } from "../modals/DeleteConfirmModal";
import { TaskParentPickerModal } from "../modals/TaskParentPickerModal";
import { shiftTaskScheduleDates, TaskScheduleValue } from "../taskSchedule";
import { TaskTagMenu, collectExistingTags } from "./TaskTagMenu";
import { TaskMenuBase, addProjectMenuItems } from "./TaskMenuBase";
import type DidaFocusPlugin from "../main";
import type { PomodoroController } from "./PomodoroController";

type QuickDateKind = "today" | "tomorrow" | "dayAfterTomorrow" | "nextWeek" | "clear";

/**
 * 右键菜单的宿主能力：任务列表（TaskView）和笔记内嵌任务块（InlineTaskBlockChild）
 * 都通过这个接口满足菜单需求，菜单本身不直接依赖 TaskView。
 */
export interface TaskContextMenuSelection {
    isTaskSelectionActive(): boolean;
    getSelectedTasksInRowOrder(): DidaTask[];
    applyScheduleToSelectedTasks(resolveValue: (task: DidaTask) => TaskScheduleValue | null | undefined): Promise<void> | void;
    applyPriorityToSelectedTasks(priority: number): Promise<void> | void;
    moveSelectedTasksToProject(project: { id: string; name: string }): Promise<void> | void;
    setSelectedTasksSchedule(anchor: HTMLElement): void;
    deleteSelectedTasks(anchorRect?: DOMRect | null): DeleteConfirmModal | null;
    toggleSelectedTasksCompletion(): Promise<void> | void;
    exitTaskSelection(): void;
}

export interface TaskContextMenuHost {
    app: App;
    plugin: DidaFocusPlugin;
    containerEl: HTMLElement;
    pomodoro: PomodoroController;
    selection: TaskContextMenuSelection;
    renderTaskList(): void;
    resolveTaskOriginalIndex(task: { id?: string; didaId?: string | null; originalIndex?: number }): number;
    findTaskRowElement(task: DidaTask): HTMLElement | null;
    updateTaskSchedule(index: number, value: TaskScheduleValue | null): Promise<void>;
    setTaskPriority(index: number, priority: number): Promise<void>;
    showAddTaskModal(
        projectName?: string,
        projectId?: string,
        target?: HTMLElement | null,
        defaultDate?: Date,
        options?: { heading?: string; onCreated?: (task: DidaTask) => void | Promise<void> }
    ): void;
    duplicateTaskFromMenu(index: number): Promise<void>;
    deleteTask(index: number): Promise<void>;
}

/**
 * 任务列表右键浮层菜单。
 *
 * 需要自定义 DOM（而不是 Obsidian 的 Menu），因为顶部有日期图标行和彩色优先级旗标行。
 * 骨架（浮层定位 / 二级菜单 / 关闭与键盘）来自 `TaskMenuBase`，与创建任务输入框菜单共用。
 */
export class TaskContextMenu extends TaskMenuBase {
    constructor(
        private view: TaskContextMenuHost,
        private task: DidaTask,
        private taskItem: HTMLElement,
        private onClosed?: () => void
    ) {
        super();
    }

    private t(key: MessageKey, params?: MessageParams): string {
        return this.view.plugin.t(key, params);
    }

    private closedNotified = false;
    private pendingConfirm: DeleteConfirmModal | null = null;
    protected onMenuClosed(): void {
        const pending = this.pendingConfirm;
        this.pendingConfirm = null;
        pending?.close();
        if (this.closedNotified) return;
        this.closedNotified = true;
        this.onClosed?.();
    }

    /** 菜单对应的任务（宿主在重建后据此判断任务是否还在列表里）。 */
    getTask(): DidaTask {
        return this.task;
    }

    /** 行的 DOM 会被同步刷新重建；动作里用锚点前先重新定位到当前行。 */
    private resolveTaskItem(): HTMLElement {
        const live = this.view.findTaskRowElement(this.task);
        if (live) this.taskItem = live;
        return this.taskItem;
    }

    /** 关闭菜单前记录被点击菜单项的视口矩形，供桌面端确认框就近弹出。 */
    private getConfirmAnchor(menuItem?: HTMLElement | null): DOMRect | null {
        if (!menuItem) return null;
        const rect = menuItem.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 ? rect : null;
    }

    openAt(event: MouseEvent): void {
        const root = this.createRoot("dida-task-context-menu");

        if (this.view.selection.isTaskSelectionActive()) {
            this.renderSelectionMenu(root);
        } else {
            this.renderSingleTaskMenu(root);
        }

        // 手机端：作为覆盖输入框（新建任务条）的全宽面板展开，并压一层黑色遮罩；
        // 桌面端仍贴着点击位置。
        if (Platform.isMobile) {
            this.placeOverComposer(root);
            this.enableMobileBackdrop();
        } else {
            this.placeAtPoint(root, event.clientX, event.clientY);
        }
        this.activateRoot(root);
    }

    /** 多选期间：整组操作（日期 / 优先级 / 完成 / 关联主任务 / 放弃 / 移动 / 标签 / 删除），桌面上替代底部操作条。 */
    private renderSelectionMenu(root: HTMLElement): void {
        this.renderDateSection(root);
        this.renderPrioritySection(root);

        const tasks = this.view.selection.getSelectedTasksInRowOrder();
        const allCompleted = tasks.length > 0 && tasks.every((task) => task.status === 2);

        this.addSeparator(root);
        this.addMenuItem(root, {
            icon: allCompleted ? "circle" : "check-circle",
            label: allCompleted ? this.t("taskView.selectionUncomplete") : this.t("taskView.selectionComplete"),
            onClick: () => {
                this.close();
                void this.view.selection.toggleSelectedTasksCompletion();
            }
        });
        this.addMenuItem(root, {
            icon: "link",
            label: this.t("taskContextMenu.linkParent"),
            onClick: () => this.linkParent()
        });
        this.addMenuItem(root, {
            icon: "folder-input",
            label: this.t("taskContextMenu.moveTo"),
            submenu: "move"
        });
        this.addMenuItem(root, {
            icon: "tag",
            label: this.t("taskContextMenu.tags"),
            onClick: () => this.editTags()
        });
        this.addSeparator(root);
        this.addMenuItem(root, {
            icon: "circle-x",
            label: this.t("taskContextMenu.abandon"),
            onClick: (item) => this.abandon(item)
        });
        this.addMenuItem(root, {
            icon: "trash-2",
            label: this.t("taskContextMenu.delete"),
            danger: true,
            onClick: (item) => {
                const anchorRect = this.getConfirmAnchor(item);
                if (Platform.isMobile) this.close();
                const modal = this.view.selection.deleteSelectedTasks(anchorRect);
                if (modal && !Platform.isMobile) this.pendingConfirm = modal;
            }
        });
    }

    private renderSingleTaskMenu(root: HTMLElement): void {
        this.renderDateSection(root);
        this.renderPrioritySection(root);

        this.addSeparator(root);
        this.addMenuItem(root, {
            icon: "list-tree",
            label: this.t("taskContextMenu.addSubtask"),
            onClick: () => this.addSubtask()
        });
        this.addMenuItem(root, {
            icon: "link",
            label: this.t("taskContextMenu.linkParent"),
            onClick: () => this.linkParent()
        });
        this.addMenuItem(root, {
            icon: "folder-input",
            label: this.t("taskContextMenu.moveTo"),
            submenu: "move"
        });
        this.addMenuItem(root, {
            icon: "tag",
            label: this.t("taskContextMenu.tags"),
            onClick: () => this.editTags()
        });

        this.addSeparator(root);
        this.addMenuItem(root, {
            icon: "timer",
            label: this.t("taskContextMenu.startFocus"),
            submenu: "focus"
        });

        this.addSeparator(root);
        this.addMenuItem(root, {
            icon: "copy",
            label: this.t("taskContextMenu.duplicate"),
            onClick: () => this.duplicate()
        });
        this.addMenuItem(root, {
            icon: "file-text",
            label: this.t("taskContextMenu.convertToNote"),
            onClick: () => this.convertToNote()
        });
        this.addMenuItem(root, {
            icon: "circle-x",
            label: this.t("taskContextMenu.abandon"),
            onClick: (item) => this.abandon(item)
        });
        this.addMenuItem(root, {
            icon: "trash-2",
            label: this.t("taskContextMenu.delete"),
            danger: true,
            onClick: (item) => this.deleteTask(item)
        });
    }

    /** 手机端面板：顶部对齐新建任务输入条并覆盖它，宽度铺满内容区。 */
    private placeOverComposer(root: HTMLElement): void {
        const host = this.view.containerEl?.children?.[1] as HTMLElement | null;
        const anchor = host?.querySelector<HTMLElement>(".dida-task-filter-bar")
            || (this.taskItem.closest(".dida-task-list") as HTMLElement | null)
            || this.taskItem;
        this.placeMobileSheet(root, anchor);
    }

    // ---------------------------------------------------------------- sections

    private renderDateSection(root: HTMLElement): void {
        this.addLabel(root, this.t("taskContextMenu.date"));
        const row = root.createDiv("dida-task-context-quick-row");
        row.addEventListener("pointerenter", () => this.closeSubmenu());

        const hasScheduledDate = this.view.selection.isTaskSelectionActive()
            ? this.view.selection.getSelectedTasksInRowOrder().some((task) => hasExplicitSchedule(task))
            : hasExplicitSchedule(this.task);

        this.addIconButton(row, "sun", this.t("taskContextMenu.today"), false, () => this.applyQuickDate("today"));
        this.addIconButton(row, "sunrise", this.t("taskContextMenu.tomorrow"), false, () => this.applyQuickDate("tomorrow"));
        this.addIconButton(row, "fast-forward", this.t("taskContextMenu.dayAfterTomorrow"), false, () => this.applyQuickDate("dayAfterTomorrow"));
        this.addIconButton(row, "calendar-plus", this.t("taskContextMenu.nextWeek"), false, () => this.applyQuickDate("nextWeek"));
        this.addIconButton(row, "calendar-days", this.t("taskContextMenu.customDate"), false, () => this.openCustomDate());
        if (hasScheduledDate) {
            const actionRow = root.createDiv("dida-task-context-quick-row dida-task-context-schedule-actions");
            actionRow.addEventListener("pointerenter", () => this.closeSubmenu());
            const clearBtn = this.addIconButton(actionRow, "calendar-x", this.t("taskContextMenu.clearDate"), false, () => this.applyQuickDate("clear"));
            clearBtn.addClass("is-clear-schedule");
            const postponeBtn = this.addIconButton(actionRow, "square-arrow-right", this.t("taskContextMenu.postponeOneDay"), false, () => this.postponeOneDay());
            postponeBtn.addClass("is-postpone-one-day");
        }
    }

    private renderPrioritySection(root: HTMLElement): void {
        this.addLabel(root, this.t("taskContextMenu.priority"));
        const row = root.createDiv("dida-task-context-quick-row");
        row.addEventListener("pointerenter", () => this.closeSubmenu());

        const current = this.task.priority ?? 0;
        const options: Array<{ value: number; label: string; color: string }> = [
            { value: 5, label: this.t("taskContextMenu.priorityHigh"), color: "is-priority-high" },
            { value: 3, label: this.t("taskContextMenu.priorityMedium"), color: "is-priority-medium" },
            { value: 1, label: this.t("taskContextMenu.priorityLow"), color: "is-priority-low" },
            { value: 0, label: this.t("taskContextMenu.priorityNone"), color: "is-priority-none" }
        ];
        options.forEach((option) => {
            const btn = this.addIconButton(row, "flag", option.label, current === option.value, () => {
                void this.applyPriority(option.value);
            });
            btn.addClass(option.color);
        });
    }

    // ---------------------------------------------------------------- submenu

    protected buildSubmenu(kind: string, submenu: HTMLElement): void {
        if (kind === "move") this.buildMoveSubmenu(submenu);
        else if (kind === "focus") this.buildFocusSubmenu(submenu);
    }

    private buildMoveSubmenu(submenu: HTMLElement): void {
        addProjectMenuItems(this, submenu, {
            projects: this.view.plugin.getAvailableProjectConfigs(),
            currentProjectId: this.task.projectId || "inbox",
            emptyLabel: this.t("taskContextMenu.parentPickerEmpty"),
            getLabel: (project) => this.view.plugin.getProjectDisplayName(project.name),
            getIcon: (project) => this.view.plugin.getProjectIconName(project.id, project.name),
            onSelect: async (project) => {
                if (this.view.selection.isTaskSelectionActive()) {
                    this.close();
                    await this.view.selection.moveSelectedTasksToProject(project);
                    return;
                }
                const index = this.resolveIndexOrNotify();
                if (index === -1) return;
                const liveTask = this.view.plugin.settings.tasks[index];
                if (!liveTask) return;
                this.close();
                try {
                    await this.view.plugin.moveTaskToProject(liveTask, project.id);
                    new Notice(this.t("taskContextMenu.movedTo", { name: this.view.plugin.getProjectDisplayName(project.name) }));
                    this.view.renderTaskList();
                } catch (error: any) {
                    new Notice(error?.message || this.t("taskContextMenu.failed", { message: String(error) }));
                }
            }
        });
    }

    private buildFocusSubmenu(submenu: HTMLElement): void {
        const presets = this.view.pomodoro.getPomodoroSettings().focusPresetMinutes || [25];
        presets.forEach((minutes) => {
            this.addMenuItem(submenu, {
                icon: "timer",
                label: this.t("taskContextMenu.focusMinutes", { minutes }),
                onClick: async () => {
                    this.close();
                    try {
                        await this.view.pomodoro.updatePomodoroSettings({ focusMinutes: minutes });
                        this.view.pomodoro.resetPomodoroPhase("focus");
                        await this.view.pomodoro.openPomodoroWindow();
                        await this.view.pomodoro.startPomodoro();
                    } catch (error: any) {
                        new Notice(error?.message || this.t("taskContextMenu.failed", { message: String(error) }));
                    }
                }
            });
        });
    }

    // ---------------------------------------------------------------- actions

    private resolveIndexOrNotify(): number {
        const index = this.view.resolveTaskOriginalIndex(this.task);
        if (index === -1) {
            new Notice(this.t("taskContextMenu.taskNotFound"));
            this.close();
        }
        return index;
    }

    private resolveQuickDate(kind: Exclude<QuickDateKind, "clear">): Date {
        const date = startOfDay(new Date());
        if (kind === "tomorrow") date.setDate(date.getDate() + 1);
        if (kind === "dayAfterTomorrow") date.setDate(date.getDate() + 2);
        if (kind === "nextWeek") date.setTime(nextMonday(date).getTime());
        return date;
    }

    private async applyQuickDate(kind: QuickDateKind): Promise<void> {
        if (this.view.selection.isTaskSelectionActive()) {
            this.close();
            if (kind === "clear") {
                await this.view.selection.applyScheduleToSelectedTasks(() => null);
                return;
            }
            const date = this.resolveQuickDate(kind);
            await this.view.selection.applyScheduleToSelectedTasks((task) => ({
                startDate: null,
                dueDate: new Date(date),
                isAllDay: true,
                repeatFlag: task.repeatFlag || null
            }));
            return;
        }

        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        this.close();

        if (kind === "clear") {
            await this.view.updateTaskSchedule(index, null);
            return;
        }

        const date = this.resolveQuickDate(kind);
        await this.view.updateTaskSchedule(index, { startDate: null, dueDate: date, isAllDay: true, repeatFlag: this.task.repeatFlag || null });
    }

    /** 右键菜单：只把任务日期往后推一天，保留具体时间点；多选时逐项处理已设置时间的任务。 */
    private async postponeOneDay(): Promise<void> {
        if (this.view.selection.isTaskSelectionActive()) {
            this.close();
            await this.view.selection.applyScheduleToSelectedTasks((task) => shiftTaskScheduleDates(task, 1) || undefined);
            return;
        }
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        const task = this.view.plugin.settings.tasks[index];
        if (!task) return;
        const value = shiftTaskScheduleDates(task, 1);
        if (!value) return;
        this.close();
        await this.view.updateTaskSchedule(index, value);
    }

    private openCustomDate(): void {
        if (this.view.selection.isTaskSelectionActive()) {
            const anchor = this.resolveTaskItem();
            this.close();
            this.view.selection.setSelectedTasksSchedule(anchor);
            return;
        }
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        this.close();
        // 用仍在 DOM 里的任务行做锚点；菜单按钮即将被移除。行可能已被同步刷新重建，需重新定位。
        new DatePickerModal(
            this.view.app,
            this.task.startDate || this.task.dueDate || null,
            async (value) => {
                const liveIndex = this.view.resolveTaskOriginalIndex(this.task);
                if (liveIndex === -1) return;
                await this.view.updateTaskSchedule(liveIndex, value);
            },
            this.resolveTaskItem(),
            this.view.plugin,
            index,
            { popupClass: "dida-sidebar-date-popup" }
        ).open();
    }

    private async applyPriority(priority: number): Promise<void> {
        if (this.view.selection.isTaskSelectionActive()) {
            this.close();
            await this.view.selection.applyPriorityToSelectedTasks(priority);
            return;
        }
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        this.close();
        await this.view.setTaskPriority(index, priority);
    }

    private addSubtask(): void {
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        const parentTask = this.view.plugin.settings.tasks[index];
        if (!parentTask) return;
        this.close();
        const projectId = parentTask.projectId || "inbox";
        const projectName = parentTask.projectName || this.view.plugin.getProjectDisplayName(INBOX_PROJECT_NAME);
        void this.view.showAddTaskModal(projectName, projectId, this.resolveTaskItem(), new Date(), {
            heading: this.t("taskContextMenu.addSubtask"),
            onCreated: async (created: DidaTask) => {
                try {
                    await this.view.plugin.reparentTask(created, parentTask);
                } catch (error: any) {
                    new Notice(error?.message || this.t("taskContextMenu.failed", { message: String(error) }));
                }
            }
        });
    }

    private linkParent(): void {
        if (this.view.selection.isTaskSelectionActive()) {
            const targets = this.view.selection.getSelectedTasksInRowOrder();
            this.close();
            if (!targets.length) return;
            this.view.selection.exitTaskSelection();
            new TaskParentPickerModal(this.view.app, this.view.plugin, targets).open();
            return;
        }
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        const liveTask = this.view.plugin.settings.tasks[index];
        if (!liveTask) return;
        this.close();
        new TaskParentPickerModal(this.view.app, this.view.plugin, liveTask).open();
    }

    private async abandon(menuItem?: HTMLElement): Promise<void> {
        if (this.view.selection.isTaskSelectionActive()) {
            this.abandonSelectedTasks(menuItem);
            return;
        }
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        const anchorRect = this.getConfirmAnchor(menuItem);
        if (Platform.isMobile) this.close();
        const modal = new DeleteConfirmModal(this.view.containerEl, {
            message: this.t("taskContextMenu.abandonConfirm"),
            cancelLabel: this.t("common.cancel"),
            confirmLabel: this.t("taskContextMenu.abandon"),
            anchorRect,
            onConfirm: async () => {
                this.close();
                const liveIndex = this.view.resolveTaskOriginalIndex(this.task);
                if (liveIndex === -1) return;
                const task = this.view.plugin.settings.tasks[liveIndex];
                if (!task) return;

                // 滴答开放 API 用 status = -1 表示放弃；abandoned 只是本地读取缓存。
                task.status = DIDA_TASK_STATUS_ABANDONED;
                task.abandoned = true;
                task.completedTime = null;
                task.updatedAt = new Date().toISOString();
                // 先刷新列表，保存与远端同步在后台继续
                this.view.renderTaskList();
                await this.view.plugin.saveSettings();

                if (task.didaId && this.view.plugin.settings.accessToken) {
                    try {
                        await this.view.plugin.updateTaskInDidaList(task);
                        new Notice(this.t("taskContextMenu.abandoned"));
                    } catch (error: any) {
                        // updateTaskInDidaList 已把操作放进待同步队列，后续同步会重试。
                        new Notice(error?.message || this.t("taskContextMenu.failed", { message: String(error) }));
                    }
                    return;
                }

                if (task.didaId) {
                    await this.view.plugin.syncManager.queueOperation(task, "upsert");
                }
                new Notice(this.t("taskContextMenu.abandonedLocal"));
            }
        });
        modal.open();
        if (!Platform.isMobile) this.pendingConfirm = modal;
    }

    private abandonSelectedTasks(menuItem?: HTMLElement): void {
        const targets = this.view.selection.getSelectedTasksInRowOrder();
        const anchorRect = this.getConfirmAnchor(menuItem);
        if (!targets.length) {
            this.close();
            return;
        }
        if (Platform.isMobile) this.close();
        const modal = new DeleteConfirmModal(this.view.containerEl, {
            message: this.t("taskView.selectionAbandonConfirm", { count: targets.length }),
            cancelLabel: this.t("common.cancel"),
            confirmLabel: this.t("taskContextMenu.abandon"),
            anchorRect,
            onConfirm: async () => {
                this.close();
                this.view.selection.exitTaskSelection();
                const updated: DidaTask[] = [];
                for (const task of targets) {
                    const index = this.view.resolveTaskOriginalIndex(task);
                    if (index === -1) continue;
                    const current = this.view.plugin.settings.tasks[index];
                    if (!current) continue;
                    current.status = DIDA_TASK_STATUS_ABANDONED;
                    current.abandoned = true;
                    current.completedTime = null;
                    current.updatedAt = new Date().toISOString();
                    updated.push(current);
                }
                if (!updated.length) return;
                // 先刷新列表，保存与远端同步在后台继续
                this.view.renderTaskList();
                await this.view.plugin.saveSettings();

                const hasRemote = !!this.view.plugin.settings.accessToken;
                for (const task of updated) {
                    if (!task.didaId) continue;
                    if (hasRemote) {
                        try {
                            await this.view.plugin.updateTaskInDidaList(task);
                        } catch (error: any) {
                            // updateTaskInDidaList 已把操作放进待同步队列，后续同步会重试。
                        }
                    } else {
                        await this.view.plugin.syncManager.queueOperation(task, "upsert");
                    }
                }
                new Notice(this.t(hasRemote ? "taskContextMenu.abandoned" : "taskContextMenu.abandonedLocal"));
            }
        });
        modal.open();
        if (!Platform.isMobile) this.pendingConfirm = modal;
    }

    private editTags(): void {
        if (this.view.selection.isTaskSelectionActive()) {
            this.editSelectedTasksTags();
            return;
        }
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        const task = this.view.plugin.settings.tasks[index];
        if (!task) return;

        const anchorRect = this.rootEl?.getBoundingClientRect();
        this.close();

        let changed = false;
        const applyTags = async (tags: string[]) => {
            const liveIndex = this.view.resolveTaskOriginalIndex(this.task);
            if (liveIndex === -1) return;
            const liveTask = this.view.plugin.settings.tasks[liveIndex];
            if (!liveTask) return;
            liveTask.tags = tags;
            liveTask.updatedAt = new Date().toISOString();
            changed = true;
            // 标签菜单开着时列表也立刻反映新标签，保存与远端同步在后台继续
            this.view.renderTaskList();
            await this.view.plugin.saveSettings();
        };

        new TaskTagMenu({
            plugin: this.view.plugin,
            anchorRect: anchorRect || { left: 0, right: 0, top: 0, bottom: 0 },
            verticalAlign: "top",
            initialTags: task.tags || [],
            existingTags: collectExistingTags(this.view.plugin),
            onChange: (tags) => void applyTags(tags),
            onClose: () => {
                if (!changed) return;
                this.view.renderTaskList();
                const liveIndex = this.view.resolveTaskOriginalIndex(this.task);
                if (liveIndex === -1) return;
                const liveTask = this.view.plugin.settings.tasks[liveIndex];
                if (!liveTask?.didaId || !this.view.plugin.settings.accessToken) return;
                void this.view.plugin.updateTaskInDidaList(liveTask).catch((error: any) => {
                    new Notice(error?.message || this.t("taskContextMenu.failed", { message: String(error) }));
                });
            }
        }).open();
    }

    /**
     * 多选批量改标签：勾选状态为「所有选中任务共有标签」，确认后整组替换。
     */
    private editSelectedTasksTags(): void {
        const targets = this.view.selection.getSelectedTasksInRowOrder();
        const anchorRect = this.rootEl?.getBoundingClientRect();
        this.close();
        if (!targets.length) return;
        this.view.selection.exitTaskSelection();

        let initial = (targets[0].tags || []).slice();
        for (const task of targets.slice(1)) {
            const tagSet = new Set(task.tags || []);
            initial = initial.filter((tag) => tagSet.has(tag));
        }

        let changed = false;
        const applyTags = async (tags: string[]) => {
            changed = true;
            for (const task of targets) {
                const liveIndex = this.view.resolveTaskOriginalIndex(task);
                if (liveIndex === -1) continue;
                const liveTask = this.view.plugin.settings.tasks[liveIndex];
                if (!liveTask) continue;
                liveTask.tags = tags.slice();
                liveTask.updatedAt = new Date().toISOString();
            }
            this.view.renderTaskList();
            await this.view.plugin.saveSettings();
        };

        new TaskTagMenu({
            plugin: this.view.plugin,
            anchorRect: anchorRect || { left: 0, right: 0, top: 0, bottom: 0 },
            verticalAlign: "top",
            initialTags: initial,
            existingTags: collectExistingTags(this.view.plugin),
            onChange: (tags) => void applyTags(tags),
            onClose: () => {
                if (!changed) return;
                this.view.renderTaskList();
                for (const task of targets) {
                    const liveIndex = this.view.resolveTaskOriginalIndex(task);
                    if (liveIndex === -1) continue;
                    const liveTask = this.view.plugin.settings.tasks[liveIndex];
                    if (!liveTask?.didaId || !this.view.plugin.settings.accessToken) continue;
                    void this.view.plugin.updateTaskInDidaList(liveTask).catch((error: any) => {
                        new Notice(error?.message || this.t("taskContextMenu.failed", { message: String(error) }));
                    });
                }
            }
        }).open();
    }

    private async duplicate(): Promise<void> {
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        this.close();
        await this.view.duplicateTaskFromMenu(index);
    }

    private async convertToNote(): Promise<void> {
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        this.close();
        const task = this.view.plugin.settings.tasks[index];
        if (!task) return;

        task.kind = "NOTE";
        task.updatedAt = new Date().toISOString();
        // 先刷新列表，保存与远端同步在后台继续
        this.view.renderTaskList();
        await this.view.plugin.saveSettings();

        if (task.didaId && this.view.plugin.settings.accessToken) {
            try {
                await this.view.plugin.apiClient.updateNote(task.didaId, {
                    title: task.title,
                    content: task.content || task.desc || "",
                    desc: task.content || task.desc || "",
                    projectId: task.projectId || "inbox"
                });
            } catch (error: any) {
                new Notice(error?.message || this.t("taskContextMenu.failed", { message: String(error) }));
            }
        }
    }

    private deleteTask(menuItem?: HTMLElement): void {
        const anchorRect = this.getConfirmAnchor(menuItem);
        if (Platform.isMobile) this.close();
        const modal = new DeleteConfirmModal(this.view.containerEl, {
            message: this.t("taskContextMenu.deleteConfirm"),
            cancelLabel: this.t("common.cancel"),
            confirmLabel: this.t("common.delete"),
            anchorRect,
            onConfirm: async () => {
                this.close();
                const index = this.resolveIndexOrNotify();
                if (index === -1) return;
                await this.view.deleteTask(index);
            }
        });
        modal.open();
        if (!Platform.isMobile) this.pendingConfirm = modal;
    }
}
