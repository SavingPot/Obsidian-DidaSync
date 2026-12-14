/**
 * 标签颜色。
 *
 * 滴答清单官方开放 API（`/open/v1`）的任务 `tags` 只有标签名称，
 * 不返回标签颜色；颜色只存在于官方客户端内部数据里。
 * 因此这里按标签名做稳定哈希，映射到一组固定色相，仅用于界面区分，
 * 不会写回滴答账号，也不代表滴答里的真实颜色。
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
