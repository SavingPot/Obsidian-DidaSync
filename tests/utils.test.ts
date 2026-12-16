import { strict as assert } from "assert";
import Module from "node:module";

const originalLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === "obsidian") {
        return { setIcon: () => { } };
    }
    return originalLoad.call(this, request, parent, isMain);
};

const {
    normalizePomodoroPresetMinutes,
    normalizePomodoroCompletionHistory,
    getTimerRemainingSeconds,
    compareVersions,
    compareProjectGroups,
    translateRepeatFlag,
    isStatutoryRepeatFlag,
    safeDecode,
    formatCompletedTime,
    normalizeRemoteCompletedTime,
    normalizeRemoteSortOrder,
    ensureTaskCompletedTime,
    elevateMenuAboveLayers
} = require("../src/utils");
const { layerManager, LAYER_Z } = require("../src/layerManager");

assert.deepEqual(normalizePomodoroPresetMinutes([25, "40", 25, 0, 120] as any, 1, 90, [15, 25]), [25, 40]);
assert.deepEqual(normalizePomodoroPresetMinutes([], 1, 90, [15, 25]), [15, 25]);

assert.deepEqual(normalizePomodoroCompletionHistory({
    "2026-06-24": { sessions: "2" as any, minutes: "50" as any },
    "bad-key": { sessions: 9, minutes: 9 },
    "2026-06-25": { sessions: -1, minutes: NaN }
}), {
    "2026-06-24": { sessions: 2, minutes: 50 },
    "2026-06-25": { sessions: 0, minutes: 0 }
});

assert.equal(getTimerRemainingSeconds(61_000, 1_000), 60);
assert.equal(getTimerRemainingSeconds(1_001, 1_000), 1);
assert.equal(getTimerRemainingSeconds(999, 1_000), 0);

assert.equal(compareVersions("1.5.4", "1.5.3"), 1);
assert.equal(compareVersions("1.5", "1.5.0"), 0);
assert.equal(compareVersions("1.4.9", "1.5.0"), -1);
assert.deepEqual(translateRepeatFlag("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE"), { label: "Every 2 weeks on Mon, Wed", icon: "repeat" });
assert.deepEqual(translateRepeatFlag("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE", "zh"), { label: "每 2 周的 周一、周三", icon: "repeat" });
assert.deepEqual(translateRepeatFlag("RRULE:FREQ=DAILY", "en"), { label: "Daily", icon: "repeat" });
assert.deepEqual(translateRepeatFlag("RRULE:FREQ=DAILY", "zh"), { label: "每天", icon: "repeat" });
assert.deepEqual(translateRepeatFlag("RRULE:FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=15", "en"), { label: "Monthly on day 15", icon: "repeat" });
assert.deepEqual(translateRepeatFlag("RRULE:FREQ=YEARLY;INTERVAL=1;BYMONTH=3;BYMONTHDAY=5", "zh"), { label: "每年 3 月 5 日", icon: "repeat" });
assert.deepEqual(translateRepeatFlag("RRULE:FREQ=DAILY;INTERVAL=1;TT_SKIP=HOLIDAY,WEEKEND", "zh"), { label: "法定工作日", icon: "repeat" });
assert.deepEqual(translateRepeatFlag("RRULE:FREQ=DAILY;INTERVAL=1;TT_SKIP=WEEKEND,HOLIDAY", "en"), { label: "Statutory workdays", icon: "repeat" });
assert.deepEqual(translateRepeatFlag("RRULE:FREQ=DAILY;INTERVAL=1;TT_SKIP=OFFICIAL_WORKDAY", "zh"), { label: "法定节假日", icon: "repeat" });
assert.deepEqual(translateRepeatFlag("ERULE:NAME=FORGETTINGCURVE;CYCLE=0", "zh"), { label: "艾宾浩斯记忆法", icon: "repeat" });
assert.deepEqual(translateRepeatFlag("ERULE:NAME=FORGETTINGCURVE;CYCLE=3", "en"), { label: "Ebbinghaus", icon: "repeat" });
assert.deepEqual(translateRepeatFlag("ERULE:NAME=CUSTOM;BYDATE=20260325,20260330", "en"), { label: "Repeat", icon: "repeat" });
assert.equal(isStatutoryRepeatFlag("RRULE:FREQ=DAILY;INTERVAL=1;TT_SKIP=HOLIDAY,WEEKEND"), true);
assert.equal(isStatutoryRepeatFlag("RRULE:FREQ=DAILY;INTERVAL=1;TT_SKIP=OFFICIAL_WORKDAY"), true);
assert.equal(isStatutoryRepeatFlag("RRULE:FREQ=DAILY;INTERVAL=1"), false);
assert.equal(isStatutoryRepeatFlag("ERULE:NAME=FORGETTINGCURVE;CYCLE=0"), false);
assert.equal(normalizeRemoteSortOrder(-8647467291534950338), -8647467291534950338);
assert.equal(normalizeRemoteSortOrder("123"), 123);
assert.equal(normalizeRemoteSortOrder("  -5 "), -5);
assert.equal(normalizeRemoteSortOrder(""), undefined);
assert.equal(normalizeRemoteSortOrder(null), undefined);
assert.equal(normalizeRemoteSortOrder(NaN), undefined);
assert.equal(normalizeRemoteSortOrder("abc"), undefined);
assert.equal(isStatutoryRepeatFlag(""), false);
assert.equal(isStatutoryRepeatFlag(null), false);
assert.equal(
    compareProjectGroups(
        { name: "空项目", taskCount: 0 },
        { name: "项目甲", taskCount: 3 },
        ["空项目", "项目甲"]
    ),
    1
);
assert.equal(
    compareProjectGroups(
        { name: "项目乙", taskCount: 2 },
        { name: "项目甲", taskCount: 1 },
        ["项目乙", "项目甲"]
    ),
    -1
);
assert.equal(safeDecode("hello%20world"), "hello world");
assert.equal(formatCompletedTime(new Date("2026-06-26T04:05:06.000Z")).includes("T"), true);
assert.equal(normalizeRemoteCompletedTime("2026-06-26T12:00:00+0800"), "2026-06-26T12:00:00+0800");
assert.equal(normalizeRemoteCompletedTime("not-a-date"), null);
const completedTask = { status: 2, completedTime: null as string | null };
assert.equal(ensureTaskCompletedTime(completedTask, new Date("2026-06-26T04:05:06.000Z")), completedTask.completedTime);
assert.equal(typeof completedTask.completedTime, "string");

// 原生菜单在 DidaFocus 自定义浮层打开时被抬到最高层之上（移动端底部选择框不再被详情盖住）
const fakeBg: any = { classList: { contains: (name: string) => name === "suggestion-bg" }, style: { zIndex: "" } };
const fakeMenuEl: any = { style: { zIndex: "" }, previousElementSibling: fakeBg };
elevateMenuAboveLayers({ dom: fakeMenuEl } as any);
assert.equal(fakeMenuEl.style.zIndex, "");
const layerHandle = layerManager.open({
    kind: "details",
    zIndex: LAYER_Z.details,
    elements: () => [],
    onDismiss: () => { }
});
elevateMenuAboveLayers({ dom: fakeMenuEl } as any);
assert.equal(fakeMenuEl.style.zIndex, String(LAYER_Z.details + 1));
assert.equal(fakeBg.style.zIndex, String(LAYER_Z.details));
layerHandle.dispose();

console.log("utils tests passed");
