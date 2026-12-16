import { App, Notice } from "obsidian";
import DidaFocusPlugin from "../main";
import { DidaTask } from "../types";
import { TaskScheduleValue } from "../taskSchedule";
import { MessageKey, MessageParams } from "../i18n";
import { getDidaTaskTreeKey } from "../taskTree";
import { setIconElement, showToggleMenu } from "../utils";
import { DatePickerModal } from "../modals/DatePickerModal";
import { DeleteConfirmModal } from "../modals/DeleteConfirmModal";

export interface TaskSelectionHost {
    plugin: DidaFocusPlugin;
    app: App;
    getContainerEl(): HTMLElement;
    t(key: MessageKey, params?: MessageParams): string;
    renderTaskList(): void | Promise<any>;
    buildTaskKeyMap(): Map<string, DidaTask>;
    resolveTaskOriginalIndex(task: DidaTask): number;
    applyTaskScheduleValue(task: DidaTask, value: TaskScheduleValue | null): string | null;
    updateNativeTaskDueDatesBatch(tasks: DidaTask[]): Promise<void> | void;
    setTaskPriority(index: number, priority: number): Promise<any>;
    closeTaskContextMenu(): void;
}

/** 任务多选与批量操作控制器：选中状态、多选栏、批量完成/日期/优先级/移动/删除。 */
export class TaskSelectionController {
    selectedTaskKeys = new Set<string>();
    taskSelectionMode = false;
    selectionAnchorKey: string | null = null;
    lastRenderedTaskRowKeys: string[] = [];
    suppressSelectionClickUntil = 0;

    constructor(private host: TaskSelectionHost) {}

    private get plugin(): DidaFocusPlugin { return this.host.plugin; }
    private get app(): App { return this.host.app; }
    private get containerEl(): HTMLElement { return this.host.getContainerEl(); }

    private t(key: MessageKey, params?: MessageParams): string {
        return this.host.t(key, params);
    }

    private renderTaskList(): void {
        void this.host.renderTaskList();
    }

    private buildTaskKeyMap(): Map<string, DidaTask> {
        return this.host.buildTaskKeyMap();
    }

    private resolveTaskOriginalIndex(task: DidaTask): number {
        return this.host.resolveTaskOriginalIndex(task);
    }

    private applyTaskScheduleValue(task: DidaTask, value: TaskScheduleValue | null): string | null {
        return this.host.applyTaskScheduleValue(task, value);
    }

    private updateNativeTaskDueDatesBatch(tasks: DidaTask[]): Promise<void> | void {
        return this.host.updateNativeTaskDueDatesBatch(tasks);
    }

    private setTaskPriority(index: number, priority: number): Promise<any> {
        return this.host.setTaskPriority(index, priority);
    }

    private closeTaskContextMenu(): void {
        this.host.closeTaskContextMenu();
    }

    isSelected(taskKey: string): boolean {
        return this.selectedTaskKeys.has(taskKey);
    }

    hasSelectionState(): boolean {
        return this.selectedTaskKeys.size > 0 || this.taskSelectionMode;
    }

    beginRenderRows(): void {
        this.lastRenderedTaskRowKeys = [];
    }

    recordRenderedRowKey(taskKey: string): void {
        this.lastRenderedTaskRowKeys.push(taskKey);
    }

    beginLongPressSelection(task: DidaTask): void {
        this.suppressSelectionClickUntil = Date.now() + 400;
        this.enterTaskSelectionFromRow(task);
    }

    selectFromContextMenu(task: DidaTask): void {
        if (!this.isTaskSelectionActive()) return;
        const clickedKey = getDidaTaskTreeKey(task);
        if (clickedKey && !this.selectedTaskKeys.has(clickedKey)) {
            this.selectedTaskKeys.add(clickedKey);
            this.selectionAnchorKey = clickedKey;
            this.taskSelectionMode = true;
            this.syncTaskSelectionUI();
        }
    }

    private enterTaskSelectionFromRow(task: DidaTask) {
        const taskKey = getDidaTaskTreeKey(task);
        if (!taskKey) return;
        this.taskSelectionMode = true;
        this.selectedTaskKeys.add(taskKey);
        this.selectionAnchorKey = taskKey;
        this.syncTaskSelectionUI();
    }

