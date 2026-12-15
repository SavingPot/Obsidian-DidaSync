import { startOfDay } from "./dateUtils";

export const TASK_SCHEDULE_STEP_MINUTES = 15;

/**
 * 时间选择列表的选项顺序：按「日历视图起始时间」从该整点开始连续排 24 小时，
 * 跨过午夜后回绕到 00:00 及其后。`includeEndOfDay` 为 true 时额外包含 24:00
 * （仅时间段结束时刻使用），紧跟在 23:45 之后。
 */
export function getScheduleTimeOptions(startHour: number, includeEndOfDay: boolean = false): number[] {
    const normalizedHour = ((Math.floor(Number(startHour) || 0) % 24) + 24) % 24;
    const windowStart = normalizedHour * 60;
    const options: number[] = [];
    for (let offset = 0; offset < 1440; offset += TASK_SCHEDULE_STEP_MINUTES) {
        const minutes = (windowStart + offset) % 1440;
        options.push(minutes);
        if (includeEndOfDay && minutes === 1440 - TASK_SCHEDULE_STEP_MINUTES) {
            options.push(1440);
        }
    }
    return options;
}

/** 单一日期（截止日）或时间段（开始～结束，可跨天）。 */
export type TaskScheduleMode = "date" | "range";

export interface TaskScheduleState {
    /** 开始日期（当天 0 点）。单一日期模式下与 endDate 相同。 */
    startDate: Date;
    /** 结束日期（当天 0 点）。单一日期模式下就是截止日期。 */
    endDate: Date;
    displayYear: number;
    displayMonth: number;
    isScheduled: boolean;
    mode: TaskScheduleMode;
    /** 时间段模式下是否全天；全天只按日期、可以跨天。 */
    isAllDay: boolean;
    startMinutes: number;
    endMinutes: number;
    repeatFlag: string | null;
}

export interface TaskScheduleValue {
    /** null 表示「单一日期」：只有截止日期，没有开始时间。 */
    startDate: Date | null;
    dueDate: Date | null;
    isAllDay: boolean;
    repeatFlag: string | null;
}

export interface TaskScheduleSource {
    startDate?: string | Date | null;
    dueDate?: string | Date | null;
    isAllDay?: boolean;
    repeatFlag?: string | null;
}

function shiftScheduleDate(value: string | Date | null | undefined, days: number): Date | null {
    if (!value) return null;
    const date = value instanceof Date ? new Date(value) : new Date(value);
    if (isNaN(date.getTime())) return null;
    date.setDate(date.getDate() + days);
    return date;
}

/**
 * 按自然日平移任务的日期，保留具体时刻（时/分/秒）、重复规则与全天标记。
 * 起止时间相同的单点/单日任务按「单一日期」口径返回（startDate 为 null），
 * 避免下游误判为时间段而改写结束时间。没有有效日期时返回 null。
 */
export function shiftTaskScheduleDates(source: TaskScheduleSource, days: number): TaskScheduleValue | null {
    const shiftedStart = shiftScheduleDate(source.startDate, days);
    const shiftedDue = shiftScheduleDate(source.dueDate, days);
    if (!shiftedStart && !shiftedDue) return null;
    const isSingleDate = !!shiftedStart && !!shiftedDue
        && shiftedStart.getTime() === shiftedDue.getTime();
    return {
        startDate: isSingleDate ? null : shiftedStart,
        dueDate: shiftedDue || shiftedStart,
        isAllDay: source.isAllDay === true,
        repeatFlag: source.repeatFlag || null
    };
}

/**
 * 把已设置时间的任务转成「未设置时间（全天）」的排期值（拖回未设置时间区域）：
 * - 多天时间段且目标日仍在原日期范围内时保留原日期跨度（起止都取当天 0 点）；
 * - 其余情况（单日 / 单点 / 目标日在范围外）落到目标日，按单一日期全天处理；
 * - 重复规则原样保留。
 */
