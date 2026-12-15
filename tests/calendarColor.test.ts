import { strict as assert } from "assert";

const {
    CALENDAR_DEFAULT_BACKGROUND,
    CALENDAR_ON_DARK_TEXT,
    CALENDAR_ON_LIGHT_TEXT,
    DEFAULT_CALENDAR_COLOR_MODE,
    getCalendarPriorityLevel,
    getCalendarPriorityPaint,
    getCalendarProjectPaint,
    getCalendarTagPaint,
    getCalendarTaskColor,
    getCalendarTaskPaint,
    getCalendarTextColor,
    getPastelBackgroundColor,
    normalizeCalendarColorMode
} = require("../src/calendarColor");

// 显示方式支持按重要度 / 按清单 / 按标签，非法值回落默认（按重要度）
assert.equal(DEFAULT_CALENDAR_COLOR_MODE, "priority");
assert.equal(normalizeCalendarColorMode("priority"), "priority");
assert.equal(normalizeCalendarColorMode("tag"), "tag");
assert.equal(normalizeCalendarColorMode("project"), "project");
assert.equal(normalizeCalendarColorMode("unknown"), "priority");
assert.equal(normalizeCalendarColorMode(undefined), "priority");

// 重要度配色沿用原日历的优先级配色，分级与任务优先级一致
assert.equal(getCalendarPriorityLevel(5), 5);
assert.equal(getCalendarPriorityLevel(4), 3);
assert.equal(getCalendarPriorityLevel(3), 3);
assert.equal(getCalendarPriorityLevel(2), 1);
assert.equal(getCalendarPriorityLevel(1), 1);
assert.equal(getCalendarPriorityLevel(0), 0);
assert.equal(getCalendarPriorityLevel(undefined), 0);
assert.equal(getCalendarPriorityPaint(5).background, "rgb(239 190 190)");
assert.equal(getCalendarPriorityPaint(3).background, "rgb(246 226 156)");
assert.equal(getCalendarPriorityPaint(1).background, "rgb(190 214 248)");
assert.equal(getCalendarPriorityPaint(0).background, CALENDAR_DEFAULT_BACKGROUND);
assert.equal(getCalendarPriorityPaint(5).swatch, "#e5534b");

// 淡化底色：把真实颜色按固定比例混入白色，保持深色文字清晰
assert.equal(getPastelBackgroundColor("#3867d6"), "rgb(191 206 242)");
assert.equal(getPastelBackgroundColor(" #ABC "), "rgb(228 233 239)");
assert.equal(getPastelBackgroundColor("bad"), null);

// 清单颜色：有自定义色时保留原色做图例色点；没有颜色时回落中性灰且无色点
const projectPaint = getCalendarProjectPaint("#3867d6");
assert.equal(projectPaint.swatch, "#3867d6");
assert.equal(projectPaint.background, "rgb(191 206 242)");
const inboxPaint = getCalendarProjectPaint(null);
assert.equal(inboxPaint.background, CALENDAR_DEFAULT_BACKGROUND);
assert.equal(inboxPaint.swatch, null);
assert.equal(getCalendarProjectPaint("not-a-color").swatch, null);

// 标签颜色：有真实颜色时用它；否则按标签名哈希取稳定色相
const catalog = [
    { name: "work", label: "Work", color: "#4D8CF5" },
    { name: "life", label: "Life", color: "bad-color" }
];
const workPaint = getCalendarTagPaint(" Work ", catalog);
assert.equal(workPaint.swatch, "#4D8CF5");
assert.equal(workPaint.background, "rgb(198 218 252)");
const noTagPaint = getCalendarTagPaint("", catalog);
assert.equal(noTagPaint.background, "hsl(212 65% 84%)");
assert.equal(noTagPaint.swatch, "hsl(212 65% 55%)");
const fallbackA = getCalendarTagPaint("学习", catalog);
const fallbackB = getCalendarTagPaint(" 学习 ", catalog);
assert.deepEqual(fallbackA, fallbackB);
assert.match(fallbackA.background, /^hsl\(\d+ 65% 84%\)$/);
assert.match(fallbackA.swatch, /^hsl\(\d+ 65% 55%\)$/);

