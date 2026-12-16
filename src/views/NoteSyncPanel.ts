import { Menu, Notice } from "obsidian";
import DidaFocusPlugin from "../main";
import { DidaNoteSyncRecord, DidaNoteSyncRunState, DUPLICATE_LOCAL_FILE_MARKER } from "../types";
import { MessageKey, MessageParams } from "../i18n";
import { elevateMenuAboveLayers, setIconElement } from "../utils";

export interface NoteSyncPanelHost {
    plugin: DidaFocusPlugin;
    t(key: MessageKey, params?: MessageParams): string;
    renderTaskList(): void | Promise<any>;
}

/** 滴答笔记同步面板：记录列表、状态摘要与右键操作。 */
export class NoteSyncPanel {
    constructor(private host: NoteSyncPanelHost) {}

    private get plugin(): DidaFocusPlugin {
        return this.host.plugin;
    }

    private t(key: MessageKey, params?: MessageParams): string {
        return this.host.t(key, params);
    }

    private renderTaskList(): void {
        void this.host.renderTaskList();
    }

    render(container: Element) {
        const taskListContainer = container as HTMLElement;
        taskListContainer.empty();
        taskListContainer.addClass("dida-note-list-view");

        const displayRecords = this.plugin.settings.didaNoteSyncRecords || [];
        const lastRun = this.plugin.settings.didaNoteSyncLastRun;
        const conflicts = displayRecords.filter((record) => record.status === "conflict").length;
        const errors = displayRecords.filter((record) => record.status === "error").length;
        const missing = displayRecords.filter((record) => record.status === "missing" || record.remoteMissing).length;
        const issueCount = conflicts + errors + missing;
        const renderFooter = () => {
            const footer = taskListContainer.createDiv("dida-note-sync-footer");
            const summary = footer.createDiv("dida-note-sync-footer-summary");
            summary.createEl("span", { text: this.t("taskView.notesSyncedCount", { count: displayRecords.length }) });
            if (lastRun) {
                const updatedCount = this.getNoteSyncRunUpdatedCount(lastRun);
                const currentIssueCount = this.getNoteSyncRunIssueCount(lastRun);
                if (updatedCount > 0) summary.createEl("span", { text: this.t("taskView.notesUpdated", { count: updatedCount }), cls: "is-update" });
                if (currentIssueCount > 0) summary.createEl("span", { text: this.t("taskView.notesIssues", { count: currentIssueCount }), cls: "is-error" });
                if (updatedCount === 0 && currentIssueCount === 0) {
                    summary.createEl("span", { text: this.t("taskView.notesOk"), cls: "is-ok" });
                }
            } else if (issueCount > 0) {
                summary.createEl("span", { text: this.t("taskView.notesIssues", { count: issueCount }), cls: "is-error" });
            }
        };

        if (!this.plugin.settings.enableDidaNoteSync) {
            taskListContainer.createEl("p", {
                text: this.t("taskView.noteSyncDisabled"),
                cls: "dida-empty-state"
            });
            return;
        }

        if ((this.plugin.settings.didaNoteSyncProjectIds || []).length === 0) {
            const emptyText = displayRecords.length === 0
                ? this.t("taskView.noteSyncNoProjects")
                : this.t("taskView.noteSyncNoProjectsLocal");
            taskListContainer.createEl("p", {
                text: emptyText,
                cls: "dida-empty-state"
            });
            renderFooter();
            if (displayRecords.length === 0) return;
        }

        if (displayRecords.length === 0) {
            taskListContainer.createEl("p", {
                text: this.t("taskView.noSyncedNotes"),
                cls: "dida-empty-state"
            });
            renderFooter();
            return;
        }

        const groups = new Map<string, { projectId: string; projectName: string; records: typeof displayRecords }>();
        displayRecords
            .slice()
            .sort((a, b) => new Date(b.lastSyncedAt || 0).getTime() - new Date(a.lastSyncedAt || 0).getTime())
            .forEach((record) => {
                const display = this.plugin.getProjectDisplayInfo
                    ? this.plugin.getProjectDisplayInfo(record.projectId || "", record.projectName)
                    : { id: record.projectId || "unknown", name: record.projectName || record.projectId || this.t("taskView.unknownProject") };
                const projectId = display.id || "unknown";
                const projectName = display.name || (projectId === "unknown" ? this.t("taskView.unknownProject") : projectId);
                const displayProjectName = this.plugin.getProjectDisplayName
                    ? this.plugin.getProjectDisplayName(projectName)
                    : projectName;
                if (!groups.has(projectId)) groups.set(projectId, { projectId, projectName: displayProjectName, records: [] });
                groups.get(projectId)!.records.push(record);
            });

        Array.from(groups.values()).forEach((group) => {
            const projectHeader = taskListContainer.createDiv("dida-project-header");
            const titleEl = projectHeader.createEl("h4", { cls: "dida-project-title" });
            titleEl.createEl("span", { text: `${group.projectName} (${group.records.length})` });
            const list = taskListContainer.createDiv("dida-project-tasks");
            const collapseKey = `note:${group.projectId || group.projectName}`;
            const collapsed = this.plugin.settings.projectCollapsedStates?.[collapseKey] === true;
            projectHeader.classList.toggle("collapsed", collapsed);
            list.classList.toggle("collapsed", collapsed);
            titleEl.onclick = async () => {
                const nextCollapsed = !list.classList.contains("collapsed");
                list.classList.toggle("collapsed", nextCollapsed);
                projectHeader.classList.toggle("collapsed", nextCollapsed);
                this.plugin.settings.projectCollapsedStates = {
                    ...(this.plugin.settings.projectCollapsedStates || {}),
                    [collapseKey]: nextCollapsed
                };
                await this.plugin.saveSettings();
            };

            group.records.forEach((record) => {
                const file = record.path ? this.plugin.app.vault.getAbstractFileByPath(record.path) : null;
                const fileMissing = !file;
                const status = fileMissing ? "missing" : record.status;
                const item = list.createDiv("dida-task-item dida-note-sync-record");
                item.addClass(`is-${status}`);
                const mainRow = item.createDiv("dida-task-main-row");
                const leftContent = mainRow.createDiv("dida-task-left-content");
                const rightButtons = mainRow.createDiv("dida-task-right-buttons");

                const titleSpan = leftContent.createEl("span", { cls: "dida-task-title dida-task-title-clickable dida-note-sync-record-title" });
                titleSpan.setText(record.title || record.path);
                const metaText = this.getNoteRecordMeta(record, fileMissing);
                if (metaText) {
                    leftContent.createDiv({
                        cls: "dida-note-sync-record-meta",
                        text: metaText
                    });
                }

                const timeSpan = rightButtons.createEl("span", { cls: "dida-task-due-date" });
                timeSpan.textContent = this.formatNoteRecordTime(record.remoteModifiedTime || record.lastSyncedAt);

                const deleteBtn = rightButtons.createEl("button", {
                    cls: "dida-task-delete",
                    attr: {
                        "aria-label": this.t("taskView.removeSyncRecordAria", { name: record.title || record.path || this.t("taskView.noteLabel") })
                    }
                });
                setIconElement(deleteBtn, "x");
                deleteBtn.onclick = async (event) => {
                    event.stopPropagation();
                    event.preventDefault();
                    await this.handleNoteRecordDelete(record);
                };

                const syncStatusSpan = rightButtons.createEl("span", { cls: `dida-focus-status ${status}` });
                syncStatusSpan.setAttribute("aria-label", fileMissing
                    ? this.t("taskView.status.localMdMissing")
                    : record.status === "missing" || record.remoteMissing
                        ? this.t("taskView.status.remoteNoteGone")
                        : record.status === "conflict"
                            ? this.t("taskView.status.manualMerge")
                            : record.status === "error"
                                ? (record.error || this.t("taskView.status.syncFailed"))
                                : this.t("taskView.status.synced"));
                setIconElement(syncStatusSpan, status === "synced" ? "cloud-check" : "cloud-alert");

                item.onclick = async () => {
                    const currentFile = record.path ? this.plugin.app.vault.getAbstractFileByPath(record.path) : null;
                    if (currentFile) {
                        await this.plugin.app.workspace.getLeaf(false).openFile(currentFile as any);
                    } else {
                        new Notice(this.t("taskView.fileNotFound"));
                    }
                };
                item.addEventListener("contextmenu", (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    this.openNoteContextMenu(record, event);
                });
            });
        });
        renderFooter();
    }

