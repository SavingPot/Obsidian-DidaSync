const assert = require("assert").strict;
const Module = require("module");

export {};

const noticeMessages: string[] = [];
let loadDataImpl: () => Promise<any> = async () => null;
let saveCalls: any[] = [];

const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === "obsidian") {
        class Plugin {
            app: any = {};
            manifest: any = {};
            async loadData() { return loadDataImpl(); }
            async saveData(data: any) { saveCalls.push(JSON.parse(JSON.stringify(data))); }
            addSettingTab() { }
            registerView() { }
            addRibbonIcon() { }
            addCommand() { }
        }
        class Modal { }
        class SuggestModal { }
        class ItemView { }
        class Component { }
        class MarkdownRenderChild { }
        class PluginSettingTab { }
        class Setting {
            setName() { return this; }
            setDesc() { return this; }
            addText() { return this; }
            addTextArea() { return this; }
            addToggle() { return this; }
            addButton() { return this; }
            addDropdown() { return this; }
            addSlider() { return this; }
        }
        class TFile { }
        class Menu {
            setUseNativeMenu() { return this; }
            addItem() { return this; }
            showAtMouseEvent() { }
        }
        return {
            Plugin,
            Modal,
            SuggestModal,
            ItemView,
            Component,
            MarkdownRenderChild,
            PluginSettingTab,
            Setting,
            TFile,
            Menu,
            Notice: class Notice { constructor(message?: string) { if (message) noticeMessages.push(message); } },
            Platform: { isMobile: false },
            getLanguage: () => "en",
            normalizePath: (value: string) => value,
            getIconIds: () => ["lucide-inbox", "lucide-list-checks"],
            setIcon: () => { }
        };
    }
    return originalLoad.call(this, request, parent, isMain);
};

async function run() {
    const DidaFocusPlugin = require("../src/main").default;
    const originalWarn = console.warn;
    const warnings: string[] = [];
    console.warn = (...args: any[]) => { warnings.push(args.map(String).join(" ")); };

    const createPlugin = (options: { exists?: boolean | (() => Promise<boolean>); } = {}) => {
        const plugin = new DidaFocusPlugin();
        plugin.manifest = { dir: ".obsidian/plugins/dida-focus" };
        plugin.app = {
            vault: {
                adapter: {
                    exists: async (path: string) => {
                        if (typeof options.exists === "function") return options.exists();
                        return options.exists === true;
                    }
                }
            }
        };
        return plugin;
    };

    try {
        // 已有 data.json 但 loadData 返回 null：本次会话绝不写回默认值覆盖原文件。
        let checkedPath = "";
        let checkedSensitive = false;
        loadDataImpl = async () => null;
        saveCalls = [];
        noticeMessages.length = 0;
        const blockedPlugin = createPlugin({
            exists: async () => true
        });
        const originalExists = blockedPlugin.app.vault.adapter.exists;
        blockedPlugin.app.vault.adapter.exists = async (path: string, sensitive?: boolean) => {
            checkedPath = path;
            checkedSensitive = sensitive === true;
            return originalExists(path);
        };
        await blockedPlugin.loadSettings();
        assert.equal(checkedPath, ".obsidian/plugins/dida-focus/data.json");
        assert.equal(checkedSensitive, false);
        assert.equal(blockedPlugin._settingsWritesBlocked, true);
        assert.equal(saveCalls.length, 0, "load must not overwrite existing data with defaults");
        assert.equal(noticeMessages.length, 1, "user should be warned about paused saving");
        assert.match(noticeMessages[0], /data\.json/);
        assert.ok(warnings.some((line) => line.includes("data.json")), "warning should be logged");
        assert.deepEqual(blockedPlugin.settings.tasks, []);
        await blockedPlugin.saveSettings();
        assert.equal(saveCalls.length, 0, "later saves must stay blocked for this session");

        // loadData 抛错同样按未读到处理。
        loadDataImpl = async () => { throw new Error("read failed"); };
        saveCalls = [];
        const throwingPlugin = createPlugin({ exists: false });
        await throwingPlugin.loadSettings();
        assert.equal(throwingPlugin._settingsWritesBlocked, true);
        assert.equal(saveCalls.length, 0);

        // 非对象 JSON（数组）也属于无效数据。
        loadDataImpl = async () => [];
        saveCalls = [];
        const arrayPlugin = createPlugin({ exists: true });
        await arrayPlugin.loadSettings();
        assert.equal(arrayPlugin._settingsWritesBlocked, true);
        assert.equal(saveCalls.length, 0);

        // 无法确认文件是否存在时保守处理：阻止写入。
        loadDataImpl = async () => null;
        saveCalls = [];
        const unknownPlugin = createPlugin({ exists: async () => { throw new Error("stat failed"); } });
        await unknownPlugin.loadSettings();
        assert.equal(unknownPlugin._settingsWritesBlocked, true);
        assert.equal(saveCalls.length, 0);

        // 全新安装（没有 data.json）：不进入拦截状态，后续保存正常放行。
        loadDataImpl = async () => null;
        saveCalls = [];
        noticeMessages.length = 0;
        const freshPlugin = createPlugin({ exists: false });
        await freshPlugin.loadSettings();
        assert.equal(freshPlugin._settingsWritesBlocked, false);
        assert.equal(noticeMessages.length, 0);
        const freshSaveCount = saveCalls.length;
        freshPlugin.settings.uiLanguage = "zh";
        await freshPlugin.saveSettings();
        assert.equal(saveCalls.length, freshSaveCount + 1);
        assert.equal(saveCalls[saveCalls.length - 1].uiLanguage, "zh");

        // 合法设置照常迁移并保存，且 loadSettings 会重置之前的拦截状态。
        loadDataImpl = async () => ({ tasks: [], completedTasks: [], customFlag: "keep-me" });
        saveCalls = [];
        await blockedPlugin.loadSettings();
        assert.equal(blockedPlugin._settingsWritesBlocked, false);
        assert.ok(saveCalls.length >= 1, "valid settings should still be persisted after migrations");
        assert.equal(saveCalls[saveCalls.length - 1].customFlag, "keep-me");
    } finally {
        console.warn = originalWarn;
    }

    console.log("settings load protection tests passed");
}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
