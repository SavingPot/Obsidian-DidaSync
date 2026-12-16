const assert = require("assert").strict;
const Module = require("module");

export {};

const noticeMessages: string[] = [];

const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === "obsidian") {
        class Plugin {
            app: any = {};
            manifest: any = {};
            async loadData() { return {}; }
            async saveData(_data: any) { }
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
    const createPlugin = () => {
        const plugin = new DidaFocusPlugin();
        plugin.settings = { accessToken: "" };
        plugin.refreshTaskView = () => { refreshCount++; };
        plugin.updateStatusBar = (text: string) => { statusBarCalls.push(text); };
        return plugin;
    };

    let refreshCount = 0;
    let statusBarCalls: string[] = [];

    // 授权状态必须随 accessToken 实时变化，不能依赖插件加载时的一次性缓存。
    const activationPlugin = createPlugin();
    assert.equal(activationPlugin.isPluginActivated, false);
    activationPlugin.settings.accessToken = "fake-access-token";
    assert.equal(activationPlugin.isPluginActivated, true);
    activationPlugin.settings.accessToken = "";
    assert.equal(activationPlugin.isPluginActivated, false);

    // 未授权时给出配置提示。
    noticeMessages.length = 0;
    await activationPlugin.safeManualSync();
    assert.equal(noticeMessages.length, 1);
    assert.match(noticeMessages[0], /configure/i);
    assert.equal(activationPlugin.isManualSyncing, false);

    // 正常同步：运行中保持忙碌态，结束后恢复，并刷新视图。
    const plugin = createPlugin();
    plugin.settings.accessToken = "fake-access-token";
    refreshCount = 0;
    statusBarCalls = [];
    let seenBusyDuringRun = false;
    plugin.runIntegratedSync = async () => {
        seenBusyDuringRun = plugin.isManualSyncing === true;
        return { outcome: "success", uploaded: 0, downloaded: 0, failedScopes: [], failedOperations: [], cleanupPerformed: false };
    };
    const result = await plugin.safeManualSync();
    assert.equal(seenBusyDuringRun, true);
    assert.equal(result?.outcome, "success");
    assert.equal(plugin.isManualSyncing, false);
    assert.equal(refreshCount, 2);

    // 运行中重复触发不重复启动，也不会卡住忙碌态。
    let releaseRun: (() => void) | null = null;
    const gate = new Promise<void>(resolve => { releaseRun = resolve; });
    let runCount = 0;
    plugin.runIntegratedSync = async () => {
        runCount++;
        await gate;
        return { outcome: "success", uploaded: 0, downloaded: 0, failedScopes: [], failedOperations: [], cleanupPerformed: false };
    };
    const first = plugin.safeManualSync();
    await Promise.resolve();
    await Promise.resolve();
    const second = await plugin.safeManualSync();
    assert.equal(second, undefined);
    assert.equal(runCount, 1);
    releaseRun?.();
    await first;
    assert.equal(plugin.isManualSyncing, false);

    // runIntegratedSync 抛异常时清理忙碌态并提示用户，不能静默无反应。
    noticeMessages.length = 0;
    statusBarCalls = [];
    refreshCount = 0;
    plugin.runIntegratedSync = async () => { throw new Error("boom"); };
    await plugin.safeManualSync();
    assert.equal(plugin.isManualSyncing, false);
    assert.equal(refreshCount, 2);
    assert.ok(statusBarCalls.length > 0);
    assert.ok(noticeMessages.some(message => message.includes("boom")));

    console.log("manual sync tests passed");
}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
