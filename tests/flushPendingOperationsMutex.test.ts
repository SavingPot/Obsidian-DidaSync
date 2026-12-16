// 回归：批量移动会并发调用 moveTaskToProject → 并发 flushPendingOperations。
// 远端刷写必须串行，否则两轮 flush 会同时快照同一批 outbox operation，重复发送 move 请求。
import { strict as assert } from "assert";
import Module = require("module");

const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === "obsidian") {
        return {
            Notice: class Notice { constructor(_message?: string) { } },
            Platform: { isMobile: false },
            ItemView: class ItemView { },
            Component: class Component { },
            Modal: class Modal { },
            SuggestModal: class SuggestModal { },
            Plugin: class Plugin { },
            PluginSettingTab: class PluginSettingTab { },
            Setting: class Setting { },
            TFile: class TFile { },
            WorkspaceLeaf: class WorkspaceLeaf { },
            getIconIds: () => [],
            normalizePath: (value: string) => value,
            setIcon: () => { },
            setTooltip: () => { }
        };
    }
    if (request === "electron") return {};
    return originalLoad.call(this, request, parent, isMain);
};

const { SyncManager } = require("../src/managers/SyncManager");

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function run() {
    const moveCalls: string[] = [];
    const plugin: any = {
        settings: {
            accessToken: "token",
            tasks: [],
            pendingSyncOperations: [],
            projectCatalog: [
                { id: "p1", name: "项目一", isArchived: false, isLocalOnly: false },
                { id: "p2", name: "项目二", isArchived: false, isLocalOnly: false }
            ],
            projects: [],
            projectIcons: {},
            hiddenProjectKeys: []
        },
        t: (key: string) => key,
        saveSettings: async () => { await tick(); },
        refreshTaskView: () => { },
        apiClient: {
            moveTask: async (_fromProjectId: string, _toProjectId: string, taskId: string) => {
                moveCalls.push(taskId);
                await tick();
            }
        },
        isNoteSyncTaskLike: () => false
    };

    const first = { id: "first", didaId: "remote-first", title: "任务一", status: 0, projectId: "p1", projectName: "项目一", parentId: null };
    const second = { id: "second", didaId: "remote-second", title: "任务二", status: 0, projectId: "p1", projectName: "项目一", parentId: null };
    plugin.settings.tasks = [first, second];

    const service = new SyncManager(plugin);
    const payload = {
        fromProjectId: "p1",
        fromProjectName: "项目一",
        fromParentId: null,
        toProjectId: "p2",
        toProjectName: "项目二",
        toParentId: null
    };
    await service.queueOperation(first, "placement", { ...payload });
    await service.queueOperation(second, "placement", { ...payload });

    const results = await Promise.all([
        service.flushPendingOperations(),
        service.flushPendingOperations()
    ]);

    assert.equal(moveCalls.length, 2, "each task must be moved exactly once");
    assert.deepEqual(moveCalls.slice().sort(), ["remote-first", "remote-second"]);
    assert.equal(results.reduce((sum, result) => sum + result.uploaded, 0), 2, "uploaded must not double count");
    assert.deepEqual(plugin.settings.pendingSyncOperations, [], "outbox should be drained");
}

run().then(() => {
    console.log("flush pending operations mutex tests passed");
});
