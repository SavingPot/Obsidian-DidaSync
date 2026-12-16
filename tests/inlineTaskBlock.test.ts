import assert from "node:assert/strict";
import {
    buildInlineTaskBlockSnippet,
    formatInlineTaskRangeLabel,
    formatInlineTaskRangeTitle,
    INLINE_TASK_BLOCK_LANGUAGE,
    parseInlineTaskBlockConfig,
    parseInlineTaskBlockRange,
    resolveInlineTaskBlockTitle,
    selectInlineTaskBlockTasks,
    taskMatchesInlineTaskProjects,
    taskMatchesInlineTaskRange
} from "../src/inlineTaskBlock";
import type { DidaTask } from "../src/types";
import { applyTaskScheduleValueToTask } from "../src/taskHostActions";
import type { TaskScheduleValue } from "../src/taskSchedule";

const now = new Date(2026, 0, 15, 9, 0, 0);

function task(overrides: Partial<DidaTask> & { id: string }): DidaTask {
    return {
        title: overrides.id,
        content: "",
        status: 0,
        projectId: "inbox",
        projectName: "Inbox",
        ...overrides
    } as DidaTask;
}

function dateOnly(year: number, month: number, day: number): string {
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// ── 配置解析 ────────────────────────────────────────────────────────────────
const empty = parseInlineTaskBlockConfig("");
assert.equal(empty.error, undefined);
assert.deepEqual(empty.config.range, { kind: "filter", filter: "today" }, "空块默认今天");
assert.deepEqual(empty.config.projects, []);
assert.equal(empty.config.title, "");

const full = parseInlineTaskBlockConfig(JSON.stringify({
    range: "tomorrow",
    projects: ["工作", " id:p2 "],
    title: " 明天的活 "
}));
assert.equal(full.error, undefined);
assert.deepEqual(full.config.range, { kind: "filter", filter: "tomorrow" });
assert.deepEqual(full.config.projects, ["工作", "id:p2"]);
assert.equal(full.config.title, "明天的活");

assert.deepEqual(parseInlineTaskBlockRange("all"), { kind: "filter", filter: "" });
assert.deepEqual(parseInlineTaskBlockRange("ANY"), { kind: "filter", filter: "" });
assert.deepEqual(parseInlineTaskBlockRange(""), { kind: "filter", filter: "" }, "显式空字符串 = 不限");
assert.deepEqual(parseInlineTaskBlockRange("Next7Days"), { kind: "filter", filter: "next7days" });
assert.deepEqual(parseInlineTaskBlockRange("2026-01-31"), {
    kind: "span",
    startDate: "2026-01-31",
    endDate: "2026-01-31"
});
assert.deepEqual(parseInlineTaskBlockRange("2026-02-10 ~ 2026-02-01"), {
    kind: "span",
    startDate: "2026-02-01",
    endDate: "2026-02-10"
}, "倒序区间自动交换");
assert.equal(parseInlineTaskBlockRange("2026-02-30"), null, "非法日期");
assert.equal(parseInlineTaskBlockRange("fortnight"), null);


const fullView = parseInlineTaskBlockConfig(JSON.stringify({ view: "calendar", hideTitle: true }));
assert.equal(fullView.error, undefined);
assert.equal(fullView.config.view, "timeblock");
assert.equal(fullView.config.hideTitle, true);
assert.equal(parseInlineTaskBlockConfig(JSON.stringify({ view: "list" })).config.view, "task");
assert.equal(parseInlineTaskBlockConfig(JSON.stringify({ view: "note" })).config.view, "note");
assert.equal(parseInlineTaskBlockConfig(JSON.stringify({ view: "month" })).error, "invalidView");
assert.equal(parseInlineTaskBlockConfig(JSON.stringify({ range: "today", hideTitle: true })).config.hideTitle, true);

assert.equal(parseInlineTaskBlockConfig("{oops").error, "invalidJson");
assert.equal(parseInlineTaskBlockConfig("[]").error, "invalidJson");
assert.equal(parseInlineTaskBlockConfig(JSON.stringify({ range: "next2weeks" })).error, "invalidRange");
assert.deepEqual(
    parseInlineTaskBlockRange("2026-01-31"),
    parseInlineTaskBlockConfig(JSON.stringify({ range: "2026-01-31" })).config.range
);

const fakeT = (key: string) => `#${key}`;
assert.equal(formatInlineTaskRangeLabel({ kind: "filter", filter: "today" }, fakeT as any), "#taskView.quickDateFilter.today");
assert.equal(formatInlineTaskRangeLabel({ kind: "filter", filter: "overdue" }, fakeT as any), "#taskView.dateGroup.overdue");
assert.equal(
    formatInlineTaskRangeLabel({ kind: "span", startDate: "2026-01-01", endDate: "2026-01-03" }, fakeT as any),
    "2026-01-01 ~ 2026-01-03"
);

// 标题随 range 自动变化；自定义 title 可用 {range} 占位
assert.equal(formatInlineTaskRangeTitle({ kind: "filter", filter: "today" }, fakeT as any), "#inlineBlock.title.today");
assert.equal(formatInlineTaskRangeTitle({ kind: "filter", filter: "tomorrow" }, fakeT as any), "#inlineBlock.title.tomorrow");
assert.equal(formatInlineTaskRangeTitle({ kind: "filter", filter: "" }, fakeT as any), "#inlineBlock.title.all");
assert.equal(
    formatInlineTaskRangeTitle({ kind: "span", startDate: "2026-01-01", endDate: "2026-01-01" }, fakeT as any),
    "2026-01-01"
);
assert.equal(
    resolveInlineTaskBlockTitle({ range: { kind: "filter", filter: "tomorrow" }, projects: [], title: "" }, fakeT as any),
    "#inlineBlock.title.tomorrow"
);
assert.equal(
    resolveInlineTaskBlockTitle({ range: { kind: "filter", filter: "tomorrow" }, projects: [], title: "{range}要做" }, fakeT as any),
    "#taskView.quickDateFilter.tomorrow要做"
);
assert.equal(
    resolveInlineTaskBlockTitle({ range: { kind: "filter", filter: "today" }, projects: [], title: "工作清单" }, fakeT as any),
    "工作清单"
);

// ── 插入片段 ────────────────────────────────────────────────────────────────
const snippet = buildInlineTaskBlockSnippet();
const snippetLines = snippet.split("\n");
assert.equal(snippetLines[0], "```" + INLINE_TASK_BLOCK_LANGUAGE);
assert.deepEqual(JSON.parse(snippetLines[1]), { range: "today" });
assert.equal(snippetLines[2], "```");
assert.deepEqual(JSON.parse(buildInlineTaskBlockSnippet({ range: "all" }).split("\n")[1]), { range: "all" });

// ── 范围与清单匹配 ──────────────────────────────────────────────────────────
const todayTask = task({ id: "today", dueDate: new Date(2026, 0, 15, 10, 0, 0).toISOString() });
const overdueTask = task({ id: "overdue", dueDate: new Date(2026, 0, 10, 10, 0, 0).toISOString() });
const tomorrowTask = task({ id: "tomorrow", dueDate: new Date(2026, 0, 16, 10, 0, 0).toISOString() });
const noDateTask = task({ id: "nodate" });

assert.equal(taskMatchesInlineTaskRange(todayTask, { kind: "filter", filter: "today" }, { now }), true);
assert.equal(taskMatchesInlineTaskRange(overdueTask, { kind: "filter", filter: "today" }, { now }), true, "今天默认含过期");
assert.equal(taskMatchesInlineTaskRange(overdueTask, { kind: "filter", filter: "today" }, { now, includeOverdueInToday: false }), false);
assert.equal(taskMatchesInlineTaskRange(tomorrowTask, { kind: "filter", filter: "today" }, { now }), false);
assert.equal(taskMatchesInlineTaskRange(noDateTask, { kind: "filter", filter: "today" }, { now }), false);
assert.equal(taskMatchesInlineTaskRange(noDateTask, { kind: "filter", filter: "" }, { now }), true, "不限范围保留无日期任务");
assert.equal(
    taskMatchesInlineTaskRange(todayTask, { kind: "span", startDate: "2026-01-15", endDate: "2026-01-15" }, { now }),
    true
);
assert.equal(
    taskMatchesInlineTaskRange(tomorrowTask, { kind: "span", startDate: "2026-01-15", endDate: "2026-01-15" }, { now }),
    false
);

const work = task({ id: "w", projectId: "p1", projectName: "Work" });
assert.equal(taskMatchesInlineTaskProjects(work, []), true);
assert.equal(taskMatchesInlineTaskProjects(work, ["work"]), true, "清单名忽略大小写");
assert.equal(taskMatchesInlineTaskProjects(work, ["p1"]), true, "裸写清单 id 也算命中");
assert.equal(taskMatchesInlineTaskProjects(work, ["id:p1"]), true);
assert.equal(taskMatchesInlineTaskProjects(work, ["name:WORK"]), true);
assert.equal(taskMatchesInlineTaskProjects(work, ["Life"]), false);
assert.equal(taskMatchesInlineTaskProjects(work, ["id:p2"]), false);

// ── 选中与层级 ──────────────────────────────────────────────────────────────
const parent = task({
    id: "parent",
    title: "Parent",
    dueDate: new Date(2026, 0, 15, 8, 0, 0).toISOString(),
    sortOrder: 1
});
const child = task({ id: "child", title: "Child", parentId: "parent", projectId: "inbox", projectName: "Inbox" });
const grandChild = task({ id: "grand", title: "Grand", parentId: "child" });
const otherProject = task({
    id: "other",
    projectName: "Life",
    dueDate: new Date(2026, 0, 15, 8, 0, 0).toISOString()
});
const completedTask = task({
    id: "done",
    status: 2,
    dueDate: new Date(2026, 0, 15, 8, 0, 0).toISOString()
});
const abandonedTask = task({
    id: "abandoned",
    status: -1,
    dueDate: new Date(2026, 0, 15, 8, 0, 0).toISOString()
});

const tasks = [parent, child, grandChild, otherProject, completedTask, abandonedTask];
const todayConfig = { range: { kind: "filter", filter: "today" } as const, projects: [], title: "" };
const selected = selectInlineTaskBlockTasks(tasks, todayConfig, { now });
assert.deepEqual(
    selected.map((entry) => [entry.task.id, entry.depth]),
    [["parent", 0], ["child", 1], ["grand", 2], ["other", 0]],
    "命中的父任务带出全部子任务，完成/放弃的不显示"
);

const scoped = selectInlineTaskBlockTasks(tasks, { ...todayConfig, projects: ["life"] }, { now });
assert.deepEqual(scoped.map((entry) => entry.task.id), ["other"]);

// 只有子任务命中时，它是可见列表的顶层
const childOnlyDate = task({ id: "p2", title: "P2" });
const childWithDate = task({
    id: "c2",
    parentId: "p2",
    dueDate: new Date(2026, 0, 15, 12, 0, 0).toISOString()
});
const childOnly = selectInlineTaskBlockTasks([childOnlyDate, childWithDate], todayConfig, { now });
assert.deepEqual(childOnly.map((entry) => [entry.task.id, entry.depth]), [["c2", 0]]);

// ── 宿主共用的日期落库（TaskView / 象限 / 时间线 / 内嵌块同一套规则） ────────
const fakeHost = {
    formatDidaDateTime: (date: Date) => {
        const pad = (value: number) => String(value).padStart(2, "0");
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}+0800`;
    }
};

const pointTimeTask = task({ id: "point" });
const oldDate = applyTaskScheduleValueToTask(fakeHost, pointTimeTask, {
    startDate: null,
    dueDate: new Date(2026, 5, 24, 15, 15, 42),
    isAllDay: false,
    repeatFlag: null
});
assert.equal(oldDate, null);
assert.equal(pointTimeTask.startDate, null, "单一日期只写截止日期");
assert.equal(pointTimeTask.dueDate, "2026-06-24T15:15:00+0800", "单点时间保留时刻并清零秒");
assert.equal(pointTimeTask.isAllDay, false);
assert.equal(pointTimeTask.repeatFlag, undefined);

const rangeTask = task({ id: "range", dueDate: "2026-06-20T09:00:00+0800" });
const previous = applyTaskScheduleValueToTask(fakeHost, rangeTask, {
    startDate: new Date(2026, 5, 24, 9, 0, 0),
    dueDate: new Date(2026, 5, 24, 9, 0, 0),
    isAllDay: false,
    repeatFlag: "RRULE:FREQ=DAILY"
});
assert.equal(previous, "2026-06-20T09:00:00+0800");
assert.equal(rangeTask.startDate, "2026-06-24T09:00:00+0800");
assert.equal(rangeTask.dueDate, "2026-06-24T09:15:00+0800", "同一时刻的区间向后补 15 分钟");
assert.equal(rangeTask.repeatFlag, "RRULE:FREQ=DAILY");

const allDayTask = task({ id: "allday" });
applyTaskScheduleValueToTask(fakeHost, allDayTask, {
    startDate: null,
    dueDate: new Date(2026, 5, 30, 18, 45, 12),
    isAllDay: true,
    repeatFlag: null
});
assert.equal(allDayTask.dueDate, "2026-06-30T00:00:00+0800", "全天任务清零时分秒");

const clearedTask = task({ id: "clear", startDate: "2026-06-24T09:00:00+0800", dueDate: "2026-06-24T10:00:00+0800" });
applyTaskScheduleValueToTask(fakeHost, clearedTask, { startDate: null, dueDate: null, isAllDay: false, repeatFlag: null } as TaskScheduleValue);
assert.equal(clearedTask.startDate, null);
assert.equal(clearedTask.dueDate, null);
assert.equal(clearedTask.isAllDay, false);

console.log("inline task block tests passed");
