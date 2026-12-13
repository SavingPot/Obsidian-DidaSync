import { App, Notice, SuggestModal } from "obsidian";
import DidaSyncPlugin from "../main";
import { isTaskAbandoned } from "../taskStatus";
import { DidaTask } from "../types";

/**
 * 关联主任务：在当前 vault 的任务里搜索一个根任务，作为所选任务的父任务。
 */
export class TaskParentPickerModal extends SuggestModal<DidaTask> {
    plugin: DidaSyncPlugin;
    currentTask: DidaTask;

    constructor(app: App, plugin: DidaSyncPlugin, currentTask: DidaTask) {
        super(app);
        this.plugin = plugin;
        this.currentTask = currentTask;
        this.limit = 50;
        this.setPlaceholder(plugin.t("taskContextMenu.parentPickerPlaceholder"));
        this.emptyStateText = plugin.t("taskContextMenu.parentPickerEmpty");
    }

    getSuggestions(query: string): DidaTask[] {
        const keyword = (query || "").trim().toLowerCase();
        const currentKeys = new Set<string>();
        if (this.currentTask.id) currentKeys.add(this.currentTask.id);
        if (this.currentTask.didaId) currentKeys.add(this.currentTask.didaId);

        return (this.plugin.settings.tasks || [])
            .filter((task): task is DidaTask => !!task)
            .filter((task) => this.plugin.isTaskListItem(task))
            .filter((task) => !task.parentId)
            .filter((task) => task.status !== 2)
            .filter((task) => !isTaskAbandoned(task))
            .filter((task) => !currentKeys.has(task.id) && !currentKeys.has(task.didaId as string))
            .filter((task) => {
                if (!keyword) return true;
                const projectName = this.plugin.resolveTaskProjectInfo(task).name || "";
                return (task.title || "").toLowerCase().includes(keyword)
                    || projectName.toLowerCase().includes(keyword);
            })
            .slice(0, this.limit);
    }

    renderSuggestion(task: DidaTask, el: HTMLElement): void {
        const title = task.title || this.plugin.t("common.untitledTask");
        const projectName = this.plugin.getProjectDisplayName(this.plugin.resolveTaskProjectInfo(task).name || "");
        el.createDiv({ text: title });
        if (projectName) {
            el.createEl("small", { text: projectName, cls: "dida-task-parent-picker-project" });
        }
    }

    onChooseSuggestion(task: DidaTask): void {
        void this.plugin.reparentTask(this.currentTask, task)
            .then(() => {
                new Notice(this.plugin.t("taskContextMenu.linkedParent", { name: task.title || this.plugin.t("common.untitledTask") }));
                this.plugin.refreshTaskView();
            })
            .catch((error: any) => {
                new Notice(error?.message || this.plugin.t("taskContextMenu.failed", { message: String(error) }));
            });
    }
}
