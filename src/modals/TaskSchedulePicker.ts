import { App, Platform } from "obsidian";
import DidaSyncPlugin from "../main";
import { setIconElement, translateRepeatFlag, attachBackdropDismiss, isTaskDateLayerTarget } from "../utils";
import { formatMonthDay, formatWeekdayShort, MessageKey, MessageParams, ResolvedLanguage, translateDefault, weekdayDate } from "../i18n";
import { renderScheduleCalendar } from "./ScheduleCalendar";
import {
    clearTaskSchedule,
    createTaskScheduleState,
    setTaskScheduleAllDay,
    setTaskScheduleEndDate,
    setTaskScheduleEndMinutes,
    setTaskScheduleMode,
    setTaskScheduleSingleDate,
    setTaskScheduleStartDate,
    setTaskScheduleStartMinutes,
    TASK_SCHEDULE_STEP_MINUTES,
    TaskScheduleMode,
    TaskScheduleState,
    TaskScheduleStateOptions,
    TaskScheduleValue,
    taskScheduleStateToValue
} from "../taskSchedule";
import { CompactRepeatSettings } from "./CompactRepeatSettings";

export interface TaskSchedulePickerOptions extends TaskScheduleStateOptions {
    dateOnly?: boolean;
    plugin?: DidaSyncPlugin | null;
}

export interface TaskScheduleActions {
    primaryLabel: string;
    onSubmit: (value: TaskScheduleValue) => void | boolean | Promise<void | boolean>;
    /** 取消：由调用方决定关闭弹窗还是返回上一级菜单。 */
    onCancel: () => void;
    /** 点「清除」直接按提交处理（清空即生效），不再需要再点主按钮。新建任务等「清除只改表单」的宿主不要传。 */
    clearSubmits?: boolean;
}

type PickerPopoverKind = "calendar" | "time";

export class ScopedPopup {
    static activePopup: ScopedPopup | null = null;
    triggerElement: HTMLElement | null;
    scopeElement: HTMLElement | null;
    overlay: HTMLElement | null = null;
    container: HTMLElement | null = null;
    escapeHandler: ((event: KeyboardEvent) => void) | null = null;
    repositionHandler: (() => void) | null = null;
    outsidePointerHandler: ((event: PointerEvent) => void) | null = null;
    windowBlurHandler: (() => void) | null = null;
    visibilityHandler: (() => void) | null = null;
    extraClass: string;
    withOverlay: boolean;
    onClose: (() => void) | null;
    disposers: Array<() => void> = [];

    constructor(triggerElement: HTMLElement | null, scopeElement: HTMLElement | null = null, extraClass: string = "", withOverlay: boolean = true, onClose: (() => void) | null = null) {
        this.triggerElement = triggerElement;
        this.scopeElement = scopeElement;
        this.extraClass = extraClass;
        this.withOverlay = withOverlay;
        this.onClose = onClose;
    }

    /** 关闭弹层前要清理的宿主资源（例如挂在 body 上的日期 / 时间浮层）。 */
    addDisposer(dispose: () => void): void {
        this.disposers.push(dispose);
    }

    open(render: (container: HTMLElement) => void): void {
        ScopedPopup.activePopup?.close();
        ScopedPopup.activePopup = this;
        if (this.withOverlay) this.overlay = document.body.createDiv("dida-calendar-overlay dida-schedule-popup-layer");
        this.container = document.body.createDiv(`dida-calendar-popup dida-schedule-popup-layer ${this.extraClass}`.trim());
        try {
            render(this.container);
            this.position();
            // 与右键菜单遮罩同一套「点按关闭」行为（见 attachBackdropDismiss）。
            if (this.overlay) attachBackdropDismiss(this.overlay, () => this.close());
            this.container.onclick = event => event.stopPropagation();
            this.escapeHandler = event => {
                if (event.key === "Escape") this.close();
            };
            this.repositionHandler = () => this.position();
            this.outsidePointerHandler = event => {
                const target = event.target as Node | null;
                if (!target || !this.container || this.container.contains(target)) return;
                // 遮罩上的点按交给 attachBackdropDismiss（防止 pointerdown 提前关层导致点击穿透）。
                if (this.overlay && this.overlay.contains(target)) return;
                const targetElement = target instanceof Element ? target : target.parentElement;
                // 选择器内部的日历/时刻浮层、重复设置遮罩，以及嵌套的日期选择器都不算点外部。
                if (isTaskDateLayerTarget(targetElement)) return;
                this.close();
            };
            this.windowBlurHandler = () => this.close();
            this.visibilityHandler = () => {
                if (document.visibilityState === "hidden") this.close();
            };
            document.addEventListener("keydown", this.escapeHandler);
            document.addEventListener("pointerdown", this.outsidePointerHandler, true);
            document.addEventListener("visibilitychange", this.visibilityHandler);
            window.addEventListener("resize", this.repositionHandler, { passive: true });
            window.addEventListener("blur", this.windowBlurHandler);
            document.addEventListener("scroll", this.repositionHandler, true);
        } catch (error) {
            this.close();
            throw error;
        }
    }

