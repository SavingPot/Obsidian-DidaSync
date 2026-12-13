import { Notice, setTooltip } from "obsidian";
import type { DidaTask } from "../types";
import { INBOX_PROJECT_NAME } from "../types";
import type { MessageKey, MessageParams } from "../i18n";
import { setIconElement } from "../utils";
import { DIDA_TASK_STATUS_ABANDONED } from "../taskStatus";
import { DatePickerModal } from "../modals/DatePickerModal";
import { TaskParentPickerModal } from "../modals/TaskParentPickerModal";
import { TagEditorModal } from "../modals/TagEditorModal";
import type { TaskView } from "./TaskView";

type MenuItemOptions = {
    icon: string;
    label: string;
    onClick?: () => void | Promise<void>;
    danger?: boolean;
    disabled?: boolean;
    checked?: boolean;
    submenu?: "move" | "focus";
};

type QuickDateKind = "today" | "tomorrow" | "nextWeek" | "clear";

/**
 * 任务列表右键浮层菜单。
 *
 * 主菜单必须是自定义 DOM（而不是 Obsidian 的 Menu），因为顶部需要日期图标行
 * 和彩色优先级旗标行。浮层挂在 document.body 上，避免被列表的 overflow 裁剪。
 */
export class TaskContextMenu {
    private rootEl: HTMLElement | null = null;
    private submenuEl: HTMLElement | null = null;
    private pointerHandler: ((event: PointerEvent) => void) | null = null;
    private keyHandler: ((event: KeyboardEvent) => void) | null = null;
    private scrollHandler: ((event: Event) => void) | null = null;
    private resizeHandler: (() => void) | null = null;

    constructor(
        private view: TaskView,
        private task: DidaTask,
        private taskItem: HTMLElement
    ) {}

    private t(key: MessageKey, params?: MessageParams): string {
        return this.view.plugin.t(key, params);
    }

