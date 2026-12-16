import assert from "node:assert/strict";
import { applyLegacySettingsMigration, findLegacySettingsIssues } from "../src/legacyMigration";

// 旧版默认值：技能路径、笔记块头、任务笔记根目录
const legacy = {
    mcpSkillNotePath: "dida/SKILL.md",
    taskNoteSyncTargetBlockHeader: "> [!didasync]",
    taskNoteSyncFolder: "DidaSync"
};
const issues = findLegacySettingsIssues(legacy as any);
assert.deepEqual(
    issues.map((issue) => [issue.key, issue.from, issue.to]),
    [
        ["mcpSkillNotePath", "dida/SKILL.md", "didafocus/SKILL.md"],
        ["taskNoteSyncTargetBlockHeader", "> [!didasync]", "> [!didafocus]"],
        ["taskNoteSyncFolder", "DidaSync", "DidaFocus"]
    ]
);

const applied = applyLegacySettingsMigration(legacy as any);
assert.equal(applied, 3);
assert.equal(legacy.mcpSkillNotePath, "didafocus/SKILL.md");
assert.equal(legacy.taskNoteSyncTargetBlockHeader, "> [!didafocus]");
assert.equal(legacy.taskNoteSyncFolder, "DidaFocus");
assert.deepEqual(findLegacySettingsIssues(legacy as any), [], "迁移后不再报告");

// 已是新值 / 自定义路径 / 大小写不同的旧块头
assert.deepEqual(findLegacySettingsIssues({
    mcpSkillNotePath: "notes/SKILL.md",
    taskNoteSyncTargetBlockHeader: "> [!todo]",
    taskNoteSyncFolder: "MyTasks"
} as any), []);
assert.deepEqual(
    findLegacySettingsIssues({
        mcpSkillNotePath: "dida/custom.md",
        taskNoteSyncTargetBlockHeader: "> [!DIDASYNC]",
        taskNoteSyncFolder: "DidaFocus"
    } as any).map((issue) => issue.to),
    ["didafocus/custom.md", "> [!didafocus]"]
);
// 自定义嵌套目录只替换最后一段
assert.deepEqual(
    findLegacySettingsIssues({ taskNoteSyncFolder: "Notes/DidaSync" } as any).map((issue) => issue.to),
    ["Notes/DidaFocus"]
);

// 空值 / 缺字段
assert.deepEqual(findLegacySettingsIssues(null), []);
assert.deepEqual(findLegacySettingsIssues({} as any), []);
assert.equal(applyLegacySettingsMigration(null), 0);

console.log("legacy migration tests passed");