    openNoteContextMenu(record: DidaNoteSyncRecord, event: MouseEvent) {
        const file = record.path ? this.plugin.app.vault.getAbstractFileByPath(record.path) : null;
        const hasDuplicateLocalFiles = this.isDuplicateLocalFileRecord(record);
        const menu = new Menu();
        menu.setUseNativeMenu(false);
        menu.addItem((item) => {
            item.setTitle(file ? this.t("taskView.openMarkdown") : this.t("taskView.localMdNotExists"))
                .setIcon("file-text")
                .setDisabled(!file)
                .onClick(async () => {
                    const currentFile = record.path ? this.plugin.app.vault.getAbstractFileByPath(record.path) : null;
                    if (!currentFile) {
                        new Notice(this.t("taskView.fileNotFound"));
                        return;
                    }
                    await this.plugin.app.workspace.getLeaf(false).openFile(currentFile as any);
                });
        });
        menu.addItem((item) => {
            item.setTitle(hasDuplicateLocalFiles ? this.t("taskView.duplicateFilesBlockOverwrite") : this.t("taskView.overwriteLocalWithRemote"))
                .setIcon("cloud-download")
                .setDisabled(hasDuplicateLocalFiles)
                .onClick(async () => {
                    await this.handleNoteRecordForcePull(record);
                });
        });
        menu.addItem((item) => {
            item.setTitle(
                hasDuplicateLocalFiles
                    ? this.t("taskView.duplicateFilesBlockUpload")
                    : file ? this.t("taskView.updateRemoteFromLocal") : this.t("taskView.localFileMissingNoUpload")
            )
                .setIcon("cloud-upload")
                .setDisabled(!file || hasDuplicateLocalFiles)
                .onClick(async () => {
                    await this.handleNoteRecordForcePush(record);
                });
        });
        menu.showAtMouseEvent(event);
        elevateMenuAboveLayers(menu);
    }