export function createAllDayScheduleValueFromTimedTask(
    source: TaskScheduleSource,
    targetDate: Date
): TaskScheduleValue {
    const targetDay = startOfDay(targetDate);
    const start = parseDate(source.startDate);
    const due = parseDate(source.dueDate);
    const repeatFlag = source.repeatFlag || null;
    if (start && due) {
        const startDay = startOfDay(start);
        const dueDay = startOfDay(due);
        const from = Math.min(startDay.getTime(), dueDay.getTime());
        const to = Math.max(startDay.getTime(), dueDay.getTime());
        if (to > from && targetDay.getTime() >= from && targetDay.getTime() <= to) {
            return {
                startDate: new Date(from),
                dueDate: new Date(to),
                isAllDay: true,
                repeatFlag
            };
        }
    }
    return {
        startDate: null,
        dueDate: targetDay,
        isAllDay: true,
        repeatFlag
    };
}

export interface TaskScheduleStateOptions {
    startDate?: string | Date | null;
    dueDate?: string | Date | null;
    isAllDay?: boolean;
    repeatFlag?: string | null;
    isScheduled?: boolean;
    defaultDate?: Date;
    now?: Date;
}

function parseDate(value?: string | Date | null): Date | null {
    if (!value) return null;
    const date = value instanceof Date ? new Date(value) : new Date(value);
    return isNaN(date.getTime()) ? null : date;
}

function isSameDay(left: Date, right: Date): boolean {
    return startOfDay(left).getTime() === startOfDay(right).getTime();
}

function minutesOfDay(date: Date): number {
    return date.getHours() * 60 + date.getMinutes();
}

function isMidnight(date: Date): boolean {
    return date.getHours() === 0 && date.getMinutes() === 0;
}

/** 把「某天 + 分钟数」变成具体时间；1440 表示当天 24:00（即次日 0 点）。 */
export function dateAtScheduleMinutes(day: Date, minutes: number): Date {
    const result = startOfDay(day);
    result.setMinutes(minutes);
    return result;
}

export function roundMinutesUp(date: Date, step: number = TASK_SCHEDULE_STEP_MINUTES): number {
    const minutes = minutesOfDay(date);
    return Math.min(23 * 60 + 45, Math.ceil(minutes / step) * step);
}

export function createTaskScheduleState(options: TaskScheduleStateOptions = {}): TaskScheduleState {
    const now = new Date(options.now || new Date());
    const start = parseDate(options.startDate);
    const due = parseDate(options.dueDate);
    const fallback = startOfDay(new Date(options.defaultDate || now));
    const startDay = start ? startOfDay(start) : null;
    const dueDay = due ? startOfDay(due) : null;

    let mode: TaskScheduleMode = "date";
    let isAllDay = options.isAllDay !== undefined ? options.isAllDay : true;
    if (start && due) {
        if (options.isAllDay === undefined) isAllDay = isMidnight(start) && isMidnight(due);
        // 滴答会把「只有一个时刻」的任务回成 start == due：这是单点时间，按
        // 「单一日期 + 时刻」回填，不要当成时间段（否则结束时刻会被补成 +1 小时）。
        const sameInstant = start.getTime() === due.getTime();
        mode = sameInstant || (isAllDay && isSameDay(start, due)) ? "date" : "range";
    } else if (start && !due) {
        if (options.isAllDay === undefined) isAllDay = isMidnight(start);
        mode = "range";
    } else if (!start && due) {
        if (options.isAllDay === undefined) isAllDay = isMidnight(due);
        mode = "date";
    }

    const startDate = startDay || dueDay || fallback;
    const endDate = mode === "date" ? new Date(startDate) : (dueDay || startDay || fallback);

    const startMinutes = start ? minutesOfDay(start) : roundMinutesUp(now);
    let endMinutes = due ? minutesOfDay(due) : Math.min(1440, startMinutes + 60);
    if (mode === "range" && isSameDay(startDate, endDate) && endMinutes <= startMinutes) {
        endMinutes = Math.min(1440, startMinutes + 60);
    }

    return {
        startDate,
        endDate: endDate.getTime() < startDate.getTime() ? new Date(startDate) : endDate,
        displayYear: startDate.getFullYear(),
        displayMonth: startDate.getMonth(),
        isScheduled: options.isScheduled !== undefined
            ? options.isScheduled
            : !!(start || due) || options.defaultDate !== undefined || (!options.startDate && !options.dueDate),
        mode,
        isAllDay,
        startMinutes,
        endMinutes: Math.min(1440, endMinutes),
        repeatFlag: options.repeatFlag || null
    };
}

