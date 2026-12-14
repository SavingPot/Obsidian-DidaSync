import assert from "node:assert/strict";
import {
    clearTaskSchedule,
    createTaskScheduleState,
    getScheduleTimeOptions,
    setTaskScheduleAllDay,
    setTaskScheduleEndDate,
    setTaskScheduleEndMinutes,
    setTaskScheduleMode,
    setTaskScheduleSingleDate,
    setTaskScheduleStartDate,
    setTaskScheduleStartMinutes,
    taskScheduleStateToValue
} from "../src/taskSchedule";

const now = new Date(2026, 5, 24, 10, 7, 0, 0);

// 默认：单一日期（截止日），全天
const fresh = createTaskScheduleState({ now });
assert.equal(fresh.isScheduled, true);
assert.equal(fresh.mode, "date");
assert.equal(fresh.isAllDay, true);
assert.equal(fresh.startMinutes, 10 * 60 + 15);
const freshValue = taskScheduleStateToValue(fresh);
assert.equal(freshValue.startDate, null, "单一日期只写截止日期");
assert.equal(freshValue.dueDate?.getDate(), 24);
assert.equal(freshValue.dueDate?.getHours(), 0);

// 只有 dueDate 的任务（官方单一日期）原样回填
const dueOnly = createTaskScheduleState({ now, dueDate: new Date(2026, 5, 30) });
assert.equal(dueOnly.mode, "date");
const dueOnlyValue = taskScheduleStateToValue(dueOnly);
assert.equal(dueOnlyValue.startDate, null);
assert.equal(dueOnlyValue.dueDate?.getDate(), 30);

// 历史数据：全天且 start == due 视为单一日期
const legacyAllDay = createTaskScheduleState({
    now,
    startDate: new Date(2026, 5, 30),
    dueDate: new Date(2026, 5, 30),
    isAllDay: true
});
assert.equal(legacyAllDay.mode, "date");

// 滴答把单点时间回成 start == due：按「单一日期 + 时刻」回填，不补成 1 小时时间段
const pointTime = createTaskScheduleState({
    now,
    startDate: new Date(2026, 5, 26, 15, 15),
    dueDate: new Date(2026, 5, 26, 15, 15),
    isAllDay: false
});
assert.equal(pointTime.mode, "date");
assert.equal(pointTime.isAllDay, false);
assert.equal(pointTime.endMinutes, 15 * 60 + 15);
const pointTimeValue = taskScheduleStateToValue(pointTime);
assert.equal(pointTimeValue.startDate, null);
assert.equal(pointTimeValue.dueDate?.getHours(), 15);
assert.equal(pointTimeValue.dueDate?.getMinutes(), 15);

const unscheduled = createTaskScheduleState({
    now,
    defaultDate: new Date(2026, 5, 30, 0, 0, 0, 0),
    isScheduled: false
});
assert.equal(unscheduled.isScheduled, false);
assert.equal(unscheduled.startDate.getFullYear(), 2026);
assert.equal(unscheduled.startDate.getMonth(), 5);
assert.equal(unscheduled.startDate.getDate(), 30);
assert.equal(taskScheduleStateToValue(unscheduled).startDate, null);

// 单日时间段 09:30–10:45
const timed = createTaskScheduleState({
    now,
    startDate: new Date(2026, 5, 26, 9, 30),
    dueDate: new Date(2026, 5, 26, 10, 45),
    isAllDay: false,
    repeatFlag: "RRULE:FREQ=WEEKLY"
});
assert.equal(timed.mode, "range");
let timedValue = taskScheduleStateToValue(timed);
assert.equal(timed.startMinutes, 9 * 60 + 30);
assert.equal(timed.endMinutes, 10 * 60 + 45);
assert.equal(timedValue.startDate?.getHours(), 9);
assert.equal(timedValue.dueDate?.getMinutes(), 45);
assert.equal(timedValue.repeatFlag, "RRULE:FREQ=WEEKLY");

// 结束选 24:00（次日 0 点）
setTaskScheduleStartMinutes(timed, 23 * 60 + 45);
assert.equal(timed.endMinutes, 1440);
setTaskScheduleEndMinutes(timed, 10 * 60);
assert.equal(timed.endMinutes, 1440);
timedValue = taskScheduleStateToValue(timed);
assert.equal(timedValue.dueDate?.getDate(), 27);
assert.equal(timedValue.dueDate?.getHours(), 0);

