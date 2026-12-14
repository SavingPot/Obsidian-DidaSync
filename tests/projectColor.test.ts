import { strict as assert } from "assert";

const { normalizeProjectColor, getProjectFallbackColor } = require("../src/projectColor");
const { getTagColorKey, TAG_COLOR_HUES } = require("../src/tagColor");

// 合法颜色：标准化去空白，六位无 # 自动补 #
assert.equal(normalizeProjectColor("#F18181"), "#F18181");
assert.equal(normalizeProjectColor("  #abc "), "#abc");
assert.equal(normalizeProjectColor("3867d6"), "#3867d6");

// 非法 / 空值
assert.equal(normalizeProjectColor("rgb(1,2,3)"), null);
assert.equal(normalizeProjectColor(""), null);
assert.equal(normalizeProjectColor(null), null);
assert.equal(normalizeProjectColor({}), null);

// 兜底颜色：同一清单名稳定（trim + 大小写归一），不同清单名大概率不同
assert.equal(getProjectFallbackColor(" 生活 "), getProjectFallbackColor("生活"));
assert.notEqual(getProjectFallbackColor("生活"), getProjectFallbackColor("工作"));

// 与标签颜色使用同一套哈希色相
assert.equal(
    getProjectFallbackColor("生活"),
    `hsl(${TAG_COLOR_HUES[getTagColorKey("生活")]} 70% 50%)`
);

console.log("project color tests passed");
