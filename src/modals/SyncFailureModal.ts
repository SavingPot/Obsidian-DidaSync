import { Modal, Notice } from "obsidian";
import DidaFocusPlugin from "../main";
import { ColorFetchFailure, SyncFailureDetail, SyncResult } from "../types";

export class SyncFailureModal extends Modal {
    constructor(app: any, private plugin: DidaFocusPlugin, private result: SyncResult) {
        super(app);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        contentEl.addClass("dida-focus-failure-modal");

        const details = this.result.failedDetails || [];
        const scopeFailures = this.result.failedScopes || [];
        const operationFailures = this.result.failedOperations || [];
        const colorFetchFailures = this.result.colorFetchFailures || [];
        const hasProjectColorFailure = colorFetchFailures.some(failure => failure.target === "projects");
        // /project 失败时 failedScopes 里会有笼统的 projects 项，具体原因由 colorFetchFailures 给出，避免重复展示
        const effectiveScopeFailures = scopeFailures.filter(scope => !(scope === "projects" && hasProjectColorFailure));
        const hasSyncFailure = details.length > 0 || effectiveScopeFailures.length > 0 || operationFailures.length > 0;
        const colorOnly = colorFetchFailures.length > 0 && !hasSyncFailure;

        contentEl.createEl("h2", {
            text: colorOnly
                ? this.plugin.t("modal.colorFetchFailure.title")
                : this.plugin.t("modal.syncFailure.title")
        });

        const summary = contentEl.createDiv("dida-focus-failure-summary");
        if (colorOnly) {
            summary.setText(this.plugin.t("modal.colorFetchFailure.summary"));
        } else {
            summary.setText(this.plugin.t("modal.syncFailure.summary", {
                uploaded: this.result.uploaded,
                downloaded: this.result.downloaded,
                failed: Math.max(details.length, operationFailures.length) + effectiveScopeFailures.length + colorFetchFailures.length
            }));
        }

        const totalItems = details.length + effectiveScopeFailures.length + operationFailures.length + colorFetchFailures.length;
        if (totalItems === 0) {
            contentEl.createDiv({ text: this.plugin.t("modal.syncFailure.empty"), cls: "dida-focus-failure-empty" });
            return;
        }

        const list = contentEl.createEl("ol", { cls: "dida-focus-failure-list" });
        for (const detail of details) this.renderDetail(list, detail);
        for (const scope of effectiveScopeFailures) {
            const item = list.createEl("li");
            item.createEl("div", { text: this.plugin.t("modal.syncFailure.scope", { scope }), cls: "dida-focus-failure-title" });
            item.createEl("div", { text: this.plugin.t("modal.syncFailure.scopeReason"), cls: "dida-focus-failure-reason" });
        }
        for (const failure of colorFetchFailures) this.renderColorFailure(list, failure);
        if (details.length === 0) {
            for (const reason of operationFailures) {
                const item = list.createEl("li");
                item.createEl("div", { text: this.plugin.t("modal.syncFailure.operationFailed"), cls: "dida-focus-failure-title" });
                item.createEl("div", { text: this.plugin.t("modal.syncFailure.reason", { reason }), cls: "dida-focus-failure-reason" });
            }
        }

        const actions = contentEl.createDiv("dida-focus-failure-actions");
        if (!colorOnly) {
            const retry = actions.createEl("button", {
                text: this.plugin.t("modal.syncFailure.retry"),
                cls: "mod-cta"
            });
            retry.addEventListener("click", async () => {
                retry.disabled = true;
                // 先关掉旧弹窗，重试后如果有新失败会再弹一个带最新原因的
                this.close();
                const count = await this.plugin.retryFailedSyncOperations();
                if (!count) new Notice(this.plugin.t("modal.syncFailure.retryNone"));
            });
        }
        const close = actions.createEl("button", { text: this.plugin.t("modal.syncFailure.close") });
        close.addEventListener("click", () => this.close());
    }

    private renderColorFailure(list: HTMLOListElement, failure: ColorFetchFailure) {
        const item = list.createEl("li");
        const label = failure.target === "projects"
            ? this.plugin.t("modal.colorFetchFailure.projects")
            : this.plugin.t("modal.colorFetchFailure.tags");
        item.createEl("div", { text: label, cls: "dida-focus-failure-title" });
        if (failure.target === "projects") {
            const projects = (failure.projects || []).map(name => (name || "").trim()).filter(Boolean);
            const separator = this.plugin.getUiLanguage() === "zh" ? "、" : ", ";
            const maxShown = 8;
            const shown = projects.slice(0, maxShown).join(separator);
            const more = projects.length > maxShown
                ? this.plugin.t("modal.colorFetchFailure.moreProjects", { count: projects.length - maxShown })
                : "";
            item.createEl("div", {
                text: this.plugin.t("modal.colorFetchFailure.affectedProjects", {
                    projects: projects.length > 0
                        ? `${shown}${more}`
                        : this.plugin.t("modal.colorFetchFailure.allProjects")
                }),
                cls: "dida-focus-failure-meta"
            });
        }
        item.createEl("div", {
            text: this.plugin.t("modal.colorFetchFailure.endpoint", { endpoint: failure.endpoint }),
            cls: "dida-focus-failure-meta"
        });
        item.createEl("div", {
            text: this.plugin.t("modal.syncFailure.reason", { reason: failure.reason }),
            cls: "dida-focus-failure-reason"
        });
    }

    private renderDetail(list: HTMLOListElement, detail: SyncFailureDetail) {
        const item = list.createEl("li");
        const title = detail.title?.trim() || detail.localTaskId || detail.didaId || this.plugin.t("common.untitledTask");
        const operation = this.getOperationLabel(detail.operation);
        item.createEl("div", { text: `${title} · ${operation}`, cls: "dida-focus-failure-title" });
        if (detail.projectName) item.createEl("div", { text: this.plugin.t("modal.syncFailure.projectLabel", { name: this.plugin.getProjectDisplayName(detail.projectName) }), cls: "dida-focus-failure-meta" });
        item.createEl("div", { text: this.plugin.t("modal.syncFailure.reason", { reason: detail.reason }), cls: "dida-focus-failure-reason" });
        if (detail.attempts) item.createEl("div", { text: this.plugin.t("modal.syncFailure.retried", { count: detail.attempts }), cls: "dida-focus-failure-meta" });
    }

    private getOperationLabel(operation?: string) {
        switch (operation) {
            case "upsert": return this.plugin.t("sync.operation.upsert");
            case "complete": return this.plugin.t("sync.operation.complete");
            case "delete": return this.plugin.t("sync.operation.delete");
            case "placement": return this.plugin.t("sync.operation.placement");
            default: return operation || this.plugin.t("sync.operation.default");
        }
    }
}