    private getScopeRect(): DOMRect {
        const explicit = this.scopeElement;
        const inferred = this.triggerElement?.closest(".workspace-leaf-content, .dida-timeline-custom-window, .modal") as HTMLElement | null;
        return (explicit || inferred)?.getBoundingClientRect() || new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    }

    position(): void {
        if (!this.container) return;
        // 触发元素被列表重建 / 多选操作条移除后 getBoundingClientRect 全为 0，
        // 会把浮层甩到宿主左上角；已经定位过的浮层保持原地不动。
        if (this.triggerElement && !this.triggerElement.isConnected && this.container.style.left) return;
        const scope = this.getScopeRect();
        this.container.setCssStyles({
            maxWidth: `${Math.max(240, scope.width - 16)}px`,
            maxHeight: `${Math.max(240, scope.height - 16)}px`
        });
        if (this.overlay) {
            this.overlay.setCssStyles({
                top: `${scope.top}px`,
                left: `${scope.left}px`,
                width: `${scope.width}px`,
                height: `${scope.height}px`
            });
        }

        const popup = this.container.getBoundingClientRect();
        const margin = 8;
        let left = scope.left + Math.max(margin, (scope.width - popup.width) / 2);
        let top = scope.top + Math.max(margin, (scope.height - popup.height) / 2);
        if (this.triggerElement) {
            const trigger = this.triggerElement.getBoundingClientRect();
            left = trigger.right - popup.width;
            top = trigger.bottom + 6;
            if (top + popup.height > scope.bottom - margin) top = trigger.top - popup.height - 6;
        }
        left = Math.max(scope.left + margin, Math.min(left, scope.right - popup.width - margin));
        top = Math.max(scope.top + margin, Math.min(top, scope.bottom - popup.height - margin));
        this.container.setCssStyles({ left: `${left}px`, top: `${top}px` });
    }

    close(): void {
        const wasOpen = !!(this.container || this.overlay || this.escapeHandler);
        if (this.escapeHandler) document.removeEventListener("keydown", this.escapeHandler);
        if (this.outsidePointerHandler) document.removeEventListener("pointerdown", this.outsidePointerHandler, true);
        if (this.visibilityHandler) document.removeEventListener("visibilitychange", this.visibilityHandler);
        if (this.repositionHandler) {
            window.removeEventListener("resize", this.repositionHandler);
            document.removeEventListener("scroll", this.repositionHandler, true);
        }
        if (this.windowBlurHandler) window.removeEventListener("blur", this.windowBlurHandler);
        const disposers = this.disposers;
        this.disposers = [];
        disposers.forEach(dispose => dispose());
        this.overlay?.remove();
        this.container?.remove();
        this.overlay = null;
        this.container = null;
        this.escapeHandler = null;
        this.repositionHandler = null;
        this.outsidePointerHandler = null;
        this.windowBlurHandler = null;
        this.visibilityHandler = null;
        if (ScopedPopup.activePopup === this) ScopedPopup.activePopup = null;
        if (wasOpen) this.onClose?.();
    }
}