    handleTaskRowSelectionClick(event: MouseEvent, task: DidaTask) {
        const taskKey = getDidaTaskTreeKey(task);
        if (!taskKey) return;
        const modifier = event.ctrlKey || event.metaKey || event.shiftKey;
        if (!this.taskSelectionMode && !modifier) return;
        event.preventDefault();
        event.stopPropagation();
        if (Date.now() < this.suppressSelectionClickUntil) return;
        if (event.shiftKey && this.selectionAnchorKey && this.selectionAnchorKey !== taskKey) {
            const from = this.lastRenderedTaskRowKeys.indexOf(this.selectionAnchorKey);
            const to = this.lastRenderedTaskRowKeys.indexOf(taskKey);
            if (from !== -1 && to !== -1) {
                const start = Math.min(from, to);
                const end = Math.max(from, to);
                for (let i = start; i <= end; i++) this.selectedTaskKeys.add(this.lastRenderedTaskRowKeys[i]);
                this.syncTaskSelectionUI();
                return;
            }
        }
        if (this.selectedTaskKeys.has(taskKey)) {
            this.selectedTaskKeys.delete(taskKey);
        } else {
            this.selectedTaskKeys.add(taskKey);
            this.selectionAnchorKey = taskKey;
        }
        if (!this.selectedTaskKeys.size) {
            this.taskSelectionMode = false;
            this.selectionAnchorKey = null;
        }
        this.syncTaskSelectionUI();
    }

    /** 多选是否处于活动状态（右键菜单据此切换为批量菜单）。 */
    isTaskSelectionActive(): boolean {
        return this.taskSelectionMode || this.selectedTaskKeys.size > 0;
    }

    getSelectedTasksInRowOrder(): DidaTask[] {
        if (!this.selectedTaskKeys.size || !this.lastRenderedTaskRowKeys.length) return [];
        const taskByKey = this.buildTaskKeyMap();
        const tasks: DidaTask[] = [];
        const seen = new Set<string>();
        for (const key of this.lastRenderedTaskRowKeys) {
            if (!this.selectedTaskKeys.has(key) || seen.has(key)) continue;
            const task = taskByKey.get(key);
            if (!task) continue;
            seen.add(key);
            tasks.push(task);
        }
        return tasks;
    }

    exitTaskSelection() {
        this.selectedTaskKeys.clear();
        this.taskSelectionMode = false;
        this.selectionAnchorKey = null;
        this.syncTaskSelectionUI();
    }

    pruneTaskSelection() {
        const available = new Set(this.lastRenderedTaskRowKeys);
        for (const key of Array.from(this.selectedTaskKeys)) {
            if (!available.has(key)) this.selectedTaskKeys.delete(key);
        }
        if (!this.selectedTaskKeys.size) {
            this.taskSelectionMode = false;
            this.selectionAnchorKey = null;
        }
        this.syncTaskSelectionUI();
    }

    private syncTaskSelectionUI() {
        this.containerEl.querySelectorAll<HTMLElement>(".dida-task-item[data-task-key]").forEach((row) => {
            const key = row.getAttribute("data-task-key") || "";
            row.classList.toggle("is-task-selected", !!key && this.selectedTaskKeys.has(key));
            row.classList.toggle("is-task-selectable", this.taskSelectionMode);
        });
        this.renderTaskSelectionBar();
    }

    private renderTaskSelectionBar() {
        const host = this.containerEl.children[1] as HTMLElement | null;
        if (!host) return;
        const visible = this.taskSelectionMode || this.selectedTaskKeys.size > 0;
        let header = host.querySelector<HTMLElement>(":scope > .dida-task-selection-header");
        let bar = host.querySelector<HTMLElement>(":scope > .dida-task-selection-bar");
        host.classList.toggle("is-task-selecting", visible);
        if (!visible) {
            header?.remove();
            bar?.remove();
            return;
        }

        // 顶部：返回箭头 + 「选中 N 项」，多选期间顶替常规视图标题栏（仿滴答原版）。
        if (!header) {
            header = host.createDiv("dida-task-selection-header");
            host.prepend(header);
        }
        header.empty();
        const backBtn = header.createEl("button", { cls: "dida-task-selection-back" });
        setIconElement(backBtn, "arrow-left");
        backBtn.setAttribute("aria-label", this.t("taskView.selectionExit"));
        backBtn.onclick = (event) => {
            event.stopPropagation();
            event.preventDefault();
            this.exitTaskSelection();
        };
        const countLabel = header.createDiv("dida-task-selection-count");
        countLabel.setText(this.t("taskView.selectionCount", { count: this.selectedTaskKeys.size }));

        // 底部：左侧「全选」，右侧日期 / 移动 / 删除 / 更多（更多里放完成与优先级）。
        if (!bar) {
            bar = host.createDiv("dida-task-selection-bar");
        }
        bar.empty();
        const selectAllBtn = bar.createEl("button", { cls: "dida-task-selection-text" });
        selectAllBtn.setText(this.t("taskView.selectionSelectAll"));
        selectAllBtn.onclick = (event) => {
            event.stopPropagation();
            event.preventDefault();
            this.selectAllRenderedTasks();
        };
        const cancelBtn = bar.createEl("button", { cls: "dida-task-selection-cancel" });
        cancelBtn.setText(this.t("common.cancel"));
        cancelBtn.onclick = (event) => {
            event.stopPropagation();
            event.preventDefault();
            this.exitTaskSelection();
        };
        const addIconAction = (icon: string, label: string, onClick: (event: MouseEvent) => void, extraClass?: string) => {
            const btn = (bar as HTMLElement).createEl("button", { cls: "dida-task-selection-icon" });
            if (extraClass) btn.addClass(extraClass);
            setIconElement(btn, icon);
            btn.setAttribute("aria-label", label);
            btn.onclick = (event) => {
                event.stopPropagation();
                event.preventDefault();
                onClick(event);
            };
        };
        addIconAction("calendar", this.t("taskView.selectionSetDate"), (event) => this.setSelectedTasksSchedule(event.currentTarget as HTMLElement));
        addIconAction("arrow-right", this.t("taskView.selectionMove"), (event) => this.moveSelectedTasks(event));
        addIconAction("trash-2", this.t("taskView.selectionDelete"), (event) => this.deleteSelectedTasks(event.currentTarget ? (event.currentTarget as HTMLElement).getBoundingClientRect() : null), "is-danger");
        addIconAction("more-vertical", this.t("taskView.moreActions"), (event) => this.openSelectionMoreMenu(event));
    }

