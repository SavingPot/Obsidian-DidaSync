import { formatWeekdayNarrow, formatWeekdayShort, MessageKey, MessageParams, ResolvedLanguage, translate } from "./i18n";

export type RelativeDateStyle = "weekday" | "days";

export interface RelativeDayLabelOptions {
    language: ResolvedLanguage;
    now?: Date;
    translate?: (key: MessageKey, params?: MessageParams) => string;
    style?: RelativeDateStyle;
}

function getCalendarDayNumber(date: Date): number {
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}

/** 目标日期相对基准日期差几天，按本地日历日计算（不受夏令时影响）。 */
export function calendarDayDiff(target: Date, base: Date): number {
    return getCalendarDayNumber(target) - getCalendarDayNumber(base);
}

function getCalendarWeekNumber(date: Date): number {
    const mondayOffset = (date.getDay() + 6) % 7;
    return Math.floor((getCalendarDayNumber(date) - mondayOffset) / 7);
}

function formatWeekdayName(date: Date, language: ResolvedLanguage): string {
    return language === "zh"
        ? `周${formatWeekdayNarrow(date, language)}`
        : formatWeekdayShort(date, language);
}

/**
 * 人类可读的日期标签：近日期用相对描述（今天/明天/后天/昨天/前天/大前天），
 * 本周 / 下周 / 上周默认用周几（`style: "days"` 时改为 `N 天后/前`），
 * 更远回退到 `M/D`。
 */
export function formatRelativeDayLabel(
    value: Date | string | null | undefined,
    options: RelativeDayLabelOptions
): string {
    if (!value) return "";
    const date = value instanceof Date ? new Date(value) : new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const now = options.now ? new Date(options.now) : new Date();
    if (Number.isNaN(now.getTime())) return "";
    const t = options.translate
        || ((key: MessageKey, params?: MessageParams) => translate(options.language, key, params));

    const diffDays = calendarDayDiff(date, now);
    if (diffDays === 0) return t("taskView.dueToday");
    if (diffDays === 1) return t("taskView.dueTomorrow");
    if (diffDays === 2) return t("taskView.dueDayAfterTomorrow");
    if (diffDays === -1) return t("taskView.dueYesterday");
    if (diffDays === -2) return t("taskView.dueDayBeforeYesterday");
    if (diffDays === -3) return t("taskView.dueThreeDaysAgo");

    const weekDiff = getCalendarWeekNumber(date) - getCalendarWeekNumber(now);
    if (weekDiff === 0 || weekDiff === 1 || weekDiff === -1) {
        if (options.style === "days") {
            return diffDays > 0
                ? t("taskView.dueInDays", { days: diffDays })
                : t("taskView.dueDaysAgo", { days: Math.abs(diffDays) });
        }
        const weekday = formatWeekdayName(date, options.language);
        if (weekDiff === 0) return weekday;
        if (weekDiff === 1) return t("taskView.weekdayNext", { weekday });
        return t("taskView.weekdayLast", { weekday });
    }
    return `${date.getMonth() + 1}/${date.getDate()}`;
}
