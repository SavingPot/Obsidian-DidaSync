import { clampMinutes, computeTimeGridResizeDates, dateAtMinutes, doTimeGridTasksOverlap, getTimeGridColumnCapacity, getTimeGridDay, getTimeGridNowIndicator, getTimeGridRange, getTimeGridTaskClockLabels, getTimeGridTaskRange, getTimeGridTaskRangeLabel, getTimeGridTaskSegment, getTimeGridTaskTimeLabel, getTimeGridTaskVisualInterval, gridStartMinutes, isAllDayTimeGridTask, isPointTimeGridTask, layoutTimeGridColumns, POINT_TIME_BLOCK_VISUAL_HALF_MINUTES, roundDateUpToStep, snapDuration, snapMinutes, taskBelongsToTimeGridDate, TIME_GRID_STEP_MINUTES } from "../src/timeGrid";

function assertEqual(actual: unknown, expected: unknown, message: string) {
    if (actual !== expected) throw new Error(`${message}: expected ${expected}, got ${actual}`);
}

assertEqual(TIME_GRID_STEP_MINUTES, 15, "grid step");
assertEqual(snapMinutes(7), 0, "nearest lower slot");
assertEqual(snapMinutes(8), 15, "nearest upper slot");
assertEqual(snapMinutes(52, "floor"), 45, "floor slot");
assertEqual(snapMinutes(52, "ceil"), 60, "ceil slot");
assertEqual(snapMinutes(1433), 1440, "end-of-day boundary");
assertEqual(snapDuration(1), 15, "minimum duration");
assertEqual(snapDuration(52), 45, "duration normalization");
assertEqual(clampMinutes(-15), 0, "lower clamp");
assertEqual(clampMinutes(1455), 1440, "upper clamp");
assertEqual(gridStartMinutes(1432.5), 1425, "last grid start slot");
assertEqual(gridStartMinutes(1440), 1425, "grid bottom does not wrap to midnight");

const base = new Date(2026, 5, 23, 12, 30);
const nextDay = dateAtMinutes(base, 1485);
assertEqual(nextDay.getDate(), 24, "cross-midnight date");
assertEqual(nextDay.getHours(), 0, "cross-midnight hour");
assertEqual(nextDay.getMinutes(), 45, "cross-midnight minute");

const roundedMidnight = roundDateUpToStep(new Date(2026, 5, 23, 23, 52, 30));
assertEqual(roundedMidnight.getDate(), 24, "rounded date advances at midnight");
assertEqual(roundedMidnight.getHours(), 0, "rounded midnight hour");
assertEqual(roundedMidnight.getMinutes(), 0, "rounded midnight minute");

const gridDate = new Date(2026, 5, 23);
const range = getTimeGridRange(gridDate, 6);
assertEqual(range.start.getDate(), 23, "grid starts on selected date");
assertEqual(range.start.getHours(), 6, "grid start hour");
assertEqual(range.end.getDate(), 24, "grid ends on next date");
assertEqual(range.end.getHours(), 6, "grid end hour");

assertEqual(getTimeGridDay(new Date(2026, 5, 24, 2), 6).getDate(), 23, "early morning belongs to previous grid day");
assertEqual(getTimeGridDay(new Date(2026, 5, 24, 6), 6).getDate(), 24, "grid start belongs to current grid day");

const earlyMorningTask = {
    startDate: new Date(2026, 5, 24, 2).toISOString(),
    dueDate: new Date(2026, 5, 24, 3).toISOString(),
    isAllDay: false
};
assertEqual(taskBelongsToTimeGridDate(earlyMorningTask, gridDate, 6), true, "cross-midnight task remains in originating grid");
assertEqual(taskBelongsToTimeGridDate(earlyMorningTask, new Date(2026, 5, 24), 6), false, "cross-midnight task is not duplicated in next grid");

const allDayTask = {
    startDate: new Date(2026, 5, 24, 0).toISOString(),
    dueDate: new Date(2026, 5, 24, 0).toISOString(),
    isAllDay: true
};
assertEqual(isAllDayTimeGridTask(allDayTask), true, "explicit all-day task without special due-date handling");
assertEqual(taskBelongsToTimeGridDate(allDayTask, gridDate, 6), false, "all-day task is not assigned to previous grid");
assertEqual(taskBelongsToTimeGridDate(allDayTask, new Date(2026, 5, 24), 6), true, "all-day task stays on calendar date");

