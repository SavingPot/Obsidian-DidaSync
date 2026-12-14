/**
 * 十六进制颜色工具（纯函数）。
 *
 * 滴答开放 API 里的清单 / 标签颜色都是 `#RRGGBB` 形式，
 * 这里统一做校验、标准化与色相换算，供清单颜色条和标签 chip 共用。
 */

/** 校验并标准化十六进制颜色（`#RGB` / `#RGBA` / `#RRGGBB` / `#RRGGBBAA`）；非法值返回 null。 */
export function normalizeHexColor(value: unknown): string | null {
    const raw = typeof value === "string" ? value.trim() : "";
    if (!raw) return null;
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw)) return raw;
    if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw}`;
    return null;
}

/** 十六进制颜色换算 HSL 色相（0-359）；非法颜色返回 null。透明度忽略。 */
export function getHueFromHexColor(value: unknown): number | null {
    const normalized = normalizeHexColor(value);
    if (!normalized) return null;
    let hex = normalized.slice(1);
    if (hex.length === 3 || hex.length === 4) {
        hex = hex.slice(0, 3).split("").map((char) => char + char).join("");
    } else {
        hex = hex.slice(0, 6);
    }
    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    if (delta === 0) return 0;
    let hue: number;
    if (max === r) hue = (g - b) / delta;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
    return Math.round(hue) % 360;
}