export class TaskSchedulePicker {
    app: App;
    plugin: DidaSyncPlugin | null;
    state: TaskScheduleState;
    dateOnly: boolean;
    root: HTMLElement | null = null;
    calendar: HTMLElement | null = null;
    dateModeButton: HTMLButtonElement | null = null;
    rangeModeButton: HTMLButtonElement | null = null;
    /** 时间段模式的两行：开始 / 结束，下面跟「全天」开关。 */
    rangeRows: HTMLElement | null = null;
    startRow: HTMLElement | null = null;
    endRow: HTMLElement | null = null;
    startDateButton: HTMLButtonElement | null = null;
    endDateButton: HTMLButtonElement | null = null;
    startTimeButton: HTMLButtonElement | null = null;
    endTimeButton: HTMLButtonElement | null = null;
    allDayButton: HTMLButtonElement | null = null;
    /** 挂在 body 上的日期 / 时间浮层，同一时间只开一个。 */
    popoverEl: HTMLElement | null = null;
    popoverKind: PickerPopoverKind | null = null;
    popoverCleanup: (() => void) | null = null;
    activeFieldButton: HTMLButtonElement | null = null;
    /** 时间浮层输入框里已键入但未回车的值：关闭浮层 / 直接点确定时也要写回状态。 */
    pendingTimeInputCommit: (() => boolean) | null = null;
    pendingTimeInput: HTMLInputElement | null = null;
    /** 时间段模式下，日历点击改的是「开始」还是「结束」。 */
    activeEnd: "start" | "end" = "start";
    repeatButton: HTMLButtonElement | null = null;
    repeatLabel: HTMLElement | null = null;
    /** 日期模式下的「时间」行：点开时间浮层选具体时刻；不选即为全天。 */
    dateTimeRow: HTMLButtonElement | null = null;
    dateTimeLabel: HTMLElement | null = null;

    constructor(app: App, options: TaskSchedulePickerOptions) {
        this.app = app;
        this.plugin = options.plugin || null;
        this.state = createTaskScheduleState(options);
        this.dateOnly = options.dateOnly === true;
        if (this.dateOnly) {
            this.state.isAllDay = true;
            this.state.mode = "date";
            this.state.startDate = new Date(this.state.endDate);
        }
        // 原本没有日期时，打开「设置日期和时间」默认选中今天。
        if (!this.state.isScheduled && !options.startDate && !options.dueDate) {
            this.state.isScheduled = true;
        }
    }

    private t(key: MessageKey, params?: MessageParams): string {
        return this.plugin ? this.plugin.t(key, params) : translateDefault(key, params);
    }

    private getLanguage(): ResolvedLanguage {
        return this.plugin ? this.plugin.getUiLanguage() : "en";
    }

    render(container: HTMLElement): void {
        this.root = container.createDiv("dida-task-schedule-picker");
        if (!this.dateOnly) this.renderModeAndDates(this.root);
        this.calendar = this.root.createDiv("dida-task-schedule-calendar");
        this.renderCalendar();
        this.updateVisibility();
    }

    /**
     * 顶部：单一日期 / 时间段切换；时间段模式下是两行「开始 / 结束」
     * （日期 + 时刻），下面一行「全天」开关。时间段模式不显示内嵌日历，
     * 点日期 / 时刻框时在浮层里选择。
     */
    private renderModeAndDates(container: HTMLElement): void {
        const controls = container.createDiv("dida-task-schedule-controls");
        // iOS 风格分段控件：浅灰底 + 选中项白色胶囊
        const modeSwitch = controls.createDiv("dida-schedule-mode-switch");
        modeSwitch.setAttribute("role", "tablist");
        this.dateModeButton = modeSwitch.createEl("button", {
            text: this.t("schedule.dateMode"),
            cls: "dida-schedule-mode-btn",
            attr: { role: "tab", "aria-selected": "false" }
        });
        this.dateModeButton.onclick = () => this.switchMode("date");
        this.rangeModeButton = modeSwitch.createEl("button", {
            text: this.t("schedule.timed"),
            cls: "dida-schedule-mode-btn",
            attr: { role: "tab", "aria-selected": "false" }
        });
        this.rangeModeButton.onclick = () => this.switchMode("range");

        this.rangeRows = controls.createDiv("dida-task-schedule-range");

        this.startRow = this.rangeRows.createDiv("dida-task-schedule-range-row");
        this.startRow.createSpan({ cls: "dida-task-schedule-range-label", text: this.t("schedule.start") });
        this.startDateButton = this.startRow.createEl("button", { cls: "dida-task-schedule-date-btn" });
        this.startDateButton.onclick = () => {
            this.activeEnd = "start";
            if (this.activeFieldButton === this.startDateButton) this.closePopover();
            else this.openCalendarPopover(this.startDateButton!);
        };
        this.startTimeButton = this.createTimeButton(this.startRow, () => {
            if (this.startTimeButton) this.toggleTimePopover(this.startTimeButton, "start");
        });

        this.endRow = this.rangeRows.createDiv("dida-task-schedule-range-row");
        this.endRow.createSpan({ cls: "dida-task-schedule-range-label", text: this.t("schedule.endDate") });
        this.endDateButton = this.endRow.createEl("button", { cls: "dida-task-schedule-date-btn" });
        this.endDateButton.onclick = () => {
            this.activeEnd = "end";
            if (this.activeFieldButton === this.endDateButton) this.closePopover();
            else this.openCalendarPopover(this.endDateButton!);
        };
        this.endTimeButton = this.createTimeButton(this.endRow, () => {
            if (this.endTimeButton) this.toggleTimePopover(this.endTimeButton, "end");
        });

        const allDayRow = this.rangeRows.createDiv("dida-task-schedule-allday-row");
        allDayRow.createSpan({ cls: "dida-task-schedule-range-label", text: this.t("schedule.allDay") });
        this.allDayButton = allDayRow.createEl("button", {
            cls: "dida-schedule-switch",
            attr: { role: "switch", "aria-checked": "false", "aria-label": this.t("schedule.allDay") }
        });
        this.allDayButton.onclick = () => {
            setTaskScheduleAllDay(this.state, !this.state.isAllDay);
            this.closePopover();
            this.updateVisibility();
        };
    }

