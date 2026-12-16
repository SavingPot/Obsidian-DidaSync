import { App, Platform, PluginSettingTab } from "obsidian";
import DidaFocusPlugin from "../main";
import { AbstractSettingsView } from "./views/abstract-settings-view";
import { SyncSettingsView } from "./views/sync-settings-view";
import { UISettingsView } from "./views/ui-settings-view";
import { AdvancedSettingsView } from "./views/advanced-settings-view";
import { GuideOAuthSettingsView } from "./views/guide-oauth-settings-view";

class LazyMcpSettingsView extends AbstractSettingsView {
    render(containerEl: HTMLElement): void {
        containerEl.createDiv({ text: this.plugin.t("settings.tab.loadingMcp"), cls: "dida-settings-info" });
        void import("./views/mcp-settings-view").then(({ McpSettingsView }) => {
            containerEl.empty();
            new McpSettingsView(this.app, this.plugin).render(containerEl);
        });
    }
}

export class DidaFocusSettingTab extends PluginSettingTab {
    plugin: DidaFocusPlugin;
    private activeTab = "oauth";

    constructor(app: App, plugin: DidaFocusPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display() {
        const { containerEl } = this;
        containerEl.empty();
        containerEl.addClass("dida-settings-container");
        containerEl.addClass("dida-settings-shell");

        // 左侧 Tab 菜单
        const tabsContainer = containerEl.createDiv({ cls: "dida-settings-tabs dida-settings-tabs-nav" });
        
        // 右侧内容区域
        const contentContainer = containerEl.createDiv({ cls: "dida-settings-content dida-settings-content-panel" });

        const tabs = [
            // 指南与授权放在同一个 Tab：指南在前，新装用户一进设置就能看到。
            { id: "oauth", name: this.plugin.t("settings.tab.start"), view: new GuideOAuthSettingsView(this.app, this.plugin) },
            { id: "sync", name: this.plugin.t("settings.tab.sync"), view: new SyncSettingsView(this.app, this.plugin) },
            { id: "ui", name: this.plugin.t("settings.tab.views"), view: new UISettingsView(this.app, this.plugin) },
            ...(Platform.isMobile ? [] : [{ id: "mcp", name: "MCP", view: new LazyMcpSettingsView(this.app, this.plugin) }]),
            { id: "advanced", name: this.plugin.t("settings.tab.advanced"), view: new AdvancedSettingsView(this.app, this.plugin) }
        ];
        if (!tabs.some(tab => tab.id === this.activeTab)) {
            this.activeTab = "oauth";
        }

        tabs.forEach(tab => {
            const tabEl = tabsContainer.createDiv({ cls: "dida-settings-tab-item" });
            if (this.activeTab === tab.id) {
                tabEl.addClass("active");
            }
            
            tabEl.setText(tab.name);
            
            tabEl.onclick = () => {
                this.activeTab = tab.id;
                // 更新选中状态
                tabsContainer.querySelectorAll(".dida-settings-tab-item").forEach(el => el.removeClass("active"));
                tabEl.addClass("active");
                // 重新渲染内容
                this.renderContent(contentContainer, tab.view);
            };
        });

        // 初始渲染
        const activeView = tabs.find(t => t.id === this.activeTab)?.view;
        if (activeView) {
            this.renderContent(contentContainer, activeView);
        }
    }

    private renderContent(container: HTMLElement, view: AbstractSettingsView) {
        container.empty();
        view.render(container);
    }

    openTab(tabId: string) {
        this.activeTab = tabId;
        this.display();
    }

    /**
     * 设置页已打开时重绘当前 Tab（认证成功等后台状态变化后调用）。
     * 已关闭则不做事，避免在脱离文档的容器上渲染。
     */
    refreshIfOpen(tabId?: string) {
        if (!this.containerEl?.isConnected) return;
        if (tabId && this.activeTab !== tabId) return;
        this.display();
    }
}