// 多天「全天」时间段：覆盖区间内的每一天
const multiDayAllDay = {
    startDate: new Date(2026, 5, 22, 0).toISOString(),
    dueDate: new Date(2026, 5, 24, 0).toISOString(),
    isAllDay: true
};
assertEqual(taskBelongsToTimeGridDate(multiDayAllDay, new Date(2026, 5, 22), 0), true, "multi-day all-day starts on day 1");
assertEqual(taskBelongsToTimeGridDate(multiDayAllDay, new Date(2026, 5, 23), 0), true, "multi-day all-day covers the middle day");
assertEqual(taskBelongsToTimeGridDate(multiDayAllDay, new Date(2026, 5, 24), 0), true, "multi-day all-day ends on the last day");
assertEqual(taskBelongsToTimeGridDate(multiDayAllDay, new Date(2026, 5, 25), 0), false, "multi-day all-day does not leak past the range");

// 跨天定时时间段：每天取当天那一段，不再只放在开始日
const multiDayTimed = {
    startDate: new Date(2026, 5, 22, 9).toISOString(),
    dueDate: new Date(2026, 5, 24, 17).toISOString(),
    isAllDay: false
};
const dayOne = getTimeGridTaskSegment(multiDayTimed, new Date(2026, 5, 22), 0);
const dayTwo = getTimeGridTaskSegment(multiDayTimed, new Date(2026, 5, 23), 0);
const dayThree = getTimeGridTaskSegment(multiDayTimed, new Date(2026, 5, 24), 0);
assertEqual(dayOne?.start, 9 * 60, "first day segment starts at 09:00");
assertEqual(dayOne?.end, 1440, "first day segment reaches midnight");
assertEqual(dayTwo?.start, 0, "middle day segment starts at 00:00");
assertEqual(dayTwo?.end, 1440, "middle day segment covers the whole day");
assertEqual(dayThree?.start, 0, "last day segment starts at 00:00");
assertEqual(dayThree?.end, 17 * 60, "last day segment ends at 17:00");
assertEqual(taskBelongsToTimeGridDate(multiDayTimed, new Date(2026, 5, 25), 0), false, "cross-day range does not leak past due date");

// 只有截止时间的任务也占一个最小时间块
const dueOnly = { dueDate: new Date(2026, 5, 24, 18).toISOString(), isAllDay: false };
assertEqual(taskBelongsToTimeGridDate(dueOnly, new Date(2026, 5, 24), 0), true, "due-only task shows on its due day");
assertEqual(getTimeGridTaskSegment(dueOnly, new Date(2026, 5, 24), 0)?.end, 18 * 60, "due-only task ends at the due time");

// 单点时间（滴答存成 startDate == dueDate）：补成到期前的最小块，否则长度为 0 从视图里消失
const pointTime = {
    startDate: new Date(2026, 5, 24, 14).toISOString(),
    dueDate: new Date(2026, 5, 24, 14).toISOString(),
    isAllDay: false
};
assertEqual(isPointTimeGridTask(pointTime), true, "equal timestamps are a point time");
assertEqual(taskBelongsToTimeGridDate(pointTime, new Date(2026, 5, 24), 0), true, "point-time task shows on its day");
const pointSegment = getTimeGridTaskSegment(pointTime, new Date(2026, 5, 24), 0);
assertEqual(pointSegment?.start, 13 * 60 + 45, "point-time block starts one minimum block earlier");
assertEqual(pointSegment?.end, 14 * 60, "point-time block ends at the due time");

// 单点恰好落在逻辑日起始时刻：属于当天网格（顶部），不能跑到前一天底部或消失
const dayStartPoint = {
    dueDate: new Date(2026, 5, 24, 6).toISOString(),
    isAllDay: false
};
assertEqual(taskBelongsToTimeGridDate(dayStartPoint, new Date(2026, 5, 24), 6), true, "point at logical day start belongs to that day");
assertEqual(taskBelongsToTimeGridDate(dayStartPoint, new Date(2026, 5, 23), 6), false, "point at logical day start does not belong to previous day");
const dayStartSegment = getTimeGridTaskSegment(dayStartPoint, new Date(2026, 5, 24), 6);
assertEqual(dayStartSegment?.start, 0, "point at logical day start starts at grid top");
assertEqual(dayStartSegment?.end, 0, "point at logical day start ends at grid top");
const earlierPoint = {
    dueDate: new Date(2026, 5, 24, 5, 59).toISOString(),
    isAllDay: false
};
assertEqual(taskBelongsToTimeGridDate(earlierPoint, new Date(2026, 5, 23), 6), true, "point just before logical day start stays in previous day");
assertEqual(taskBelongsToTimeGridDate(earlierPoint, new Date(2026, 5, 24), 6), false, "point just before logical day start is not in next day");
assertEqual(getTimeGridTaskSegment(earlierPoint, new Date(2026, 5, 23), 6)?.end, 1439, "point before logical day start stays at previous day bottom");
const pointRange = getTimeGridTaskRange(pointTime);
assertEqual(pointRange?.due.getTime(), new Date(2026, 5, 24, 14).getTime(), "point-time range keeps the due time");
assertEqual(getTimeGridTaskTimeLabel(pointTime, { language: "zh", now: new Date(2026, 5, 24, 12) }), "14:00", "point-time label is a single clock time");