    private switchMode(mode: TaskScheduleMode): void {
        this.closePopover();
        setTaskScheduleMode(this.state, mode);
        this.activeEnd = "start";
        this.updateVisibility();
    }

    private createTimeButton(parent: HTMLElement, toggle: () => void): HTMLButtonElement {
        const button = parent.createEl("button", { cls: "dida-task-schedule-time-btn" });
        button.onclick = toggle;
        return button;
    }

    private formatDateLabel(day: Date): string {
        return formatMonthDay(day, this.getLanguage());
    }

    private formatTime(minutes: number): string {
        if (minutes >= 1440) return "24:00";
        const hour = Math.floor(minutes / 60);
        const minute = minutes % 60;
        return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    }

    /** 解析手动输入的时刻：支持 22:00 / 2200 / 930 / 9 等写法，非法返回 null。 */
    private parseTimeInput(raw: string): number | null {
        const text = raw.trim();
        if (!text) return null;
        let hour: number;
        let minute: number;
        if (text.includes(":")) {
            const parts = text.split(":");
            if (parts.length !== 2 || !/^\d{1,2}$/.test(parts[0]) || !/^\d{1,2}$/.test(parts[1])) return null;
            hour = Number(parts[0]);
            minute = Number(parts[1]);
        } else if (/^\d{1,4}$/.test(text)) {
            if (text.length <= 2) {
                hour = Number(text);
                minute = 0;
            } else {
                hour = Number(text.slice(0, -2));
                minute = Number(text.slice(-2));
            }
        } else {
            return null;
        }
        if (hour === 24 && minute === 0) return 1440;
        if (hour > 23 || minute > 59) return null;
        return hour * 60 + minute;
    }

    /** 把时刻写回状态；日期模式下写入后同时取消「全天」。 */
    private applyTimeSelection(which: "start" | "end", minutes: number): void {
        if (this.state.mode === "date") {
            setTaskScheduleEndMinutes(this.state, minutes);
            setTaskScheduleAllDay(this.state, false);
        } else if (which === "start") {
            setTaskScheduleStartMinutes(this.state, minutes);
        } else {
            setTaskScheduleEndMinutes(this.state, minutes);
        }
    }

    /** 重复行文案 + 已设置状态（已设置时图标与文字用强调色）。 */
    private updateRepeatVisuals(): void {
        if (this.repeatLabel) this.repeatLabel.textContent = this.getRepeatLabel();
        this.repeatButton?.toggleClass("is-set", !!this.state.repeatFlag);
    }

