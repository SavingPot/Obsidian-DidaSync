import assert from "node:assert/strict";
import {
    applyTaskScheduleToPayload,
    areSameTaskDateTime,
    hasTaskTimeRange,
    mergeOwnTaskScheduleResponse,
    mergeRemoteTaskSchedule,
    shouldPreserveCollapsedRemoteRange
} from "../src/taskScheduleSync";

const localRange = {
    startDate: "2026-08-29T09:00:00+0800",
    dueDate: "2026-08-29T10:30:00+0800",
    isAllDay: false,
    timeZone: "Asia/Shanghai",
    etag: "etag-1"
};

const payload = applyTaskScheduleToPayload({}, localRange, "UTC");
assert.equal(payload.startDate, "2026-08-29T09:00:00+0800", "payload keeps the documented format");
assert.equal(payload.startDate, localRange.startDate);
assert.equal(payload.dueDate, localRange.dueDate);
assert.equal(payload.timeZone, "Asia/Shanghai");
assert.equal(hasTaskTimeRange(localRange), true);
assert.equal(areSameTaskDateTime("2026-08-29T01:00:00Z", localRange.startDate), true);

// 滴答文档的格式没有毫秒；带 `.000` 的 startDate 会被服务端丢掉，时间段只剩截止日。
const msPayload = applyTaskScheduleToPayload({}, {
    startDate: "2026-08-29T09:00:00.000+0800",
    dueDate: "2026-08-31T10:30:00.000+0800",
    isAllDay: false,
    timeZone: "Asia/Shanghai"
}, "UTC");
assert.equal(msPayload.startDate, "2026-08-29T09:00:00+0800");
assert.equal(msPayload.dueDate, "2026-08-31T10:30:00+0800");

const utcMsPayload = applyTaskScheduleToPayload({}, {
    startDate: "2026-08-29T01:00:00.000Z",
    dueDate: "2026-08-31T02:30:00.000Z",
    isAllDay: false,
    timeZone: "UTC"
}, "UTC");
assert.equal(utcMsPayload.startDate, "2026-08-29T01:00:00+0000");
assert.equal(utcMsPayload.dueDate, "2026-08-31T02:30:00+0000");

const datePayload = applyTaskScheduleToPayload({}, {
    startDate: new Date(2026, 7, 29, 9, 0, 0, 0),
    dueDate: new Date(2026, 7, 29, 10, 30, 0, 0),
    isAllDay: false,
    timeZone: "Asia/Shanghai"
} as any, "UTC");
assert.ok(!/\.\d/.test(String(datePayload.startDate)), "Date payload has no milliseconds");
assert.match(String(datePayload.dueDate), /[+-]\d{4}$/, "Date payload keeps the numeric offset");

// 全天范围：本地含结束日，发给滴答的 dueDate 是结束日 + 1 天。
const allDayPayload = applyTaskScheduleToPayload({}, {
    startDate: "2026-08-20T00:00:00+0800",
    dueDate: "2026-08-22T00:00:00+0800",
    isAllDay: true,
    timeZone: "Asia/Shanghai"
}, "UTC");
assert.equal(
    new Date(String(allDayPayload.dueDate)).getTime() - new Date("2026-08-22T00:00:00+0800").getTime(),
    24 * 60 * 60 * 1000,
    "all-day range due is sent as the day after the inclusive end"
);

// 全天单日（start == due）不偏移。
const allDaySinglePayload = applyTaskScheduleToPayload({}, {
    startDate: "2026-08-20T00:00:00+0800",
    dueDate: "2026-08-20T00:00:00+0800",
    isAllDay: true,
    timeZone: "Asia/Shanghai"
}, "UTC");
assert.equal(new Date(String(allDaySinglePayload.dueDate)).getTime(), new Date("2026-08-20T00:00:00+0800").getTime());

// 从滴答读回：dueDate 不含结束日，合并后要折回本地含结束日。
const allDayRemoteRange = {
    startDate: "2026-08-20T00:00:00+0800",
    dueDate: "2026-08-23T00:00:00+0800",
    isAllDay: true,
    etag: "etag-1"
};
const allDayLocalRange = {
    startDate: "2026-08-20T00:00:00+0800",
    dueDate: "2026-08-22T00:00:00+0800",
    isAllDay: true,
    etag: "etag-1"
};
assert.equal(
    new Date(String(mergeRemoteTaskSchedule(allDayLocalRange, allDayRemoteRange).dueDate)).getTime(),
    new Date("2026-08-22T00:00:00+0800").getTime(),
    "remote all-day due is folded back to the inclusive end"
);

const collapsedRemote = {
    startDate: "2026-08-29T10:30:00+0800",
    dueDate: "2026-08-29T10:30:00+0800",
    etag: "etag-1"
};
assert.equal(shouldPreserveCollapsedRemoteRange(localRange, collapsedRemote), true);
assert.deepEqual(mergeRemoteTaskSchedule(localRange, collapsedRemote), {
    startDate: localRange.startDate,
    dueDate: localRange.dueDate
});

const changedRemote = {
    startDate: "2026-08-29T11:00:00+0800",
    dueDate: "2026-08-29T12:00:00+0800",
    etag: "etag-2"
};
assert.deepEqual(mergeRemoteTaskSchedule(localRange, changedRemote), {
    startDate: changedRemote.startDate,
    dueDate: changedRemote.dueDate
});

// 我们自己刚写出的时间段，服务端响应把它折叠成单日期（etag 是这次写入的新值）
// 时不能被当成远端修改抹掉——这正是「写完切换视图 / 刷新后时间段消失」的原因。
const ownCollapsedEcho = {
    startDate: "2026-08-29T10:30:00+0800",
    dueDate: "2026-08-29T10:30:00+0800",
    etag: "etag-2"
};
assert.deepEqual(mergeOwnTaskScheduleResponse(localRange, ownCollapsedEcho), {
    startDate: localRange.startDate,
    dueDate: localRange.dueDate
});

// 但服务端如果返回了另一个确实不同的结束时间，仍然以远端为准。
const ownChangedEcho = {
    startDate: "2026-08-30T09:00:00+0800",
    dueDate: "2026-08-30T11:00:00+0800",
    etag: "etag-2"
};
assert.deepEqual(mergeOwnTaskScheduleResponse(localRange, ownChangedEcho), {
    startDate: ownChangedEcho.startDate,
    dueDate: ownChangedEcho.dueDate
});

console.log("task schedule sync tests passed");
