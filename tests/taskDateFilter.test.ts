import { strict as assert } from "assert";

const {
    TASK_DATE_FILTER_TAB_VALUES,
    getTaskDateFilterDate,
    getTaskDateFilterDefaultDate,
    getTaskDateFilterTabOptions,
    taskMatchesDateFilter
} = require("../src/taskDateFilter");

// 固定“今天”，避免测试跨越零点。
const now = new Date(2026, 4, 20, 0, 0, 0);

function dateAt(dayOffset: number): Date {
    const date = new Date(now);
    date.setDate(date.getDate() + dayOffset);
    return date;
}

function taskAt(dayOffset: number | null): any {
    const date = dayOffset === null ? null : dateAt(dayOffset);
    return {
        id: "task",
        title: "task",
        status: 0,
        startDate: date ? date.toISOString() : undefined
    };
}

// 空筛选 = 全部通过（包括没有日期的任务）
assert.equal(taskMatchesDateFilter(taskAt(null), ""), true);
assert.equal(taskMatchesDateFilter(taskAt(3), null), true);
assert.equal(taskMatchesDateFilter(taskAt(3), undefined), true);

// 没有日期的任务在任何日期筛选下都不显示
["overdue", "today", "tomorrow", "next3days", "next7days"].forEach((filter) => {
    assert.equal(taskMatchesDateFilter(taskAt(null), filter), false, `no-date should not match ${filter}`);
});

// 今天：默认包含已过期
assert.equal(taskMatchesDateFilter(taskAt(0), "today", { now }), true);
assert.equal(taskMatchesDateFilter(taskAt(-1), "today", { now }), true);
assert.equal(taskMatchesDateFilter(taskAt(1), "today", { now }), false);
// 今天：关闭“包含已过期”后只留当天
assert.equal(taskMatchesDateFilter(taskAt(-1), "today", { now, includeOverdueInToday: false }), false);
assert.equal(taskMatchesDateFilter(taskAt(0), "today", { now, includeOverdueInToday: false }), true);

// 明天
assert.equal(taskMatchesDateFilter(taskAt(1), "tomorrow", { now }), true);
assert.equal(taskMatchesDateFilter(taskAt(0), "tomorrow", { now }), false);
assert.equal(taskMatchesDateFilter(taskAt(2), "tomorrow", { now }), false);

// 三天内 = 今天 ~ +2
assert.equal(taskMatchesDateFilter(taskAt(0), "next3days", { now }), true);
assert.equal(taskMatchesDateFilter(taskAt(2), "next3days", { now }), true);
assert.equal(taskMatchesDateFilter(taskAt(3), "next3days", { now }), false);
assert.equal(taskMatchesDateFilter(taskAt(-1), "next3days", { now }), false);

// 一周内 = 今天 ~ +6
assert.equal(taskMatchesDateFilter(taskAt(0), "next7days", { now }), true);
assert.equal(taskMatchesDateFilter(taskAt(6), "next7days", { now }), true);
assert.equal(taskMatchesDateFilter(taskAt(7), "next7days", { now }), false);
assert.equal(taskMatchesDateFilter(taskAt(-1), "next7days", { now }), false);

// 已过期 = 今天之前
assert.equal(taskMatchesDateFilter(taskAt(-1), "overdue", { now }), true);
assert.equal(taskMatchesDateFilter(taskAt(0), "overdue", { now }), false);

// 取值以截止日期为准，没有截止日期时退回开始日期，并归一到当天 0 点
assert.equal(getTaskDateFilterDate(taskAt(0))?.getHours(), 0);
assert.equal(getTaskDateFilterDate({ startDate: undefined, dueDate: dateAt(2).toISOString() } as any)?.getDate(), dateAt(2).getDate());
assert.equal(getTaskDateFilterDate({ startDate: dateAt(-3).toISOString(), dueDate: dateAt(2).toISOString() } as any)?.getDate(), dateAt(2).getDate());
assert.equal(getTaskDateFilterDate({ startDate: undefined, dueDate: undefined } as any), null);
assert.equal(getTaskDateFilterDate({ dueDate: "not a date" } as any), null);

// 单一日期（只有 dueDate）也能参与筛选
assert.equal(taskMatchesDateFilter({ dueDate: dateAt(0).toISOString() } as any, "today", { now }), true);

// 跨天时间段按截止日判定：还在进行中时不算过期
const rangeTask = { startDate: dateAt(-2).toISOString(), dueDate: dateAt(1).toISOString() };
assert.equal(taskMatchesDateFilter(rangeTask, "overdue", { now }), false);
assert.equal(taskMatchesDateFilter(rangeTask, "tomorrow", { now }), true);

// 按日期筛选创建任务的默认日期：不限（空 / null / undefined）不带日期；明天筛选取明天，其余取今天 0 点
assert.equal(getTaskDateFilterDefaultDate("tomorrow", { now }).getTime(), dateAt(1).getTime());
assert.equal(getTaskDateFilterDefaultDate("today", { now }).getTime(), dateAt(0).getTime());
assert.equal(getTaskDateFilterDefaultDate("", { now }), null);
assert.equal(getTaskDateFilterDefaultDate(null, { now }), null);
assert.equal(getTaskDateFilterDefaultDate(undefined, { now }), null);
assert.equal(getTaskDateFilterDefaultDate("next7days", { now }).getTime(), dateAt(0).getTime());
const afternoonNow = new Date(2026, 4, 20, 15, 30, 0);
const tomorrowDefault = getTaskDateFilterDefaultDate("tomorrow", { now: afternoonNow });
assert.equal(tomorrowDefault.getTime(), dateAt(1).getTime());
assert.equal(tomorrowDefault.getHours(), 0);

// 标签顺序与任务列表一致，且文案走 t()
assert.deepEqual(TASK_DATE_FILTER_TAB_VALUES, ["", "today", "tomorrow", "next3days", "next7days"]);
const options = getTaskDateFilterTabOptions((key) => `label:${key}`);
assert.deepEqual(options.map((option: any) => option.value), TASK_DATE_FILTER_TAB_VALUES);
assert.equal(options[0].label, "label:taskView.quickDateFilter.all");
assert.equal(options[1].label, "label:taskView.quickDateFilter.today");

console.log("task date filter tests passed");
