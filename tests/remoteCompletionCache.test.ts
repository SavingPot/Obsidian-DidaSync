// 回归：远端完成广播不能被「已完成」缓存维护挡住。
// 覆盖曾出过的 bug：completedTasks 里有脏条目时，写缓存抛异常，
// TaskSyncService 调用点吞掉异常，mover 等外部插件静默收不到完成事件。

const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

export { };

const outputFile = path.resolve(".tmp-test/remoteCacheMain.js");
require("esbuild").buildSync({
    entryPoints: ["src/main.ts"],
    outfile: outputFile,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "es2018",
    external: ["obsidian", "electron"]
});

class BaseView { }
const obsidianMock = {
    App: BaseView,
    Editor: BaseView,
    ItemView: BaseView,
    MarkdownRenderChild: BaseView,
    Menu: BaseView,
    Modal: BaseView,
    Notice: BaseView,
    Plugin: BaseView,
    PluginSettingTab: BaseView,
    Setting: BaseView,
    SuggestModal: BaseView,
    TFile: BaseView,
    WorkspaceLeaf: BaseView,
    MarkdownView: BaseView,
    EditorView: BaseView,
    Component: BaseView,
    Platform: { isMobile: false, isDesktop: true },
    getIconIds: () => [],
    normalizePath: (value: string) => value,
    requestUrl: async () => ({ status: 200, text: "{}", json: {} }),
    setIcon: () => { },
    setTooltip: () => { },
    debounce: (fn: any) => fn
};

const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === "obsidian") return obsidianMock;
    if (request === "electron") return {};
    return originalLoad.call(this, request, parent, isMain);
};

const { default: DidaFocusPlugin } = require(outputFile);

function makePlugin(settings: Record<string, unknown>) {
    const events: Array<{ name: string; payload: any }> = [];
    const plugin = Object.create(DidaFocusPlugin.prototype);
    plugin.app = { workspace: { trigger: (name: string, payload: any) => events.push({ name, payload }) } };
    plugin.settings = Object.assign(
        { tasks: [], completedTasks: [], completedTaskCacheSegments: [], completedTasksLastFetchedAt: null },
        settings
    );
    return { plugin, events };
}

function makeTask(overrides: Record<string, unknown> = {}) {
    return {
        id: "local1",
        didaId: "6a1b2c3d4e5f60718293a4b6",
        title: "测试任务",
        status: 0,
        projectId: "p1",
        projectName: "项目",
        priority: 0,
        ...overrides
    };
}

function recentIso(minutesAgo: number) {
    return new Date(Date.now() - minutesAgo * 60000).toISOString();
}

async function main() {
    // 正常数据：广播完成事件，同时写入「已完成」缓存。
    {
        const task = makeTask();
        const { plugin, events } = makePlugin({ tasks: [task] });
        plugin.notifyRemoteTaskCompleted(task, recentIso(5));
        assert.deepEqual(events.map((e) => e.name), ["dida-focus:task-completed"]);
        const payload = events[0].payload;
        assert.equal(payload.version, 1);
        assert.equal(payload.didaId, task.didaId);
        assert.equal(payload.origin, "remote");
        assert.equal(payload.completionTimeKnown, true);
        assert.equal(payload.task.title, task.title);
        assert.equal(plugin.settings.completedTasks.length, 1);
        assert.equal(plugin.settings.completedTasks[0].status, 2);
    }

    // 脏缓存条目：广播照常发出，坏条目被清理，新完成写入缓存。
    {
        const task = makeTask({ didaId: "dida-bad-cache" });
        const { plugin, events } = makePlugin({ tasks: [task], completedTasks: [null, { id: "keep", title: "旧任务" }] });
        plugin.notifyRemoteTaskCompleted(task, recentIso(5));
        assert.deepEqual(events.map((e) => e.name), ["dida-focus:task-completed"]);
        const keys = plugin.settings.completedTasks.map((item: any) => item.didaId || item.id);
        assert.deepEqual(keys.sort(), ["dida-bad-cache", "keep"].sort());
    }

    // 未知完成时间：仍广播（completionTimeKnown=false，由 mover 询问用户）。
    {
        const task = makeTask({ didaId: "dida-unknown-time" });
        const { plugin, events } = makePlugin({ tasks: [task] });
        plugin.notifyRemoteTaskCompleted(task, null);
        assert.deepEqual(events.map((e) => e.name), ["dida-focus:task-completed"]);
        assert.equal(events[0].payload.completionTimeKnown, false);
    }

    // 取消完成：广播 uncompleted，并从缓存移除（坏条目同样清理）。
    {
        const task = makeTask({ didaId: "dida-uncomplete" });
        const { plugin, events } = makePlugin({
            tasks: [task],
            completedTasks: [{ didaId: "dida-uncomplete", title: "测试任务", status: 2 }, null]
        });
        plugin.emitTaskUncompletedEvent(task);
        assert.deepEqual(events.map((e) => e.name), ["dida-focus:task-uncompleted"]);
        assert.deepEqual(plugin.settings.completedTasks, []);
    }

    console.log("remote completion cache tests passed");
}

main()
    .catch((error) => {
        console.error(error);
        process.exit(1);
    })
    .finally(() => {
        (Module as any)._load = originalLoad;
    });
