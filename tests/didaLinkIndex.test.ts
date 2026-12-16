// 回归：任务详情的「关联 markdown」必须查常驻索引，不能每次打开都全库读取。
import { strict as assert } from "assert";
import Module = require("module");

class MockTFile {
    path: string;
    extension = "md";
    basename: string;

    constructor(path: string) {
        this.path = path;
        this.basename = path.replace(/\.md$/, "");
    }
}

const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === "obsidian") {
        return {
            Notice: class Notice { constructor(_message?: string) { } },
            Platform: { isMobile: true },
            ItemView: class ItemView { },
            Component: class Component { },
            MarkdownRenderChild: class MarkdownRenderChild { },
            Modal: class Modal { },
            SuggestModal: class SuggestModal { },
            Plugin: class Plugin { },
            PluginSettingTab: class PluginSettingTab { },
            Setting: class Setting { },
            TFile: MockTFile,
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

const DidaFocusPlugin = require("../src/main").default;

async function run() {
    const contents = new Map<string, string>([
        ["a.md", "- [ ] 任务一 [🔗Dida](obsidian://dida-task?didaId=id1)"],
        ["b.md", "- [ ] 任务二 [🔗Dida](obsidian://dida-task?didaId=id2)"],
        ["c.md", "没有关联任务"]
    ]);
    const files = ["a.md", "b.md", "c.md"].map((path) => new MockTFile(path));
    let reads = 0;

    const plugin: any = new DidaFocusPlugin();
    plugin.refreshTaskView = () => { };
    plugin.app = {
        vault: {
            getMarkdownFiles: () => files,
            cachedRead: async (file: MockTFile) => {
                reads++;
                return contents.get(file.path) || "";
            },
            getAbstractFileByPath: (path: string) => files.find((file) => file.path === path) || null
        }
    };

    const first = await plugin.findFilesWithDidaId("id1");
    assert.deepEqual(first.map((file: MockTFile) => file.path), ["a.md"]);
    assert.equal(reads, files.length, "first lookup should build the index once");

    const readsAfterBuild = reads;
    const second = await plugin.findFilesWithDidaId("id1");
    assert.deepEqual(second.map((file: MockTFile) => file.path), ["a.md"]);
    assert.equal(reads, readsAfterBuild, "later lookups must not rescan the vault");

    // 索引随文件修改增量更新，详情里的链接信息不会停留在旧结果。
    contents.set("b.md", "- [ ] 任务二也关联一 [🔗Dida](obsidian://dida-task?didaId=id1)");
    await plugin.updateDidaLinkIndexForFile(files[1]);
    const updated = await plugin.findFilesWithDidaId("id1");
    assert.deepEqual(updated.map((file: MockTFile) => file.path).sort(), ["a.md", "b.md"]);

    const missing = await plugin.findFilesWithDidaId("id-missing");
    assert.deepEqual(missing, []);
}

run().then(() => {
    console.log("dida link index tests passed");
});
