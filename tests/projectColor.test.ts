import { strict as assert } from "assert";

const {
    DEFAULT_PROJECT_COLOR,
    normalizeProjectColor,
    isDefaultProjectColor
} = require("../src/projectColor");

// 合法颜色：标准化去空白，六位无 # 自动补 #
assert.equal(normalizeProjectColor("#F18181"), "#F18181");
assert.equal(normalizeProjectColor("  #abc "), "#abc");
assert.equal(normalizeProjectColor("3867d6"), "#3867d6");

// 非法 / 空值
assert.equal(normalizeProjectColor("rgb(1,2,3)"), null);
assert.equal(normalizeProjectColor(""), null);
assert.equal(normalizeProjectColor(null), null);
assert.equal(normalizeProjectColor({}), null);

// 默认色：收集箱 / 未自定义颜色的清单返回它，界面视为“没有颜色”
assert.equal(DEFAULT_PROJECT_COLOR, "#F18181");
assert.equal(isDefaultProjectColor("#F18181"), true);
assert.equal(isDefaultProjectColor(" f18181 "), true);
assert.equal(isDefaultProjectColor("#4D8CF5"), false);
assert.equal(isDefaultProjectColor("rgb(1,2,3)"), false);
assert.equal(isDefaultProjectColor(null), false);

console.log("project color tests passed");
