import type DidaFocusPlugin from "../main";
import type { MessageKey, MessageParams } from "../i18n";
import { TaskTagMenu, collectExistingTags } from "./TaskTagMenu";
import { TaskMenuBase, addProjectMenuItems } from "./TaskMenuBase";

export interface TaskComposerMenuProject {
    id: string;
    name: string;
}

export interface TaskComposerMenuOptions {
    plugin: DidaFocusPlugin;
    /** 触发菜单的按钮；在它上面按下指针时不自动关闭，交给按钮自己的 click 做开关。 */
    anchor: HTMLElement;
    projects: TaskComposerMenuProject[];
    /** 只显示需要的分区（默认全部显示）。 */
    sections?: { priority?: boolean; project?: boolean; tags?: boolean };
    /** 分类直接在根层展示（详细输入框的文件夹按钮用），不再套一层「分类」菜单项。 */
    inlineProject?: boolean;
    getPriority: () => number;
    onPriorityChange: (priority: number) => void;
    getProjectId: () => string;
    onProjectChange: (projectId: string) => void;
    getTags: () => string[];
    onTagsChange: (tags: string[]) => void;
    onClose?: () => void;
}

/**
 * 创建任务输入框的下拉选项浮层。
 *
 * 复用 `TaskMenuBase`（与任务列表右键菜单同一套骨架）和 `addProjectMenuItems`
 * （与「移动到」二级菜单同一套清单项），保证两处菜单的图标 / 勾选 / 禁用一致。
 * 详细输入框只借用其中的优先级分区或分类列表（日期、标签已有独立按钮）。
 */
export class TaskComposerMenu extends TaskMenuBase {
    constructor(private options: TaskComposerMenuOptions) {
        super();
    }

    private t(key: MessageKey, params?: MessageParams): string {
        return this.options.plugin.t(key, params);
    }

    protected onMenuClosed(): void {
        this.options.onClose?.();
    }

    open(): void {
        const root = this.createRoot("dida-task-context-menu dida-task-composer-menu", this.options.anchor);

        const sections = this.options.sections || {};
        const showPriority = sections.priority !== false;
        const showProject = sections.project !== false;
        const showTags = sections.tags !== false;
        const inlineProject = showProject && this.options.inlineProject === true;

        if (showPriority) this.renderPrioritySection(root);
        if (inlineProject) {
            if (showPriority) this.addSeparator(root);
            this.renderProjectItems(root);
        } else if (showProject) {
            if (showPriority) this.addSeparator(root);
            this.addProjectItem(root);
        }
        if (showTags) {
            if (!showProject && showPriority) this.addSeparator(root);
            this.addTagsItem(root);
        }

        if (showPriority && !showProject && !showTags) root.addClass("is-priority-only");
        if (inlineProject && !showPriority && !showTags) root.addClass("is-project-only");

        this.placeBelowAnchor(root, this.options.anchor);
        this.activateRoot(root);
    }

    protected buildSubmenu(kind: string, submenu: HTMLElement): void {
        if (kind !== "project") return;
        this.renderProjectItems(submenu);
    }

    // ---------------------------------------------------------------- sections

    private renderPrioritySection(root: HTMLElement): void {
        this.addLabel(root, this.t("taskContextMenu.priority"));
        const row = root.createDiv("dida-task-context-quick-row");
        row.addEventListener("pointerenter", () => this.closeSubmenu());

        const current = this.options.getPriority();
        const options: Array<{ value: number; label: string; color: string }> = [
            { value: 5, label: this.t("taskContextMenu.priorityHigh"), color: "is-priority-high" },
            { value: 3, label: this.t("taskContextMenu.priorityMedium"), color: "is-priority-medium" },
            { value: 1, label: this.t("taskContextMenu.priorityLow"), color: "is-priority-low" },
            { value: 0, label: this.t("taskContextMenu.priorityNone"), color: "is-priority-none" }
        ];
        options.forEach((option) => {
            const btn = this.addIconButton(row, "flag", option.label, current === option.value, () => {
                this.options.onPriorityChange(option.value);
                this.close();
            });
            btn.addClass(option.color);
        });
    }

    private addProjectItem(root: HTMLElement): void {
        const project = this.getCurrentProject();
        this.addMenuItem(root, {
            icon: project
                ? this.options.plugin.getProjectIconName(project.id, project.name)
                : "folder",
            label: project
                ? `${this.t("taskView.composerProjectLabel")}: ${this.options.plugin.getProjectDisplayName(project.name)}`
                : this.t("taskView.composerProjectLabel"),
            submenu: "project"
        });
    }

    private addTagsItem(root: HTMLElement): void {
        const tags = this.options.getTags();
        const item = this.addMenuItem(root, {
            icon: "tag",
            label: tags.length
                ? `${this.t("taskContextMenu.tags")}: ${tags.join(", ")}`
                : this.t("taskContextMenu.tags"),
            checked: tags.length > 0
        });
        item.onclick = (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.editTags(item);
        };
    }

    private renderProjectItems(parent: HTMLElement): void {
        addProjectMenuItems(this, parent, {
            projects: this.options.projects,
            currentProjectId: this.options.getProjectId(),
            emptyLabel: this.t("taskContextMenu.parentPickerEmpty"),
            getLabel: (project) => this.options.plugin.getProjectDisplayName(project.name),
            getIcon: (project) => this.options.plugin.getProjectIconName(project.id, project.name),
            onSelect: (project) => {
                this.options.onProjectChange(project.id);
                this.close();
            }
        });
    }

    // ---------------------------------------------------------------- tags

    private editTags(anchor: HTMLElement): void {
        const initial = this.options.getTags();
        const rect = anchor.getBoundingClientRect();
        this.close();
        new TaskTagMenu({
            plugin: this.options.plugin,
            anchorRect: rect,
            initialTags: initial,
            existingTags: collectExistingTags(this.options.plugin),
            onChange: (tags) => {
                this.options.onTagsChange(tags);
            }
        }).open();
    }

    private getCurrentProject(): TaskComposerMenuProject | undefined {
        const currentId = this.options.getProjectId();
        return this.options.projects.find((project) => project.id === currentId) || this.options.projects[0];
    }
}