    private openSelectionMoreMenu(event: MouseEvent) {
        const tasks = this.getSelectedTasksInRowOrder();
        if (!tasks.length) return;
        const allCompleted = tasks.every((task) => task.status === 2);
        const commonPriority = tasks.every((task) => (task.priority || 0) === (tasks[0].priority || 0))
            ? (tasks[0].priority || 0)
            : null;
        showToggleMenu(event.currentTarget as HTMLElement, (menu) => {
            menu.addItem((item) => item
                .setTitle(allCompleted ? this.t("taskView.selectionUncomplete") : this.t("taskView.selectionComplete"))
                .setIcon(allCompleted ? "circle" : "check-circle")
                .onClick(() => { void this.toggleSelectedTasksCompletion(); }));
            menu.addSeparator();
            menu.addItem((item) => item.setTitle(this.t("taskView.priorityLabel")).setIsLabel(true));
            const priorityOptions: Array<{ label: string; value: number }> = [
                { label: this.t("taskView.priorityHigh"), value: 5 },
                { label: this.t("taskView.priorityMedium"), value: 3 },
                { label: this.t("taskView.priorityLow"), value: 1 },
                { label: this.t("taskView.priorityNone"), value: 0 }
            ];
            for (const option of priorityOptions) {
                menu.addItem((item) => item
                    .setTitle(option.label)
                    .setIcon("flag")
                    .setChecked(commonPriority === option.value)
                    .onClick(async () => {
                        await this.applyPriorityToSelectedTasks(option.value);
                    }));
            }
        });
    }

    private selectAllRenderedTasks() {
        for (const key of this.lastRenderedTaskRowKeys) this.selectedTaskKeys.add(key);
        this.taskSelectionMode = true;
        this.syncTaskSelectionUI();
    }

    async toggleSelectedTasksCompletion() {
        const tasks = this.getSelectedTasksInRowOrder();
        if (!tasks.length) return;
        const completeTarget = tasks.some((task) => task.status !== 2);
        this.exitTaskSelection();
        const pendingOps: Promise<any>[] = [];
        for (const task of tasks) {
            const index = this.resolveTaskOriginalIndex(task);
            if (index === -1) continue;
            const current = (this.plugin.settings.tasks || [])[index];
            if (!current) continue;
            // 勾选父任务会级联改子任务状态，已达标的不再反向切换。
            if ((current.status === 2) === completeTarget) continue;
            // toggleTask 在首个 await 前同步写入本地状态并触发刷新，批量并发等待保存即可
            pendingOps.push(this.plugin.toggleTask(index));
        }
        await Promise.all(pendingOps);
    }