/** 保证「结束」不早于「开始」；同一天时结束时刻必须晚于开始。 */
function ensureRangeOrder(state: TaskScheduleState): void {
    if (state.endDate.getTime() < state.startDate.getTime()) {
        state.endDate = new Date(state.startDate);
    }
    if (state.mode === "range" && isSameDay(state.startDate, state.endDate) && state.endMinutes <= state.startMinutes) {
        state.endMinutes = Math.min(1440, state.startMinutes + 60);
    }
}

export function setTaskScheduleStartMinutes(state: TaskScheduleState, minutes: number): void {
    state.startMinutes = Math.max(0, Math.min(1425, minutes));
    ensureRangeOrder(state);
    state.isScheduled = true;
}

export function setTaskScheduleEndMinutes(state: TaskScheduleState, minutes: number): void {
    // 单一日期模式没有「结束晚于开始」的约束，允许 00:00；时间段模式最小时刻是 00:15。
    state.endMinutes = Math.max(state.mode === "date" ? 0 : 15, Math.min(1440, minutes));
    if (state.mode === "range" && isSameDay(state.startDate, state.endDate) && state.endMinutes <= state.startMinutes) {
        state.endMinutes = Math.min(1440, state.startMinutes + 15);
    }
    state.isScheduled = true;
}

/** 单一日期模式：把开始/结束都设为同一天。 */
export function setTaskScheduleSingleDate(state: TaskScheduleState, day: Date): void {
    const target = startOfDay(day);
    state.startDate = target;
    state.endDate = new Date(target);
    state.isScheduled = true;
}

export function setTaskScheduleStartDate(state: TaskScheduleState, day: Date): void {
    state.startDate = startOfDay(day);
    if (state.mode === "date") {
        state.endDate = new Date(state.startDate);
    } else if (state.endDate.getTime() < state.startDate.getTime()) {
        state.endDate = new Date(state.startDate);
    }
    ensureRangeOrder(state);
    state.isScheduled = true;
}

export function setTaskScheduleEndDate(state: TaskScheduleState, day: Date): void {
    state.endDate = startOfDay(day);
    if (state.mode === "date") {
        state.startDate = new Date(state.endDate);
    } else if (state.startDate.getTime() > state.endDate.getTime()) {
        state.startDate = new Date(state.endDate);
    }
    ensureRangeOrder(state);
    state.isScheduled = true;
}

/** 切换「单一日期 / 时间段」；切到单一日期时保留截止日。 */
export function setTaskScheduleMode(state: TaskScheduleState, mode: TaskScheduleMode): void {
    if (state.mode === mode) return;
    if (mode === "date") {
        state.startDate = new Date(state.endDate);
    } else if (state.endDate.getTime() < state.startDate.getTime()) {
        state.endDate = new Date(state.startDate);
    }
    state.mode = mode;
    if (mode === "date") state.endDate = new Date(state.startDate);
    ensureRangeOrder(state);
    state.isScheduled = true;
}

/** 时间段模式下的「全天」开关：全天只按日期，时刻不参与计算。 */
export function setTaskScheduleAllDay(state: TaskScheduleState, isAllDay: boolean): void {
    state.isAllDay = isAllDay;
}

export function clearTaskSchedule(state: TaskScheduleState): void {
    state.isScheduled = false;
    state.repeatFlag = null;
}

export function taskScheduleStateToValue(state: TaskScheduleState): TaskScheduleValue {
    if (!state.isScheduled) {
        return { startDate: null, dueDate: null, isAllDay: false, repeatFlag: null };
    }

    if (state.mode === "date") {
        return {
            startDate: null,
            dueDate: dateAtScheduleMinutes(state.endDate, state.isAllDay ? 0 : state.endMinutes),
            isAllDay: state.isAllDay,
            repeatFlag: state.repeatFlag
        };
    }

    const startDate = dateAtScheduleMinutes(state.startDate, state.isAllDay ? 0 : state.startMinutes);
    const dueDate = dateAtScheduleMinutes(state.endDate, state.isAllDay ? 0 : state.endMinutes);
    if (dueDate.getTime() <= startDate.getTime()) {
        dueDate.setTime(startDate.getTime() + TASK_SCHEDULE_STEP_MINUTES * 60 * 1000);
    }
    return { startDate, dueDate, isAllDay: state.isAllDay, repeatFlag: state.repeatFlag };
}
