import { addIcon, IconName, Menu, Platform, setIcon } from "obsidian";
import { formatWeekdayShort, MessageKey, MessageParams, ResolvedLanguage, translate, weekdayDate } from "./i18n";
import { INBOX_PROJECT_NAME, LOCAL_PROJECT_NAME } from "./types";
export { ensureTaskCompletedTime, formatCompletedTime, normalizeRemoteCompletedTime } from "./taskCompletion";

export function debounce<T extends (...args: any[]) => any>(
    func: T,
    wait: number
): (...args: Parameters<T>) => void {
    let timeout: NodeJS.Timeout | null;
    return function (this: any, ...args: Parameters<T>) {
        if (timeout) clearTimeout(timeout);
        timeout = setTimeout(() => {
            func.apply(this, args);
        }, wait);
    };
}

export function normalizePomodoroPresetMinutes(
    presets: number[] | undefined,
    min: number,
    max: number,
    defaults: number[]
): number[] {
    let normalized = (Array.isArray(presets) ? presets : defaults)
        .map((value) => parseInt(String(value), 10))
        .filter((value) => Number.isFinite(value) && value >= min && value <= max);
    normalized = Array.from(new Set(normalized)).sort((a, b) => a - b);
    return normalized.length > 0 ? normalized : defaults.slice();
}

export function normalizePomodoroCompletionHistory(
    history: Record<string, { sessions?: number; minutes?: number }> | undefined
): Record<string, { sessions: number; minutes: number }> {
    if (!history || typeof history !== "object") return {};
    const normalized: Record<string, { sessions: number; minutes: number }> = {};
    Object.entries(history).forEach(([key, value]) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return;
        const sessions = parseInt(String(value?.sessions ?? 0), 10);
        const minutes = parseInt(String(value?.minutes ?? 0), 10);
        normalized[key] = {
            sessions: Number.isFinite(sessions) && sessions > 0 ? sessions : 0,
            minutes: Number.isFinite(minutes) && minutes > 0 ? minutes : 0
        };
    });
    return normalized;
}

export function getTimerRemainingSeconds(targetEndAt: number | null, now: number = Date.now()): number {
    if (!targetEndAt || !Number.isFinite(targetEndAt)) return 0;
    return Math.max(0, Math.ceil((targetEndAt - now) / 1000));
}

export function createDebouncedFunction<T extends (...args: any[]) => any>(
    func: T,
    wait: number
) {
    let timeout: NodeJS.Timeout | null;
    function debounced(this: any, ...args: Parameters<T>) {
        if (timeout) clearTimeout(timeout);
        timeout = setTimeout(() => {
            func.apply(this, args);
        }, wait);
    }
    debounced.cleanup = function () {
        if (timeout) {
            clearTimeout(timeout);
            timeout = null;
        }
    };
    return debounced;
}

export function compareVersions(v1: string, v2: string): number {
    if (!v1 || !v2) return 0;
    try {
        const parts1 = v1.split(".").map(v => parseInt(v, 10) || 0);
        const parts2 = v2.split(".").map(v => parseInt(v, 10) || 0);
        while (parts1.length < 3) parts1.push(0);
        while (parts2.length < 3) parts2.push(0);
        for (let i = 0; i < 3; i++) {
            if (parts1[i] < parts2[i]) return -1;
            if (parts1[i] > parts2[i]) return 1;
        }
        return 0;
    } catch (e) {
        return 0;
    }
}

export function compareProjectGroups(
    a: { name: string; taskCount: number },
    b: { name: string; taskCount: number },
    projectOrder: string[] = []
): number {
    const getBucket = ({ name, taskCount }: { name: string; taskCount: number }) => {
        if (name === INBOX_PROJECT_NAME) return 0;
        return taskCount > 0 ? 1 : 2;
    };

    const bucketA = getBucket(a);
    const bucketB = getBucket(b);
    if (bucketA !== bucketB) return bucketA - bucketB;

    if (a.name === LOCAL_PROJECT_NAME && b.name !== LOCAL_PROJECT_NAME) return 1;
    if (b.name === LOCAL_PROJECT_NAME && a.name !== LOCAL_PROJECT_NAME) return -1;

    const indexA = projectOrder.indexOf(a.name);
    const indexB = projectOrder.indexOf(b.name);

    if (indexA !== -1 && indexB !== -1) return indexA - indexB;
    if (indexA !== -1) return -1;
    if (indexB !== -1) return 1;

    return a.name.localeCompare(b.name);
}

