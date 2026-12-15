import { normalizeHexColor } from "./colorUtils";

/**
 * 清单颜色。
 *
 * 滴答开放 API 的 `/project` 返回 `color`（形如 `#F18181`），
 * 但收集箱和从未自定义颜色的清单也会返回默认色 `#F18181`。
 * 界面把它们当作“没有颜色”处理（不画颜色条），
 * 避免把滴答的默认红误当成用户设置的颜色。
 */

/** 滴答新建清单 / 收集箱的默认颜色；未自定义颜色的清单返回它。 */
export const DEFAULT_PROJECT_COLOR = "#F18181";

/** 收集箱颜色手动覆盖的默认值（开放 API 不提供收集箱颜色，启用显示时默认用这个色）。 */
export const DEFAULT_INBOX_COLOR = "#7BCAD3";

/** 校验并标准化 API 返回的清单颜色；非法值返回 null。 */
export function normalizeProjectColor(value: unknown): string | null {
    return normalizeHexColor(value);
}

/** 是否为滴答默认色（界面上视为“未设置颜色”）。 */
export function isDefaultProjectColor(value: unknown): boolean {
    const color = normalizeHexColor(value);
    return !!color && color.toLowerCase() === DEFAULT_PROJECT_COLOR.toLowerCase();
}