// 本地日期选择器只设「单一日期 + 时刻」时任务只有 dueDate（startDate 为空），
// 且没有全天标记；同样必须按单点时间显示，不能显示成合成区间 22:30 - 22:45。
const dueOnlyPointTime = {
    dueDate: new Date(2026, 5, 24, 22, 45).toISOString(),
    isAllDay: false
};
assertEqual(isPointTimeGridTask(dueOnlyPointTime), true, "due-only timed task is a single point time");
assertEqual(
    getTimeGridTaskTimeLabel(dueOnlyPointTime, { language: "zh", now: new Date(2026, 5, 24, 12) }),
    "22:45",
    "due-only point-time label shows only the due clock time"
);
const invalidStartPointTime = {
    startDate: "not-a-date",
    dueDate: new Date(2026, 5, 24, 23, 0).toISOString(),
    isAllDay: false
};
assertEqual(isPointTimeGridTask(invalidStartPointTime), true, "invalid start date is treated as a single point time");
assertEqual(
    getTimeGridTaskTimeLabel(invalidStartPointTime, { language: "zh", now: new Date(2026, 5, 24, 12) }),
    "23:00",
    "23:00 point-time label shows a single clock time"
);

const sameClockDifferentDay = {
    startDate: new Date(2026, 5, 23, 14).toISOString(),
    dueDate: new Date(2026, 5, 24, 14).toISOString(),
    isAllDay: false
};
assertEqual(isPointTimeGridTask(sameClockDifferentDay), false, "same clock time on different days is a range");
assertEqual(taskBelongsToTimeGridDate(sameClockDifferentDay, new Date(2026, 5, 25), 0), false, "day-long range does not leak to the next day");

// 只有开始时间的任务同样要可见（之前和单点时间一样长度为 0）
const startOnly = { startDate: new Date(2026, 5, 24, 9).toISOString(), isAllDay: false };
assertEqual(taskBelongsToTimeGridDate(startOnly, new Date(2026, 5, 24), 0), true, "start-only task shows on its day");
assertEqual(getTimeGridTaskSegment(startOnly, new Date(2026, 5, 24), 0)?.end, 9 * 60, "start-only block ends at its start time");

// 倒置区间（start 晚于 due）按最小块处理，不再整条消失
const invertedRange = {
    startDate: new Date(2026, 5, 24, 16).toISOString(),
    dueDate: new Date(2026, 5, 24, 14).toISOString(),
    isAllDay: false
};
assertEqual(taskBelongsToTimeGridDate(invertedRange, new Date(2026, 5, 24), 0), true, "inverted range still renders on its due day");

// 缩放落定必须以「当前」区间为基准（列表重建还在排队时渲染快照已过时）
const resizeWindowStart = new Date(2026, 5, 23, 0).getTime();
const firstResized = { start: new Date(2026, 5, 23, 3), due: new Date(2026, 5, 23, 4) };
const resizeTop = computeTimeGridResizeDates(firstResized, "top", resizeWindowStart, 2 * 60, 4 * 60);
assertEqual(resizeTop.start.getHours(), 2, "top resize maps block top to window time");
assertEqual(resizeTop.due.getTime(), firstResized.due.getTime(), "top resize keeps the current due");

// 先拖上把手（起始 3:00 → 2:00）后马上拖下把手：下把手落定必须保留新的 2:00 起始
const updatedRange = { start: new Date(2026, 5, 23, 2), due: new Date(2026, 5, 23, 4) };
const resizeBottom = computeTimeGridResizeDates(updatedRange, "bottom", resizeWindowStart, 2 * 60, 5 * 60);
assertEqual(resizeBottom.start.getHours(), 2, "bottom resize keeps the current start");
assertEqual(resizeBottom.start.getMinutes(), 0, "bottom resize keeps the current start minutes");
assertEqual(resizeBottom.due.getHours(), 5, "bottom resize maps block bottom to window time");

