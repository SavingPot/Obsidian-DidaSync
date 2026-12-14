import { setTooltip } from "obsidian";
import { attachBackdropDismiss, setIconElement } from "../utils";

export type TaskMenuItemOptions = {
    icon?: string;
    label: string;
    checked?: boolean;
    disabled?: boolean;
    danger?: boolean;
    /** 二级菜单标识；带此字段的项在悬停/点击时打开二级菜单。 */
    submenu?: string;
    onClick?: () => void | Promise<void>;
};

export type ProjectMenuEntry = {
    id: string;
    name: string;
};

export type ProjectMenuItemsOptions = {
    projects: ProjectMenuEntry[];
    currentProjectId: string;
    emptyLabel: string;
    getLabel: (project: ProjectMenuEntry) => string;
    getIcon: (project: ProjectMenuEntry) => string;
    onSelect: (project: ProjectMenuEntry) => void | Promise<void>;
};

/**
 * 任务浮层菜单的公共骨架（右键菜单 / 创建任务输入框菜单共用）。
 *
 * 统一负责：浮层根节点、菜单项 DOM、二级菜单定位、外部点击 / 滚动 / 缩放关闭、
 * 键盘导航（上下移动、右键展开二级、左键收起、Esc 关闭）。
 * 子类只需往根节点里塞内容，并实现二级菜单内容 `buildSubmenu`。
 */
export abstract class TaskMenuBase {
    protected rootEl: HTMLElement | null = null;
    protected submenuEl: HTMLElement | null = null;
    /** 触发菜单的按钮：在它上面按下指针不自动关闭，交给按钮自己的 click 做开关。 */
    private anchorEl: HTMLElement | null = null;
    private pointerHandler: ((event: PointerEvent) => void) | null = null;
    private keyHandler: ((event: KeyboardEvent) => void) | null = null;
    private scrollHandler: ((event: Event) => void) | null = null;
    private resizeHandler: (() => void) | null = null;
    private backdropEl: HTMLElement | null = null;

    /** 菜单关闭后回调（子类覆盖）。 */
    protected onMenuClosed(): void {}

    /** 子类可覆盖：是否忽略本次滚动事件（列表程序化重建触发的 scroll 不应关菜单）。 */
    protected shouldIgnoreScrollEvent(): boolean {
        return false;
    }

    /** 创建根节点（会先清理上一次的残留，不触发关闭回调）。 */
    protected createRoot(cls: string, anchorEl: HTMLElement | null = null): HTMLElement {
        this.teardown();
        const root = document.body.createDiv(cls);
        root.setAttribute("role", "menu");
        root.tabIndex = -1;
        this.rootEl = root;
        this.anchorEl = anchorEl;
        return root;
    }

    /** 绑定外部事件并把焦点交给菜单（之后才响应键盘）。 */
    protected activateRoot(root: HTMLElement): void {
        this.bindGlobalEvents(root);
        root.focus({ preventScroll: true });
    }

    close(): void {
        this.teardown();
        this.onMenuClosed();
    }

    private teardown(): void {
        this.closeSubmenu();
        this.unbindGlobalEvents();
        this.releaseMobileBackdrop();
        this.rootEl?.remove();
        this.rootEl = null;
        this.anchorEl = null;
    }

    // ---------------------------------------------------------------- mobile backdrop

    /**
     * 手机端浮层：加黑色遮罩，点按遮罩关闭菜单（点按行为见通用接口 `attachBackdropDismiss`，
     * 与日期/时间选择遮罩共用；touchstart preventDefault 吞掉合成 click，防止点击穿透）。
     * 系统侧滑返回由 Obsidian 移动端自己接管，插件无法拦截，这里不做处理；
     * 也不要改用 pushState + popstate：每次主动关闭再 history.back() 会触发应用级返回。
     */
    protected enableMobileBackdrop(): void {
        if (this.backdropEl || typeof document === "undefined") return;
        const backdrop = document.body.createDiv("dida-task-menu-backdrop");
        this.backdropEl = backdrop;
        attachBackdropDismiss(backdrop, () => this.close());
    }

    private releaseMobileBackdrop(): void {
        this.backdropEl?.remove();
        this.backdropEl = null;
    }

    // ---------------------------------------------------------------- content

