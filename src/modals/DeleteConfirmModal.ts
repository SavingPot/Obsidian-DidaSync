import type {} from "obsidian";

export interface DeleteConfirmModalOptions {
    message: string;
    confirmLabel: string;
    cancelLabel: string;
    onConfirm: () => void | Promise<void>;
}

/**
 * 视图内删除确认浮层：覆盖并居中于传入的宿主元素（DidaSync 视图 / 时间线窗口），
 * 而不是像 Obsidian Modal 那样居中于整个应用窗口。
 */
export class DeleteConfirmModal {
    private overlay: HTMLElement | null = null;
    private keyHandler: ((event: KeyboardEvent) => void) | null = null;

    constructor(
        private host: HTMLElement,
        private options: DeleteConfirmModalOptions
    ) {}

    open(): void {
        this.close();

        // 宿主需要作为绝对定位的参照；flex / fixed 等非 static 宿主不用动。
        if (getComputedStyle(this.host).position === "static") {
            this.host.addClass("dida-confirm-host");
        }

        const overlay = this.host.createDiv("dida-confirm-overlay");
        const dialog = overlay.createDiv("dida-confirm-dialog");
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

        overlay.addEventListener("click", (event) => {
            if (event.target === overlay) this.close();
        });

        const doc = this.host.ownerDocument;
        this.keyHandler = (event) => {
            if (event.key === "Escape") {
                event.preventDefault();
                this.close();
            }
        };
        doc.addEventListener("keydown", this.keyHandler);

        this.overlay = overlay;
        confirm.focus();
    }

    close(): void {
        if (this.keyHandler) {
            this.host.ownerDocument.removeEventListener("keydown", this.keyHandler);
            this.keyHandler = null;
        }
        if (this.overlay) {
            this.overlay.remove();
            this.overlay = null;
        }
    }
}