// 最小块约束：被拖的那一端不能越过另一端
const clampedResizeTop = computeTimeGridResizeDates(updatedRange, "top", resizeWindowStart, 4 * 60, 4 * 60);
assertEqual(clampedResizeTop.start.getHours(), 3, "top resize cannot cross the due");
assertEqual(clampedResizeTop.start.getMinutes(), 45, "top resize stops one step before the due");
const clampedResizeBottom = computeTimeGridResizeDates(updatedRange, "bottom", resizeWindowStart, 2 * 60, 2 * 60);
assertEqual(clampedResizeBottom.due.getHours(), 2, "bottom resize cannot cross the start");
assertEqual(clampedResizeBottom.due.getMinutes(), 15, "bottom resize stops one step after the start");

// 时间块标签显示真实起止时刻：日起始 05:00 时任务 04:15~05:50 在当天网格里虽被裁成
// 05:00~05:50，但标签不能显示窗口起点 05:00，要显示任务真实的 04:15 - 05:50
const beforeStartHour = {
    startDate: new Date(2026, 5, 24, 4, 15).toISOString(),
    dueDate: new Date(2026, 5, 24, 5, 50).toISOString(),
    isAllDay: false
};
assertEqual(getTimeGridTaskSegment(beforeStartHour, new Date(2026, 5, 24), 5)?.start, 0, "block still starts at the top of the grid window");
const beforeStartHourLabels = getTimeGridTaskClockLabels(beforeStartHour);
assertEqual(beforeStartHourLabels?.start, "04:15", "clock label keeps the real start time before the grid start hour");
assertEqual(beforeStartHourLabels?.end, "05:50", "clock label keeps the real end time");
assertEqual(getTimeGridTaskClockLabels(pointTime)?.end, "14:00", "point-time clock label ends at its due time");
const crossDayLabels = getTimeGridTaskClockLabels({
    startDate: new Date(2026, 5, 22, 9).toISOString(),
    dueDate: new Date(2026, 5, 24, 17).toISOString(),
    isAllDay: false
});
assertEqual(crossDayLabels?.start, "09:00", "cross-day clock label keeps the real start time");
assertEqual(crossDayLabels?.end, "17:00", "cross-day clock label keeps the real end time");

// 跨天任务标签：开始时间前带日期（近日期用相对描述），单日任务不带日期
const crossDayTask = {
    startDate: new Date(2026, 11, 13, 20, 45).toISOString(),
    dueDate: new Date(2026, 11, 14, 9, 15).toISOString(),
    isAllDay: false
};
const labelNow = new Date(2026, 11, 14, 12);
assertEqual(
    getTimeGridTaskTimeLabel(crossDayTask, { language: "zh", now: labelNow }),
    "昨天 20:45 - 09:15",
    "cross-day task label prefixes the start with a relative date"
);
assertEqual(
    getTimeGridTaskTimeLabel(crossDayTask, { language: "zh", now: new Date(2026, 11, 15, 12) }),
    "前天 20:45 - 09:15",
    "cross-day task label uses day-before-yesterday"
);
assertEqual(
    getTimeGridTaskTimeLabel(crossDayTask, { language: "zh", now: new Date(2026, 11, 30, 12) }),
    "12/13 20:45 - 09:15",
    "cross-day task label falls back to M/D for dates far away"
);
assertEqual(
    getTimeGridTaskTimeLabel(crossDayTask, { language: "en", now: labelNow }),
    "Yesterday 20:45 - 09:15",
    "cross-day task label localizes the relative date"
);
assertEqual(
    getTimeGridTaskTimeLabel(beforeStartHour, { language: "zh", now: labelNow }),
    "04:15 - 05:50",
    "same-day task label has no date prefix"
);
assertEqual(
    getTimeGridTaskTimeLabel(pointTime, { language: "zh", now: labelNow }),
    "14:00",
    "point-time label remains a single clock time"
);
const multiDayRangeTask = {
    startDate: new Date(2026, 11, 13, 20, 45).toISOString(),
    dueDate: new Date(2026, 11, 15, 9, 15).toISOString(),
    isAllDay: false
};
assertEqual(
    getTimeGridTaskTimeLabel(multiDayRangeTask, { language: "zh", now: labelNow }),
    "昨天 20:45 - 明天 09:15",
    "multi-day task labels both endpoints when the span exceeds one day"
);
const dueOnlyCrossMidnight = { dueDate: new Date(2026, 11, 14, 0, 5).toISOString(), isAllDay: false };
assertEqual(
    getTimeGridTaskTimeLabel(dueOnlyCrossMidnight, { language: "zh", now: labelNow }),
    "00:05",
    "due-only timed task shows a single point time at its due clock"
);

