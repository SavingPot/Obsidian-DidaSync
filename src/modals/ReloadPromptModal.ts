import { Modal } from "obsidian";
import type DidaFocusPlugin from "../main";

/** 迁移等操作完成后需要重载 Obsidian 时弹出的确认框（重载按钮高亮）。 */
export class ReloadPromptModal extends Modal {
    constructor(private plugin: DidaFocusPlugin, private message: string) {
        super(plugin.app);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("dida-focus-failure-modal");

        contentEl.createEl("h2", { text: this.plugin.t("modal.reload.title") });
        contentEl.createDiv({ text: this.message, cls: "dida-focus-failure-summary" });

        const actions = contentEl.createDiv("dida-focus-failure-actions");
        const reload = actions.createEl("button", {
            text: this.plugin.t("modal.reload.confirm"),
            cls: "mod-cta"
        });
        reload.addEventListener("click", () => {
            if (reload.disabled) return;
            reload.disabled = true;
            this.close();
            this.reloadApp();
        });
        const later = actions.createEl("button", { text: this.plugin.t("modal.reload.later") });
        later.addEventListener("click", () => this.close());
    }

    onClose() {
        this.contentEl.empty();
    }

    private reloadApp() {
        try {
            const commands = (this.app as any).commands;
            if (commands?.executeCommandById?.("app:reload")) return;
        } catch (error) { }
        try {
            window.location.reload();
        } catch (error) { }
    }
}
