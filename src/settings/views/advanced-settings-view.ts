import { App, Notice, Setting } from "obsidian";
import DidaFocusPlugin from "../../main";
import { normalizeChinaHolidayCache } from "../../chinaHolidays";
import { AbstractSettingsView } from "./abstract-settings-view";

export class AdvancedSettingsView extends AbstractSettingsView {
    constructor(app: App, plugin: DidaFocusPlugin) {
        super(app, plugin);
    }

    render(containerEl: HTMLElement): void {
        containerEl.createEl("h3", { text: this.t("settings.advanced.heading.maintenance") });

        const cleanInfo = containerEl.createDiv("dida-settings-info dida-settings-info--muted");
        cleanInfo.setText(this.t("settings.advanced.cleanInfo"));

        const autoCleanSetting = new Setting(containerEl)
            .setName(this.t("settings.advanced.autoClean.name"))
            .setDesc(this.t("settings.advanced.autoClean.desc"))
            .addToggle((toggle) => toggle
                .setValue(this.plugin.settings.autoCleanCompletedTasks)
                .onChange(async (value) => {
                    this.plugin.settings.autoCleanCompletedTasks = value;
                    await this.plugin.saveSettings();
                }));
        this.addReloadNote(autoCleanSetting, this.t("settings.reloadNote.toggle"));

        const autoCleanIntervalSetting = new Setting(containerEl)
            .setName(this.t("settings.advanced.cleanInterval.name"))
            .setDesc(this.t("settings.advanced.cleanInterval.desc"))
            .addDropdown((dropdown) => {
                for (let month = 1; month <= 12; month++) {
                    dropdown.addOption(month.toString(), this.t("settings.advanced.cleanInterval.months", { count: month }));
                }
                dropdown
                    .setValue(this.plugin.settings.autoCleanInterval.toString())
                    .onChange(async (value) => {
                        this.plugin.settings.autoCleanInterval = parseInt(value, 10);
                        await this.plugin.saveSettings();
                    });
            });
        this.addReloadNote(autoCleanIntervalSetting, this.t("settings.reloadNote.change"));

        let refreshingHolidays = false;
        new Setting(containerEl)
            .setName(this.t("settings.advanced.holidays.name"))
            .setDesc(this.buildHolidayStatusDesc())
            .addButton((button) => button
                .setButtonText(this.t("settings.advanced.holidays.button"))
                .onClick(async () => {
                    if (refreshingHolidays) return;
                    refreshingHolidays = true;
                    button.setDisabled(true);
                    button.setButtonText(this.t("settings.advanced.holidays.refreshing"));
                    try {
                        const outcome = await this.plugin.refreshChinaHolidays(true);
                        if (outcome.updatedYears.length > 0) {
                            new Notice(this.t("settings.advanced.holidays.updated"));
                        } else if (outcome.failedYears.length > 0) {
                            new Notice(this.t("settings.advanced.holidays.failed"));
                        } else {
                            new Notice(this.t("settings.advanced.holidays.unchanged"));
                        }
                    } catch (e) {
                        new Notice(this.t("settings.advanced.holidays.failed"));
                    } finally {
                        refreshingHolidays = false;
                        this.plugin.refreshOpenSettingsTab("advanced");
                    }
                }));

        containerEl.createEl("h3", { text: this.t("settings.advanced.heading.reset") });

        const resetInfo = containerEl.createDiv("dida-settings-info dida-settings-info--warning");
        resetInfo.setText(this.t("settings.advanced.resetInfo"));

        new Setting(containerEl)
            .setName(this.t("settings.advanced.reset.name"))
            .setDesc(this.t("settings.advanced.reset.desc"))
            .addButton((button) => button
                .setButtonText(this.t("settings.advanced.reset.button"))
                .setWarning()
                .onClick(async () => {
                    if (!this.plugin.settings.accessToken) {
                        new Notice(this.t("error.oauthRequired"));
                        return;
                    }

                    if (confirm(this.t("settings.advanced.reset.confirm"))) {
                        this.plugin.settings.tasks = [];
                        await this.plugin.saveSettings();
                        await this.plugin.syncManager.syncFromDidaList();
                    }
                }));
    }

    private buildHolidayStatusDesc(): string {
        const cache = normalizeChinaHolidayCache(this.plugin.settings.chinaHolidayCache);
        const years = Object.keys(cache.years)
            .map((key) => Number(key))
            .filter((year) => Number.isFinite(year))
            .sort((a, b) => a - b);
        const yearsText = years.length > 0
            ? years.join(", ")
            : this.t("settings.advanced.holidays.none");
        const checkedDate = cache.lastCheckedAt ? new Date(cache.lastCheckedAt) : null;
        const checkedText = checkedDate && !Number.isNaN(checkedDate.getTime())
            ? checkedDate.toLocaleString()
            : this.t("settings.advanced.holidays.never");
        return this.t("settings.advanced.holidays.desc", { years: yearsText, checked: checkedText });
    }
}