// 任务底色：标签模式取第一个可见标签；无标签走无标签蓝色
const task = { id: "t1", tags: ["", " work ", "life"] };
const tagModeColor = getCalendarTaskColor(task, "tag", { catalog });
assert.equal(tagModeColor, workPaint.background);
assert.equal(getCalendarTaskColor({ tags: [] }, "tag", { catalog }), noTagPaint.background);
assert.equal(getCalendarTaskColor({ tags: ["", "  "] }, "tag", { catalog }), noTagPaint.background);

// 任务底色：重要度模式按任务优先级取色
assert.equal(getCalendarTaskColor({ priority: 5 }, "priority"), "rgb(239 190 190)");
assert.equal(getCalendarTaskColor({ priority: 3, tags: ["work"] }, "priority", { catalog }), "rgb(246 226 156)");
assert.equal(getCalendarTaskColor({ priority: 0 }, "priority"), CALENDAR_DEFAULT_BACKGROUND);
assert.equal(getCalendarTaskColor({}, "priority"), CALENDAR_DEFAULT_BACKGROUND);

// 任务底色：清单模式走清单取色回调；没有自定义色时中性灰
const projectModeColor = getCalendarTaskColor(task, "project", {
    getProjectColor: () => "#3867d6"
});
assert.equal(projectModeColor, projectPaint.background);
assert.equal(
    getCalendarTaskColor(task, "project", { getProjectColor: () => null }),
    CALENDAR_DEFAULT_BACKGROUND
);
assert.equal(getCalendarTaskColor(null, "project"), CALENDAR_DEFAULT_BACKGROUND);

// 文字色自适应底色：浅色块用实色近黑，深色块用白字
assert.equal(CALENDAR_ON_LIGHT_TEXT, "#191919");
assert.equal(CALENDAR_ON_DARK_TEXT, "#ffffff");
assert.equal(getCalendarTextColor("rgb(190 214 248)"), CALENDAR_ON_LIGHT_TEXT);
assert.equal(getCalendarTextColor("rgb(226 226 226)"), CALENDAR_ON_LIGHT_TEXT);
assert.equal(getCalendarTextColor("hsl(212 65% 84%)"), CALENDAR_ON_LIGHT_TEXT);
assert.equal(getCalendarTextColor("#98B0FC"), CALENDAR_ON_LIGHT_TEXT, "官方截图里的蓝色 chip 应用深色文字");
assert.equal(getCalendarTextColor("#8EE9AF"), CALENDAR_ON_LIGHT_TEXT, "官方截图里的绿色 chip 应用深色文字");
assert.equal(getCalendarTextColor("rgb(30 30 30)"), CALENDAR_ON_DARK_TEXT);
assert.equal(getCalendarTextColor("#1f2937"), CALENDAR_ON_DARK_TEXT);
assert.equal(getCalendarTextColor("not-a-color"), CALENDAR_ON_LIGHT_TEXT);

// 任务块 paint：底色与配套文字色一次给出
const priorityPaint = getCalendarTaskPaint({ priority: 5 }, "priority");
assert.equal(priorityPaint.background, "rgb(239 190 190)");
assert.equal(priorityPaint.text, CALENDAR_ON_LIGHT_TEXT);
const projectTaskPaint = getCalendarTaskPaint(task, "project", { getProjectColor: () => "#3867d6" });
assert.equal(projectTaskPaint.background, projectPaint.background);
assert.equal(projectTaskPaint.text, CALENDAR_ON_LIGHT_TEXT);

// 极端清单颜色（纯黑 / 纯白）配自适应文字仍有足够对比度（WCAG AA >= 4.5）
const channelLuminance = (value: number) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
};
const parseRgb = (value: string) => value.match(/\d+/g).map(Number);
const luminance = (rgb: number[]) => 0.2126 * channelLuminance(rgb[0]) + 0.7152 * channelLuminance(rgb[1]) + 0.0722 * channelLuminance(rgb[2]);
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
[getCalendarProjectPaint("#000000").background, getCalendarProjectPaint("#ffffff").background, "rgb(190 214 248)"]
    .forEach((background) => {
        const text = getCalendarTextColor(background);
        const textRgb = text === CALENDAR_ON_DARK_TEXT ? [255, 255, 255] : [25, 25, 25];
        assert.ok(contrast(luminance(parseRgb(background)), luminance(textRgb)) >= 4.5, `text ${text} on ${background} should stay readable`);
    });

console.log("calendar color tests passed");
