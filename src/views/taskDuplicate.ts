import { Notice } from "obsidian";
import type DidaFocusPlugin from "../main";
import { DidaTask } from "../types";

/**
 * 复制任务：任务列表与笔记内嵌任务块共用。
 * 副本先出现在宿主里，本地保存与远端创建在后台继续（AGENTS.md §4 第 34 条）。
 */
export async function duplicateTaskFromHost(
    plugin: DidaFocusPlugin,
    index: number,
    refresh: () => void
): Promise<void> {
    const source = plugin.settings.tasks[index];
    if (!source) return;
    const now = new Date().toISOString();
    const suffix = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const copy: DidaTask = {
        ...source,
        id: suffix(),
        didaId: null,
        status: 0,
        completed: false,
        completedTime: null,
        createdAt: now,
        updatedAt: now,
        etag: null,
        hasLink: false,
        linkPath: undefined,
        remoteDeleted: false,
        syncPlacementPending: false,
        syncPlacementError: undefined,
        abandoned: false,
        tags: Array.isArray(source.tags) ? [...source.tags] : [],
        items: Array.isArray(source.items)
            ? source.items.map((item) => ({ ...item, id: suffix() }))
            : []
    };
    plugin.settings.tasks.push(copy);
    refresh();
    await plugin.saveSettings();

    if (plugin.settings.accessToken) {
        try {
            await plugin.createTaskInDidaList(copy);
            refresh();
        } catch (error: any) {
            new Notice(error?.message || plugin.t("taskContextMenu.failed", { message: String(error) }));
        }
    }
}
