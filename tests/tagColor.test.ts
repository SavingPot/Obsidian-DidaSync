import { strict as assert } from "assert";

const {
    TAG_COLOR_KEYS,
    getTagColorKey,
    getTagColorClass
} = require("../src/tagColor");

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

console.log("tag color tests passed");
