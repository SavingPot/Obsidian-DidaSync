// 通用的月历渲染：内联日历和「日期框浮层」共用同一份实现。
// 只负责画界面，日期/月份的取值与落盘都由调用方（host）决定。

import { setTooltip } from "obsidian";
import { formatWeekdayNarrow, formatYearMonth, MessageKey, MessageParams, ResolvedLanguage, weekdayDate } from "../i18n";
import { setIconElement } from "../utils";
import { createRepeatDayMatcher } from "../repeatDays";

export interface ScheduleCalendarOptions {
    /** 当前展示的年 / 月（0 基月份）。 */
    year: number;
    month: number;
    language: ResolvedLanguage;
    /** 宿主用来取文案（上一月 / 下一月 / 今天）。 */
    t: (key: MessageKey, params?: MessageParams) => string;
    isScheduled: boolean;
    /** 单一日期模式只高亮一天；时间段模式高亮起止范围。 */
    mode: "date" | "range";
    startDate: Date;
    endDate: Date;
    /** 时间段模式正在编辑的一端：只有它画实心圆，另一端只作为范围色带的一段。 */
    activeEnd?: "start" | "end";
    /** 点某一天。 */
    onSelectDay: (date: Date) => void;
    /** 切换月份：-1 上个月，+1 下个月。 */
    onShiftMonth: (delta: number) => void;
    /** 点月份导航里的圆点：回到今天所在的月份。 */
    onShowToday?: () => void;
    /** 提供后会在月份导航上方画一排快捷日期（今天 / 明天 / 后天 / 下周）。 */
    onQuickSelect?: (date: Date) => void;
    /** 重复规则：设置后把未来会重复的日期画成浅色圆。 */
    repeatFlag?: string | null;
    /** 重复规则的基准日期（任务的到期日）。 */
    repeatAnchor?: Date;
}

function startOfDay(date: Date): Date {
    const day = new Date(date);
    day.setHours(0, 0, 0, 0);
    return day;
}

function addDays(date: Date, days: number): Date {
    const next = new Date(date);
    next.setDate(next.getDate() + days);
    return next;
}

function nextMonday(date: Date): Date {
    const next = new Date(date);
    next.setDate(next.getDate() + (((8 - next.getDay()) % 7) || 7));
    return next;
}

/**
 * 把一个月的日历画进 `container`（会先清空容器）。
 * 需要另一个位置再调用一次即可（内联 / 浮层都是这个函数）。
 */
export function renderScheduleCalendar(container: HTMLElement, options: ScheduleCalendarOptions): void {
    container.empty();

    if (options.onQuickSelect) {
        const today = startOfDay(new Date());
        const quickRow = container.createDiv("dida-calendar-quick-row");
        const quickItems = [
            { icon: "sun", label: options.t("schedule.today"), date: today },
            { icon: "sunrise", label: options.t("schedule.tomorrow"), date: addDays(today, 1) },
            { icon: "moon", label: options.t("schedule.dayAfterTomorrow"), date: addDays(today, 2) },
            { icon: "calendar-plus", label: options.t("schedule.nextWeek"), date: nextMonday(today) }
        ];
        for (const item of quickItems) {
            const button = quickRow.createEl("button", { cls: "dida-calendar-quick-btn" });
            setIconElement(button, item.icon);
            setTooltip(button, item.label);
            button.onclick = () => options.onQuickSelect?.(item.date);
        }
    }

    const nav = container.createDiv("dida-calendar-nav");
    nav.createSpan({ text: formatYearMonth(options.year, options.month, options.language), cls: "dida-calendar-month-label" });
    const navActions = nav.createDiv("dida-calendar-nav-actions");
    const prevButton = navActions.createEl("button", { attr: { "aria-label": options.t("schedule.prevMonth") } });
    setIconElement(prevButton, "chevron-left");
    prevButton.onclick = () => options.onShiftMonth(-1);
    if (options.onShowToday) {
        const todayButton = navActions.createEl("button", {
            cls: "dida-calendar-today-btn"
        });
        setIconElement(todayButton, "circle");
        setTooltip(todayButton, options.t("schedule.goToday"));
        todayButton.onclick = () => options.onShowToday?.();
    }
    const nextButton = navActions.createEl("button", { attr: { "aria-label": options.t("schedule.nextMonth") } });
    setIconElement(nextButton, "chevron-right");
    nextButton.onclick = () => options.onShiftMonth(1);

    const week = container.createDiv("dida-calendar-week-header");
    for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
        week.createDiv({ text: formatWeekdayNarrow(weekdayDate(dayIndex), options.language), cls: "dida-calendar-week-day" });
    }

    const grid = container.createDiv("dida-calendar-grid");
    const days: Date[] = [];
    const first = new Date(options.year, options.month, 1);
    const cursor = new Date(first);
    cursor.setDate(1 - first.getDay());
    for (let index = 0; index < 42; index++) {
        const date = new Date(cursor);
        date.setDate(cursor.getDate() + index);
        date.setHours(0, 0, 0, 0);
        days.push(date);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTime = today.getTime();
    const startTime = options.startDate.getTime();
    const endTime = options.endDate.getTime();
    const isRange = options.mode === "range";
    const activeTime = isRange && options.activeEnd === "end" ? endTime : startTime;
    const times = days.map(date => date.getTime());
    // 范围色带不画在正在编辑的那一端上：那一端用实心圆表示。
    const inBand = times.map(time =>
        options.isScheduled && isRange && time >= startTime && time <= endTime && time !== activeTime
    );
    const repeatMatcher = options.isScheduled && options.repeatFlag
        ? createRepeatDayMatcher(options.repeatFlag, options.repeatAnchor || options.startDate)
        : null;

    days.forEach((date, index) => {
        const cell = grid.createDiv("dida-calendar-day-cell");
        const day = cell.createDiv({ text: String(date.getDate()), cls: "dida-calendar-day" });
        if (date.getMonth() !== options.month) day.addClass("other-month");
        if (times[index] === todayTime) day.addClass("today");
        if (options.isScheduled && times[index] === activeTime) day.addClass("selected");
        if (repeatMatcher && times[index] !== activeTime && repeatMatcher(date)) day.addClass("repeat-day");

        if (inBand[index]) {
            cell.addClass("in-range");
            if (index % 7 === 0 || !inBand[index - 1]) cell.addClass("range-band-start");
            if (index % 7 === 6 || !inBand[index + 1]) cell.addClass("range-band-end");
        }

        cell.onclick = () => options.onSelectDay(date);
    });
}
