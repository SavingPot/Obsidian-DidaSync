import { getHueFromHexColor, normalizeHexColor } from "./colorUtils";
import { findTagCatalogEntry, getTagColorKey, TagColorKey, TagColorLookupEntry } from "./tagColor";

/**
 * 日历视图的任务颜色（按重要度 / 按清单颜色 / 按标签颜色）。
 *
 * 官方日历的色块底色偏淡，深色文字才清楚；清单 / 标签的真实颜色统一
 * 与白色按固定比例混合后再作为任务背景色，图例圆点则保留原色；
 * 重要度沿用插件原有的优先级配色。
 */

export type CalendarColorMode = "priority" | "project" | "tag";

export type CalendarPriorityLevel = 5 | 3 | 1 | 0;

export const DEFAULT_CALENDAR_COLOR_MODE: CalendarColorMode = "priority";

/** 清单 / 标签都没有可用颜色时的中性底色（与旧版默认任务色一致）。 */
export const CALENDAR_DEFAULT_BACKGROUND = "rgb(226 226 226)";

/**
 * 浅色任务块上的文字色：实色近黑。
 * 官方 App 用 #191919 + 87% 不透明度，叠在浅色底上偏灰（实测偏浅），这里改为实色。
 */
export const CALENDAR_ON_LIGHT_TEXT = "#191919";

/** 深色任务块上的文字色。 */
export const CALENDAR_ON_DARK_TEXT = "#ffffff";

/** 「无标签」任务的默认色相（蓝色，与官方截图里的蓝色一致）。 */
export const CALENDAR_NO_TAG_HUE = 212;

const WHITE_MIX_RATIO = 0.68;

