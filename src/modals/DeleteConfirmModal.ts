import { Platform } from "obsidian";
import { LAYER_Z, LayerHandle, layerManager } from "../layerManager";

export interface DeleteConfirmModalOptions {
    message: string;
    confirmLabel: string;
    cancelLabel: string;
    onConfirm: () => void | Promise<void>;
    /** 桌面端触发按钮的矩形：确认框作为无遮罩 body 浮层显示在其下方，空间不足翻到上方；移动端忽略并保持居中。 */
    anchorRect?: DOMRect | null;
}

/**
 * 视图内删除确认浮层：移动端 / 无锚点桌面场景覆盖并居中于传入的宿主元素（DidaFocus 视图 / 最近事项视图窗口），
 * 而不是像 Obsidian Modal 那样居中于整个应用窗口。
 * 桌面端传入 anchorRect 时，改为 body 级无遮罩确认框，贴近触发按钮的上方/下方，并登记到浮层管理器。
 */
export class DeleteConfirmModal {
    private rootEl: HTMLElement | null = null;
    private layer: LayerHandle | null = null;
    private keyHandler: ((event: KeyboardEvent) => void) | null = null;

    constructor(
        private host: HTMLElement,
        private options: DeleteConfirmModalOptions
    ) {}

    open(): void {
        this.close();
        const doc = this.host.ownerDocument;
        const anchorRect = this.options.anchorRect;
        const shouldAnchor = !Platform.isMobile
            && !!anchorRect
            && anchorRect.width > 0
            && anchorRect.height > 0;

        let root: HTMLElement;
        let dialog: HTMLElement;
        let overlay: HTMLElement | null = null;
        if (shouldAnchor) {
            // 桌面端锚定确认：无黑色遮罩的 body 级浮层，菜单可以保持打开；
            // 外部点按 / Esc / 滚动由浮层管理器统一关闭。
            dialog = doc.body.createDiv("dida-confirm-dialog is-anchored");
            root = dialog;
        } else {
            // 宿主需要作为绝对定位的参照；flex / fixed 等非 static 宿主不用动。
            if (getComputedStyle(this.host).position === "static") {
                this.host.addClass("dida-confirm-host");
            }
            overlay = this.host.createDiv("dida-confirm-overlay");
            dialog = overlay.createDiv("dida-confirm-dialog");
            root = overlay;
        }
        dialog.createEl("p", { text: this.options.message });

        const footer = dialog.createDiv("dida-modal-actions-row");
        footer.createEl("button", { text: this.options.cancelLabel })
            .addEventListener("click", () => this.close());
        const confirm = footer.createEl("button", { text: this.options.confirmLabel });
        confirm.addClass("mod-warning");
        confirm.addEventListener("click", () => {
            this.close();
            void this.options.onConfirm();
        });

        this.rootEl = root;
        if (shouldAnchor && anchorRect) {
            this.positionAnchored(dialog, anchorRect);
            this.layer = layerManager.open({
                kind: "confirm",
                name: "delete-confirm",
                zIndex: LAYER_Z.confirm,
                elements: () => [dialog],
                outsidePointer: "dismiss",
                escape: "dismiss",
                escapePreventDefault: true,
                scroll: "dismiss",
                resize: "dismiss",
                onDismiss: () => this.close()
            });
        } else {
            overlay?.addEventListener("click", (event) => {
                if (event.target === overlay) this.close();
            });
            this.keyHandler = (event) => {
                if (event.key === "Escape") {
                    event.preventDefault();
                    this.close();
                }
            };
            doc.addEventListener("keydown", this.keyHandler);
        }
        confirm.focus({ preventScroll: shouldAnchor });
    }

    /** 贴着触发按钮定位：优先下方，下方放不下翻到上方，并限制在视口范围内。 */
    private positionAnchored(dialog: HTMLElement, anchorRect: DOMRect): void {
        const win = this.host.ownerDocument.defaultView || window;
        const dialogRect = dialog.getBoundingClientRect();
        if (dialogRect.width <= 0 || dialogRect.height <= 0) return;
        const margin = 12;
        const gap = 8;
        const viewportWidth = win.innerWidth;
        const viewportHeight = win.innerHeight;
        const anchorCenterX = anchorRect.left + anchorRect.width / 2;
        const desiredLeft = anchorCenterX - dialogRect.width / 2;
        const maxLeft = Math.max(margin, viewportWidth - dialogRect.width - margin);
        const left = Math.min(Math.max(margin, desiredLeft), maxLeft);

        const spaceBelow = viewportHeight - margin - (anchorRect.bottom + gap);
        const spaceAbove = (anchorRect.top - gap) - margin;
        let top: number;
        if (spaceBelow >= dialogRect.height) {
            top = anchorRect.bottom + gap;
        } else if (spaceAbove >= dialogRect.height) {
            top = anchorRect.top - gap - dialogRect.height;
        } else if (spaceBelow >= spaceAbove) {
            top = anchorRect.bottom + gap;
        } else {
            top = anchorRect.top - gap - dialogRect.height;
        }
        const maxTop = Math.max(margin, viewportHeight - dialogRect.height - margin);
        top = Math.min(Math.max(margin, top), maxTop);
        dialog.style.left = `${Math.round(left)}px`;
        dialog.style.top = `${Math.round(top)}px`;
    }

    close(): void {
        if (this.keyHandler) {
            this.host.ownerDocument.removeEventListener("keydown", this.keyHandler);
            this.keyHandler = null;
        }
        if (this.layer) {
            this.layer.dispose();
            this.layer = null;
        }
        if (this.rootEl) {
            this.rootEl.remove();
            this.rootEl = null;
        }
    }
}