    addMenuItem(parent: HTMLElement, options: TaskMenuItemOptions): HTMLElement {
        const item = parent.createDiv("dida-task-context-menu-item");
        item.setAttribute("role", "menuitem");
        item.tabIndex = -1;
        if (options.danger) item.addClass("is-danger");
        if (options.disabled) item.addClass("is-disabled");

        if (options.icon) {
            const iconEl = item.createSpan({ cls: "dida-task-context-menu-icon" });
            setIconElement(iconEl, options.icon as any);
        }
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
        const kind = options.submenu;
        if (kind) {
            // 悬停开门只限鼠标：触摸点按会先触发 pointerenter 再触发 click，
            // 若悬停这里也开门，同一次点按的 click 就再也折不上（表现为只能开不能关）。
            item.addEventListener("pointerenter", (event) => {
                if (event.pointerType === "mouse") this.openSubmenu(item, kind);
            });
            item.onclick = (event) => {
                event.preventDefault();
                event.stopPropagation();
                const viaMouse = (event as PointerEvent).pointerType === "mouse";
                if (!viaMouse && this.submenuEl?.dataset.kind === kind) {
                    this.closeSubmenu();
                    return;
                }
                this.openSubmenu(item, kind);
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

    addIconButton(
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

    addLabel(parent: HTMLElement, text: string): HTMLElement {
        return parent.createDiv({ cls: "dida-task-context-menu-label", text });
    }

    addSeparator(parent: HTMLElement): void {
        const separator = parent.createDiv("dida-task-context-menu-separator");
        separator.addEventListener("pointerenter", () => this.closeSubmenu());
    }

    // ---------------------------------------------------------------- submenu

    closeSubmenu(): void {
        this.submenuEl?.remove();
        this.submenuEl = null;
    }

    /** 二级菜单内容由子类按 kind 生成。 */
    protected abstract buildSubmenu(kind: string, submenu: HTMLElement): void;

    protected openSubmenu(anchor: HTMLElement, kind: string): void {
        if (this.submenuEl?.dataset.kind === kind) return;
        this.closeSubmenu();
        const submenu = document.body.createDiv("dida-task-context-submenu");
        submenu.setAttribute("role", "menu");
        submenu.dataset.kind = kind;
        this.submenuEl = submenu;

        this.buildSubmenu(kind, submenu);

        const rect = anchor.getBoundingClientRect();
        if (this.rootEl?.classList.contains("is-mobile-sheet")) {
            // 手机端主面板是覆盖输入框的全宽面板：二级菜单同宽叠在触发项下方。
            submenu.addClass("is-mobile-sheet-submenu");
            const rootRect = this.rootEl.getBoundingClientRect();
            const width = Math.min(rootRect.width, window.innerWidth - 16);
            submenu.style.width = `${width}px`;
            submenu.style.left = `${Math.max(8, Math.min(rootRect.left, window.innerWidth - 8 - width))}px`;
            const subHeight = submenu.getBoundingClientRect().height;
            let top = rect.bottom + 4;
            if (top + subHeight > window.innerHeight - 8) top = window.innerHeight - subHeight - 8;
            submenu.style.top = `${Math.max(8, top)}px`;
            return;
        }
        const subRect = submenu.getBoundingClientRect();
        let left = rect.right + 4;
        if (left + subRect.width > window.innerWidth - 8) left = rect.left - subRect.width - 4;
        let top = rect.top - 4;
        if (top + subRect.height > window.innerHeight - 8) top = window.innerHeight - subRect.height - 8;
        submenu.style.left = `${Math.max(8, left)}px`;
        submenu.style.top = `${Math.max(8, top)}px`;
    }

    // ---------------------------------------------------------------- layout

    /** 贴着鼠标位置展开（右键菜单）。 */
    protected placeAtPoint(root: HTMLElement, clientX: number, clientY: number): void {
        const margin = 8;
        const rect = root.getBoundingClientRect();
        let left = clientX;
        let top = clientY;
        if (left + rect.width > window.innerWidth - margin) left = window.innerWidth - rect.width - margin;
        if (top + rect.height > window.innerHeight - margin) top = Math.max(margin, clientY - rect.height);
        root.style.left = `${Math.max(margin, left)}px`;
        root.style.top = `${Math.max(margin, top)}px`;
    }

    /** 贴着触发按钮下方展开，超出视口时翻到上方 / 左对齐收紧。 */
    protected placeBelowAnchor(root: HTMLElement, anchor: HTMLElement): void {
        const margin = 8;
        const anchorRect = anchor.getBoundingClientRect();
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
            if (this.anchorEl?.contains(target)) return;
            if (root.contains(target) || this.submenuEl?.contains(target)) return;
            // 遮罩上的点按交给遮罩自己的通用关闭逻辑（`attachBackdropDismiss`：
            // 先 preventDefault 再关闭，防止菜单被移除后 click 穿透到下层元素）。
            if (this.backdropEl && this.backdropEl.contains(target)) return;
            this.close();
        };
        this.keyHandler = (event) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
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
                const kind = active?.dataset?.submenu;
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
            if (this.shouldIgnoreScrollEvent()) return;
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
}

/**
 * 清单选择项：「移动到」二级菜单与创建任务输入框的分类菜单共用。
 * 每行用清单自己的图标，当前清单显示勾选并禁用（和滴答一致）。
 */
export function addProjectMenuItems(
    menu: TaskMenuBase,
    parent: HTMLElement,
    options: ProjectMenuItemsOptions
): void {
    if (options.projects.length === 0) {
        menu.addMenuItem(parent, { label: options.emptyLabel, disabled: true });
        return;
    }
    options.projects.forEach((project) => {
        const isCurrent = project.id === options.currentProjectId;
        menu.addMenuItem(parent, {
            icon: options.getIcon(project),
            label: options.getLabel(project),
            checked: isCurrent,
            disabled: isCurrent,
            onClick: () => options.onSelect(project)
        });
    });
}
