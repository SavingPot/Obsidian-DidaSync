import { App, Platform, Setting } from "obsidian";
import DidaFocusPlugin from "../../main";
import { AbstractSettingsView } from "./abstract-settings-view";

const USER_GUIDE_URL_ZH = "https://github.com/SavingPot/Obsidian-DidaFocus/blob/main/docs/USER_GUIDE_ZH.md";
const USER_GUIDE_URL_EN = "https://github.com/SavingPot/Obsidian-DidaFocus/blob/main/docs/USER_GUIDE_EN.md";

export class GuideSettingsView extends AbstractSettingsView {
    constructor(app: App, plugin: DidaFocusPlugin) {
        super(app, plugin);
    }

    render(containerEl: HTMLElement): void {
        // 默认折叠：老用户不会被指南占满屏幕；新用户看到标题即可展开。
        const guide = containerEl.createEl("details", { cls: "dida-settings-guide" });
        guide.createEl("summary", {
            cls: "dida-settings-guide-summary",
            text: this.t("settings.guide.title")
        });

        const guideBody = guide.createDiv({ cls: "dida-settings-guide-body" });
        guideBody.createDiv({
            cls: "dida-settings-info dida-settings-info--primary",
            text: this.t("settings.guide.intro")
        });

        // 「开始同步任务」的下一步就是本页下方的 OAuth 配置，不再单独放跳转按钮。
        this.addGuideItem(guideBody, this.t("settings.guide.start.name"), this.t("settings.guide.start.desc"));
        this.addGuideItem(guideBody, this.t("settings.guide.markdown.name"), this.t("settings.guide.markdown.desc"), this.t("settings.guide.goSync"), () => this.plugin.settingTab.openTab("sync"));
        this.addGuideItem(guideBody, this.t("settings.guide.notesToDaily.name"), this.t("settings.guide.notesToDaily.desc"), this.t("settings.guide.goSync"), () => this.plugin.settingTab.openTab("sync"));
        this.addGuideItem(guideBody, this.t("settings.guide.didaNotes.name"), this.t("settings.guide.didaNotes.desc"), this.t("settings.guide.goSync"), () => this.plugin.settingTab.openTab("sync"));
        this.addGuideItem(guideBody, this.t("settings.guide.schedule.name"), this.t("settings.guide.schedule.desc"), this.t("settings.guide.goViews"), () => this.plugin.settingTab.openTab("ui"));
        this.addGuideItem(guideBody, this.t("settings.guide.ai.name"), this.t("settings.guide.ai.desc"), this.t("settings.guide.goMcp"), () => this.plugin.settingTab.openTab("mcp"), true);

        const guideUrl = this.plugin.getUiLanguage() === "zh" ? USER_GUIDE_URL_ZH : USER_GUIDE_URL_EN;
        const link = guideBody.createEl("a", { text: this.t("settings.guide.openFullGuide"), href: guideUrl, cls: "dida-settings-guide-link" });
        link.setAttr("target", "_blank");
        link.setAttr("rel", "noopener");
    }

    private addGuideItem(containerEl: HTMLElement, name: string, description: string, buttonText?: string, onClick?: () => void, desktopOnly = false): void {
        const setting = new Setting(containerEl)
            .setName(name)
            .setDesc(desktopOnly && Platform.isMobile ? `${description}${this.t("settings.guide.mcpDesktopOnly")}` : description);
        if (buttonText && onClick && (!desktopOnly || !Platform.isMobile)) {
            setting.addButton((button) => button.setButtonText(buttonText).onClick(onClick));
        }
    }
}
