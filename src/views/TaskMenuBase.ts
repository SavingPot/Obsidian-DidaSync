import { setTooltip } from "obsidian";
import { attachBackdropDismiss, setIconElement } from "../utils";
import { LAYER_Z, LayerHandle, layerManager } from "../layerManager";

export type TaskMenuItemOptions = {
    icon?: string;
    label: string;
    checked?: boolean;
    disabled?: boolean;
    danger?: boolean;
    /** 二级菜单标识；带此字段的项在悬停/点击时打开二级菜单。 */
    submenu?: string;
    onClick?: (item: HTMLElement, event: MouseEvent) => void | Promise<void>;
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
    /** 触发当前二级菜单的主菜单项：点按它不算「点二级菜单外部」，交给它的 click 做开合切换。 */
    private submenuAnchor: HTMLElement | null = null;
    /** 触发菜单的按钮：在它上面按下指针不自动关闭，交给按钮自己的 click 做开关。 */
    private anchorEl: HTMLElement | null = null;
    private keyHandler: ((event: KeyboardEvent) => void) | null = null;
    private backdropEl: HTMLElement | null = null;
    private rootLayer: LayerHandle | null = null;
    private submenuLayer: LayerHandle | null = null;
    private backdropLayer: LayerHandle | null = null;

    /** 菜单关闭后回调（子类覆盖）。 */
    protected onMenuClosed(): void {}

    /** 子类可覆盖：是否忽略本次滚动事件（列表程序化重建触发的 scroll 不应关菜单）。 */
    protected shouldIgnoreScrollEvent(): boolean {
        return false;
    }

    /** 子类可覆盖：某些点按目标不算「菜单外部」（例如行内菜单的编辑器触发按钮）。 */
    protected ignoreOutsideTarget(_target: Element): boolean {
        return false;
    }

    /** 子类可覆盖：根菜单滚动/缩放时的策略（默认关闭；行内菜单需要跟随重定位）。 */
    protected onRootScroll(): void {
        this.close();
    }

    protected onRootResize(): void {
        this.close();
    }

    /** 创建根节点（会先清理上一次的残留，不触发关闭回调）。 */
    protected createRoot(cls: string, anchorEl: HTMLElement | null = null): HTMLElement {
        this.teardown();
        const root = document.body.createDiv(cls);
        root.setAttribute("role", "menu");
        root.tabIndex = -1;
        this.rootEl = root;
        this.anchorEl = anchorEl;
        // 主菜单层：外部点击 / 滚动 / 缩放关闭；Esc 由管理器派发给栈顶（有二级菜单时栈顶是二级菜单层）。
        this.rootLayer = layerManager.open({
            kind: "menu",
            name: cls,
            zIndex: LAYER_Z.menu,
            elements: () => [this.rootEl, this.backdropEl, this.submenuEl],
            anchors: () => [this.anchorEl],
            ignoreOutsideTarget: (target) => this.ignoreOutsideTarget(target),
            outsidePointer: "dismiss",
            escape: "dismiss",
            escapePreventDefault: true,
            scroll: () => this.onRootScroll(),
            shouldIgnoreScroll: () => this.shouldIgnoreScrollEvent(),
            resize: () => this.onRootResize(),
            onDismiss: () => this.close()
        });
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
        if (this.rootLayer) {
            this.rootLayer.dispose();
            this.rootLayer = null;
        }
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
        // 遮罩单独一层（z 低于菜单主体）；命中归属算是主菜单层的一部分，点遮罩只走遮罩自己的关闭。
        this.backdropLayer = layerManager.open({
            kind: "backdrop",
            name: "menu-backdrop",
            zIndex: LAYER_Z.backdrop,
            elements: () => [this.backdropEl],
            outsidePointer: "ignore",
            escape: "ignore",
            scroll: "ignore",
            resize: "ignore",
            onDismiss: () => this.close()
        });
    }

    private releaseMobileBackdrop(): void {
        if (this.backdropLayer) {
            this.backdropLayer.dispose();
            this.backdropLayer = null;
        }
        this.backdropEl?.remove();
        this.backdropEl = null;
    }

    /** 手机端统一面板定位：按锚点（任务视图输入条 / 编辑器区域等）铺成不超出视口的表单宽度。 */
    protected placeMobileSheet(root: HTMLElement, anchor: HTMLElement | null): void {
        root.addClass("is-mobile-sheet");
        const margin = 8;
        const rect = anchor?.getBoundingClientRect() || null;
        if (rect) {
            const width = Math.min(Math.max(rect.width, 200), window.innerWidth - margin * 2);
            const left = Math.min(Math.max(margin, rect.left), window.innerWidth - margin - width);
            const top = Math.max(margin, rect.top);
            root.style.left = `${left}px`;
            root.style.top = `${top}px`;
            root.style.width = `${width}px`;
            root.style.maxHeight = `${Math.max(200, window.innerHeight - top - margin)}px`;
            return;
        }
        root.style.left = `${margin}px`;
        root.style.top = `${margin}px`;
        root.style.width = `${Math.max(200, window.innerWidth - margin * 2)}px`;
        root.style.maxHeight = `${Math.max(200, window.innerHeight - margin * 2)}px`;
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
                await options.onClick?.(item, event);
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
        if (this.submenuLayer) {
            this.submenuLayer.dispose();
            this.submenuLayer = null;
        }
        this.submenuEl?.remove();
        this.submenuEl = null;
        this.submenuAnchor = null;
    }

    /** 二级菜单内容由子类按 kind 生成；不需要二级菜单的宿主可以空实现/不覆盖。 */
    protected buildSubmenu(_kind: string, _submenu: HTMLElement): void {}

    protected openSubmenu(anchor: HTMLElement, kind: string): void {
        if (this.submenuEl?.dataset.kind === kind) return;
        this.closeSubmenu();
        const submenu = document.body.createDiv("dida-task-context-submenu");
        submenu.setAttribute("role", "menu");
        submenu.dataset.kind = kind;
        this.submenuEl = submenu;
        this.submenuAnchor = anchor;
        // 二级菜单单独一层（z 高于主菜单）：Esc / 外部点按先关它，不连带关主菜单；
        // 点主菜单里的条目时只收起二级菜单（主菜单条目的 click 自己决定是否关闭主菜单）。
        // 触发二级菜单的条目算锚点：触摸时 pointerdown 不能先把它关掉，
        // 否则同一次点按的 click 会看到二级菜单已不存在又把刚展开的二级菜单重新打开
        // （表现为「移动到 / 开始专注」再点一下关不掉）。
        this.submenuLayer = layerManager.open({
            kind: "submenu",
            name: "menu-submenu",
            zIndex: LAYER_Z.submenu,
            elements: () => [this.submenuEl],
            anchors: () => [this.submenuAnchor],
            outsidePointer: "dismiss",
            escape: "dismiss",
            escapePreventDefault: true,
            resize: "dismiss",
            onDismiss: () => this.closeSubmenu()
        });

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
        // 外部点击 / 滚动 / 缩放 / Esc 已由浮层管理器按层栈统一处理
        // （点触发按钮不关闭交给它的 click 处理开关；遮罩点按交给 `attachBackdropDismiss`：
        // 先 preventDefault 再关闭，防止菜单被移除后 click 穿透到下层元素）。
        // 这里只保留菜单内的键盘导航。
        this.keyHandler = (event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                this.moveFocus(event.key === "ArrowDown" ? 1 : -1);
                return;
            }
            if (event.key === "ArrowRight") {
                const active = this.getCurrentKeyboardItem();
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
                if (event.key === " ") {
                    const target = event.target as HTMLElement | null;
                    if (target && typeof target.closest === "function"
                        && target.closest("input, textarea, [contenteditable='true']")) {
                        return;
                    }
                }
                const item = this.getCurrentKeyboardItem();
                if (item) {
                    event.preventDefault();
                    this.activateKeyboardItem(item);
                }
            }
        };
        document.addEventListener("keydown", this.keyHandler, true);
    }

    private unbindGlobalEvents(): void {
        if (this.keyHandler) document.removeEventListener("keydown", this.keyHandler, true);
        this.keyHandler = null;
    }

    /** 键盘导航作用项；默认是右键/创建菜单的菜单项，子类可覆盖（如行内菜单的 selectedIndex 列表）。 */
    protected getKeyboardItems(scope: HTMLElement | null): HTMLElement[] {
        return Array.from(scope?.querySelectorAll<HTMLElement>(".dida-task-context-menu-item:not(.is-disabled)") || []);
    }

    protected getActiveKeyboardIndex(items: HTMLElement[]): number {
        return items.indexOf(document.activeElement as HTMLElement);
    }

    protected focusKeyboardItem(item: HTMLElement, _index: number): void {
        item.focus({ preventScroll: true });
    }

    protected getCurrentKeyboardItem(): HTMLElement | null {
        const active = document.activeElement as HTMLElement | null;
        return active?.classList.contains("dida-task-context-menu-item") ? active : null;
    }

    protected activateKeyboardItem(item: HTMLElement): void {
        item.click();
    }

    private moveFocus(delta: number): void {
        const scope = this.submenuEl || this.rootEl;
        const items = this.getKeyboardItems(scope);
        if (items.length === 0) return;
        const current = this.getActiveKeyboardIndex(items);
        const next = current === -1
            ? (delta > 0 ? 0 : items.length - 1)
            : (current + delta + items.length) % items.length;
        this.focusKeyboardItem(items[next], next);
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
