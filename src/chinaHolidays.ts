// 中国法定节假日与调休工作日（来源：国务院办公厅历年放假通知）。
// 远程数据按年从 holiday-cn 拉取并缓存在 settings；内置 2025–2027 仅作离线后备。
// 这里只用于「法定工作日 / 法定节假日」重复规则的日历预览；没有数据支撑的年份按周末近似。

export interface ChinaHolidayDay {
    date: string; // YYYY-MM-DD
    isOffDay: boolean;
}

export interface ChinaHolidayYearCache {
    year: number;
    days: ChinaHolidayDay[];
    fetchedAt: string;
    sourceUrl?: string;
}

export interface ChinaHolidayCache {
    years: Record<string, ChinaHolidayYearCache>;
    lastCheckedAt: string;
}

interface ChinaHolidayYearSets {
    holidays: Set<string>;
    workdays: Set<string>;
}

const BUILTIN_HOLIDAY_DATES = [
    // 2025
    "2025-01-01",
    "2025-01-28", "2025-01-29", "2025-01-30", "2025-01-31",
    "2025-02-01", "2025-02-02", "2025-02-03", "2025-02-04",
    "2025-04-04", "2025-04-05", "2025-04-06",
    "2025-05-01", "2025-05-02", "2025-05-03", "2025-05-04", "2025-05-05",
    "2025-05-31", "2025-06-01", "2025-06-02",
    "2025-10-01", "2025-10-02", "2025-10-03", "2025-10-04",
    "2025-10-05", "2025-10-06", "2025-10-07", "2025-10-08",
    // 2026
    "2026-01-01", "2026-01-02", "2026-01-03",
    "2026-02-15", "2026-02-16", "2026-02-17", "2026-02-18", "2026-02-19",
    "2026-02-20", "2026-02-21", "2026-02-22", "2026-02-23",
    "2026-04-04", "2026-04-05", "2026-04-06",
    "2026-05-01", "2026-05-02", "2026-05-03", "2026-05-04", "2026-05-05",
    "2026-06-19", "2026-06-20", "2026-06-21",
    "2026-09-25", "2026-09-26", "2026-09-27",
    "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04",
    "2026-10-05", "2026-10-06", "2026-10-07",
    // 2027
    "2027-01-01", "2027-01-02", "2027-01-03",
    "2027-02-05", "2027-02-06", "2027-02-07", "2027-02-08", "2027-02-09",
    "2027-02-10", "2027-02-11", "2027-02-12", "2027-02-13",
    "2027-04-03", "2027-04-04", "2027-04-05",
    "2027-05-01", "2027-05-02", "2027-05-03", "2027-05-04", "2027-05-05",
    "2027-06-09",
    "2027-09-15",
    "2027-10-01", "2027-10-02", "2027-10-03", "2027-10-04",
    "2027-10-05", "2027-10-06", "2027-10-07"
];

const BUILTIN_WORKDAY_DATES = [
    // 2025
    "2025-01-26", "2025-02-08", "2025-04-27", "2025-09-28", "2025-10-11",
    // 2026
    "2026-01-04", "2026-02-14", "2026-02-28", "2026-05-09", "2026-09-20", "2026-10-10",
    // 2027
    "2027-01-31", "2027-02-14", "2027-05-08", "2027-09-26", "2027-10-09"
];

function dateKeyYear(key: string): number {
    return parseInt(key.slice(0, 4), 10);
}

function isValidDateKey(value: unknown, expectedYear?: number): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const year = parseInt(value.slice(0, 4), 10);
    const month = parseInt(value.slice(5, 7), 10);
    const day = parseInt(value.slice(8, 10), 10);
    if (expectedYear !== undefined && year !== expectedYear) return false;
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return parsed.getUTCFullYear() === year
        && parsed.getUTCMonth() === month - 1
        && parsed.getUTCDate() === day;
}

function addDateToYearSets(target: Map<number, ChinaHolidayYearSets>, key: string, kind: "holiday" | "workday"): void {
    const year = dateKeyYear(key);
    let sets = target.get(year);
    if (!sets) {
        sets = { holidays: new Set<string>(), workdays: new Set<string>() };
        target.set(year, sets);
    }
    if (kind === "holiday") sets.holidays.add(key);
    else sets.workdays.add(key);
}

function buildBuiltinYearSets(): Map<number, ChinaHolidayYearSets> {
    const result = new Map<number, ChinaHolidayYearSets>();
    BUILTIN_HOLIDAY_DATES.forEach((key) => addDateToYearSets(result, key, "holiday"));
    BUILTIN_WORKDAY_DATES.forEach((key) => addDateToYearSets(result, key, "workday"));
    return result;
}

function buildYearSetsFromDays(days: ChinaHolidayDay[]): ChinaHolidayYearSets {
    const holidays = new Set<string>();
    const workdays = new Set<string>();
    days.forEach((day) => {
        if (day.isOffDay) holidays.add(day.date);
        else workdays.add(day.date);
    });
    return { holidays, workdays };
}