    /** 日期模式「时间」行：只在日期模式出现；选了具体时刻后显示时间并高亮。 */
    private updateDateTimeVisuals(): void {
        if (!this.dateTimeRow) return;
        const visible = !this.dateOnly && this.state.mode === "date";
        this.dateTimeRow.setCssStyles({ display: visible ? "" : "none" });
        const hasTime = visible && this.state.isScheduled && !this.state.isAllDay;
        if (this.dateTimeLabel) this.dateTimeLabel.textContent = hasTime ? this.formatTime(this.state.endMinutes) : this.t("schedule.time");
        this.dateTimeRow.toggleClass("is-set", hasTime);
        this.dateTimeRow.disabled = !this.state.isScheduled;
    }

    /** 重复按钮的文案：显示具体规则（每日 / 每周三 / 法定工作日…），没有规则时显示「重复」。 */
    private getRepeatLabel(): string {
        const flag = this.state.repeatFlag;
        if (!flag) return this.t("repeat.title");
        if (/FREQ=WEEKLY/i.test(flag) && !/BYDAY=/i.test(flag)) {
            const weekday = formatWeekdayShort(weekdayDate(this.state.startDate.getDay()), this.getLanguage());
            return this.t("repeat.display.weeklyOn", { days: weekday });
        }
        const display = translateRepeatFlag(flag, this.getLanguage());
        return display ? display.label : this.t("repeat.set");
    }

    private updateVisibility(): void {
        if (!this.root) return;
        this.root.toggleClass("is-unscheduled", !this.state.isScheduled);
        const isRange = this.state.mode === "range";

        if (this.dateModeButton) {
            this.dateModeButton.toggleClass("is-active", !isRange);
            this.dateModeButton.setAttribute("aria-selected", isRange ? "false" : "true");
        }
        if (this.rangeModeButton) {
            this.rangeModeButton.toggleClass("is-active", isRange);
            this.rangeModeButton.setAttribute("aria-selected", isRange ? "true" : "false");
        }

        this.root.toggleClass("is-allday", this.state.isAllDay);
        this.rangeRows?.setCssStyles({ display: isRange ? "flex" : "none" });
        if (this.startDateButton) this.startDateButton.setText(this.formatDateLabel(this.state.startDate));
        if (this.endDateButton) this.endDateButton.setText(this.formatDateLabel(this.state.endDate));
        if (this.startTimeButton) this.startTimeButton.setText(this.formatTime(this.state.startMinutes));
        if (this.endTimeButton) this.endTimeButton.setText(this.formatTime(this.state.endMinutes));

        const showTime = isRange && !this.state.isAllDay;
        this.startTimeButton?.setCssStyles({ display: showTime ? "" : "none" });
        this.endTimeButton?.setCssStyles({ display: showTime ? "" : "none" });

        if (this.allDayButton) {
            this.allDayButton.toggleClass("is-on", this.state.isAllDay);
            this.allDayButton.setAttribute("aria-checked", this.state.isAllDay ? "true" : "false");
        }

        this.calendar?.setCssStyles({ display: isRange ? "none" : "" });

        if (this.repeatButton) {
            this.repeatButton.disabled = !this.state.isScheduled;
        }
        this.updateRepeatVisuals();
        this.updateDateTimeVisuals();
        this.renderCalendar();
    }

    /** 用通用的 renderScheduleCalendar 画内联日历 / 浮层日历。 */
    private renderCalendar(): void {
        if (this.calendar) this.renderCalendarInto(this.calendar);
        if (this.popoverEl && this.popoverKind === "calendar") {
            this.renderCalendarInto(this.popoverEl);
            if (this.activeFieldButton) this.positionPopover(this.activeFieldButton, "calendar");
        }
    }

    private renderCalendarInto(container: HTMLElement): void {
        renderScheduleCalendar(container, {
            year: this.state.displayYear,
            month: this.state.displayMonth,
            language: this.getLanguage(),
            t: (key, params) => this.t(key, params),
            isScheduled: this.state.isScheduled,
            mode: this.state.mode,
            startDate: this.state.startDate,
            endDate: this.state.endDate,
            activeEnd: this.activeEnd,
            onSelectDay: (date) => this.selectCalendarDay(date),
            onShiftMonth: (delta) => this.shiftMonth(delta),
            onShowToday: () => this.showTodayMonth(),
            onQuickSelect: (date) => this.selectQuickDay(date),
            repeatFlag: this.state.repeatFlag,
            repeatAnchor: this.state.endDate
        });
    }

