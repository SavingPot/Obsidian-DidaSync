import { App, Notice, Setting } from "obsidian";
import DidaFocusPlugin from "../../main";
import { DEFAULT_SETTINGS } from "../../types";
import { normalizePomodoroPresetMinutes } from "../../utils";
import { DEFAULT_INBOX_COLOR, normalizeProjectColor } from "../../projectColor";
import { normalizeCalendarColorMode } from "../../calendarColor";
import { MessageKey, MessageParams } from "../../i18n";
import { TASK_DATE_FILTER_LABEL_KEYS, TASK_DATE_FILTER_TAB_VALUES, TaskDateFilterTabValue } from "../../taskDateFilter";
import { AbstractSettingsView } from "./abstract-settings-view";

export class UISettingsView extends AbstractSettingsView {
    constructor(app: App, plugin: DidaFocusPlugin) {
        super(app, plugin);
    }

    render(containerEl: HTMLElement): void {
        const t = (key: MessageKey, params?: MessageParams) => this.t(key, params);
        const generalSection = this.addSection(containerEl, t("settings.views.generalHeading"), { open: true });
        const languageSetting = new Setting(generalSection)
            .setName(t("settings.language.name"))
            .setDesc(t("settings.language.desc"))
            .addDropdown(dropdown => dropdown
                .addOption("auto", t("settings.language.auto"))
                .addOption("en", t("settings.language.en"))
                .addOption("zh", t("settings.language.zh"))
                .setValue(this.plugin.settings.uiLanguage || "auto")
                .onChange(async value => {
                    this.plugin.settings.uiLanguage = value as any;
                    await this.plugin.saveSettings();
                    new Notice(t("settings.language.reloadNotice"));
                }));
        this.addReloadNote(languageSetting, t("settings.reloadNote.change"));
        const sidebarSection = this.addSection(containerEl, t("settings.views.sidebarHeading"), { open: true });
        new Setting(sidebarSection).setName(t("settings.views.showTimeline.name")).setDesc(t("settings.views.showTimeline.desc")).addToggle(toggle => toggle.setValue(this.plugin.settings.showTimelineEntry !== false).onChange(async value => {
            this.plugin.settings.showTimelineEntry = value;
            await this.plugin.saveSettings();
            this.plugin.updateOptionalEntryVisibility();
            this.plugin.refreshTaskView();
        }));
        new Setting(sidebarSection).setName(t("settings.views.showPomodoro.name")).setDesc(t("settings.views.showPomodoro.desc")).addToggle(toggle => toggle.setValue(this.plugin.settings.showPomodoroEntry !== false).onChange(async value => {
            this.plugin.settings.showPomodoroEntry = value;
            await this.plugin.saveSettings();
            this.plugin.refreshTaskView();
        }));
        new Setting(sidebarSection).setName(t("settings.views.showTaskViewHeaderLogo.name")).setDesc(t("settings.views.showTaskViewHeaderLogo.desc")).addToggle(toggle => toggle.setValue(this.plugin.settings.showTaskViewHeaderLogo !== false).onChange(async value => {
            this.plugin.settings.showTaskViewHeaderLogo = value;
            await this.plugin.saveSettings();
            this.plugin.refreshTaskView();
        }));
        const noteBlockSection = this.addSection(containerEl, t("settings.views.noteBlockHeading"), { open: false });
        new Setting(noteBlockSection).setName(t("settings.views.defaultViewMode.name")).setDesc(t("settings.views.defaultViewMode.desc")).addDropdown(d => d.addOption("task", t("settings.views.viewMode.task")).addOption("timeblock", t("settings.views.viewMode.timeblock")).setValue(this.plugin.settings.defaultViewMode || "task").onChange(async value => {
            this.plugin.settings.defaultViewMode = value as any;
            await this.plugin.saveSettings();
        }));
        const taskListSection = this.addSection(containerEl, t("settings.views.taskListHeading"), { open: false });
        new Setting(taskListSection).setName(t("settings.views.autoSelectTitle.name")).setDesc(t("settings.views.autoSelectTitle.desc")).addToggle(toggle => toggle.setValue(this.plugin.settings.autoSelectTaskTitleOnOpen === true).onChange(async value => {
            this.plugin.settings.autoSelectTaskTitleOnOpen = value;
            await this.plugin.saveSettings();
        }));
        new Setting(taskListSection).setName(t("settings.views.composerStyleDesktop.name")).setDesc(t("settings.views.composerStyleDesktop.desc")).addDropdown(dropdown => dropdown
            .addOption("compact", t("settings.views.composerStyle.compact"))
            .addOption("detailed", t("settings.views.composerStyle.detailed"))
            .setValue(this.plugin.settings.taskComposerStyleDesktop === "detailed" ? "detailed" : "compact")
            .onChange(async value => {
                this.plugin.settings.taskComposerStyleDesktop = value === "detailed" ? "detailed" : "compact";
                await this.plugin.saveSettings();
                this.plugin.refreshTaskView();
            }));
        new Setting(taskListSection).setName(t("settings.views.composerStyleMobile.name")).setDesc(t("settings.views.composerStyleMobile.desc")).addDropdown(dropdown => dropdown
            .addOption("compact", t("settings.views.composerStyle.compact"))
            .addOption("detailed", t("settings.views.composerStyle.detailed"))
            .setValue(this.plugin.settings.taskComposerStyleMobile === "compact" ? "compact" : "detailed")
            .onChange(async value => {
                this.plugin.settings.taskComposerStyleMobile = value === "compact" ? "compact" : "detailed";
                await this.plugin.saveSettings();
                this.plugin.refreshTaskView();
            }));
        new Setting(taskListSection).setName(t("settings.views.hideAllDayTimeRange.name")).setDesc(t("settings.views.hideAllDayTimeRange.desc")).addToggle(toggle => toggle.setValue(this.plugin.settings.hideAllDayTimeRange === true).onChange(async value => {
            this.plugin.settings.hideAllDayTimeRange = value;
            await this.plugin.saveSettings();
            this.plugin.refreshTaskView();
        }));
        new Setting(taskListSection).setName(t("settings.views.showQuickDateFilters.name")).setDesc(t("settings.views.showQuickDateFilters.desc")).addToggle(toggle => toggle.setValue(this.plugin.settings.showQuickDateFilters !== false).onChange(async value => {
            this.plugin.settings.showQuickDateFilters = value;
            await this.plugin.saveSettings();
            this.plugin.refreshTaskView();
        }));
        new Setting(taskListSection).setName(t("settings.views.defaultDateFilter.name")).setDesc(t("settings.views.defaultDateFilter.desc")).addDropdown(dropdown => {
            TASK_DATE_FILTER_TAB_VALUES.forEach(value => dropdown.addOption(value, t(TASK_DATE_FILTER_LABEL_KEYS[value])));
            const current = this.plugin.settings.defaultDateFilter;
            dropdown.setValue(current && TASK_DATE_FILTER_TAB_VALUES.includes(current) ? current : "").onChange(async value => {
                this.plugin.settings.defaultDateFilter = value as TaskDateFilterTabValue;
                await this.plugin.saveSettings();
            });
        });
        new Setting(taskListSection).setName(t("settings.views.includeOverdueInToday.name")).setDesc(t("settings.views.includeOverdueInToday.desc")).addToggle(toggle => toggle.setValue(this.plugin.settings.includeOverdueInTodayFilter !== false).onChange(async value => {
            this.plugin.settings.includeOverdueInTodayFilter = value;
            await this.plugin.saveSettings();
            this.plugin.refreshTaskView();
        }));
        new Setting(taskListSection).setName(t("settings.views.showAllTaskLists.name")).setDesc(t("settings.views.showAllTaskLists.desc")).addToggle(toggle => toggle.setValue(this.plugin.settings.showAllTaskLists !== false).onChange(async value => {
            this.plugin.settings.showAllTaskLists = value;
            await this.plugin.saveSettings();
            this.plugin.refreshTaskView();
        }));
        new Setting(taskListSection).setName(t("settings.views.showAbandonedList.name")).setDesc(t("settings.views.showAbandonedList.desc")).addToggle(toggle => toggle.setValue(this.plugin.settings.showAbandonedList !== false).onChange(async value => {
            this.plugin.settings.showAbandonedList = value;
            await this.plugin.saveSettings();
            this.plugin.refreshTaskView();
        }));
        new Setting(taskListSection).setName(t("settings.views.showDeletedList.name")).setDesc(t("settings.views.showDeletedList.desc")).addToggle(toggle => toggle.setValue(this.plugin.settings.showDeletedList !== false).onChange(async value => {
            this.plugin.settings.showDeletedList = value;
            await this.plugin.saveSettings();
            this.plugin.refreshTaskView();
        }));

        // 收集箱颜色：开放 API 不提供（云端没有任何字段），只能手动设置；默认关闭，开启后才应用
        let inboxColorPicker: { setValue: (value: string) => any; setDisabled: (disabled: boolean) => any } | null = null;
        let inboxColorReset: { setDisabled: (disabled: boolean) => any } | null = null;
        const applyInboxColorEnabledState = (enabled: boolean) => {
            inboxColorPicker?.setDisabled(!enabled);
            inboxColorReset?.setDisabled(!enabled);
        };
        new Setting(taskListSection)
            .setName(t("settings.views.inboxColorEnabled.name"))
            .setDesc(t("settings.views.inboxColorEnabled.desc"))
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.showInboxColor === true)
                .onChange(async value => {
                    this.plugin.settings.showInboxColor = value;
                    await this.plugin.saveSettings();
                    applyInboxColorEnabledState(value);
                    this.plugin.refreshTaskView();
                }));
        new Setting(taskListSection)
            .setName(t("settings.views.inboxColorOverride.name"))
            .setDesc(t("settings.views.inboxColorOverride.desc"))
            .addColorPicker(picker => {
                inboxColorPicker = picker;
                picker
                    .setValue(normalizeProjectColor(this.plugin.settings.inboxColorOverride) || DEFAULT_INBOX_COLOR)
                    .setDisabled(this.plugin.settings.showInboxColor !== true)
                    .onChange(async value => {
                        const color = normalizeProjectColor(value);
                        if (!color) return;
                        this.plugin.settings.inboxColorOverride = color;
                        await this.plugin.saveSettings();
                        this.plugin.refreshTaskView();
                    });
            })
            .addExtraButton(button => {
                inboxColorReset = button;
                button
                    .setIcon("rotate-ccw")
                    .setTooltip(t("settings.views.inboxColorOverride.clear"))
                    .setDisabled(this.plugin.settings.showInboxColor !== true)
                    .onClick(async () => {
                        this.plugin.settings.inboxColorOverride = "";
                        await this.plugin.saveSettings();
                        this.plugin.refreshTaskView();
                        inboxColorPicker?.setValue(DEFAULT_INBOX_COLOR);
                    });
            });

        const dateDisplaySection = this.addSection(containerEl, t("settings.views.dateDisplayHeading"), { open: false });
        new Setting(dateDisplaySection).setName(t("settings.views.relativeDateStyle.name")).setDesc(t("settings.views.relativeDateStyle.desc")).addDropdown(dropdown => dropdown
            .addOption("weekday", t("settings.views.relativeDateStyle.weekday"))
            .addOption("days", t("settings.views.relativeDateStyle.days"))
            .setValue(this.plugin.settings.relativeDateStyle === "days" ? "days" : "weekday")
            .onChange(async value => {
                this.plugin.settings.relativeDateStyle = value === "days" ? "days" : "weekday";
                await this.plugin.saveSettings();
                this.plugin.refreshTaskView();
            }));

        const calendarSection = this.addSection(containerEl, t("settings.views.calendarHeading"), { open: false });
        const defaultCalendarMode = this.plugin.settings.defaultCalendarMode === "month" || this.plugin.settings.defaultCalendarMode === "year" ? this.plugin.settings.defaultCalendarMode : "day";
        new Setting(calendarSection).setName(t("settings.views.calendarGranularity.name")).setDesc(t("settings.views.calendarGranularity.desc")).addDropdown(d => d.addOption("day", t("settings.views.calendarMode.day")).addOption("month", t("settings.views.calendarMode.month")).addOption("year", t("settings.views.calendarMode.year")).setValue(defaultCalendarMode).onChange(async value => {
            this.plugin.settings.defaultCalendarMode = value as any;
            await this.plugin.saveSettings();
            this.plugin.refreshTaskView();
        }));
        new Setting(calendarSection).setName(t("settings.views.showCompleted.name")).setDesc(t("settings.views.showCompleted.desc")).addToggle(toggle => toggle.setValue(this.plugin.settings.defaultShowCompletedInCalendar === true).onChange(async value => {
            this.plugin.settings.defaultShowCompletedInCalendar = value;
            await this.plugin.saveSettings();
            this.plugin.refreshTaskView();
        }));
        new Setting(calendarSection).setName(t("settings.views.calendarColorMode.name")).setDesc(t("settings.views.calendarColorMode.desc")).addDropdown(dropdown => dropdown
            .addOption("priority", t("taskView.calendarColorMode.priority"))
            .addOption("project", t("taskView.calendarColorMode.project"))
            .addOption("tag", t("taskView.calendarColorMode.tag"))
            .setValue(normalizeCalendarColorMode(this.plugin.settings.calendarColorMode))
            .onChange(async value => {
                this.plugin.settings.calendarColorMode = normalizeCalendarColorMode(value);
                await this.plugin.saveSettings();
                this.plugin.refreshTaskView();
            }));
        new Setting(calendarSection).setName(t("settings.views.hourHeight.name")).setDesc(t("settings.views.hourHeight.desc")).addSlider(slider => slider.setLimits(50, 100, 5).setValue(this.plugin.settings.timeBlockHourHeight || 80).setDynamicTooltip().onChange(async value => {
            this.plugin.settings.timeBlockHourHeight = value;
            await this.plugin.saveSettings();
            document.documentElement.style.setProperty("--dida-hour-height", value + "px");
        }));

        new Setting(calendarSection).setName(t("settings.views.startHour.name")).setDesc(t("settings.views.startHour.desc")).addDropdown(dropdown => {
            for (let hour = 0; hour < 24; hour++) {
                const label = hour.toString().padStart(2, "0") + ":00";
                dropdown.addOption(hour.toString(), label);
            }
            dropdown.setValue((this.plugin.settings.timeBlockStartHour || 0).toString()).onChange(async value => {
                this.plugin.settings.timeBlockStartHour = parseInt(value);
                await this.plugin.saveSettings();
                this.plugin.refreshTaskView();
            });
        });

        const pomodoroSection = this.addSection(containerEl, t("settings.views.pomodoroHeading"), {
            open: false
        });
        pomodoroSection.createDiv({
            cls: "dida-settings-section-intro",
            text: t("settings.views.pomodoroHeadingDesc")
        });

        new Setting(pomodoroSection).setName(t("settings.views.shortBreak.name")).setDesc(t("settings.views.shortBreak.desc")).addSlider(slider =>
            slider.setLimits(1, 15, 1)
                .setValue(this.plugin.settings.pomodoroSettings?.shortBreakMinutes || 5)
                .setDynamicTooltip()
                .onChange(async value => {
                    const current = this.plugin.settings.pomodoroSettings || { ...DEFAULT_SETTINGS.pomodoroSettings };
                    this.plugin.settings.pomodoroSettings = { ...current, shortBreakMinutes: value };
                    await this.plugin.saveSettings();
                    this.app.workspace.getLeavesOfType("dida-task-view").forEach((leaf) => {
                        const view: any = leaf.view;
                        if (view?.pomodoro?.pomodoroState && view.pomodoro.pomodoroState.phase === "shortBreak" && !view.pomodoro.pomodoroState.isRunning) {
                            view.pomodoro.resetPomodoroPhase("shortBreak");
                            view.pomodoro.renderPomodoroPanel();
                            view.pomodoro.updatePomodoroUI();
                        }
                    });
                })
        );

        new Setting(pomodoroSection).setName(t("settings.views.longBreak.name")).setDesc(t("settings.views.longBreak.desc")).addSlider(slider =>
            slider.setLimits(15, 30, 1)
                .setValue(this.plugin.settings.pomodoroSettings?.longBreakMinutes || 15)
                .setDynamicTooltip()
                .onChange(async value => {
                    const current = this.plugin.settings.pomodoroSettings || { ...DEFAULT_SETTINGS.pomodoroSettings };
                    const presets = normalizePomodoroPresetMinutes(
                        [...(current.longBreakPresetMinutes || []), value],
                        15,
                        30,
                        DEFAULT_SETTINGS.pomodoroSettings.longBreakPresetMinutes
                    );
                    this.plugin.settings.pomodoroSettings = {
                        ...current,
                        longBreakMinutes: value,
                        longBreakPresetMinutes: presets
                    };
                    await this.plugin.saveSettings();
                    this.app.workspace.getLeavesOfType("dida-task-view").forEach((leaf) => {
                        const view: any = leaf.view;
                        if (view?.pomodoro?.pomodoroState && view.pomodoro.pomodoroState.phase === "longBreak" && !view.pomodoro.pomodoroState.isRunning) {
                            view.pomodoro.resetPomodoroPhase("longBreak");
                            view.pomodoro.renderPomodoroPanel();
                            view.pomodoro.updatePomodoroUI();
                        }
                    });
                })
        );
        const soundSection = this.addSection(containerEl, t("settings.views.soundHeading"), { open: false });
        new Setting(soundSection)
            .setName(t("settings.views.completionSound.name"))
            .setDesc(t("settings.views.completionSound.desc"))
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.completionSoundEnabled !== false)
                .onChange(async value => {
                    this.plugin.settings.completionSoundEnabled = value;
                    await this.plugin.saveSettings();
                })
            );
        new Setting(soundSection)
            .setName(t("settings.views.completionSoundPath.name"))
            .setDesc(t("settings.views.completionSoundPath.desc"))
            .addText(text => text
                .setPlaceholder(t("settings.views.completionSoundPath.placeholder"))
                .setValue(this.plugin.settings.completionSoundPath || "")
                .onChange(async value => {
                    this.plugin.settings.completionSoundPath = value.trim();
                    await this.plugin.saveSettings();
                })
            );
    }
}
