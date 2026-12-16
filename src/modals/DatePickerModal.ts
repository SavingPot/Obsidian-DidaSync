import { App } from "obsidian";
import DidaFocusPlugin from "../main";
import { translateDefault } from "../i18n";
import { ScopedPopup, TaskSchedulePicker } from "./TaskSchedulePicker";
import { TaskScheduleValue } from "../taskSchedule";
import { DatePickerModalInitialSchedule, hasExplicitSchedule, resolveDatePickerInitialSchedule } from "./datePickerSchedule";

export class DatePickerModal {
    app: App;
    currentDate: string | Date | null;
    onDateSelect: (value: TaskScheduleValue) => void | Promise<void>;
    triggerElement: HTMLElement | null;
    plugin: DidaFocusPlugin | null;
    taskIndex: number | null;
    dateOnly: boolean;
    popup: ScopedPopup;
    initialSchedule: DatePickerModalInitialSchedule | null;

    constructor(
        app: App,
        currentDate: string | Date | null,
        onDateSelect: (value: TaskScheduleValue) => void | Promise<void>,
        triggerElement: HTMLElement | null,
        plugin: DidaFocusPlugin | null = null,
        taskIndex: number | null = null,
        options: { dateOnly?: boolean; scopeElement?: HTMLElement | null; initialSchedule?: DatePickerModalInitialSchedule | null; popupClass?: string; withOverlay?: boolean; onClose?: () => void } = {}
    ) {
        this.app = app;
        this.currentDate = currentDate;
        this.onDateSelect = onDateSelect;
        this.triggerElement = triggerElement;
        this.plugin = plugin;
        this.taskIndex = taskIndex;
        this.dateOnly = options.dateOnly === true;
        this.initialSchedule = options.initialSchedule || null;
        this.popup = new ScopedPopup(triggerElement, options.scopeElement || null, options.popupClass || "", options.withOverlay !== false, options.onClose || null);
    }

    open(): void {
        const task = this.plugin && this.taskIndex !== null ? this.plugin.settings.tasks[this.taskIndex] : null;
        const schedule = resolveDatePickerInitialSchedule(task, this.initialSchedule);
        const hasTaskSchedule = hasExplicitSchedule(schedule);
        const fallbackCurrentSchedule = !hasTaskSchedule && this.currentDate
            ? {
                startDate: null,
                dueDate: this.currentDate,
                isAllDay: true,
                repeatFlag: null
            }
            : null;
        const pickerSchedule = fallbackCurrentSchedule || schedule;
        this.popup.open(container => {
            const picker = new TaskSchedulePicker(this.app, {
                plugin: this.plugin,
                startDate: pickerSchedule?.startDate || null,
                dueDate: pickerSchedule?.dueDate || null,
                isAllDay: this.dateOnly ? true : (hasExplicitSchedule(pickerSchedule) && typeof pickerSchedule?.isAllDay === "boolean" ? pickerSchedule.isAllDay : true),
                repeatFlag: pickerSchedule?.repeatFlag || null,
                isScheduled: hasTaskSchedule || !!fallbackCurrentSchedule,
                dateOnly: this.dateOnly
            });
            picker.render(container);
            this.popup.addDisposer(() => picker.dispose());
            picker.renderActions(container, {
                primaryLabel: this.plugin ? this.plugin.t("common.confirm") : translateDefault("common.confirm"),
                onCancel: () => this.close(),
                clearSubmits: true,
                onSubmit: async value => {
                    await this.onDateSelect(value);
                    this.close();
                }
            });
        });
    }

    close(): void {
        this.popup.close();
    }
}