/** 与 styles.css 的 `.dida-tag-color-*` 色相一致，用于没有真实颜色的标签兜底。 */
const TAG_COLOR_HUES: Record<TagColorKey, number> = {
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

export interface CalendarColorPaint {
    /** 任务底色（已做淡化处理，适合配深色文字）。 */
    background: string;
    /** 图例 / 色点用的原色；清单没有设置颜色时为 null。 */
    swatch: string | null;
}

export interface CalendarColorTaskLike {
    tags?: string[] | null;
    priority?: number | null;
}

export interface CalendarTaskColorOptions {
    catalog?: TagColorLookupEntry[] | null;
    getProjectColor?: (task: CalendarColorTaskLike) => string | null | undefined;
}

export function normalizeCalendarColorMode(value: unknown): CalendarColorMode {
    return value === "tag" || value === "project" || value === "priority"
        ? value
        : DEFAULT_CALENDAR_COLOR_MODE;
}

const CALENDAR_PRIORITY_PAINTS: Record<CalendarPriorityLevel, CalendarColorPaint> = {
    5: { background: "rgb(239 190 190)", swatch: "#e5534b" },
    3: { background: "rgb(246 226 156)", swatch: "#d9a441" },
    1: { background: "rgb(190 214 248)", swatch: "#5b8def" },
    0: { background: "rgb(226 226 226)", swatch: "#9e9e9e" }
};

export function getCalendarPriorityLevel(priority: unknown): CalendarPriorityLevel {
    const value = Number(priority || 0);
    if (value >= 5) return 5;
    if (value >= 3) return 3;
    if (value >= 1) return 1;
    return 0;
}

/** 重要度 / 优先级对应的任务底色与图例色点（沿用原日历的优先级配色）。 */
export function getCalendarPriorityPaint(priority: unknown): CalendarColorPaint {
    return { ...CALENDAR_PRIORITY_PAINTS[getCalendarPriorityLevel(priority)] };
}

function parseHexRgb(hex: string): [number, number, number] | null {
    let body = hex.slice(1);
    if (body.length === 3 || body.length === 4) {
        body = body.slice(0, 3).split("").map((char) => char + char).join("");
    } else {
        body = body.slice(0, 6);
    }
    if (!/^[0-9a-f]{6}$/i.test(body)) return null;
    return [
        parseInt(body.slice(0, 2), 16),
        parseInt(body.slice(2, 4), 16),
        parseInt(body.slice(4, 6), 16)
    ];
}

/** 把十六进制颜色按固定比例混入白色，作为浅色任务底色；非法颜色返回 null。 */
export function getPastelBackgroundColor(value: unknown): string | null {
    const normalized = normalizeHexColor(value);
    if (!normalized) return null;
    const rgb = parseHexRgb(normalized);
    if (!rgb) return null;
    const mix = (channel: number) => Math.round(channel * (1 - WHITE_MIX_RATIO) + 255 * WHITE_MIX_RATIO);
    return `rgb(${mix(rgb[0])} ${mix(rgb[1])} ${mix(rgb[2])})`;
}

/** 解析本模块可能用到的 CSS 颜色：`#hex`、`rgb(r g b)` / `rgb(r,g,b)`、`hsl(h s% l%)`。 */
function parseCssColor(value: unknown): [number, number, number] | null {
    const raw = typeof value === "string" ? value.trim() : "";
    if (!raw) return null;
    const hex = normalizeHexColor(raw);
    if (hex) return parseHexRgb(hex);
    const rgbMatch = raw.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
    if (rgbMatch) {
        return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
    }
    const hslMatch = raw.match(/^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/i);
    if (hslMatch) {
        return hslToRgb(Number(hslMatch[1]), Number(hslMatch[2]) / 100, Number(hslMatch[3]) / 100);
    }
    return null;
}

function hslToRgb(hueValue: number, saturation: number, lightness: number): [number, number, number] {
    const hue = ((hueValue % 360) + 360) % 360;
    const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
    const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
    const offset = lightness - chroma / 2;
    let rgb: [number, number, number];
    if (hue < 60) rgb = [chroma, x, 0];
    else if (hue < 120) rgb = [x, chroma, 0];
    else if (hue < 180) rgb = [0, chroma, x];
    else if (hue < 240) rgb = [0, x, chroma];
    else if (hue < 300) rgb = [x, 0, chroma];
    else rgb = [chroma, 0, x];
    return rgb.map((channel) => Math.round((channel + offset) * 255)) as [number, number, number];
}

/** WCAG 相对亮度（sRGB 线性化）。 */
function relativeLuminance(rgb: [number, number, number]): number {
    const linear = (value: number) => {
        const channel = value / 255;
        return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
}

/**
 * 任务块文字色：按底色亮度自动选择深 / 白（官方 App 的做法——浅色块用近黑文字，深色块用白字），
 * 不做色相染色，保证任何清单 / 标签颜色下都有足够对比度。
 */
export function getCalendarTextColor(background: unknown): string {
    const rgb = parseCssColor(background);
    if (!rgb) return CALENDAR_ON_LIGHT_TEXT;
    const bg = relativeLuminance(rgb);
    const dark = relativeLuminance([25, 25, 25]);
    const contrastWithDark = (Math.max(bg, dark) + 0.05) / (Math.min(bg, dark) + 0.05);
    const contrastWithLight = (1 + 0.05) / (bg + 0.05);
    return contrastWithLight > contrastWithDark ? CALENDAR_ON_DARK_TEXT : CALENDAR_ON_LIGHT_TEXT;
}

/** 清单颜色对应的任务底色与图例色点；没有自定义颜色时回落中性灰且不显示色点。 */
export function getCalendarProjectPaint(color: unknown): CalendarColorPaint {
    const normalized = normalizeHexColor(color);
    const background = normalized ? getPastelBackgroundColor(normalized) : null;
    if (!normalized || !background) {
        return { background: CALENDAR_DEFAULT_BACKGROUND, swatch: null };
    }
    return { background, swatch: normalized };
}

/** 标签颜色对应的任务底色与图例色点；优先真实颜色，缺失时按名称稳定哈希取色相。 */
export function getCalendarTagPaint(tag: unknown, catalog: TagColorLookupEntry[] | null | undefined): CalendarColorPaint {
    const raw = typeof tag === "string" ? tag.trim() : "";
    const normalized = raw.toLowerCase();
    if (!normalized) {
        return {
            background: `hsl(${CALENDAR_NO_TAG_HUE} 65% 84%)`,
            swatch: `hsl(${CALENDAR_NO_TAG_HUE} 65% 55%)`
        };
    }
    const entries = Array.isArray(catalog) ? catalog : [];
    const entry = findTagCatalogEntry(normalized, entries);
    const hex = normalizeHexColor(entry?.color);
    if (hex) {
        const background = getPastelBackgroundColor(hex);
        if (background) return { background, swatch: hex };
    }
    const hue = getHueFromHexColor(entry?.color) ?? TAG_COLOR_HUES[getTagColorKey(normalized)];
    return {
        background: `hsl(${hue} 65% 84%)`,
        swatch: `hsl(${hue} 65% 55%)`
    };
}

/** 按颜色显示方式计算任务底色（标签模式取第一个可见标签；无标签用默认蓝色）。 */
export function getCalendarTaskColor(
    task: CalendarColorTaskLike | null | undefined,
    mode: unknown,
    options: CalendarTaskColorOptions = {}
): string {
    if (!task) return CALENDAR_DEFAULT_BACKGROUND;
    const normalizedMode = normalizeCalendarColorMode(mode);
    if (normalizedMode === "priority") {
        return getCalendarPriorityPaint(task.priority).background;
    }
    if (normalizedMode === "tag") {
        const tags = Array.isArray(task.tags) ? task.tags : [];
        const firstTag = tags.find((tag) => typeof tag === "string" && tag.trim().length > 0) || "";
        return getCalendarTagPaint(firstTag, options.catalog).background;
    }
    const projectColor = options.getProjectColor ? options.getProjectColor(task) : null;
    return getCalendarProjectPaint(projectColor).background;
}

export interface CalendarTaskPaint {
    /** 任务块底色。 */
    background: string;
    /** 与底色配套的文字色（按亮度自适应）。 */
    text: string;
}

/** 任务块底色 + 配套文字色，供任务 chip / 跨天长条一次性取用。 */
export function getCalendarTaskPaint(
    task: CalendarColorTaskLike | null | undefined,
    mode: unknown,
    options: CalendarTaskColorOptions = {}
): CalendarTaskPaint {
    const background = getCalendarTaskColor(task, mode, options);
    return { background, text: getCalendarTextColor(background) };
}
