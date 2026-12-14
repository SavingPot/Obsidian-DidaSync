import { calendarDayDiff, formatRelativeDayLabel, RelativeDayLabelOptions } from "./relativeDate";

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
 * 按时间戳相等判定；HH:mm 相同但日期不同不算。本地日期选择器只设「单一日期 + 时刻」时
 * 只写 dueDate（startDate 为空），同样属于单点时间。
 */
export function isPointTimeGridTask(task: TimeGridTaskLike): boolean {
    if (isAllDayTimeGridTask(task)) return false;
    if (!task.dueDate) return false;
    const due = new Date(task.dueDate);
    if (isNaN(due.getTime())) return false;
    if (!task.startDate) return true;
    const start = new Date(task.startDate);
    if (isNaN(start.getTime())) return true;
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
    if (isPointTimeGridTask(task)) {
        // 单点按 [start, end) 归属逻辑日：正好落在日起始时刻（如 05:00）的点属于
        // 当天网格顶部，而不是前一天的底部；落在窗口结束时刻的点归下一天。
        const dueMs = range.due.getTime();
        const windowStartMs = window.start.getTime();
        const windowEndMs = window.end.getTime();
        if (dueMs < windowStartMs || dueMs >= windowEndMs) return null;
        const dueOffset = (dueMs - windowStartMs) / 60000;
        return { start: Math.max(0, dueOffset - MIN_TIME_BLOCK_MINUTES), end: dueOffset };
    }
    const from = Math.max(range.start.getTime(), window.start.getTime());
    const to = Math.min(range.due.getTime(), window.end.getTime());
    if (to <= from) return null;
    return {
        start: (from - window.start.getTime()) / 60000,
        end: (to - window.start.getTime()) / 60000
    };
}

/**
 * 两个定时任务在时间块视图里是否会冲突（需要分列）。常规任务按有效区间
 * （只有截止时间/倒置区间走最小块）严格相交判断；单点时间任务（start == due）
 * 的渲染块是 [due - 15min, due]，其内容高度还可能向下溢出，因此还要与
 * 「起点正好等于该时刻」的非单点区间冲突，否则 22:30 的单点任务会和
 * 22:30–01:45 的跨日任务叠在同一列。
 */
export function doTimeGridTasksOverlap(a: TimeGridTaskLike, b: TimeGridTaskLike): boolean {
    const aRange = getTimeGridTaskRange(a);
    const bRange = getTimeGridTaskRange(b);
    if (!aRange || !bRange) return false;
    const aStart = aRange.start.getTime();
    const aEnd = aRange.due.getTime();
    const bStart = bRange.start.getTime();
    const bEnd = bRange.due.getTime();
    if (aStart < bEnd && bStart < aEnd) return true;
    const aIsPoint = isPointTimeGridTask(a);
    const bIsPoint = isPointTimeGridTask(b);
    if (aIsPoint && !bIsPoint) {
        return aEnd >= bStart && aEnd <= bEnd;
    }
    if (bIsPoint && !aIsPoint) {
        return bEnd >= aStart && bEnd <= aEnd;
    }
    return false;
}

/**
 * 时间块标签上显示的起止时刻：取任务真实的起止时间，不要用按网格窗口裁剪后的
 * 时间段（日起始 05:00 时，04:15~05:50 在当天网格顶部会被裁成 05:00 起，但标签
 * 仍应显示真实的 04:15 - 05:50）。点时间任务只显示结束时刻。
 */
export function getTimeGridTaskClockLabels(task: TimeGridTaskLike): { start: string; end: string } | null {
    const range = getTimeGridTaskRange(task);
    if (!range) return null;
    const format = (date: Date) => `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    return { start: format(range.start), end: format(range.due) };
}

/**
 * 时间块上的完整时间范围文字：单日任务只显示 `HH:mm - HH:mm`；跨天任务在开始
 * 时间前加上相对/具体日期（如 `昨天 20:45 - 09:15`），跨 3 天及以上时结束时间
 * 也带日期，避免歧义。只有截止时间或倒置区间的任务用合成的最小块，不加日期。
 */
export function getTimeGridTaskTimeLabel(task: TimeGridTaskLike, options: RelativeDayLabelOptions): string | null {
    const labels = getTimeGridTaskClockLabels(task);
    if (!labels) return null;
    if (isPointTimeGridTask(task)) return labels.end;
    const range = getTimeGridTaskRange(task);
    if (!range) return null;
    const rawStart = task.startDate ? new Date(task.startDate) : null;
    const rawDue = task.dueDate ? new Date(task.dueDate) : null;
    const isRealRange = !!rawStart && !!rawDue
        && !Number.isNaN(rawStart.getTime())
        && !Number.isNaN(rawDue.getTime())
        && rawStart.getTime() < rawDue.getTime();
    let start = labels.start;
    let end = labels.end;
    if (isRealRange) {
        const dayDiff = calendarDayDiff(range.due, range.start);
        if (dayDiff !== 0) {
            const startDayLabel = formatRelativeDayLabel(range.start, options);
            if (startDayLabel) start = `${startDayLabel} ${start}`;
            if (dayDiff > 1) {
                const dueDayLabel = formatRelativeDayLabel(range.due, options);
                if (dueDayLabel) end = `${dueDayLabel} ${end}`;
            }
        }
    }
    return `${start} - ${end}`;
}

/** 由真实时间区间生成与 `getTimeGridTaskTimeLabel` 同样的标签（拖动/缩放预览用）。 */
export function getTimeGridTaskRangeLabel(
    range: { start: Date; due: Date } | null | undefined,
    options: RelativeDayLabelOptions
): string {
    if (!range) return "";
    return getTimeGridTaskTimeLabel({
        startDate: range.start.toISOString(),
        dueDate: range.due.toISOString(),
        isAllDay: false
    }, options) || "";
}

/**
 * 缩放把手落定后的新起止。基准必须是「当前」任务区间而不是渲染时快照：
 * 上一次手势保存后列表重建可能还在排队（手势期间暂停重建），快照里的日期
 * 已经过时，拿它当基准会把上一次的结果覆盖回去（先拖上把手改起始、
 * 再拖下把手，松手后起始被拉回）。偏移量是相对网格窗口起点（毫秒时间戳
 * windowStartMs）的分钟数；被拖的那一端映射到窗口内时间，另一端保持不变。
 */
export function computeTimeGridResizeDates(
    current: { start: Date; due: Date },
    handle: "top" | "bottom",
    windowStartMs: number,
    newStartOffset: number,
    newEndOffset: number
): { start: Date; due: Date } {
    if (handle === "top") {
        const start = new Date(windowStartMs + newStartOffset * 60000);
        const latestStart = current.due.getTime() - MIN_TIME_BLOCK_MINUTES * 60000;
        if (start.getTime() > latestStart) start.setTime(latestStart);
        return { start, due: new Date(current.due.getTime()) };
    }
    const due = new Date(windowStartMs + newEndOffset * 60000);
    const earliestDue = current.start.getTime() + MIN_TIME_BLOCK_MINUTES * 60000;
    if (due.getTime() < earliestDue) due.setTime(earliestDue);
    return { start: new Date(current.start.getTime()), due };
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