// 滴答的 sortOrder 是 64 位整数，常超出 JS 安全整数范围：Number 解析只保留近似值，
// 但在同一量级内仍单调，足够排序用。
export function normalizeRemoteSortOrder(value: unknown): number | undefined {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
    }
    return undefined;
}

export interface RepeatRuleDisplay {
    label: string;
    icon: IconName;
}

export function setIconElement(element: HTMLElement, icon: IconName) {
    while (element.firstChild) element.removeChild(element.firstChild);
    setIcon(element, icon);
}

export const DIDASYNC_ICON_DAY_AFTER_TOMORROW = "dida-icon-day-after-tomorrow";
// Obsidian 的 addIcon 会创建 viewBox="0 0 100 100" 的 svg 并填充传入片段，
// 因此这里只放内部图形，用 24→100 的缩放保持与内置 Lucide 图标一致的比例。
const DAY_AFTER_TOMORROW_ICON_SVG = `<g transform="scale(4.1666667)" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10V2"/><path d="m6 4 2-2 2 2"/><path d="M16 10V2"/><path d="m14 4 2-2 2 2"/><path d="m4.93 10.93 1.41 1.41"/><path d="M2 18h2"/><path d="M20 18h2"/><path d="m19.07 10.93-1.41 1.41"/><path d="M22 22H2"/><path d="M16 18a4 4 0 0 0-8 0"/></g>`;

export function registerDidaSyncIcons(): void {
    addIcon(DIDASYNC_ICON_DAY_AFTER_TOMORROW, DAY_AFTER_TOMORROW_ICON_SVG);
}

/**
 * 给遮罩元素挂「点按关闭」（右键菜单遮罩、日期/时间选择遮罩共用）。
 *
 * touchstart 里先 preventDefault 再关闭：吞掉后续合成 click，避免遮罩被移除后
 * 点击穿透到底下的任务行 / 输入框；鼠标与触控笔走 click。
 * 调用方若另有 pointerdown 的外部点击关闭逻辑，要跳过该遮罩元素，把关闭交给这里。
 */
export function attachBackdropDismiss(el: HTMLElement, close: () => void): void {
    el.addEventListener("touchstart", (event) => {
        event.preventDefault();
        close();
    }, { capture: true, passive: false });
    el.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
    }, true);
}

/**
 * 日期/时间选择器整层：主弹窗、黑色遮罩、内部日历/时刻浮层、重复设置遮罩。
 * 在外层浮层（任务详情等）与选择器自身的「点外部关闭」里都要豁免这些元素，
 * 否则点一次遮罩会连关两层。
 */
const TASK_DATE_LAYER_CLASSES = [
    "dida-calendar-popup",
    "dida-calendar-overlay",
    "dida-schedule-calendar-popover",
    "dida-schedule-time-popover",
    "dida-compact-repeat-overlay"
];

export function isTaskDateLayerTarget(target: Element | null | undefined): boolean {
    return TASK_DATE_LAYER_CLASSES.some((cls) => !!target?.closest(`.${cls}`));
}

const MENU_REOPEN_WINDOW_MS = 400;
const lastToggleMenuClose: { anchor: HTMLElement | null; at: number } = { anchor: null, at: 0 };

const MENU_ANCHOR_GAP = 4;
const MENU_VIEWPORT_MARGIN = 8;

/**
 * Obsidian 原生菜单在下方放不下时会向上翻转，并把菜单底边停到传入坐标处，
 * 正好盖住触发按钮（详情底栏的清单 / 优先级、多选底栏等）。
 * 菜单挂载后量一次位置：与锚点垂直相交就整体上移，让菜单底边停在按钮上方；
 * 上方也放不下完整菜单时改为在按钮左侧展开，至少不遮住按钮本身。
 */
function keepMenuOffAnchor(menu: Menu, anchorRect: DOMRect): void {
    const menuEl = (menu as unknown as { dom?: HTMLElement }).dom;
    if (!menuEl) return;
    const menuRect = menuEl.getBoundingClientRect();
    if (menuRect.height <= 0) return;
    if (menuRect.bottom <= anchorRect.top || menuRect.top >= anchorRect.bottom) return;

    const desiredTop = anchorRect.top - MENU_ANCHOR_GAP - menuRect.height;
    if (desiredTop >= MENU_VIEWPORT_MARGIN) {
        menuEl.style.top = `${Math.round(desiredTop)}px`;
        return;
    }
    const left = anchorRect.left - MENU_ANCHOR_GAP - menuRect.width;
    if (left >= MENU_VIEWPORT_MARGIN) {
        menuEl.style.left = `${Math.round(left)}px`;
        menuEl.style.top = `${MENU_VIEWPORT_MARGIN}px`;
    }
}