// 拖动 / 缩放预览标签基于真实任务区间：跨天任务和日起始前的任务都不能被网格窗口裁成 05:00
const previewCrossDayRange = {
    start: new Date(2026, 11, 13, 20, 45),
    due: new Date(2026, 11, 14, 9)
};
const previewWindowStart = new Date(2026, 11, 14, 5).getTime();
assertEqual(
    getTimeGridTaskRangeLabel(
        computeTimeGridResizeDates(previewCrossDayRange, "bottom", previewWindowStart, 0, 5 * 60),
        { language: "zh", now: labelNow }
    ),
    "昨天 20:45 - 10:00",
    "bottom resize preview keeps the real cross-day start instead of the grid window start"
);
assertEqual(
    getTimeGridTaskRangeLabel(
        computeTimeGridResizeDates(
            { start: new Date(2026, 11, 13, 20, 45), due: new Date(2026, 11, 14, 9) },
            "top",
            new Date(2026, 11, 13, 5).getTime(),
            15 * 60,
            0
        ),
        { language: "zh", now: labelNow }
    ),
    "昨天 20:00 - 09:00",
    "top resize preview keeps the real cross-day range"
);
const previewClippedRange = {
    start: new Date(2026, 11, 14, 4, 15),
    due: new Date(2026, 11, 14, 6, 15)
};
assertEqual(
    getTimeGridTaskRangeLabel(
        computeTimeGridResizeDates(previewClippedRange, "bottom", previewWindowStart, 0, 90),
        { language: "zh", now: labelNow }
    ),
    "04:15 - 06:30",
    "bottom resize preview keeps a start time before the grid window"
);
assertEqual(
    getTimeGridTaskRangeLabel({
        start: new Date(previewCrossDayRange.start.getTime() + 30 * 60000),
        due: new Date(previewCrossDayRange.due.getTime() + 30 * 60000)
    }, { language: "zh", now: labelNow }),
    "昨天 21:15 - 09:30",
    "whole-block move preview keeps the real cross-day start"
);

// 跨逻辑日任务拖动预览：平移真实区间后仍按当前网格窗口重新裁剪，不能整体平移可见段
const clippedLogicalDay = new Date(2026, 11, 7);
const clippedCrossDay = {
    startDate: new Date(2026, 11, 6, 21, 15).toISOString(),
    dueDate: new Date(2026, 11, 7, 8, 0).toISOString(),
    isAllDay: false
};
const clippedInitialSegment = getTimeGridTaskSegment(clippedCrossDay, clippedLogicalDay, 5);
assertEqual(clippedInitialSegment?.start, 0, "task starting before logical day is clipped to grid start");
assertEqual(clippedInitialSegment?.end, 180, "clipped cross-day task ends at 08:00");
const clippedShiftMs = 45 * 60000;
const clippedShifted = {
    startDate: new Date(new Date(clippedCrossDay.startDate).getTime() + clippedShiftMs).toISOString(),
    dueDate: new Date(new Date(clippedCrossDay.dueDate).getTime() + clippedShiftMs).toISOString(),
    isAllDay: false
};
const clippedShiftedSegment = getTimeGridTaskSegment(clippedShifted, clippedLogicalDay, 5);
assertEqual(clippedShiftedSegment?.start, 0, "drag preview stays pinned at logical day start after shifting");
assertEqual(clippedShiftedSegment?.end, 225, "drag preview bottom extends by the drag delta");

const yearEndRange = getTimeGridRange(new Date(2026, 11, 31), 6);
assertEqual(yearEndRange.end.getFullYear(), 2027, "grid range crosses year boundary");
assertEqual(yearEndRange.end.getMonth(), 0, "year boundary month");
assertEqual(yearEndRange.end.getDate(), 1, "year boundary date");

