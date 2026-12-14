import { strict as assert } from "assert";
import { calendarDayDiff, formatRelativeDayLabel } from "../src/relativeDate";
import { translate } from "../src/i18n";

const now = new Date(2026, 11, 14, 15, 30); // 2026-12-14 周一
const zh = (date: Date | string | null | undefined, base: Date = now) => formatRelativeDayLabel(date, { language: "zh", now: base });
const en = (date: Date | string | null | undefined, base: Date = now) => formatRelativeDayLabel(date, { language: "en", now: base });

assert.equal(zh(new Date(2026, 11, 14, 23, 59)), "今天");
assert.equal(zh(new Date(2026, 11, 15, 1)), "明天");
assert.equal(zh(new Date(2026, 11, 16)), "后天");
assert.equal(zh(new Date(2026, 11, 13)), "昨天");
assert.equal(zh(new Date(2026, 11, 12)), "前天");
assert.equal(zh(new Date(2026, 11, 11)), "大前天");

// 本周内用周几，下周 / 上周带前缀
assert.equal(zh(new Date(2026, 11, 17)), "周四");
assert.equal(zh(new Date(2026, 11, 20)), "周日");
assert.equal(zh(new Date(2026, 11, 21)), "下周一");
assert.equal(zh(new Date(2026, 11, 27)), "下周日");
assert.equal(zh(new Date(2026, 11, 7)), "上周一");
assert.equal(zh(new Date(2026, 11, 10)), "上周四");
assert.equal(zh(new Date(2026, 11, 6)), "12/6");

// 周日视角：明天 / 后天跨到下周仍优先相对词；同周显示周几
const sunday = new Date(2026, 11, 20, 10);
assert.equal(zh(new Date(2026, 11, 21), sunday), "明天");
assert.equal(zh(new Date(2026, 11, 22), sunday), "后天");
assert.equal(zh(new Date(2026, 11, 14), sunday), "周一");
assert.equal(zh(new Date(2026, 11, 15), sunday), "周二");
assert.equal(zh(new Date(2026, 11, 13), sunday), "上周日");

// 更远回退到 M/D
assert.equal(zh(new Date(2026, 11, 31)), "12/31");
assert.equal(zh(new Date(2026, 10, 30)), "11/30");

assert.equal(en(new Date(2026, 11, 14)), "Today");
assert.equal(en(new Date(2026, 11, 15)), "Tomorrow");
assert.equal(en(new Date(2026, 11, 16)), "Day after tomorrow");
assert.equal(en(new Date(2026, 11, 13)), "Yesterday");
assert.equal(en(new Date(2026, 11, 12)), "Day before yesterday");
assert.equal(en(new Date(2026, 11, 11)), "3 days ago");
assert.equal(en(new Date(2026, 11, 17)), "Thu");
assert.equal(en(new Date(2026, 11, 21)), "Next Mon");
assert.equal(en(new Date(2026, 11, 7)), "Last Mon");
assert.equal(en(new Date(2026, 11, 31)), "12/31");

assert.equal(zh("2026-12-13T20:45:00"), "昨天");
assert.equal(zh(""), "");
assert.equal(zh(null), "");
assert.equal(zh("not-a-date"), "");

const custom = formatRelativeDayLabel(new Date(2026, 11, 14), {
    language: "zh",
    now,
    translate: (key) => `[${key}]`
});
assert.equal(custom, "[taskView.dueToday]");

assert.equal(calendarDayDiff(new Date(2026, 11, 15, 0, 5), new Date(2026, 11, 14, 23, 55)), 1);
assert.equal(calendarDayDiff(new Date(2026, 0, 1), new Date(2025, 11, 31)), 1);

// 不传 translate 时按 language 走默认字典
assert.equal(formatRelativeDayLabel(new Date(2026, 11, 13), { language: "en", now }), translate("en", "taskView.dueYesterday"));

console.log("relative date tests passed");
