import { strict as assert } from "assert";

const {
    TAG_COLOR_KEYS,
    getTagColorKey,
    getTagColorClass,
    findTagHueInCatalog
} = require("../src/tagColor");
const { normalizeHexColor, getHueFromHexColor } = require("../src/colorUtils");

// 色板固定且数量足够区分常用标签
assert.ok(TAG_COLOR_KEYS.length >= 8);

// 同名稳定
assert.equal(getTagColorKey("工作"), getTagColorKey("工作"));
assert.equal(getTagColorKey("工作"), getTagColorKey(" 工作 "));
assert.equal(getTagColorKey("Work"), getTagColorKey(" work "));

// 返回值必须在色板内
["工作", "学习", "生活", "紧急", "预算", "旅行", "健康", "阅读", "家庭", "项目", ""].forEach((tag) => {
    assert.ok(TAG_COLOR_KEYS.includes(getTagColorKey(tag)));
});

// 常见标签不会全部挤在同一个颜色上
const distinct = new Set(
    ["工作", "学习", "生活", "紧急", "预算", "旅行", "健康", "阅读", "家庭", "项目"].map(getTagColorKey)
);
assert.ok(distinct.size > 1);

// class 名与 key 一致
assert.equal(getTagColorClass("紧急"), `dida-tag-color-${getTagColorKey("紧急")}`);
assert.match(getTagColorClass("紧急"), /^dida-tag-color-[a-z]+$/);

// 十六进制颜色标准化（与清单颜色共用同一实现）
assert.equal(normalizeHexColor(" #F18181 "), "#F18181");
assert.equal(normalizeHexColor("4d8cf5"), "#4d8cf5");
assert.equal(normalizeHexColor("#abc"), "#abc");
assert.equal(normalizeHexColor("rgb(1,2,3)"), null);
assert.equal(normalizeHexColor(null), null);

// 色相换算：纯色走标准 HSL 色轮
assert.equal(getHueFromHexColor("#FF0000"), 0);
assert.equal(getHueFromHexColor("#00FF00"), 120);
assert.equal(getHueFromHexColor("#0000FF"), 240);
assert.equal(getHueFromHexColor("#F18181"), 0);
assert.equal(getHueFromHexColor("#4D8CF5"), 218);
assert.equal(getHueFromHexColor("#808080"), 0);
assert.equal(getHueFromHexColor("not-a-color"), null);

// 标签目录：任务 tags 存小写 name，兼容用 label 匹配；无颜色回落 null
const tagCatalog = [
    { name: "work", label: "Work", color: "#4D8CF5" },
    { name: "urgent", label: "紧急" },
    { name: "life", label: "Life", color: "bad-color" }
];
assert.equal(findTagHueInCatalog(" Work ", tagCatalog), 218);
assert.equal(findTagHueInCatalog("WORK", tagCatalog), 218);
assert.equal(findTagHueInCatalog("紧急", tagCatalog), null);
assert.equal(findTagHueInCatalog("life", tagCatalog), null);
assert.equal(findTagHueInCatalog("missing", tagCatalog), null);
assert.equal(findTagHueInCatalog("", tagCatalog), null);
assert.equal(findTagHueInCatalog("work", null as any), null);

console.log("tag color tests passed");