    openAt(event: MouseEvent): void {
        this.close();
        const root = document.body.createDiv("dida-task-context-menu");
        root.setAttribute("role", "menu");
        root.tabIndex = -1;
        this.rootEl = root;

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
            icon: this.task.pinned ? "pin-off" : "pin",
            label: this.task.pinned ? this.t("taskContextMenu.unpin") : this.t("taskContextMenu.pin"),
            checked: !!this.task.pinned,
            onClick: () => this.togglePin()
        });
        this.addMenuItem(root, {
            icon: "circle-slash",
            label: this.t("taskContextMenu.abandon"),
            onClick: () => this.abandon()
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
            icon: "trash-2",
            label: this.t("taskContextMenu.delete"),
            danger: true,
            onClick: () => this.deleteTask()
        });

        this.positionAtCursor(root, event);
        this.bindGlobalEvents(root);
        root.focus({ preventScroll: true });
    }

    close(): void {
        this.closeSubmenu();
        this.unbindGlobalEvents();
        this.rootEl?.remove();
        this.rootEl = null;
    }

    // ---------------------------------------------------------------- sections

    private renderDateSection(root: HTMLElement): void {
        root.createDiv({ cls: "dida-task-context-menu-label", text: this.t("taskContextMenu.date") });
        const row = root.createDiv("dida-task-context-quick-row");
        row.addEventListener("pointerenter", () => this.closeSubmenu());

        const due = this.task.startDate || this.task.dueDate;
        const dueKey = due ? this.localDateKey(new Date(due)) : "";
        const today = this.startOfDay(new Date());
        const tomorrow = this.addDays(today, 1);
        const nextMonday = this.nextMonday(today);

        this.addIconButton(row, "sun", this.t("taskContextMenu.today"), dueKey === this.localDateKey(today), () => this.applyQuickDate("today"));
        this.addIconButton(row, "sunrise", this.t("taskContextMenu.tomorrow"), dueKey === this.localDateKey(tomorrow), () => this.applyQuickDate("tomorrow"));
        this.addIconButton(row, "calendar-plus", this.t("taskContextMenu.nextWeek"), dueKey === this.localDateKey(nextMonday), () => this.applyQuickDate("nextWeek"));
        this.addIconButton(row, "calendar-days", this.t("taskContextMenu.customDate"), false, () => this.openCustomDate());
        this.addIconButton(row, "calendar-x-2", this.t("taskContextMenu.clearDate"), false, () => this.applyQuickDate("clear"));
    }

    private renderPrioritySection(root: HTMLElement): void {
        root.createDiv({ cls: "dida-task-context-menu-label", text: this.t("taskContextMenu.priority") });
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

    private addIconButton(
        parent: HTMLElement,
        icon: string,
        label: string,
        active: boolean,
        onClick: () => void
    ): HTMLButtonElement {
        const btn = parent.createEl("button", { cls: "dida-task-context-icon-btn" });
        btn.type = "button";
        btn.setAttribute("aria-label", label);
        // 用 Obsidian 自己的 tooltip（aria-label + 主题样式），不要用浏览器原生 title。
        setTooltip(btn, label);
        if (active) btn.addClass("is-active");
        setIconElement(btn, icon as any);
        btn.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            onClick();
        };
        return btn;
    }

    private addMenuItem(parent: HTMLElement, options: MenuItemOptions): HTMLElement {
        const item = parent.createDiv("dida-task-context-menu-item");
        item.setAttribute("role", "menuitem");
        item.tabIndex = -1;
        if (options.danger) item.addClass("is-danger");
        if (options.disabled) item.addClass("is-disabled");

        const iconEl = item.createSpan({ cls: "dida-task-context-menu-icon" });
        setIconElement(iconEl, options.icon as any);
        item.createSpan({ cls: "dida-task-context-menu-text", text: options.label });

        if (options.checked) {
            const check = item.createSpan({ cls: "dida-task-context-menu-check" });
            setIconElement(check, "check");
        }
        if (options.submenu) {
            item.dataset.submenu = options.submenu;
            const chevron = item.createSpan({ cls: "dida-task-context-menu-chevron" });
            setIconElement(chevron, "chevron-right");
        }

        if (options.disabled) return item;

        const inSubmenu = parent === this.submenuEl;
        if (options.submenu) {
            item.addEventListener("pointerenter", () => this.openSubmenu(item, options.submenu!));
            item.onclick = (event) => {
                event.preventDefault();
                event.stopPropagation();
                this.openSubmenu(item, options.submenu!);
            };
        } else {
            item.addEventListener("pointerenter", () => {
                if (!inSubmenu) this.closeSubmenu();
            });
            item.onclick = async (event) => {
                event.preventDefault();
                event.stopPropagation();
                await options.onClick?.();
            };
        }
        return item;
    }

    private addSeparator(parent: HTMLElement): void {
        const separator = parent.createDiv("dida-task-context-menu-separator");
        separator.addEventListener("pointerenter", () => this.closeSubmenu());
    }

    // ---------------------------------------------------------------- submenu

    private closeSubmenu(): void {
        this.submenuEl?.remove();
        this.submenuEl = null;
    }

    private openSubmenu(anchor: HTMLElement, kind: "move" | "focus"): void {
        if (this.submenuEl?.dataset.kind === kind) return;
        this.closeSubmenu();
        const submenu = document.body.createDiv("dida-task-context-submenu");
        submenu.setAttribute("role", "menu");
        submenu.dataset.kind = kind;
        this.submenuEl = submenu;

        if (kind === "move") this.buildMoveSubmenu(submenu);
        else this.buildFocusSubmenu(submenu);

        const rect = anchor.getBoundingClientRect();
        const subRect = submenu.getBoundingClientRect();
        let left = rect.right + 4;
        if (left + subRect.width > window.innerWidth - 8) left = rect.left - subRect.width - 4;
        let top = rect.top - 4;
        if (top + subRect.height > window.innerHeight - 8) top = window.innerHeight - subRect.height - 8;
        submenu.style.left = `${Math.max(8, left)}px`;
        submenu.style.top = `${Math.max(8, top)}px`;
    }

    private buildMoveSubmenu(submenu: HTMLElement): void {
        const currentId = this.task.projectId || "inbox";
        const projects = this.view.plugin.getAvailableProjectConfigs();
        if (projects.length === 0) {
            this.addMenuItem(submenu, {
                icon: "folder",
                label: this.t("taskContextMenu.parentPickerEmpty"),
                disabled: true
            });
            return;
        }
        projects.forEach((project) => {
            const isCurrent = project.id === currentId;
            this.addMenuItem(submenu, {
                icon: isCurrent ? "check" : "folder",
                label: this.view.plugin.getProjectDisplayName(project.name),
                checked: isCurrent,
                disabled: isCurrent,
                onClick: async () => {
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
        });
    }

    private buildFocusSubmenu(submenu: HTMLElement): void {
        const presets = this.view.getPomodoroSettings().focusPresetMinutes || [25];
        presets.forEach((minutes) => {
            this.addMenuItem(submenu, {
                icon: "timer",
                label: this.t("taskContextMenu.focusMinutes", { minutes }),
                onClick: async () => {
                    this.close();
                    try {
                        await this.view.updatePomodoroSettings({ focusMinutes: minutes });
                        this.view.resetPomodoroPhase("focus");
                        await this.view.openPomodoroPanelAndRevealLeaf();
                        await this.view.startPomodoro();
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

    private async applyQuickDate(kind: QuickDateKind): Promise<void> {
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        this.close();

        if (kind === "clear") {
            await this.view.updateTaskSchedule(index, null, false, undefined, null);
            return;
        }

        const date = this.startOfDay(new Date());
        if (kind === "tomorrow") date.setDate(date.getDate() + 1);
        if (kind === "nextWeek") {
            const target = this.nextMonday(date);
            date.setTime(target.getTime());
        }
        await this.view.updateTaskSchedule(index, date, true, undefined, this.task.repeatFlag || null);
    }

    private openCustomDate(): void {
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        this.close();
        // 用仍在 DOM 里的任务行做锚点；菜单按钮即将被移除。
        new DatePickerModal(
            this.view.app,
            this.task.startDate || this.task.dueDate || null,
            async (date, isAllDay, endDate, repeatFlag) => {
                const liveIndex = this.view.resolveTaskOriginalIndex(this.task);
                if (liveIndex === -1) return;
                await this.view.updateTaskSchedule(liveIndex, date, isAllDay, endDate, repeatFlag);
            },
            this.taskItem,
            this.view.plugin,
            index,
            { popupClass: "dida-sidebar-date-popup" }
        ).open();
    }

    private async applyPriority(priority: number): Promise<void> {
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
        void this.view.showAddTaskModal(projectName, projectId, this.taskItem, new Date(), {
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
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        const liveTask = this.view.plugin.settings.tasks[index];
        if (!liveTask) return;
        this.close();
        new TaskParentPickerModal(this.view.app, this.view.plugin, liveTask).open();
    }

    private async togglePin(): Promise<void> {
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        this.close();
        const task = this.view.plugin.settings.tasks[index];
        if (!task) return;
        // 滴答开放 API 没有置顶字段，这里仅影响本地任务列表的排序。
        task.pinned = !task.pinned;
        task.updatedAt = new Date().toISOString();
        await this.view.plugin.saveSettings();
        this.view.renderTaskList();
    }

    private async abandon(): Promise<void> {
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        if (!window.confirm(this.t("taskContextMenu.abandonConfirm"))) return;
        this.close();
        const task = this.view.plugin.settings.tasks[index];
        if (!task) return;

        // 滴答开放 API 用 status = -1 表示放弃；abandoned 只是本地读取缓存。
        task.status = DIDA_TASK_STATUS_ABANDONED;
        task.abandoned = true;
        task.completedTime = null;
        task.updatedAt = new Date().toISOString();
        await this.view.plugin.saveSettings();
        this.view.renderTaskList();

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

    private editTags(): void {
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        this.close();
        const task = this.view.plugin.settings.tasks[index];
        if (!task) return;

        const existing = new Set<string>();
        (this.view.plugin.settings.tasks || []).forEach((item) => {
            (item.tags || []).forEach((tag) => {
                if (tag) existing.add(tag);
            });
        });

        new TagEditorModal(
            this.view.app,
            this.view.plugin,
            task.tags || [],
            Array.from(existing).sort((a, b) => a.localeCompare(b)),
            async (tags) => {
                const liveIndex = this.view.resolveTaskOriginalIndex(this.task);
                if (liveIndex === -1) return;
                const liveTask = this.view.plugin.settings.tasks[liveIndex];
                if (!liveTask) return;
                liveTask.tags = tags;
                liveTask.updatedAt = new Date().toISOString();
                await this.view.plugin.saveSettings();
                this.view.renderTaskList();
                if (liveTask.didaId && this.view.plugin.settings.accessToken) {
                    try {
                        await this.view.plugin.updateTaskInDidaList(liveTask);
                    } catch (error: any) {
                        new Notice(error?.message || this.t("taskContextMenu.failed", { message: String(error) }));
                    }
                }
            }
        ).open();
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
        await this.view.plugin.saveSettings();
        this.view.renderTaskList();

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

    private async deleteTask(): Promise<void> {
        const index = this.resolveIndexOrNotify();
        if (index === -1) return;
        if (!window.confirm(this.t("taskContextMenu.deleteConfirm"))) return;
        this.close();
        await this.view.deleteTask(index);
    }

    // ---------------------------------------------------------------- layout

    private positionAtCursor(root: HTMLElement, event: MouseEvent): void {
        const margin = 8;
        const rect = root.getBoundingClientRect();
        let left = event.clientX;
        let top = event.clientY;
        if (left + rect.width > window.innerWidth - margin) left = window.innerWidth - rect.width - margin;
        if (top + rect.height > window.innerHeight - margin) top = Math.max(margin, event.clientY - rect.height);
        root.style.left = `${Math.max(margin, left)}px`;
        root.style.top = `${Math.max(margin, top)}px`;
    }

    // ---------------------------------------------------------------- events

    private bindGlobalEvents(root: HTMLElement): void {
        this.pointerHandler = (event) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (root.contains(target) || this.submenuEl?.contains(target)) return;
            this.close();
        };
        this.keyHandler = (event) => {
            if (event.key === "Escape") {
                event.preventDefault();
                if (this.submenuEl) this.closeSubmenu();
                else this.close();
                return;
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                this.moveFocus(event.key === "ArrowDown" ? 1 : -1);
                return;
            }
            if (event.key === "ArrowRight") {
                const active = document.activeElement as HTMLElement | null;
                const kind = active?.dataset?.submenu as "move" | "focus" | undefined;
                if (active && kind) {
                    event.preventDefault();
                    this.openSubmenu(active, kind);
                }
                return;
            }
            if (event.key === "ArrowLeft") {
                if (this.submenuEl) {
                    event.preventDefault();
                    this.closeSubmenu();
                }
                return;
            }
            if (event.key === "Enter" || event.key === " ") {
                const active = document.activeElement as HTMLElement | null;
                if (active?.classList.contains("dida-task-context-menu-item")) {
                    event.preventDefault();
                    active.click();
                }
            }
        };
        this.scrollHandler = (event) => {
            const target = event.target as Node | null;
            if (target && (root.contains(target) || this.submenuEl?.contains(target))) return;
            this.close();
        };
        this.resizeHandler = () => this.close();

        document.addEventListener("pointerdown", this.pointerHandler, true);
        document.addEventListener("keydown", this.keyHandler, true);
        window.addEventListener("scroll", this.scrollHandler, true);
        window.addEventListener("resize", this.resizeHandler);
    }

    private unbindGlobalEvents(): void {
        if (this.pointerHandler) document.removeEventListener("pointerdown", this.pointerHandler, true);
        if (this.keyHandler) document.removeEventListener("keydown", this.keyHandler, true);
        if (this.scrollHandler) window.removeEventListener("scroll", this.scrollHandler, true);
        if (this.resizeHandler) window.removeEventListener("resize", this.resizeHandler);
        this.pointerHandler = null;
        this.keyHandler = null;
        this.scrollHandler = null;
        this.resizeHandler = null;
    }

    private moveFocus(delta: number): void {
        const scope = this.submenuEl || this.rootEl;
        const items = Array.from(scope?.querySelectorAll<HTMLElement>(".dida-task-context-menu-item:not(.is-disabled)") || []);
        if (items.length === 0) return;
        const current = items.indexOf(document.activeElement as HTMLElement);
        const next = current === -1
            ? (delta > 0 ? 0 : items.length - 1)
            : (current + delta + items.length) % items.length;
        items[next].focus({ preventScroll: true });
    }

    // ---------------------------------------------------------------- dates

    private startOfDay(date: Date): Date {
        const next = new Date(date);
        next.setHours(0, 0, 0, 0);
        return next;
    }

    private addDays(date: Date, days: number): Date {
        const next = new Date(date);
        next.setDate(next.getDate() + days);
        return next;
    }

    private nextMonday(date: Date): Date {
        const next = new Date(date);
        const day = next.getDay();
        const delta = ((8 - day) % 7) || 7;
        next.setDate(next.getDate() + delta);
        return next;
    }

    private localDateKey(date: Date): string {
        if (Number.isNaN(date.getTime())) return "";
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    }
}