// 单点时间任务与起点相同的跨日时间段任务必须判为冲突（分两列），不能叠在同一列
const pointAt2230 = {
    startDate: new Date(2026, 5, 24, 22, 30).toISOString(),
    dueDate: new Date(2026, 5, 24, 22, 30).toISOString(),
    isAllDay: false
};
const crossDayStarting2230 = {
    startDate: new Date(2026, 5, 24, 22, 30).toISOString(),
    dueDate: new Date(2026, 5, 25, 1, 45).toISOString(),
    isAllDay: false
};
assertEqual(doTimeGridTasksOverlap(pointAt2230, crossDayStarting2230), true, "point time collides with range starting at the same time");
assertEqual(doTimeGridTasksOverlap(crossDayStarting2230, pointAt2230), true, "collision is symmetric");
assertEqual(doTimeGridTasksOverlap(pointAt2230, {
    startDate: new Date(2026, 5, 24, 21, 0).toISOString(),
    dueDate: new Date(2026, 5, 24, 22, 30).toISOString(),
    isAllDay: false
}), true, "point time collides with range ending at the same time");
assertEqual(doTimeGridTasksOverlap(pointAt2230, {
    startDate: new Date(2026, 5, 24, 22, 0).toISOString(),
    dueDate: new Date(2026, 5, 24, 22, 20).toISOString(),
    isAllDay: false
}), true, "point time collides with range overlapping its minimum block");
assertEqual(doTimeGridTasksOverlap(pointAt2230, {
    startDate: new Date(2026, 5, 24, 23, 0).toISOString(),
    dueDate: new Date(2026, 5, 24, 23, 30).toISOString(),
    isAllDay: false
}), false, "point time does not collide with later range");
assertEqual(doTimeGridTasksOverlap(pointAt2230, {
    ...pointAt2230
}), true, "two point times at the same instant collide");
assertEqual(doTimeGridTasksOverlap(pointAt2230, {
    startDate: new Date(2026, 5, 24, 22, 45).toISOString(),
    dueDate: new Date(2026, 5, 24, 22, 45).toISOString(),
    isAllDay: false
}), true, "point times 15 minutes apart collide due to rendered card height");
assertEqual(doTimeGridTasksOverlap(pointAt2230, {
    startDate: new Date(2026, 5, 24, 23, 0).toISOString(),
    dueDate: new Date(2026, 5, 24, 23, 0).toISOString(),
    isAllDay: false
}), true, "point times 30 minutes apart collide due to rendered card height");
assertEqual(doTimeGridTasksOverlap(pointAt2230, {
    startDate: new Date(2026, 5, 24, 23, 15).toISOString(),
    dueDate: new Date(2026, 5, 24, 23, 15).toISOString(),
    isAllDay: false
}), false, "point times 45 minutes apart only touch and stay in one column");
assertEqual(doTimeGridTasksOverlap(pointAt2230, {
    startDate: new Date(2026, 5, 24, 22, 40).toISOString(),
    dueDate: new Date(2026, 5, 24, 23, 0).toISOString(),
    isAllDay: false
}), true, "point time collides with a range inside its visual footprint");
assertEqual(doTimeGridTasksOverlap(crossDayStarting2230, {
    startDate: new Date(2026, 5, 24, 20, 0).toISOString(),
    dueDate: new Date(2026, 5, 24, 22, 30).toISOString(),
    isAllDay: false
}), false, "back-to-back ranges do not collide");

assertEqual(POINT_TIME_BLOCK_VISUAL_HALF_MINUTES, 22.5, "point visual half span");
const pointAt1400 = {
    startDate: new Date(2026, 5, 24, 14, 0).toISOString(),
    dueDate: new Date(2026, 5, 24, 14, 0).toISOString(),
    isAllDay: false
};
const pointVisual = getTimeGridTaskVisualInterval(pointAt1400, new Date(2026, 5, 24), 0, 45);
assertEqual(pointVisual?.start, 840 - 22.5, "point visual interval is centered above due time");
assertEqual(pointVisual?.end, 840 + 22.5, "point visual interval is centered below due time");
const pointAtStart = getTimeGridTaskVisualInterval(
    { startDate: new Date(2026, 5, 24, 6, 0).toISOString(), dueDate: new Date(2026, 5, 24, 6, 0).toISOString(), isAllDay: false },
    new Date(2026, 5, 24),
    6,
    45
);
assertEqual(pointAtStart?.start, -22.5, "point at grid start extends above grid");
assertEqual(pointAtStart?.end, 22.5, "point at grid start extends below grid");
const shortRangeVisual = getTimeGridTaskVisualInterval({
    startDate: new Date(2026, 5, 24, 9, 0).toISOString(),
    dueDate: new Date(2026, 5, 24, 9, 15).toISOString(),
    isAllDay: false
}, new Date(2026, 5, 24), 0, 45);
assertEqual(shortRangeVisual?.start, 540, "range visual interval starts at task start");
assertEqual(shortRangeVisual?.end, 585, "short range visual interval grows downward to measured height");

