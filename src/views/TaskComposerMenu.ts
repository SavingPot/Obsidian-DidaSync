import { setTooltip } from "obsidian";
import type DidaSyncPlugin from "../main";
import type { MessageKey, MessageParams } from "../i18n";
import { setIconElement } from "../utils";
import { TaskTagMenu, collectExistingTags } from "./TaskTagMenu";

export interface TaskComposerMenuProject {
    id: string;
    name: string;
}

export interface TaskComposerMenuOptions {
    plugin: DidaSyncPlugin;
    /** 触发菜单的按钮；在它上面按下指针时不自动关闭，交给按钮自己的 click 做开关。 */
    anchor: HTMLElement;
    projects: TaskComposerMenuProject[];
    getPriority: () => number;
    onPriorityChange: (priority: number) => void;
    getProjectId: () => string;
    onProjectChange: (projectId: string) => void;
    getTags: () => string[];
    onTagsChange: (tags: string[]) => void;
    onClose?: () => void;
}

type MenuItemOptions = {
    icon: string;
    label: string;
    checked?: boolean;
    submenu?: boolean;
};

/**
 * 创建任务输入框（详细模式）右侧箭头的下拉菜单。
 *
 * 结构模仿任务列表右键菜单：优先级旗帜行 + 清单二级菜单 + 标签编辑，
 * 直接复用 `.dida-task-context-menu` 的样式与层级变量。
 */
export class TaskComposerMenu {
    private rootEl: HTMLElement | null = null;
    private submenuEl: HTMLElement | null = null;
    private pointerHandler: ((event: PointerEvent) => void) | null = null;
    private keyHandler: ((event: KeyboardEvent) => void) | null = null;
    private scrollHandler: ((event: Event) => void) | null = null;
    private resizeHandler: (() => void) | null = null;

    constructor(private options: TaskComposerMenuOptions) {}

    private t(key: MessageKey, params?: MessageParams): string {
        return this.options.plugin.t(key, params);
    }

    open(): void {
        const root = document.body.createDiv("dida-task-context-menu dida-task-composer-menu");
        root.setAttribute("role", "menu");
        root.tabIndex = -1;
        this.rootEl = root;

        this.renderPrioritySection(root);
        this.addSeparator(root);
        this.addProjectItem(root);
        this.addTagsItem(root);

        this.position(root);
        this.bindGlobalEvents(root);
        root.focus({ preventScroll: true });
    }

    close(): void {
        this.closeSubmenu();
        this.unbindGlobalEvents();
        this.rootEl?.remove();
        this.rootEl = null;
        this.options.onClose?.();
    }

    // ---------------------------------------------------------------- sections

    private renderPrioritySection(root: HTMLElement): void {
        root.createDiv({ cls: "dida-task-context-menu-label", text: this.t("taskContextMenu.priority") });
        const row = root.createDiv("dida-task-context-quick-row");
        row.addEventListener("pointerenter", () => this.closeSubmenu());

        const current = this.options.getPriority();
        const options: Array<{ value: number; label: string; color: string }> = [
            { value: 5, label: this.t("taskContextMenu.priorityHigh"), color: "is-priority-high" },
            { value: 3, label: this.t("taskContextMenu.priorityMedium"), color: "is-priority-medium" },
            { value: 1, label: this.t("taskContextMenu.priorityLow"), color: "is-priority-low" },
            { value: 0, label: this.t("taskContextMenu.priorityNone"), color: "is-priority-none" }
        ];
        options.forEach((option) => {
            const btn = row.createEl("button", { cls: "dida-task-context-icon-btn" });
            btn.type = "button";
            btn.setAttribute("aria-label", option.label);
            setTooltip(btn, option.label);
            if (current === option.value) btn.addClass("is-active");
            btn.addClass(option.color);
            setIconElement(btn, "flag");
            btn.onclick = (event) => {
                event.preventDefault();
                event.stopPropagation();
                this.options.onPriorityChange(option.value);
                this.close();
            };
        });
    }

