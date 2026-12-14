import { strict as assert } from "assert";

const { buildTaskDateGroups } = require("../src/taskDateGroups");

// 固定“今天”，避免测试跨越零点。
const now = new Date(2026, 4, 20, 15, 30, 0);

function dateAt(dayOffset: number, hours = 9): Date {
    const date = new Date(2026, 4, 20, hours, 0, 0);
    date.setDate(date.getDate() + dayOffset);
    return date;
}

function taskAt(dayOffset: number | null, id: string): any {
    const date = dayOffset === null ? null : dateAt(dayOffset);
    return { id, title: id, status: 0, startDate: date ? date.toISOString() : undefined };
}

const dateOf = (task: any): Date | null => {
    if (!task.startDate) return null;
    const date = new Date(task.startDate);
    date.setHours(0, 0, 0, 0);
    return date;
};

// 空输入
assert.deepEqual(buildTaskDateGroups([], dateOf, { now }), []);

// 乱序输入：已过期最前、按日期升序、无日期最后；同一天合并
const groups = buildTaskDateGroups(
    [
        taskAt(3, "plus3-a"),
        taskAt(0, "today-a"),
        taskAt(-2, "overdue-a"),
        taskAt(null, "nodate-a"),
        taskAt(1, "tomorrow-a"),
        taskAt(0, "today-b"),
        taskAt(3, "plus3-b")
    ],
    dateOf,
    { now }
);

assert.deepEqual(groups.map((group: any) => group.key), [
    "overdue",
    "date:2026-05-20",
    "date:2026-05-21",
    "date:2026-05-23",
    "nodate"
]);
assert.deepEqual(groups.map((group: any) => group.kind), [
    "overdue",
    "today",
    "tomorrow",
    "date",
    "nodate"
]);
assert.deepEqual(groups[1].tasks.map((task: any) => task.id), ["today-a", "today-b"]);
assert.deepEqual(groups[3].tasks.map((task: any) => task.id), ["plus3-a", "plus3-b"]);
// 无日期组的 date 为 null
assert.equal(groups[4].date, null);

// “今天”按本地日历日判断（当天任意时刻都算今天，且不受 now 的时刻影响）
const sameDayLate = taskAt(0, "today-late");
sameDayLate.startDate = dateAt(0, 23).toISOString();
const sameDayGroups = buildTaskDateGroups([sameDayLate], dateOf, { now });
assert.equal(sameDayGroups.length, 1);
assert.equal(sameDayGroups[0].kind, "today");
assert.equal(sameDayGroups[0].key, "date:2026-05-20");

// 只有已过期
const overdueOnly = buildTaskDateGroups([taskAt(-1, "overdue")], dateOf, { now });
assert.equal(overdueOnly[0].kind, "overdue");
assert.equal(overdueOnly[0].key, "overdue");

console.log("task date groups tests passed");