// 官方跨天时间段（周一 09:00 → 周三 17:00）原样回填，不再被截成 24:00
const crossDay = createTaskScheduleState({
    now,
    startDate: new Date(2026, 5, 22, 9, 0),
    dueDate: new Date(2026, 5, 24, 17, 0),
    isAllDay: false
});
assert.equal(crossDay.mode, "range");
assert.equal(crossDay.startDate.getDate(), 22);
assert.equal(crossDay.endDate.getDate(), 24);
assert.equal(crossDay.startMinutes, 9 * 60);
assert.equal(crossDay.endMinutes, 17 * 60);
const crossDayValue = taskScheduleStateToValue(crossDay);
assert.equal(crossDayValue.startDate?.getDate(), 22);
assert.equal(crossDayValue.startDate?.getHours(), 9);
assert.equal(crossDayValue.dueDate?.getDate(), 24);
assert.equal(crossDayValue.dueDate?.getHours(), 17);

// 多天「全天」时间段
const allDayRange = createTaskScheduleState({
    now,
    startDate: new Date(2026, 5, 22),
    dueDate: new Date(2026, 5, 24),
    isAllDay: true
});
assert.equal(allDayRange.mode, "range");
const allDayRangeValue = taskScheduleStateToValue(allDayRange);
assert.equal(allDayRangeValue.startDate?.getDate(), 22);
assert.equal(allDayRangeValue.dueDate?.getDate(), 24);
assert.equal(allDayRangeValue.isAllDay, true);

// 切换回单一日期：保留截止日
setTaskScheduleMode(crossDay, "date");
assert.equal(crossDay.mode, "date");
assert.equal(taskScheduleStateToValue(crossDay).startDate, null);
assert.equal(taskScheduleStateToValue(crossDay).dueDate?.getDate(), 24);

// 改日期时自动纠正先后关系
const range = createTaskScheduleState({
    now,
    startDate: new Date(2026, 5, 22, 9),
    dueDate: new Date(2026, 5, 24, 17),
    isAllDay: false
});
setTaskScheduleEndDate(range, new Date(2026, 5, 20));
assert.equal(range.startDate.getDate(), 20);
assert.equal(range.endDate.getDate(), 20);
setTaskScheduleStartDate(range, new Date(2026, 5, 26));
assert.equal(range.endDate.getDate(), 26);

// 单一日期点日历
const single = createTaskScheduleState({ now });
setTaskScheduleSingleDate(single, new Date(2026, 6, 1));
assert.equal(taskScheduleStateToValue(single).dueDate?.getDate(), 1);
assert.equal(taskScheduleStateToValue(single).startDate, null);

// 单一日期 + 具体时刻（日期模式的「时间」行）
const dated = createTaskScheduleState({ now });
setTaskScheduleAllDay(dated, false);
setTaskScheduleEndMinutes(dated, 19 * 60);
const datedValue = taskScheduleStateToValue(dated);
assert.equal(datedValue.startDate, null);
assert.equal(datedValue.dueDate?.getHours(), 19);
assert.equal(datedValue.isAllDay, false);
// 日期模式允许 00:00（时间段模式最小时刻是 00:15）
setTaskScheduleEndMinutes(dated, 0);
assert.equal(dated.endMinutes, 0);
assert.equal(taskScheduleStateToValue(dated).dueDate?.getHours(), 0);
setTaskScheduleAllDay(dated, true);
assert.equal(taskScheduleStateToValue(dated).isAllDay, true);

clearTaskSchedule(timed);
const cleared = taskScheduleStateToValue(timed);
assert.equal(cleared.startDate, null);
assert.equal(cleared.dueDate, null);
assert.equal(cleared.isAllDay, false);
assert.equal(cleared.repeatFlag, null);

// 时间选择列表按「日历视图起始时间」旋转：默认 0 点保持原顺序并含 24:00
const timeOptionsFromMidnight = getScheduleTimeOptions(0, true);
assert.equal(timeOptionsFromMidnight.length, 97);
assert.equal(timeOptionsFromMidnight[0], 0);
assert.deepEqual(timeOptionsFromMidnight.slice(-2), [1425, 1440]);
const timeOptionsStartOnly = getScheduleTimeOptions(0, false);
assert.equal(timeOptionsStartOnly.length, 96);
assert.equal(timeOptionsStartOnly[timeOptionsStartOnly.length - 1], 1425);

// 起始 05:00：先排 05:00～23:45，再回绕 00:00～04:45；结束端的 24:00 紧跟 23:45
const timeOptionsFromFive = getScheduleTimeOptions(5, true);
assert.equal(timeOptionsFromFive.length, 97);
assert.equal(timeOptionsFromFive[0], 5 * 60);
assert.equal(timeOptionsFromFive[1], 5 * 60 + 15);
const midnightBoundaryIndex = timeOptionsFromFive.indexOf(1425);
assert.equal(timeOptionsFromFive[midnightBoundaryIndex + 1], 1440);
assert.equal(timeOptionsFromFive[midnightBoundaryIndex + 2], 0);
assert.equal(timeOptionsFromFive[timeOptionsFromFive.length - 1], 4 * 60 + 45);

console.log("Task schedule tests passed");
