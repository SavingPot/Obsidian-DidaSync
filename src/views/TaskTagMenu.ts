import { setTooltip } from "obsidian";
import type DidaSyncPlugin from "../main";
import type { MessageKey, MessageParams } from "../i18n";
import { setIconElement } from "../utils";
import { getTagColorClass } from "../tagColor";

export interface TaskTagMenuAnchor {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

export interface TaskTagMenuOptions {
    plugin: DidaSyncPlugin;
    /** 触发按钮的位置（用 getBoundingClientRect() 取）。 */
    anchorRect: TaskTagMenuAnchor;
    /** "right" 时浮层右边对齐锚点，便于挂在输入框右侧按钮下方。 */
    align?: "left" | "right";
    /** 该按钮在浮层打开时点它仍然是"开关"，不会先被外部点击关掉。 */
    anchorEl?: HTMLElement | null;
    initialTags: string[];
    existingTags: string[];
    onChange: (tags: string[]) => void;
    onClose?: () => void;
}

/** 汇总所有任务上出现过的标签，供选择器展示。 */
export function collectExistingTags(plugin: DidaSyncPlugin): string[] {
    const existing = new Set<string>();
    (plugin.settings.tasks || []).forEach((task) => {
        (task.tags || []).forEach((tag) => {
            if (tag) existing.add(tag);
        });
    });
    return Array.from(existing).sort((a, b) => a.localeCompare(b));
}

/**
 * 标签选择浮层。
 *
 * 与任务右键菜单同一套视觉（复用 `.dida-task-context-menu`）：
 * 顶部搜索/新建输入框 + 已选标签 chip + 已有标签列表（勾选切换），
 * 替代原来的居中 Modal，避免弹窗遮住任务列表。
 */
export class TaskTagMenu {
    private rootEl: HTMLElement | null = null;
    private inputEl: HTMLInputElement | null = null;
    private chipsEl: HTMLElement | null = null;
    private listEl: HTMLElement | null = null;
    private query = "";
    private selected: string[];
    private pointerHandler: ((event: PointerEvent) => void) | null = null;
    private keyHandler: ((event: KeyboardEvent) => void) | null = null;
    private scrollHandler: ((event: Event) => void) | null = null;
    private resizeHandler: (() => void) | null = null;

    constructor(private options: TaskTagMenuOptions) {
        this.selected = this.normalize(options.initialTags);
    }

    private t(key: MessageKey, params?: MessageParams): string {
        return this.options.plugin.t(key, params);
    }