const BUILTIN_YEARS = buildBuiltinYearSets();
let effectiveYears: Map<number, ChinaHolidayYearSets> = new Map(BUILTIN_YEARS);

/** 空缓存，用于 DEFAULT_SETTINGS / 数据缺失时。 */
export function createEmptyChinaHolidayCache(): ChinaHolidayCache {
    return { years: {}, lastCheckedAt: "" };
}

/** 宽松清洗设置里读出的缓存，丢掉格式不合法的年份和日期。 */
export function normalizeChinaHolidayCache(raw: any): ChinaHolidayCache {
    const result = createEmptyChinaHolidayCache();
    if (!raw || typeof raw !== "object") return result;
    if (typeof raw.lastCheckedAt === "string" && Number.isFinite(Date.parse(raw.lastCheckedAt))) {
        result.lastCheckedAt = raw.lastCheckedAt;
    }
    const rawYears = raw.years && typeof raw.years === "object" && !Array.isArray(raw.years) ? raw.years : null;
    if (!rawYears) return result;
    Object.keys(rawYears).forEach((key) => {
        const year = Number(key);
        if (!Number.isInteger(year) || year < 1900 || year > 3000) return;
        const entry = rawYears[key];
        if (!entry || typeof entry !== "object" || !Array.isArray(entry.days)) return;
        const byDate = new Map<string, boolean>();
        entry.days.forEach((item: any) => {
            if (!item || typeof item !== "object") return;
            if (!isValidDateKey(item.date, year) || typeof item.isOffDay !== "boolean") return;
            byDate.set(item.date, item.isOffDay);
        });
        if (byDate.size === 0) return;
        const days = Array.from(byDate.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([date, isOffDay]) => ({ date, isOffDay }));
        const fetchedAt = typeof entry.fetchedAt === "string" && Number.isFinite(Date.parse(entry.fetchedAt))
            ? entry.fetchedAt
            : "";
        const sourceUrl = typeof entry.sourceUrl === "string" && entry.sourceUrl.trim()
            ? entry.sourceUrl.trim()
            : undefined;
        result.years[String(year)] = {
            year,
            days,
            fetchedAt,
            ...(sourceUrl ? { sourceUrl } : {})
        };
    });
    return result;
}

/** 严格解析 holiday-cn 的按年 JSON；格式不符合预期时抛错，由调用方回退。 */
export function parseChinaHolidayYearPayload(payload: any, expectedYear: number): ChinaHolidayDay[] {
    if (!payload || typeof payload !== "object") {
        throw new Error("holiday payload is not an object");
    }
    if (Number(payload.year) !== expectedYear) {
        throw new Error(`holiday payload year ${payload.year} does not match ${expectedYear}`);
    }
    if (!Array.isArray(payload.days)) {
        throw new Error("holiday payload days is not an array");
    }
    const byDate = new Map<string, boolean>();
    payload.days.forEach((item: any, index: number) => {
        if (!item || typeof item !== "object") {
            throw new Error(`holiday day #${index} is not an object`);
        }
        if (!isValidDateKey(item.date, expectedYear)) {
            throw new Error(`holiday day #${index} has invalid date: ${String(item.date)}`);
        }
        if (typeof item.isOffDay !== "boolean") {
            throw new Error(`holiday day #${index} has invalid isOffDay`);
        }
        const existing = byDate.get(item.date);
        if (existing !== undefined && existing !== item.isOffDay) {
            throw new Error(`holiday day ${item.date} has conflicting isOffDay values`);
        }
        byDate.set(item.date, item.isOffDay);
    });
    if (byDate.size === 0) {
        throw new Error("holiday payload has no days");
    }
    return Array.from(byDate.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, isOffDay]) => ({ date, isOffDay }));
}

/** 应用缓存中的按年数据；缺失的年份继续用内置后备。 */
export function applyChinaHolidayCache(cache: ChinaHolidayCache | null | undefined): void {
    const normalized = normalizeChinaHolidayCache(cache);
    const next = new Map<number, ChinaHolidayYearSets>();
    BUILTIN_YEARS.forEach((sets, year) => {
        next.set(year, {
            holidays: new Set(sets.holidays),
            workdays: new Set(sets.workdays)
        });
    });
    Object.keys(normalized.years).forEach((key) => {
        const entry = normalized.years[key];
        next.set(entry.year, buildYearSetsFromDays(entry.days));
    });
    effectiveYears = next;
}

function localKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

/** 是否为中国法定工作日：调休上班日算工作日，法定节假日不算。 */
export function isChinaWorkday(date: Date): boolean {
    const key = localKey(date);
    const sets = effectiveYears.get(date.getFullYear());
    if (sets) {
        if (sets.workdays.has(key)) return true;
        if (sets.holidays.has(key)) return false;
    }
    const weekday = date.getDay();
    return weekday !== 0 && weekday !== 6;
}

/** 是否为中国法定休息日（非工作日）。 */
export function isChinaRestDay(date: Date): boolean {
    return !isChinaWorkday(date);
}
