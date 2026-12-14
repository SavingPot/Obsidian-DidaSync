import { getHueFromHexColor } from "./colorUtils";

/**
 * 标签颜色。
 *
 * 滴答开放 API 的 `GET /open/v1/tag` 会返回标签颜色（`OpenTag.color`），
 * 同步后按标签名缓存（`settings.tagCatalog`），界面优先使用真实颜色；
 * 任务上的 `tags` 仍只有标签名，没有颜色的标签（旧缓存 / 新建标签）
 * 按名称做稳定哈希，映射到一组固定色相兜底，仅用于界面区分，不写回账号。
 */

export const TAG_COLOR_KEYS = [
    "red",
    "orange",
    "amber",
    "green",
    "teal",
    "cyan",
    "blue",
    "indigo",
    "purple",
    "pink"
] as const;

export type TagColorKey = typeof TAG_COLOR_KEYS[number];

/** 与 styles.css 里 `.dida-tag-color-*` 的 `--dida-tag-hue` 保持一致。 */
export const TAG_COLOR_HUES: Record<TagColorKey, number> = {
    red: 0,
    orange: 24,
    amber: 42,
    green: 100,
    teal: 168,
    cyan: 192,
    blue: 212,
    indigo: 245,
    purple: 275,
    pink: 330
};

/**
 * 同一个标签名永远得到同一个颜色（FNV-1a 32 位哈希）。
 * 名称先 trim + 小写，避免 `" Work "` 与 `"work"` 颜色不同。
 */
export function getTagColorKey(tag: string): TagColorKey {
    const normalized = String(tag || "").trim().toLowerCase();
    let hash = 0x811c9dc5;
    for (let i = 0; i < normalized.length; i++) {
        hash ^= normalized.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return TAG_COLOR_KEYS[hash % TAG_COLOR_KEYS.length];
}

/** 返回样式类名，例如 `dida-tag-color-blue`。 */
export function getTagColorClass(tag: string): string {
    return `dida-tag-color-${getTagColorKey(tag)}`;
}

export interface TagColorLookupEntry {
    name?: string;
    label?: string;
    color?: string;
}

/**
 * 从同步下来的标签目录里找真实颜色对应的色相。
 * 任务 `tags` 存的是标签 `name`（小写），同时兼容用 `label` 匹配；
 * 目录里没有该标签或标签没有颜色时返回 null，界面回落到哈希色。
 */
export function findTagHueInCatalog(tag: string, catalog: TagColorLookupEntry[]): number | null {
    const normalized = String(tag || "").trim().toLowerCase();
    if (!normalized) return null;
    const entries = Array.isArray(catalog) ? catalog : [];
    const entry = entries.find((item) => {
        const name = typeof item?.name === "string" ? item.name.trim().toLowerCase() : "";
        const label = typeof item?.label === "string" ? item.label.trim().toLowerCase() : "";
        return name === normalized || label === normalized;
    });
    return getHueFromHexColor(entry?.color);
}

/** 把真实颜色色相写到元素上，覆盖 `getTagColorClass` 给出的哈希色相。 */
export function applyTagHue(el: HTMLElement, hue: number | null): void {
    if (hue === null || hue === undefined) return;
    el.style.setProperty("--dida-tag-hue", String(hue));
}