    open(): void {
        const root = document.body.createDiv("dida-task-context-menu dida-task-tag-menu");
        root.setAttribute("role", "dialog");
        this.rootEl = root;

        root.createDiv({ cls: "dida-task-context-menu-label", text: this.t("taskContextMenu.tags") });

        const inputRow = root.createDiv("dida-tag-menu-input-row");
        const searchIcon = inputRow.createSpan({ cls: "dida-tag-menu-input-icon" });
        setIconElement(searchIcon, "search");
        this.inputEl = inputRow.createEl("input", {
            type: "text",
            cls: "dida-tag-menu-input",
            attr: { placeholder: this.t("taskTagMenu.placeholder") }
        });
        this.inputEl.addEventListener("input", () => {
            this.query = this.inputEl?.value || "";
            this.renderList();
        });
        this.inputEl.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                this.addFromInput();
                return;
            }
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                this.close();
            }
        });

        this.chipsEl = root.createDiv("dida-tag-menu-chips");
        root.createDiv({ cls: "dida-task-context-menu-separator" });
        this.listEl = root.createDiv("dida-tag-menu-list");

        const actions = root.createDiv("dida-tag-menu-actions");
        const clearBtn = actions.createEl("button", {
            cls: "dida-tag-menu-action",
            text: this.t("taskTagMenu.clear"),
            attr: { type: "button" }
        });
        clearBtn.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (this.selected.length === 0) return;
            this.selected = [];
            this.commit();
            this.renderChips();
            this.renderList();
        };
        const doneBtn = actions.createEl("button", {
            cls: "dida-tag-menu-action is-primary",
            text: this.t("taskTagMenu.done"),
            attr: { type: "button" }
        });
        doneBtn.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.close();
        };

        this.renderChips();
        this.renderList();
        this.position(root);
        this.bindGlobalEvents(root);
        this.inputEl.focus({ preventScroll: true });
    }

    close(): void {
        if (!this.rootEl) return;
        this.unbindGlobalEvents();
        this.rootEl.remove();
        this.rootEl = null;
        this.inputEl = null;
        this.chipsEl = null;
        this.listEl = null;
        this.options.onClose?.();
    }

    // ---------------------------------------------------------------- rendering

    private renderChips(): void {
        const container = this.chipsEl;
        if (!container) return;
        container.empty();
        this.selected.forEach((tag) => {
            const chip = container.createEl("button", {
                cls: `dida-tag-menu-chip ${getTagColorClass(tag)}`,
                attr: { type: "button" }
            });
            chip.createSpan({ text: tag });
            const closeIcon = chip.createSpan({ cls: "dida-tag-menu-chip-close" });
            setIconElement(closeIcon, "x");
            const label = this.t("taskTagMenu.remove", { tag });
            chip.setAttribute("aria-label", label);
            setTooltip(chip, label);
            chip.onclick = (event) => {
                event.preventDefault();
                event.stopPropagation();
                this.toggle(tag);
            };
        });
    }

    private renderList(): void {
        const list = this.listEl;
        if (!list) return;
        list.empty();

        const all = Array.from(new Set([...this.options.existingTags, ...this.selected]))
            .sort((a, b) => a.localeCompare(b));
        const query = this.query.trim();
        const lowerQuery = query.toLowerCase();
        const filtered = query
            ? all.filter((tag) => tag.toLowerCase().includes(lowerQuery))
            : all;
        const hasExact = query.length > 0 && all.some((tag) => tag.toLowerCase() === lowerQuery);

        if (query && !hasExact) {
            const addItem = this.createRow(list, this.t("taskTagMenu.addTag", { tag: query }), "plus");
            addItem.addClass("is-add");
            addItem.onclick = (event) => {
                event.preventDefault();
                event.stopPropagation();
                this.query = "";
                if (this.inputEl) {
                    this.inputEl.value = "";
                    this.inputEl.focus({ preventScroll: true });
                }
                this.addTag(query);
                this.renderList();
            };
        }

        if (filtered.length === 0 && !query) {
            const empty = list.createDiv({ cls: "dida-task-context-menu-label", text: this.t("taskTagMenu.empty") });
            empty.addClass("is-tag-menu-empty");
            return;
        }

        filtered.forEach((tag) => {
            const isSelected = this.selected.includes(tag);
            const item = this.createRow(list, tag, isSelected ? "check" : "tag");
            item.addClass(getTagColorClass(tag));
            if (isSelected) item.addClass("is-active");
            item.onclick = (event) => {
                event.preventDefault();
                event.stopPropagation();
                this.toggle(tag);
            };
        });
    }

    private createRow(parent: HTMLElement, text: string, icon: string): HTMLElement {
        const item = parent.createDiv("dida-task-context-menu-item");
        item.setAttribute("role", "menuitem");
        item.tabIndex = -1;
        const iconEl = item.createSpan({ cls: "dida-task-context-menu-icon" });
        setIconElement(iconEl, icon as any);
        item.createSpan({ cls: "dida-task-context-menu-text", text });
        return item;
    }

    // ---------------------------------------------------------------- state

    private addFromInput(): void {
        const raw = this.inputEl?.value || "";
        const parts = raw.split(/[,，]/).map((part) => part.trim()).filter(Boolean);
        if (parts.length === 0) {
            this.close();
            return;
        }
        parts.forEach((tag) => this.addTag(tag));
        if (this.inputEl) this.inputEl.value = "";
        this.query = "";
        this.renderList();
    }

    private addTag(tag: string): void {
        const clean = tag.trim();
        if (!clean) return;
        if (this.selected.includes(clean)) return;
        this.selected = [...this.selected, clean];
        this.commit();
        this.renderChips();
        this.renderList();
    }

    private toggle(tag: string): void {
        if (this.selected.includes(tag)) {
            this.selected = this.selected.filter((item) => item !== tag);
        } else {
            this.selected = [...this.selected, tag];
        }
        this.commit();
        this.renderChips();
        this.renderList();
    }

    private commit(): void {
        this.options.onChange(this.selected.slice());
    }

    private normalize(tags: string[]): string[] {
        const seen = new Set<string>();
        const result: string[] = [];
        (tags || []).forEach((tag) => {
            const clean = String(tag || "").trim();
            if (!clean || seen.has(clean)) return;
            seen.add(clean);
            result.push(clean);
        });
        return result;
    }

    // ---------------------------------------------------------------- layout

    private position(root: HTMLElement): void {
        const margin = 8;
        const anchor = this.options.anchorRect;
        const rect = root.getBoundingClientRect();
        let left = this.options.align === "right" ? anchor.right - rect.width : anchor.left;
        if (left + rect.width > window.innerWidth - margin) {
            left = window.innerWidth - rect.width - margin;
        }
        if (left < margin) left = margin;
        let top = anchor.bottom + 6;
        if (top + rect.height > window.innerHeight - margin) {
            top = Math.max(margin, anchor.top - rect.height - 6);
        }
        root.style.left = `${Math.max(margin, left)}px`;
        root.style.top = `${Math.max(margin, top)}px`;
    }

    // ---------------------------------------------------------------- events

    private bindGlobalEvents(root: HTMLElement): void {
        this.pointerHandler = (event) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (this.options.anchorEl?.contains(target)) return;
            if (root.contains(target)) return;
            this.close();
        };
        this.keyHandler = (event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            this.close();
        };
        this.scrollHandler = (event) => {
            const target = event.target as Node | null;
            if (target && root.contains(target)) return;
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