    setSelectedTasksSchedule(anchor: HTMLElement) {
        const tasks = this.getSelectedTasksInRowOrder();
        if (!tasks.length) return;
        const anchorTask = tasks.find((task) => !!(task.dueDate || task.startDate)) || tasks[0];
        const anchorIndex = this.resolveTaskOriginalIndex(anchorTask);
        const picker = new DatePickerModal(
            this.app,
            anchorTask.dueDate || anchorTask.startDate || null,
            async (value) => {
                // 确认后立即关窗：退出多选会移除操作条（浮层锚点），继续等待批量更新
                // 会让浮层吊在原地约一秒。
                picker.close();
                await this.applyScheduleToSelectedTasks(() => value);
            },
            anchor,
            this.plugin,
            anchorIndex === -1 ? null : anchorIndex,
            { popupClass: "dida-sidebar-date-popup" }
        );
        picker.open();
    }

    /**
     * 批量更新选中任务的日期：一次保存 + 一次渲染，markdown 行统一一次全库扫描
     *（原来逐任务各扫一遍，约 1 秒）。resolveValue 按任务给出新值（可保留各自的重复规则）。
     */
    async applyScheduleToSelectedTasks(resolveValue: (task: DidaTask) => TaskScheduleValue | null | undefined) {
        const targets = this.getSelectedTasksInRowOrder();
        this.exitTaskSelection();
        const updatedTasks: DidaTask[] = [];
        for (const task of targets) {
            const index = this.resolveTaskOriginalIndex(task);
            if (index === -1) continue;
            const current = this.plugin.settings.tasks[index];
            if (!current) continue;
            const value = resolveValue(current);
            if (value === undefined) continue;
            this.applyTaskScheduleValue(current, value);
            updatedTasks.push(current);
        }
        if (!updatedTasks.length) return;
        // 先刷新界面，保存/原生任务同步/远端同步在后台继续
        this.renderTaskList();
        await this.plugin.saveSettings();
        await this.updateNativeTaskDueDatesBatch(updatedTasks);
        if (this.plugin.settings.accessToken) {
            for (const task of updatedTasks) {
                if (!task.didaId) continue;
                setTimeout(async () => {
                    try { await this.plugin.updateTaskInDidaList(task); } catch (e) { }
                }, 0);
            }
        }
    }

    async applyPriorityToSelectedTasks(priority: number) {
        const targets = this.getSelectedTasksInRowOrder();
        this.exitTaskSelection();
        const pendingOps: Promise<any>[] = [];
        for (const task of targets) {
            const index = this.resolveTaskOriginalIndex(task);
            if (index === -1) continue;
            // setTaskPriority 在首个 await 前同步改字段并刷新界面，并发等待本地保存即可
            pendingOps.push(this.setTaskPriority(index, priority));
        }
        await Promise.all(pendingOps);
    }

    async moveSelectedTasksToProject(project: { id: string; name: string }) {
        const targets = this.getSelectedTasksInRowOrder();
        this.exitTaskSelection();
        const pendingOps: Promise<any>[] = [];
        for (const task of targets) {
            // moveTaskToProject 在首个 await 前同步改归属并刷新界面，并发等待保存/远端同步
            pendingOps.push(this.plugin.moveTaskToProject(task, project.id));
        }
        this.renderTaskList();
        const results = await Promise.allSettled(pendingOps);
        for (const result of results) {
            if (result.status === "rejected") {
                const error: any = result.reason;
                new Notice(error?.message || this.t("taskView.moveFailed"));
            }
        }
    }

    private moveSelectedTasks(event: MouseEvent) {
        const tasks = this.getSelectedTasksInRowOrder();
        if (!tasks.length) return;
        showToggleMenu(event.currentTarget as HTMLElement, (menu) => {
            for (const project of this.plugin.getAvailableProjectConfigs()) {
                menu.addItem((item) => item.setTitle(this.plugin.getProjectDisplayName(project.name)).onClick(async () => {
                    await this.moveSelectedTasksToProject(project);
                }));
            }
        });
    }

    deleteSelectedTasks(anchorRect?: DOMRect | null): DeleteConfirmModal | null {
        const tasks = this.getSelectedTasksInRowOrder();
        if (!tasks.length) return null;
        const modal = new DeleteConfirmModal(this.containerEl, {
            message: this.t("taskView.selectionDeleteConfirm", { count: tasks.length }),
            cancelLabel: this.t("common.cancel"),
            confirmLabel: this.t("common.delete"),
            anchorRect,
            onConfirm: async () => {
                this.closeTaskContextMenu();
                const targets = this.getSelectedTasksInRowOrder();
                this.exitTaskSelection();
                const pendingOps: Promise<any>[] = [];
                for (const task of targets) {
                    const index = this.resolveTaskOriginalIndex(task);
                    if (index === -1) continue;
                    // deleteTask 在首个 await 前同步移除任务并刷新列表
                    pendingOps.push(this.plugin.deleteTask(index));
                }
                await Promise.all(pendingOps);
            }
        });
        modal.open();
        return modal;
    }

}