    formatNoteRecordTime(value: string | null | undefined) {
        if (!value) return "";
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return "";
        return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    }

    getNoteSyncRunIssueCount(lastRun: DidaNoteSyncRunState) {
        return lastRun.conflicts + lastRun.errors.length + lastRun.missing;
    }

    getNoteSyncRunUpdatedCount(lastRun: DidaNoteSyncRunState) {
        return lastRun.synced + lastRun.pushed;
    }

    getNoteRecordMeta(record: DidaNoteSyncRecord, fileMissing: boolean) {
        if (fileMissing) return this.t("taskView.status.localMdMissing");
        if (record.status === "conflict") return record.error || this.t("taskView.conflictHint");
        if (record.status === "missing" || record.remoteMissing) return record.error || this.t("taskView.status.remoteNoteGone");
        if (record.status === "error") return record.error || this.t("taskView.status.syncFailed");
        return "";
    }

    isDuplicateLocalFileRecord(record: DidaNoteSyncRecord) {
        return typeof record.error === "string" && record.error.includes(DUPLICATE_LOCAL_FILE_MARKER);
    }

    async handleNoteRecordDelete(record: DidaNoteSyncRecord) {
        if (!window.confirm(this.t("taskView.confirmRemoveRecord", { name: record.title || record.path }))) return;
        const deleted = await this.plugin.noteSyncManager.deleteLocalRecord(record.didaId);
        if (deleted) {
            new Notice(this.t("taskView.recordRemoved"));
            this.renderTaskList();
        }
    }

    async handleNoteRecordForcePull(record: DidaNoteSyncRecord) {
        if (!window.confirm(this.t("taskView.confirmPull", { name: record.title || record.path }))) return;
        try {
            const pulled = await this.plugin.noteSyncManager.forcePullRecord(record.didaId);
            new Notice(pulled ? this.t("taskView.pulledFromCloud") : this.t("taskView.remoteMissingMarked"));
            this.renderTaskList();
        } catch (error: any) {
            new Notice(error?.message || this.t("taskView.pullFailed"));
        }
    }

    async handleNoteRecordForcePush(record: DidaNoteSyncRecord) {
        if (!window.confirm(this.t("taskView.confirmPush", { name: record.title || record.path }))) return;
        try {
            await this.plugin.noteSyncManager.forcePushRecord(record.didaId);
            new Notice(this.t("taskView.pushedToCloud"));
            this.renderTaskList();
        } catch (error: any) {
            new Notice(error?.message || this.t("taskView.pushFailed"));
        }
    }
}
