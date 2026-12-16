import { App } from "obsidian";
import DidaFocusPlugin from "../../main";
import { AbstractSettingsView } from "./abstract-settings-view";
import { GuideSettingsView } from "./guide-settings-view";
import { OAuthSettingsView } from "./oauth-settings-view";

/**
 * 指南与 OAuth 合并页：指南在前、授权在后。
 * 新用户打开设置就会先看到指南，不会因为默认停在 OAuth 页而错过。
 */
export class GuideOAuthSettingsView extends AbstractSettingsView {
    constructor(app: App, plugin: DidaFocusPlugin) {
        super(app, plugin);
    }

    render(containerEl: HTMLElement): void {
        new GuideSettingsView(this.app, this.plugin).render(containerEl);

        // 用固定高度的占位元素留白，避免 h3 外边距被 Obsidian 的样式/合并规则吃掉。
        containerEl.createDiv({ cls: "dida-settings-section-gap" });

        // 独立包裹一层：OAuth 视图切换区域时会清空自己的容器并重绘，
        // 用专属容器可以避免把上方的指南一起清掉。
        const oauthSection = containerEl.createDiv({ cls: "dida-settings-oauth-section" });
        new OAuthSettingsView(this.app, this.plugin).render(oauthSection);
    }
}