/**
 * 打开带「开关」语义的原生菜单：同一个锚点连点两下只关闭菜单，不再重开
 * （Obsidian 点击外部会先自行关闭，随后同一次点按的 click 会再次触发打开）。
 * 返回值无意义；开合状态通过 onVisibilityChange 通知（宿主据此暂停 / 恢复列表重建）。
 */
export function showToggleMenu(
    anchor: HTMLElement,
    build: (menu: Menu) => void,
    onVisibilityChange?: (open: boolean) => void
): void {
    const now = Date.now();
    const reopenTooSoon =
        lastToggleMenuClose.anchor === anchor && now - lastToggleMenuClose.at < MENU_REOPEN_WINDOW_MS;
    lastToggleMenuClose.anchor = null;
    lastToggleMenuClose.at = 0;
    if (reopenTooSoon) return;

    const menu = new Menu();
    build(menu);
    menu.onHide(() => {
        lastToggleMenuClose.anchor = anchor;
        lastToggleMenuClose.at = Date.now();
        onVisibilityChange?.(false);
    });
    const rect = anchor.getBoundingClientRect();
    onVisibilityChange?.(true);
    try {
        menu.showAtPosition({ x: rect.left, y: rect.bottom + MENU_ANCHOR_GAP });
        if (!Platform.isMobile) keepMenuOffAnchor(menu, rect);
    } catch (error) {
        onVisibilityChange?.(false);
        throw error;
    }
}

export interface FloatingDismissOptions {
    /** 点按 / 滚动目标是否属于浮层内部（含锚点、遮罩），是则保持打开。 */
    isInside: (target: Node | null) => boolean;
    onDismiss: () => void;
    /** 滚动事件是否忽略（同步刷新重建列表触发的程序化滚动不应关浮层）。 */
    ignoreScroll?: () => boolean;
}

/**
 * 浮层的「外部点按 / 滚动 / 缩放」关闭绑定，返回解绑函数。
 * Esc、键盘导航等由调用方自管（各浮层语义不同）。
 */
export function bindFloatingDismiss(options: FloatingDismissOptions): () => void {
    const pointerHandler = (event: PointerEvent) => {
        const target = event.target as Node | null;
        if (!target) return;
        if (options.isInside(target)) return;
        options.onDismiss();
    };
    const scrollHandler = (event: Event) => {
        if (options.isInside(event.target as Node | null)) return;
        if (options.ignoreScroll?.()) return;
        options.onDismiss();
    };
    const resizeHandler = () => options.onDismiss();
    document.addEventListener("pointerdown", pointerHandler, true);
    window.addEventListener("scroll", scrollHandler, true);
    window.addEventListener("resize", resizeHandler);
    return () => {
        document.removeEventListener("pointerdown", pointerHandler, true);
        window.removeEventListener("scroll", scrollHandler, true);
        window.removeEventListener("resize", resizeHandler);
    };
}

export function setTextWithIcon(
    element: HTMLElement,
    text: string,
    icon: IconName,
    options?: {
        iconClass?: string;
        textClass?: string;
        textFirst?: boolean;
    }
) {
    while (element.firstChild) element.removeChild(element.firstChild);
    const iconEl = element.ownerDocument.createElement("span");
    if (options?.iconClass) iconEl.className = options.iconClass;
    setIcon(iconEl, icon);
    const textEl = element.ownerDocument.createElement("span");
    if (options?.textClass) textEl.className = options.textClass;
    textEl.textContent = text;
    if (options?.textFirst) {
        element.append(textEl, iconEl);
        return;
    }
    element.append(iconEl, textEl);
}

export function appendValidatedSvg(container: HTMLElement, svgMarkup: string): boolean {
    if (!svgMarkup || !svgMarkup.trim()) return false;
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgMarkup, "image/svg+xml");
    const svg = doc.documentElement;
    if (!svg || svg.tagName.toLowerCase() !== "svg") return false;
    if (doc.querySelector("parsererror")) return false;
    svg.querySelectorAll("script").forEach((node) => node.remove());
    svg.querySelectorAll("*").forEach((node) => {
        Array.from(node.attributes).forEach((attr) => {
            if (attr.name.toLowerCase().startsWith("on")) node.removeAttribute(attr.name);
        });
    });
    while (container.firstChild) container.removeChild(container.firstChild);
    container.appendChild(container.ownerDocument.importNode(svg, true));
    return true;
}