// ---- 动态分列 + 最小列宽 + 溢出聚合 ----
assertEqual(getTimeGridColumnCapacity(1019), 11, "wide grid fits 11 readable columns at 80px minimum");
assertEqual(getTimeGridColumnCapacity(300), 3, "narrow sidebar fits 3 columns at 80px minimum");
assertEqual(getTimeGridColumnCapacity(200), 2, "very narrow width keeps at least 2 columns");
assertEqual(getTimeGridColumnCapacity(400), 4, "medium width fits 4 columns");
assertEqual(getTimeGridColumnCapacity(0), 2, "unknown width falls back to base columns");

const interval = (start: number, end: number) => ({ start, end });
const threeOverlapTasks = ["a", "b", "c"];
const threeOverlapIntervals = new Map<string, { start: number; end: number }>([
    ["a", interval(540, 600)],
    ["b", interval(555, 615)],
    ["c", interval(570, 630)]
]);
const wideThree = layoutTimeGridColumns(threeOverlapTasks, threeOverlapIntervals, { availableWidth: 600 });
assertEqual(wideThree.placements.length, 3, "wide dense cluster keeps all tasks visible");
assertEqual(wideThree.overflowGroups.length, 0, "wide dense cluster needs no overflow group");
assertEqual(wideThree.placements.map(p => p.column).join(","), "0,1,2", "three pairwise overlapping tasks use three columns");
assertEqual(wideThree.placements.every(p => p.columnCount === 3), true, "dense cluster columns share columnCount 3");

const isolated = layoutTimeGridColumns(["solo"], new Map([["solo", interval(540, 600)]]), { availableWidth: 600 });
assertEqual(isolated.placements[0].column, 0, "isolated task keeps first column");
assertEqual(isolated.placements[0].columnCount, 2, "isolated task preserves original half-width 2-column look");

const touching = layoutTimeGridColumns(
    ["x", "y"],
    new Map([["x", interval(0, 60)], ["y", interval(60, 120)]]),
    { availableWidth: 600 }
);
assertEqual(touching.placements.map(p => p.columnCount).join(","), "2,2", "back-to-back tasks remain independent clusters");

const narrowThree = layoutTimeGridColumns(threeOverlapTasks, threeOverlapIntervals, { availableWidth: 200 });
assertEqual(narrowThree.placements.length, 1, "narrow dense cluster keeps regular columns only");
assertEqual(narrowThree.placements[0].task, "a", "first task stays in regular column");
assertEqual(narrowThree.placements[0].column, 0, "regular task column index");
assertEqual(narrowThree.placements[0].columnCount, 2, "overflow cluster uses full column count");
assertEqual(narrowThree.overflowGroups.length, 1, "remaining overlapping tasks form one overflow group");
assertEqual(narrowThree.overflowGroups[0].tasks.join(","), "b,c", "overflow group collects remaining tasks");
assertEqual(narrowThree.overflowGroups[0].column, 1, "overflow group sits in last column");
assertEqual(narrowThree.overflowGroups[0].columnCount, 2, "overflow group shares column count");
assertEqual(narrowThree.overflowGroups[0].interval.start, 555, "overflow group starts at earliest task visual start");
assertEqual(narrowThree.overflowGroups[0].interval.end, 630, "overflow group ends at latest task visual end");

const fiveOverlapTasks = ["a", "b", "c", "d", "e"];
const fiveOverlapIntervals = new Map<string, { start: number; end: number }>([
    ["a", interval(540, 600)],
    ["b", interval(555, 615)],
    ["c", interval(570, 630)],
    ["d", interval(585, 645)],
    ["e", interval(590, 650)]
]);
const mediumFive = layoutTimeGridColumns(fiveOverlapTasks, fiveOverlapIntervals, { availableWidth: 400 });
assertEqual(mediumFive.placements.length, 3, "medium width shows maxColumns - 1 regular columns");
assertEqual(mediumFive.placements.every(p => p.columnCount === 4), true, "regular tasks reserve last column for overflow");
assertEqual(mediumFive.overflowGroups.length, 1, "remaining overlapping tasks form one group");
assertEqual(mediumFive.overflowGroups[0].tasks.join(","), "d,e", "overflow tasks are those beyond regular columns");
assertEqual(mediumFive.overflowGroups[0].column, 3, "overflow uses final column");

