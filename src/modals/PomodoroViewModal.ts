import { App } from "obsidian";
import DidaFocusPlugin from "../main";
import { setIconElement, setTextWithIcon } from "../utils";

export type PomodoroViewHost = {
    /** 渲染窗口内容；宿主（TaskView）把番茄面板画进给定容器。 */
    render: (container: HTMLElement) => void;
    onClose?: () => void;
};

/**
 * 番茄计时独立窗口。
 *
 * 计时状态、音频与通知都留在 `TaskView`（因此关掉窗口计时仍在走，重开继续显示），
 * 这里只负责浮层外壳：标题、关闭按钮、Esc。
 * 内容渲染通过 host.render 回调注入，避免和任务视图维护两份面板。
 *
 * 与日历 / 四象限窗口不同，这里**不加遮罩**：专注时窗口要能一直悬在笔记上方
 * 且不挡住编辑，点窗口外也不应关闭（只能点 × 或按 Esc）。
 */
export class PomodoroViewModal {
    app: App;
    plugin: DidaFocusPlugin;
    private host: PomodoroViewHost;
    windowElement: HTMLElement | null = null;
    contentEl: HTMLElement | null = null;
    /** 拖动偏移（相对屏幕居中位置），关窗重开时沿用同一位置。 */
    private dragOffset = { x: 0, y: 0 };
    private dragState: { startX: number; startY: number; originX: number; originY: number } | null = null;

    constructor(app: App, plugin: DidaFocusPlugin, host: PomodoroViewHost) {
        this.app = app;
        this.plugin = plugin;
        this.host = host;
        this.handleKeydown = this.handleKeydown.bind(this);
    }

    get isOpen(): boolean {
        return !!this.windowElement;
    }

    open() {
        if (this.windowElement) {
            this.render();
            return;
        }
        this.createWindow();
        this.render();
        document.addEventListener("keydown", this.handleKeydown);
    }

    render() {
        if (!this.contentEl) return;
        this.contentEl.empty();
        this.host.render(this.contentEl);
    }

    close() {
        this.windowElement?.remove();
        this.windowElement = null;
        this.contentEl = null;
        document.removeEventListener("keydown", this.handleKeydown);
        this.host.onClose?.();
    }

    private handleKeydown(event: KeyboardEvent) {
        if (event.key === "Escape" || event.key === "Esc") this.close();
    }

    private createWindow() {
        this.windowElement = document.body.createDiv("dida-timeline-custom-window dida-pomodoro-window");
        const header = this.windowElement.createDiv("dida-timeline-custom-window-header");
        const title = header.createEl("h2", { cls: "dida-timeline-custom-window-title" });
        setTextWithIcon(title, this.plugin.t("pomodoro.windowTitle"), "circle-star");

        const closeBtn = header.createEl("button", { cls: "dida-timeline-custom-window-close" });
        setIconElement(closeBtn, "x");
        closeBtn.setAttribute("aria-label", this.plugin.t("pomodoro.closeWindow"));
        closeBtn.onclick = () => this.close();

        this.contentEl = this.windowElement.createDiv("dida-timeline-custom-window-content dida-pomodoro-window-content");
        this.bindDrag(header);
        this.applyPosition();
    }

    /** 标题栏拖动：番茄窗口常驻，用户需要能把它挪开，别一直挡着正文。 */
    private bindDrag(header: HTMLElement) {
        header.addEventListener("pointerdown", (event) => {
            if (event.button !== 0) return;
            if ((event.target as HTMLElement | null)?.closest("button")) return;
            event.preventDefault();
            this.dragState = {
                startX: event.clientX,
                startY: event.clientY,
                originX: this.dragOffset.x,
                originY: this.dragOffset.y
            };
            header.setPointerCapture?.(event.pointerId);
            this.windowElement?.addClass("is-dragging");
        });
        header.addEventListener("pointermove", (event) => {
            if (!this.dragState) return;
            this.dragOffset = {
                x: this.dragState.originX + event.clientX - this.dragState.startX,
                y: this.dragState.originY + event.clientY - this.dragState.startY
            };
            this.applyPosition();
        });
        const endDrag = (event: PointerEvent) => {
            if (!this.dragState) return;
            this.dragState = null;
            header.releasePointerCapture?.(event.pointerId);
            this.windowElement?.removeClass("is-dragging");
        };
        header.addEventListener("pointerup", endDrag);
        header.addEventListener("pointercancel", endDrag);
    }

    private applyPosition() {
        if (!this.windowElement) return;
        this.windowElement.style.transform =
            `translate(calc(-50% + ${this.dragOffset.x}px), calc(-50% + ${this.dragOffset.y}px))`;
    }
}