    /** 快捷日期（今天 / 明天 / 后天 / 下周）：跳到目标月份并选中当天。 */
    private selectQuickDay(date: Date): void {
        this.state.displayYear = date.getFullYear();
        this.state.displayMonth = date.getMonth();
        this.selectCalendarDay(date);
    }

    private selectCalendarDay(date: Date): void {
        if (this.state.mode === "date") {
            setTaskScheduleSingleDate(this.state, date);
        } else if (this.activeEnd === "start") {
            setTaskScheduleStartDate(this.state, date);
        } else {
            setTaskScheduleEndDate(this.state, date);
        }
        this.updateVisibility();
        if (this.state.mode === "range") this.closePopover();
    }

    private shiftMonth(delta: number): void {
        this.state.displayMonth += delta;
        if (this.state.displayMonth < 0) {
            this.state.displayMonth = 11;
            this.state.displayYear--;
        }
        if (this.state.displayMonth > 11) {
            this.state.displayMonth = 0;
            this.state.displayYear++;
        }
        this.renderCalendar();
    }

    private showTodayMonth(): void {
        const today = new Date();
        this.state.displayYear = today.getFullYear();
        this.state.displayMonth = today.getMonth();
        this.renderCalendar();
    }

    private toggleTimePopover(anchor: HTMLButtonElement, which: "start" | "end"): void {
        if (this.activeFieldButton === anchor) this.closePopover();
        else this.openTimePopover(anchor, which);
    }

    private openCalendarPopover(anchor: HTMLButtonElement): void {
        this.openPopover(anchor, "dida-schedule-calendar-popover", "calendar", popover => this.renderCalendarInto(popover));
    }

    private openTimePopover(anchor: HTMLButtonElement, which: "start" | "end"): void {
        this.openPopover(anchor, "dida-schedule-time-popover", "time", popover => this.renderTimeList(popover, which));
        // 桌面端打开即可直接键入时刻；移动端不自动聚焦，避免一开浮层就弹键盘。
        if (Platform.isMobileApp) return;
        const input = this.popoverEl?.querySelector<HTMLInputElement>(".dida-schedule-time-input");
        input?.focus();
        input?.select();
    }

    /**
     * body 级浮层：定位在锚点（日期 / 时刻框）下方，点外面或 Esc 关闭。
     * 同一个 picker 同一时间只保留一个浮层。
     */
    private openPopover(anchor: HTMLButtonElement, className: string, kind: PickerPopoverKind, build: (popover: HTMLElement) => void): void {
        this.closePopover();
        const popover = document.body.createDiv(className);
        this.popoverEl = popover;
        this.popoverKind = kind;
        this.activeFieldButton = anchor;
        anchor.addClass("is-active");
        build(popover);
        this.positionPopover(anchor, kind);
        if (kind === "time") {
            const list = popover.querySelector<HTMLElement>(".dida-schedule-time-list");
            const selectedItem = popover.querySelector<HTMLElement>(".dida-schedule-time-item.is-selected");
            if (list && selectedItem) list.scrollTop = Math.max(0, selectedItem.offsetTop - 6);
        }

        const onPointerDown = (event: PointerEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (popover.contains(target) || anchor.contains(target)) return;
            this.closePopover();
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            // Esc 视为取消输入，不把键入的时刻写回状态。
            this.discardPendingTimeInput();
            this.closePopover();
        };
        const onViewportChange = (event?: Event) => {
            const target = event?.target;
            if (target instanceof Node && popover.contains(target)) return;
            // 移动端软键盘弹出会触发 window resize；输入框还聚焦时不能把浮层关掉，否则没法键入时刻。
            if (event?.type === "resize" && this.pendingTimeInput && document.activeElement === this.pendingTimeInput) {
                this.positionPopover(anchor, kind);
                return;
            }
            this.closePopover();
        };
        const onVisibilityChange = () => {
            if (document.visibilityState === "hidden") this.closePopover();
        };
        document.addEventListener("pointerdown", onPointerDown, true);
        document.addEventListener("keydown", onKeyDown, true);
        document.addEventListener("scroll", onViewportChange, true);
        document.addEventListener("visibilitychange", onVisibilityChange);
        window.addEventListener("resize", onViewportChange);
        window.addEventListener("blur", onViewportChange);
        this.popoverCleanup = () => {
            document.removeEventListener("pointerdown", onPointerDown, true);
            document.removeEventListener("keydown", onKeyDown, true);
            document.removeEventListener("scroll", onViewportChange, true);
            document.removeEventListener("visibilitychange", onVisibilityChange);
            window.removeEventListener("resize", onViewportChange);
            window.removeEventListener("blur", onViewportChange);
        };
    }