const splitOverflowTasks = ["a", "b", "e", "c"];
const splitOverflowIntervals = new Map<string, { start: number; end: number }>([
    ["a", interval(0, 100)],
    ["b", interval(20, 30)],
    ["e", interval(25, 35)],
    ["c", interval(80, 90)]
]);
const splitOverflow = layoutTimeGridColumns(splitOverflowTasks, splitOverflowIntervals, { availableWidth: 200 });
assertEqual(splitOverflow.placements.length, 1, "one regular task in narrow dense chain");
assertEqual(splitOverflow.overflowGroups.length, 2, "disjoint overflow tasks split into separate aggregate cards");
assertEqual(splitOverflow.overflowGroups[0].tasks.join(","), "b,e", "first overflow component groups overlapping tasks");
assertEqual(splitOverflow.overflowGroups[1].tasks.join(","), "c", "second overflow component keeps separate task");
assertEqual(splitOverflow.overflowGroups[0].interval.end <= splitOverflow.overflowGroups[1].interval.start, true, "overflow aggregate cards do not overlap vertically");

// ---- 周视图单日列：无左侧刻度偏移、最多 2 列、孤立任务占满单列 ----
assertEqual(
    getTimeGridColumnCapacity(40, { baseColumns: 1, minimumCapacity: 2, leftOffsetPx: 0, gapPx: 2 }),
    2,
    "week column keeps base two-way split capacity even when narrow"
);
const weekIsolated = layoutTimeGridColumns(
    ["solo"],
    new Map([["solo", interval(540, 600)]]),
    {
        availableWidth: 40,
        baseColumns: 1,
        minimumCapacity: 2,
        maxColumns: 2,
        leftOffsetPx: 0,
        gapPx: 2
    }
);
assertEqual(weekIsolated.placements[0].columnCount, 1, "isolated week task uses full single column");
const weekOverlap = layoutTimeGridColumns(
    ["a", "b"],
    new Map([["a", interval(540, 600)], ["b", interval(555, 615)]]),
    {
        availableWidth: 40,
        baseColumns: 1,
        minimumCapacity: 2,
        maxColumns: 2,
        leftOffsetPx: 0,
        gapPx: 2
    }
);
assertEqual(weekOverlap.placements.map(p => p.column).join(","), "0,1", "two overlapping week tasks split side by side");
assertEqual(weekOverlap.placements.every(p => p.columnCount === 2), true, "overlapping week tasks share two columns");
const weekOverflow = layoutTimeGridColumns(
    threeOverlapTasks,
    threeOverlapIntervals,
    {
        availableWidth: 300,
        baseColumns: 1,
        minimumCapacity: 2,
        maxColumns: 2,
        leftOffsetPx: 0,
        gapPx: 2
    }
);
assertEqual(weekOverflow.placements.length, 1, "week column keeps one regular task before overflow");
assertEqual(weekOverflow.placements[0].column, 0, "week regular task uses first half column");
assertEqual(weekOverflow.placements[0].columnCount, 2, "week regular task reserves second half column");
assertEqual(weekOverflow.overflowGroups.length, 1, "extra overlapping week tasks collect into overflow group");
assertEqual(weekOverflow.overflowGroups[0].column, 1, "week overflow group sits in second half column");

// 当前时间线：位于网格窗口内时给出纵向百分比与 HH:mm 文案，窗口外不渲染
const nowGridDate = new Date(2026, 5, 23);
const nowAtAfternoon = new Date(2026, 5, 23, 16, 42, 0);
const nowIndicator = getTimeGridNowIndicator(nowGridDate, 6, nowAtAfternoon);
assertEqual(nowIndicator?.timeLabel, "16:42", "now line label uses local 24h HH:mm");
const expectedNowTop = ((10 * 60 + 42) / 1440) * 100;
assertEqual(!!nowIndicator && Math.abs(nowIndicator.topPercent - expectedNowTop) < 1e-6, true, "now line top percentage relative to grid window");
assertEqual(getTimeGridNowIndicator(nowGridDate, 6, new Date(2026, 5, 23, 5, 59)), null, "now line hidden before grid window");
assertEqual(getTimeGridNowIndicator(nowGridDate, 6, new Date(2026, 5, 24, 6, 0)), null, "now line hidden at next grid window boundary");

console.log("timeGrid tests passed");
