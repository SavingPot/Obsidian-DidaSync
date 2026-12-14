import { getTagColorKey, TAG_COLOR_HUES } from "./tagColor";

/**
 * 清单颜色。
 *
 * 滴答官方开放 API 的 `/project` 返回 `color`（形如 `#F18181`），
 * 但旧版本 / 本地新建清单可能没有颜色，这时沿用标签颜色的稳定哈希色板兜底，
 * 按清单名取色，仅用于界面区分，不会写回滴答账号。
 */

/** 校验并标准化 API 返回的清单颜色；非法值返回 null。 */
export function normalizeProjectColor(value: unknown): string | null {
    const raw = typeof value === "string" ? value.trim() : "";
    if (!raw) return null;
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw)) return raw;
    if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw}`;
    return null;
}

/** 没有远端颜色时的兜底：与标签同一套哈希色相（hsl 70% 50%，贴近标签主色）。 */
export function getProjectFallbackColor(projectName: string): string {
    return `hsl(${TAG_COLOR_HUES[getTagColorKey(projectName)]} 70% 50%)`;
}
