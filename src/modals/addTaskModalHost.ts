import { App, Notice } from "obsidian";
import type DidaFocusPlugin from "../main";
import type { MessageKey, MessageParams } from "../i18n";
import { DidaTask, INBOX_PROJECT_NAME } from "../types";
import { AddTaskModal } from "./AddTaskModal";

/**
 * 「新建任务」弹窗的宿主适配：任务列表（TaskView）与笔记内嵌任务块共用，
 * 差别只在刷新回调、锚点元素和默认日期由宿主提供。
 */
export interface OpenAddTaskModalOptions {
    app: App;
    plugin: DidaFocusPlugin;
    containerEl: HTMLElement;
    t(key: MessageKey, params?: MessageParams): string;
    refresh(): void;
    projectName?: string;
    projectId?: string;
    target?: HTMLElement | null;
    defaultDate?: Date | null;
    heading?: string;
    onCreated?: (task: DidaTask) => void | Promise<void>;
}

export function openAddTaskModal(options: OpenAddTaskModalOptions): void {
    const projectName = options.projectName || INBOX_PROJECT_NAME;
    const projectId = options.projectId || "inbox";
    const projects = options.plugin.getAvailableProjectConfigs().map((project) => ({ id: project.id, name: project.name }));
    new AddTaskModal(options.app, (title, project, schedule) => {
        const pending = options.plugin.addTask(title, project.name, project.id, true, null, schedule);
        // 先刷新宿主，保存与远端创建在后台继续（AGENTS.md §4 第 34 条）
        options.refresh();
        if (!options.onCreated) {
            void pending.catch((error: any) => {
                new Notice(error?.message || options.t("taskView.addTaskFailed"));
            });
            return;
        }
        return pending.then(async (created) => {
            await options.onCreated?.(created);
            options.refresh();
        }).catch((error: any) => {
            new Notice(error?.message || options.t("taskView.addTaskFailed"));
        });
    }, {
        plugin: options.plugin,
        projects: projects.length > 0 ? projects : [{ id: projectId, name: projectName }],
        defaultProjectId: projectId,
        defaultDate: options.defaultDate,
        triggerElement: options.target || null,
        scopeElement: options.containerEl,
        heading: options.heading
    }).open();
}