    private positionPopover(anchor: HTMLButtonElement, kind: PickerPopoverKind): void {
        const popover = this.popoverEl;
        if (!popover) return;
        const margin = 8;
        const rect = anchor.getBoundingClientRect();
        const width = kind === "calendar"
            ? Math.min(280, window.innerWidth - margin * 2)
            : Math.min(Math.max(rect.width, 120), window.innerWidth - margin * 2);
        popover.setCssStyles({ width: `${width}px` });
        const height = popover.offsetHeight || (kind === "calendar" ? 300 : 280);
        const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
        let top = rect.bottom + 6;
        if (top + height > window.innerHeight - margin) {
            top = Math.max(margin, rect.top - height - 6);
        }
        popover.setCssStyles({ left: `${left}px`, top: `${top}px` });
    }

    private renderTimeList(popover: HTMLElement, which: "start" | "end"): void {
        const current = which === "start" ? this.state.startMinutes : this.state.endMinutes;
        const limit = which === "start" || this.state.mode === "date" ? 1425 : 1440;

        // 顶部输入框：像原版一样支持键盘直接键入时刻，回车确认。
        const inputRow = popover.createDiv("dida-schedule-time-input-row");
        const input = inputRow.createEl("input", {
            cls: "dida-schedule-time-input",
            attr: {
                type: "text",
                placeholder: "HH:mm",
                inputmode: "numeric",
                maxlength: "5",
                autocomplete: "off",
                spellcheck: "false",
                "aria-label": this.t("schedule.time")
            }
        });
        if (this.state.mode !== "date" || !this.state.isAllDay) input.value = this.formatTime(current);
        input.addEventListener("input", () => {
            const cleaned = input.value.replace(/[^\d:]/g, "");
            if (cleaned !== input.value) input.value = cleaned;
            input.removeClass("is-invalid");
        });
        const commitInput = (): boolean => {
            const minutes = this.parseTimeInput(input.value);
            if (minutes === null || minutes > limit) {
                input.addClass("is-invalid");
                return false;
            }
            this.applyTimeSelection(which, minutes);
            this.updateVisibility();
            return true;
        };
        this.pendingTimeInputCommit = commitInput;
        this.pendingTimeInput = input;
        input.addEventListener("keydown", event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (!commitInput()) return;
            this.discardPendingTimeInput();
            this.closePopover();
        });

