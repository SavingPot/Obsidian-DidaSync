import type { DidaFocusSettings } from "./types";

/**
 * 旧版 DidaSync 遗留设置的识别与迁移（纯函数，便于单测）。
 *
 * 只处理“数据格式/默认值”层面的旧值，不碰 token、任务缓存和笔记内容。
 */

export interface LegacySettingsIssue {
    key: string;
    from: string;
    to: string;
}

export interface LegacyInstallInfo {
    /** 旧版 DidaSync 当前是否启用（只有启用时才提示“不兼容”）。 */
    legacyEnabled: boolean;
    /** manifest id 为 didasync 的旧插件目录（Vault 相对路径，仅在启用时收集）。 */
    legacyFolders: string[];
    /** 旧插件目录里存在的 data.json 路径。 */
    legacyDataPaths: string[];
    /** 当前 DidaFocus 插件目录（找不到时为 null）。 */
    currentFolder: string | null;
    currentDataExists: boolean;
    /** 当前 settings 里仍是旧版 DidaSync 默认值/命名的字段。 */
    settingsIssues: LegacySettingsIssue[];
}

/** 旧 DidaSync 时期写入的默认值（改名后需要迁移的只有这几项）。 */
export function findLegacySettingsIssues(
    settings: Partial<DidaFocusSettings> | Record<string, any> | null | undefined
): LegacySettingsIssue[] {
    const issues: LegacySettingsIssue[] = [];
    if (!settings) return issues;

    const skillPath = typeof settings.mcpSkillNotePath === "string" ? settings.mcpSkillNotePath.trim() : "";
    if (skillPath === "dida/SKILL.md" || skillPath.startsWith("dida/")) {
        issues.push({
            key: "mcpSkillNotePath",
            from: skillPath,
            to: skillPath.replace(/^dida\//, "didafocus/")
        });
    }

    const header = typeof settings.taskNoteSyncTargetBlockHeader === "string"
        ? settings.taskNoteSyncTargetBlockHeader.trim()
        : "";
    if (/didasync/i.test(header)) {
        issues.push({
            key: "taskNoteSyncTargetBlockHeader",
            from: header,
            to: header.replace(/didasync/gi, "didafocus")
        });
    }

    const folder = typeof settings.taskNoteSyncFolder === "string" ? settings.taskNoteSyncFolder.trim() : "";
    // 旧默认值是 DidaSync；自定义路径（如 Notes/DidaSync）只替换最后一段。
    if (folder === "DidaSync" || /(^|\/)DidaSync$/.test(folder)) {
        issues.push({
            key: "taskNoteSyncFolder",
            from: folder,
            to: folder.replace(/DidaSync$/, "DidaFocus")
        });
    }

    return issues;
}

/** 把旧值写回 settings，返回实际修改的字段数。 */
export function applyLegacySettingsMigration(settings: Record<string, any> | null | undefined): number {
    if (!settings) return 0;
    const issues = findLegacySettingsIssues(settings);
    for (const issue of issues) settings[issue.key] = issue.to;
    return issues.length;
}
