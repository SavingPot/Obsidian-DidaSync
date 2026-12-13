import { RRuleParser } from "./core/RRuleParser";
import { isChinaRestDay, isChinaWorkday } from "./chinaHolidays";

const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const DAY_MS = 24 * 60 * 60 * 1000;

function dayNumber(date: Date): number {
    return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

function weekStartDayNumber(day: number, weekStartDay: number): number {
    const weekday = new Date(day * DAY_MS).getUTCDay();
    return day - ((weekday - weekStartDay + 7) % 7);
}

function parseDaySet(value: string | undefined): Set<number> | null {
    if (!value) return null;
    const days = value.split(",")
        .map((part) => parseInt(part.trim(), 10))
        .filter((day) => Number.isFinite(day) && day >= 1 && day <= 31);
    return days.length > 0 ? new Set(days) : null;
}

function createCustomDateMatcher(flag: string, baseDay: number): ((date: Date) => boolean) | null {
    const match = flag.match(/BYDATE=([0-9,]+)/i);
    if (!match) return null;
    const days = new Set<number>();
    for (const raw of match[1].split(",")) {
        if (raw.length !== 8) continue;
        const year = parseInt(raw.slice(0, 4), 10);
        const month = parseInt(raw.slice(4, 6), 10);
        const day = parseInt(raw.slice(6, 8), 10);
        const parsed = new Date(year, month - 1, day);
        if (parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day) {
            days.add(dayNumber(parsed));
        }
    }
    if (days.size === 0) return null;
    return (date) => {
        const day = dayNumber(date);
        return day >= baseDay && days.has(day);
    };
}

function createEbbinghausMatcher(flag: string, baseDay: number): ((date: Date) => boolean) | null {
    // CYCLE 为 0 基阶段，后续复习间隔依次为 1/1/2/4/7/15 天。
    const match = flag.match(/CYCLE=(\d+)/i);
    const cycle = match ? parseInt(match[1], 10) : 0;
    const intervals = [1, 1, 2, 4, 7, 15];
    const offsets = new Set<number>();
    let sum = 0;
    for (let index = Math.max(0, cycle); index < intervals.length; index++) {
        sum += intervals[index];
        offsets.add(sum);
    }
    if (offsets.size === 0) return null;
    return (date) => offsets.has(dayNumber(date) - baseDay);
}

function createRRuleMatcher(flag: string, baseDate: Date, baseDay: number): ((date: Date) => boolean) | null {
    const rules = RRuleParser.parseRRule(flag);
    const frequency = String(rules.FREQ || "").toUpperCase();
    const interval = Math.max(1, parseInt(rules.INTERVAL || "1", 10) || 1);
    const baseWeekday = baseDate.getDay();
    const baseDayOfMonth = baseDate.getDate();
    const baseMonthIndex = baseDate.getFullYear() * 12 + baseDate.getMonth();
    const baseMonth = baseDate.getMonth() + 1;
    const baseYear = baseDate.getFullYear();

    const ttSkip = String(rules.TT_SKIP || "").toUpperCase();
    // 法定工作日 / 法定节假日：TT_SKIP 说明跳过哪些日子（工作日或休息日），
    // 节假日与调休数据见 chinaHolidays.ts。
    const restDayOnly = ttSkip.includes("OFFICIAL_WORKDAY");
    const workdayOnly = ttSkip.includes("HOLIDAY") || ttSkip.includes("WEEKEND");

    const byDay = rules.BYDAY
        ? new Set(rules.BYDAY.split(",")
            .map((code: string) => WEEKDAY_CODES.indexOf(code.trim().toUpperCase()))
            .filter((day: number) => day >= 0))
        : null;
    const byMonthDay = parseDaySet(rules.BYMONTHDAY);
    const byMonth = rules.BYMONTH
        ? new Set(rules.BYMONTH.split(",")
            .map((part: string) => parseInt(part.trim(), 10))
            .filter((month: number) => month >= 1 && month <= 12))
        : null;
    const weekStartDay = rules.WKST ? Math.max(0, WEEKDAY_CODES.indexOf(String(rules.WKST).toUpperCase())) : 1;
    const baseWeekStart = weekStartDayNumber(baseDay, weekStartDay);
    const monthDays = byMonthDay || new Set([baseDayOfMonth]);
    const weekdays = byDay || new Set([baseWeekday]);

    return (date) => {
        const day = dayNumber(date);
        if (day < baseDay) return false;

        if (restDayOnly || workdayOnly) {
            if (frequency === "DAILY" && (day - baseDay) % interval !== 0) return false;
            return restDayOnly ? isChinaRestDay(date) : isChinaWorkday(date);
        }

        switch (frequency) {
            case "DAILY":
                return (day - baseDay) % interval === 0;
            case "WEEKLY": {
                if (!weekdays.has(date.getDay())) return false;
                const weeks = Math.round((weekStartDayNumber(day, weekStartDay) - baseWeekStart) / 7);
                return weeks >= 0 && weeks % interval === 0;
            }
            case "MONTHLY": {
                const monthDiff = date.getFullYear() * 12 + date.getMonth() - baseMonthIndex;
                if (monthDiff < 0 || monthDiff % interval !== 0) return false;
                return monthDays.has(date.getDate());
            }
            case "YEARLY": {
                const yearDiff = date.getFullYear() - baseYear;
                if (yearDiff < 0 || yearDiff % interval !== 0) return false;
                if (byMonth ? !byMonth.has(date.getMonth() + 1) : date.getMonth() + 1 !== baseMonth) return false;
                return monthDays.has(date.getDate());
            }
            default:
                return false;
        }
    };
}

/**
 * 根据重复规则生成「某天是否会重复」的判断函数；无法识别时返回 null。
 * 只把 baseDate 当天及之后的日期视为重复日。
 */
export function createRepeatDayMatcher(repeatFlag: string | null | undefined, baseDate: Date): ((date: Date) => boolean) | null {
    const flag = (repeatFlag || "").trim();
    if (!flag) return null;
    const baseDay = dayNumber(baseDate);

    if (flag.toUpperCase().startsWith("ERULE:")) {
        if (/NAME=CUSTOM/i.test(flag)) return createCustomDateMatcher(flag, baseDay);
        if (/NAME=FORGETTINGCURVE/i.test(flag)) return createEbbinghausMatcher(flag, baseDay);
        return null;
    }
    if (!/^(RRULE:)?(FREQ=|TT_SKIP=)/i.test(flag)) return null;
    return createRRuleMatcher(flag, baseDate, baseDay);
}