        const list = popover.createDiv("dida-schedule-time-list");
        for (let minutes = 0; minutes <= limit; minutes += TASK_SCHEDULE_STEP_MINUTES) {
            const item = list.createEl("button", { cls: "dida-schedule-time-item" });
            item.createSpan({ cls: "dida-schedule-time-item-label", text: this.formatTime(minutes) });
            // 日期模式下「全天」= 不设置具体时刻：只有一个勾，且全天时整个列表都不勾。
            const selected = this.state.mode === "date"
                ? !this.state.isAllDay && minutes === this.state.endMinutes
                : minutes === current;
            if (selected) {
                item.addClass("is-selected");
                const check = item.createSpan({ cls: "dida-schedule-time-item-check" });
                setIconElement(check, "check");
            }
            item.onclick = () => {
                if (this.state.mode === "date") {
                    // 再点一次已选时刻 = 取消时间，回到全天。
                    if (!this.state.isAllDay && minutes === this.state.endMinutes) {
                        setTaskScheduleAllDay(this.state, true);
                    } else {
                        this.applyTimeSelection(which, minutes);
                    }
                } else {
                    this.applyTimeSelection(which, minutes);
                }
                this.updateVisibility();
                this.closePopover();
            };
        }
    }

    private commitPendingTimeInput(): boolean {
        const commit = this.pendingTimeInputCommit;
        if (!commit) return true;
        return commit();
    }

    private discardPendingTimeInput(): void {
        this.pendingTimeInputCommit = null;
        this.pendingTimeInput = null;
    }

    private closePopover(): void {
        // 未按回车直接点确定 / 点外面 / 浮层被关闭时，先把输入框里合法的时刻写回状态。
        if (this.pendingTimeInputCommit) {
            const commit = this.pendingTimeInputCommit;
            this.discardPendingTimeInput();
            commit();
        }
        this.popoverCleanup?.();
        this.popoverCleanup = null;
        this.popoverEl?.remove();
        this.popoverEl = null;
        this.popoverKind = null;
        this.activeFieldButton?.removeClass("is-active");
        this.activeFieldButton = null;
    }

    /** 关闭整个 picker 时清理挂在 body 上的浮层。 */
    dispose(): void {
        this.closePopover();
    }

    renderActions(container: HTMLElement, actions: TaskScheduleActions): void {
        const footer = container.createDiv("dida-calendar-buttons dida-task-schedule-actions");

        // 时间：日期模式下也能设置具体时刻（复用重复行样式，已设置时文字与图标变蓝）
        const timeRow = footer.createEl("button", { cls: "dida-task-schedule-repeat-row dida-task-schedule-time-row" });
        const timeIcon = timeRow.createSpan({ cls: "dida-task-schedule-repeat-icon" });
        setIconElement(timeIcon, "clock");
        this.dateTimeLabel = timeRow.createSpan({ cls: "dida-task-schedule-repeat-label" });
        const timeChevron = timeRow.createSpan({ cls: "dida-task-schedule-repeat-chevron" });
        setIconElement(timeChevron, "chevron-right");
        this.dateTimeRow = timeRow;
        timeRow.onclick = () => {
            if (this.activeFieldButton === timeRow) this.closePopover();
            else this.openTimePopover(timeRow, "end");
        };
        this.updateDateTimeVisuals();

        // 重复：整行按钮（左图标 + 文案 + 右箭头）
        const repeatRow = footer.createEl("button", { cls: "dida-task-schedule-repeat-row" });
        const repeatIcon = repeatRow.createSpan({ cls: "dida-task-schedule-repeat-icon" });
        setIconElement(repeatIcon, "repeat");
        this.repeatLabel = repeatRow.createSpan({ cls: "dida-task-schedule-repeat-label" });
        const repeatChevron = repeatRow.createSpan({ cls: "dida-task-schedule-repeat-chevron" });
        setIconElement(repeatChevron, "chevron-right");
        this.repeatButton = repeatRow;
        repeatRow.onclick = () => new CompactRepeatSettings(this.app, this.plugin, rule => {
            this.state.repeatFlag = rule;
            this.updateRepeatVisuals();
            this.renderCalendar();
        }, repeatRow, { initialFlag: this.state.repeatFlag, baseDate: this.state.startDate }).show();
        if (this.dateOnly) repeatRow.setCssStyles({ display: "none" });
        repeatRow.disabled = !this.state.isScheduled;
        this.updateRepeatVisuals();

        // 主要动作：清除（红字）/ 确定（实心强调色）
        const mainRow = footer.createDiv("dida-task-schedule-main");
        const clearButton = mainRow.createEl("button", { text: this.t("schedule.clear"), cls: "dida-task-schedule-clear" });
        clearButton.onclick = async () => {
            clearTaskSchedule(this.state);
            this.updateVisibility();
            if (!actions.clearSubmits) return;
            // 点清除即清空并生效（与点主按钮提交清空后的值等价），不再要求二次确认。
            clearButton.disabled = true;
            try {
                const result = await actions.onSubmit(taskScheduleStateToValue(this.state));
                if (result === false) clearButton.disabled = false;
            } catch (error) {
                clearButton.disabled = false;
                throw error;
            }
        };
        const primary = mainRow.createEl("button", { text: actions.primaryLabel, cls: "mod-cta dida-task-schedule-primary" });
        primary.onclick = async () => {
            primary.disabled = true;
            try {
                this.commitPendingTimeInput();
                const result = await actions.onSubmit(taskScheduleStateToValue(this.state));
                if (result === false) primary.disabled = false;
            } catch (error) {
                primary.disabled = false;
                throw error;
            }
        };

        // 取消：主按钮下方居中的文字小按钮
        const extraRow = footer.createDiv("dida-task-schedule-extra");
        const cancelButton = extraRow.createEl("button", { text: this.t("common.cancel"), cls: "dida-task-schedule-cancel" });
        cancelButton.onclick = () => actions.onCancel();
    }
}
