import { Modal, Notice } from "obsidian";
import type DidaFocusPlugin from "../main";
import { LegacyInstallInfo } from "../legacyMigration";
import { ReloadPromptModal } from "./ReloadPromptModal";

/**
 * 启动时检测到旧版 DidaSync 残留（插件目录 / data.json / 旧默认值）时弹出的确认框。
 * 复用同步失败弹窗的样式类，保持外观一致。
 */
export class LegacyInstallModal extends Modal {
    constructor(private plugin: DidaFocusPlugin, private info: LegacyInstallInfo) {
        super(plugin.app);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("dida-focus-failure-modal");

        contentEl.createEl("h2", { text: this.plugin.t("modal.legacy.title") });

        const hasLegacyPlugin = this.info.legacyEnabled || this.info.legacyFolders.length > 0 || this.info.legacyDataPaths.length > 0;
        const summary = contentEl.createDiv("dida-focus-failure-summary");
        summary.setText(hasLegacyPlugin
            ? this.plugin.t("modal.legacy.summaryIncompatible")
            : this.plugin.t("modal.legacy.summaryData"));

        const list = contentEl.createEl("ol", { cls: "dida-focus-failure-list" });
        if (this.info.legacyEnabled && this.info.legacyFolders.length === 0) {
            const item = list.createEl("li");
            item.createEl("div", {
                text: this.plugin.t("modal.legacy.enabledItem"),
                cls: "dida-focus-failure-title"
            });
        }
        for (const folder of this.info.legacyFolders) {
            const item = list.createEl("li");
            item.createEl("div", {
                text: this.plugin.t("modal.legacy.pluginItem", { path: folder }),
                cls: "dida-focus-failure-title"
            });
            item.createEl("div", {
                text: this.plugin.t("modal.legacy.pluginHint"),
                cls: "dida-focus-failure-reason"
            });
        }
        for (const dataPath of this.info.legacyDataPaths) {
            const item = list.createEl("li");
            item.createEl("div", {
                text: this.plugin.t("modal.legacy.dataItem", { path: dataPath }),
                cls: "dida-focus-failure-title"
            });
            item.createEl("div", {
                text: this.info.currentDataExists
                    ? this.plugin.t("modal.legacy.dataHintExisting")
                    : this.plugin.t("modal.legacy.dataHintImport"),
                cls: "dida-focus-failure-reason"
            });
        }
        if (this.info.settingsIssues.length > 0) {
            const item = list.createEl("li");
            item.createEl("div", {
                text: this.plugin.t("modal.legacy.settingsItem", { count: this.info.settingsIssues.length }),
                cls: "dida-focus-failure-title"
            });
            for (const issue of this.info.settingsIssues) {
                item.createEl("div", {
                    text: `${issue.key}: ${issue.from} → ${issue.to}`,
                    cls: "dida-focus-failure-meta"
                });
            }
        }

        const actions = contentEl.createDiv("dida-focus-failure-actions");
        const confirm = actions.createEl("button", {
            text: this.plugin.t("modal.legacy.confirm"),
            cls: "mod-cta"
        });
        confirm.addEventListener("click", async () => {
            if (confirm.disabled) return;
            confirm.disabled = true;
            const ok = await this.plugin.applyLegacyMigration(this.info);
            this.close();
            if (!ok) {
                new Notice(this.plugin.t("modal.legacy.failed"));
                return;
            }
            new ReloadPromptModal(
                this.plugin,
                this.plugin.t(this.info.currentDataExists ? "modal.reload.legacyDone" : "modal.reload.legacyImported")
            ).open();
        });
        const later = actions.createEl("button", { text: this.plugin.t("modal.legacy.later") });
        later.addEventListener("click", () => this.close());
    }

    onClose() {
        this.contentEl.empty();
    }
}
