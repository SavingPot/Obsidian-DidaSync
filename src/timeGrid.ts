export const TIME_GRID_STEP_MINUTES = 15;
export const MIN_TIME_BLOCK_MINUTES = TIME_GRID_STEP_MINUTES;

export function snapMinutes(minutes: number, mode: "nearest" | "ceil" | "floor" = "nearest"): number {
    const ratio = minutes / TIME_GRID_STEP_MINUTES;
    const rounded = mode === "ceil" ? Math.ceil(ratio) : mode === "floor" ? Math.floor(ratio) : Math.round(ratio);
    return rounded * TIME_GRID_STEP_MINUTES;
}

export function snapDuration(minutes: number): number {
    return Math.max(MIN_TIME_BLOCK_MINUTES, snapMinutes(minutes));
}

export function clampMinutes(minutes: number, minimum: number = 0, maximum: number = 1440): number {
    return Math.max(minimum, Math.min(maximum, minutes));
}

export function gridStartMinutes(relativeMinutes: number, startHour: number = 0): number {
    const latestStart = 1440 - TIME_GRID_STEP_MINUTES;
    return startHour * 60 + clampMinutes(snapMinutes(relativeMinutes), 0, latestStart);
}

export function dateAtMinutes(baseDate: Date, minutes: number): Date {
    const result = new Date(baseDate);
    result.setHours(0, 0, 0, 0);
    result.setMinutes(minutes);
    return result;
}

export function roundDateUpToStep(date: Date): Date {
    const result = new Date(date);
    const hasPartialMinute = result.getSeconds() !== 0 || result.getMilliseconds() !== 0;
    const remainder = result.getMinutes() % TIME_GRID_STEP_MINUTES;
    const delta = remainder === 0 && !hasPartialMinute ? 0 : TIME_GRID_STEP_MINUTES - remainder;
    result.setSeconds(0, 0);
    result.setMinutes(result.getMinutes() + delta);
    return result;
}

export interface TimeGridTaskLike {
    parentId?: string | null;
    startDate?: string | null;
    dueDate?: string | null;
    isAllDay?: boolean;
}

export function getTimeGridRange(gridDate: Date, startHour: number): { start: Date; end: Date } {
    const start = new Date(gridDate);
    start.setHours(startHour, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return { start, end };
}

export function getTimeGridDay(date: Date, startHour: number): Date {
    const gridDay = new Date(date);
    if (gridDay.getHours() < startHour) gridDay.setDate(gridDay.getDate() - 1);
    gridDay.setHours(0, 0, 0, 0);
    return gridDay;
}

export function isAllDayTimeGridTask(task: TimeGridTaskLike): boolean {
    if (typeof task.isAllDay === "boolean") return task.isAllDay;
    if (!task.dueDate) return false;
    const dueDate = new Date(task.dueDate);
    return !isNaN(dueDate.getTime()) && dueDate.getHours() === 0 && dueDate.getMinutes() === 0;
}

/**
 * 单点时间任务：滴答把「只有时间点」的任务存成 startDate 与 dueDate 时刻相等（见 AGENTS 坑 #19），
 * 按时间戳相等判定；HH:mm 相同但日期不同不算。
 */
export function isPointTimeGridTask(task: TimeGridTaskLike): boolean {
    if (isAllDayTimeGridTask(task)) return false;
    if (!task.startDate || !task.dueDate) return false;
    const start = new Date(task.startDate);
    const due = new Date(task.dueDate);
    if (isNaN(start.getTime()) || isNaN(due.getTime())) return false;
    return start.getTime() === due.getTime();
}

/**
 * A task's [start, due] range; a task with only a due date gets a minimum-length block.
 * 单点时间（start == due）与倒置区间同样按最小块处理：区间长度为 0 时
 * `getTimeGridTaskSegment` 会返回 null，任务在时间段视图里整条不可见。
 */
export function getTimeGridTaskRange(task: TimeGridTaskLike): { start: Date; due: Date } | null {
    const dueValue = task.dueDate || task.startDate;
    if (!dueValue) return null;
    const due = new Date(dueValue);
    if (isNaN(due.getTime())) return null;
    const start = task.startDate ? new Date(task.startDate) : null;
    if (!start || isNaN(start.getTime()) || start.getTime() >= due.getTime()) {
        return { start: new Date(due.getTime() - MIN_TIME_BLOCK_MINUTES * 60 * 1000), due };
    }
    return { start, due };
}

/**
 * The part of a timed task that falls inside the 24-hour grid window of
 * `gridDate`, in minutes from the window start. Cross-day ranges are clipped
 * per day instead of being squeezed into their start day.
 */
export function getTimeGridTaskSegment(
    task: TimeGridTaskLike,
    gridDate: Date,
    startHour: number
): { start: number; end: number } | null {
    if (isAllDayTimeGridTask(task)) return null;
    const range = getTimeGridTaskRange(task);
    if (!range) return null;
    const window = getTimeGridRange(gridDate, startHour);
    const from = Math.max(range.start.getTime(), window.start.getTime());
    const to = Math.min(range.due.getTime(), window.end.getTime());
    if (to <= from) return null;
    return {
        start: (from - window.start.getTime()) / 60000,
        end: (to - window.start.getTime()) / 60000
    };
}

// 子任务同样按自己的日期/时间归入时间段网格，是否显示由调用方决定（父任务折叠时隐藏）。
export function taskBelongsToTimeGridDate(task: TimeGridTaskLike, gridDate: Date, startHour: number): boolean {
    if (isAllDayTimeGridTask(task)) {
        const value = task.startDate || task.dueDate;
        if (!value) return false;
        const startDay = new Date(value);
        const dueDay = new Date(task.dueDate || value);
        if (isNaN(startDay.getTime()) || isNaN(dueDay.getTime())) return false;
        const target = new Date(gridDate);
        startDay.setHours(0, 0, 0, 0);
        dueDay.setHours(0, 0, 0, 0);
        target.setHours(0, 0, 0, 0);
        const from = Math.min(startDay.getTime(), dueDay.getTime());
        const to = Math.max(startDay.getTime(), dueDay.getTime());
        return target.getTime() >= from && target.getTime() <= to;
    }
    return getTimeGridTaskSegment(task, gridDate, startHour) !== null;
}