    private addProjectItem(root: HTMLElement): void {
        const project = this.getCurrentProject();
        const item = this.createMenuItem(root, {
            icon: "folder",
            label: project
                ? `${this.t("taskView.composerProjectLabel")}: ${this.options.plugin.getProjectDisplayName(project.name)}`
                : this.t("taskView.composerProjectLabel"),
            submenu: true
        });
        item.addEventListener("pointerenter", () => this.openProjectSubmenu(item));
        item.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.openProjectSubmenu(item);
        };
    }

    private addTagsItem(root: HTMLElement): void {
        const tags = this.options.getTags();
        const item = this.createMenuItem(root, {
            icon: "tag",
            label: tags.length
                ? `${this.t("taskContextMenu.tags")}: ${tags.join(", ")}`
                : this.t("taskContextMenu.tags"),
            checked: tags.length > 0
        });
        item.addEventListener("pointerenter", () => this.closeSubmenu());
        item.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.editTags(item);
        };
    }

    // ---------------------------------------------------------------- submenu

    private openProjectSubmenu(anchor: HTMLElement): void {
        if (this.submenuEl?.dataset.kind === "project") return;
        this.closeSubmenu();
        const submenu = document.body.createDiv("dida-task-context-submenu");
        submenu.setAttribute("role", "menu");
        submenu.dataset.kind = "project";
        this.submenuEl = submenu;

        const currentId = this.options.getProjectId();
        if (this.options.projects.length === 0) {
            this.createMenuItem(submenu, {
                icon: "folder",
                label: this.t("taskContextMenu.parentPickerEmpty")
            }).addClass("is-disabled");
        } else {
            this.options.projects.forEach((project) => {
                const isCurrent = project.id === currentId;
                const item = this.createMenuItem(submenu, {
                    icon: isCurrent ? "check" : "folder",
                    label: this.options.plugin.getProjectDisplayName(project.name),
                    checked: isCurrent
                });
                if (isCurrent) item.addClass("is-disabled");
                item.onclick = (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    this.options.onProjectChange(project.id);
                    this.close();
                };
            });
        }

        const rect = anchor.getBoundingClientRect();
        const subRect = submenu.getBoundingClientRect();
        let left = rect.right + 4;
        if (left + subRect.width > window.innerWidth - 8) left = rect.left - subRect.width - 4;
        let top = rect.top - 4;
        if (top + subRect.height > window.innerHeight - 8) top = window.innerHeight - subRect.height - 8;
        submenu.style.left = `${Math.max(8, left)}px`;
        submenu.style.top = `${Math.max(8, top)}px`;
    }

    private closeSubmenu(): void {
        this.submenuEl?.remove();
        this.submenuEl = null;
    }

    // ---------------------------------------------------------------- tags

    private editTags(anchor: HTMLElement): void {
        const initial = this.options.getTags();
        const rect = anchor.getBoundingClientRect();
        this.close();
        new TaskTagMenu({
            plugin: this.options.plugin,
            anchorRect: rect,
            initialTags: initial,
            existingTags: collectExistingTags(this.options.plugin),
            onChange: (tags) => {
                this.options.onTagsChange(tags);
            }
        }).open();
    }

    // ---------------------------------------------------------------- helpers

    private getCurrentProject(): TaskComposerMenuProject | undefined {
        const currentId = this.options.getProjectId();
        return this.options.projects.find((project) => project.id === currentId) || this.options.projects[0];
    }

    private createMenuItem(parent: HTMLElement, options: MenuItemOptions): HTMLElement {
        const item = parent.createDiv("dida-task-context-menu-item");
        item.setAttribute("role", "menuitem");
        item.tabIndex = -1;

        const iconEl = item.createSpan({ cls: "dida-task-context-menu-icon" });
        setIconElement(iconEl, options.icon as any);
        item.createSpan({ cls: "dida-task-context-menu-text", text: options.label });

        if (options.checked) {
            const check = item.createSpan({ cls: "dida-task-context-menu-check" });
            setIconElement(check, "check");
        }
        if (options.submenu) {
            const chevron = item.createSpan({ cls: "dida-task-context-menu-chevron" });
            setIconElement(chevron, "chevron-right");
        }
        return item;
    }

    private addSeparator(parent: HTMLElement): void {
        const separator = parent.createDiv("dida-task-context-menu-separator");
        separator.addEventListener("pointerenter", () => this.closeSubmenu());
    }

    // ---------------------------------------------------------------- layout

    private position(root: HTMLElement): void {
        const margin = 8;
        const anchorRect = this.options.anchor.getBoundingClientRect();
        const rect = root.getBoundingClientRect();
        // 右对齐触发按钮（简略输入框里箭头在最右侧），菜单向左展开，避免超出侧边栏。
        let left = anchorRect.right - rect.width;
        if (left < margin) left = margin;
        if (left + rect.width > window.innerWidth - margin) {
            left = window.innerWidth - rect.width - margin;
        }
        let top = anchorRect.bottom + 4;
        if (top + rect.height > window.innerHeight - margin) {
            top = Math.max(margin, anchorRect.top - rect.height - 4);
        }
        root.style.left = `${Math.max(margin, left)}px`;
        root.style.top = `${Math.max(margin, top)}px`;
    }

    // ---------------------------------------------------------------- events

    private bindGlobalEvents(root: HTMLElement): void {
        this.pointerHandler = (event) => {
            const target = event.target as Node | null;
            if (!target) return;
            // 点触发按钮时交给它的 click 处理开关，否则会“关掉又立刻打开”。
            if (this.options.anchor.contains(target)) return;
            if (root.contains(target) || this.submenuEl?.contains(target)) return;
            this.close();
        };
        this.keyHandler = (event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            if (this.submenuEl) this.closeSubmenu();
            else this.close();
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
}