// 滴答客户端只在任务 repeatFrom === "2"（从到期日期重复）时才把带 TT_SKIP 的规则识别为
// 「法定工作日 / 法定节假日」预设；否则重复菜单勾在「自定义」、文案退化成「每天」。
export function isStatutoryRepeatFlag(repeatFlag: string | null | undefined): boolean {
    return typeof repeatFlag === "string" && /TT_SKIP=/i.test(repeatFlag);
}

export function translateRepeatFlag(repeatFlag: string, language: ResolvedLanguage = "en"): RepeatRuleDisplay | null {
    if (!repeatFlag || "" === repeatFlag) return null;
    const t = (key: MessageKey, params?: MessageParams) => translate(language, key, params);
    try {
        const upper = repeatFlag.toUpperCase();
        if (upper.startsWith("ERULE:")) {
            const label = upper.includes("NAME=FORGETTINGCURVE") ? t("repeat.display.ebbinghaus") : t("repeat.display.repeat");
            return { label, icon: "repeat" };
        }
        const rruleStr = repeatFlag.startsWith("RRULE:") ? repeatFlag.substring(6) : repeatFlag;
        const rules: Record<string, string> = {};
        for (const part of rruleStr.split(";")) {
            const [key, value] = part.split("=");
            if (key && value) rules[key] = value;
        }
        const ttSkip = (rules.TT_SKIP || "").toUpperCase();
        if (ttSkip.includes("OFFICIAL_WORKDAY")) return { label: t("repeat.display.officialHolidays"), icon: "repeat" };
        if (ttSkip.includes("HOLIDAY") && ttSkip.includes("WEEKEND")) return { label: t("repeat.display.officialWorkdays"), icon: "repeat" };
        const freq = rules.FREQ;
        const interval = parseInt(rules.INTERVAL || "1", 10) || 1;
        let text = "";
        switch (freq) {
            case "DAILY":
                text = interval === 1 ? t("repeat.display.daily") : t("repeat.display.everyDays", { interval });
                break;
            case "WEEKLY": {
                const byday = rules.BYDAY;
                if (byday) {
                    const dayMap: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
                    const days = byday.split(",")
                        .map((day) => dayMap[day] === undefined ? day : formatWeekdayShort(weekdayDate(dayMap[day]), language))
                        .join(t("repeat.display.daysJoin"));
                    text = interval === 1
                        ? t("repeat.display.weeklyOn", { days })
                        : t("repeat.display.everyWeeksOn", { interval, days });
                } else {
                    text = interval === 1 ? t("repeat.display.weekly") : t("repeat.display.everyWeeks", { interval });
                }
                break;
            }
            case "MONTHLY": {
                const bymonthday = rules.BYMONTHDAY;
                text = bymonthday
                    ? (interval === 1 ? t("repeat.display.monthlyOnDay", { day: bymonthday }) : t("repeat.display.everyMonthsOnDay", { interval, day: bymonthday }))
                    : (interval === 1 ? t("repeat.display.monthly") : t("repeat.display.everyMonths", { interval }));
                break;
            }
            case "YEARLY": {
                const bymonth = rules.BYMONTH;
                const bymonthday = rules.BYMONTHDAY;
                text = bymonth && bymonthday
                    ? (interval === 1
                        ? t("repeat.display.yearlyOn", { month: bymonth, day: bymonthday })
                        : t("repeat.display.everyYearsOn", { interval, month: bymonth, day: bymonthday }))
                    : (interval === 1 ? t("repeat.display.yearly") : t("repeat.display.everyYears", { interval }));
                break;
            }
            default:
                text = t("repeat.display.repeat");
        }
        return { label: text, icon: "repeat" };
    } catch (e) {
        return { label: t("repeat.display.repeat"), icon: "repeat" };
    }
}

export function safeDecode(str: string): string {
    if (!str) return "";
    try {
        if (typeof decodeURIComponent !== "undefined") {
            return decodeURIComponent(str);
        }
    } catch (e) { }
    if (typeof Buffer !== "undefined" && typeof Buffer.from === "function") {
        try {
            return Buffer.from(str, "base64").toString("utf8");
        } catch (e) { }
    }
    return "";
}
