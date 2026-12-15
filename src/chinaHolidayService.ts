// 法定节假日远程数据的抓取与刷新调度（纯函数，方便单测；网络实现由 main.ts 注入）。
import {
    ChinaHolidayCache,
    ChinaHolidayDay,
    normalizeChinaHolidayCache,
    parseChinaHolidayYearPayload
} from "./chinaHolidays";

const DAY_MS = 24 * 60 * 60 * 1000;
const FREQUENT_CHECK_INTERVAL_MS = DAY_MS;
const WEEKLY_CHECK_INTERVAL_MS = 7 * DAY_MS;
const MONTHLY_CHECK_INTERVAL_MS = 30 * DAY_MS;

/** 主源 + 国内网络更易访问的 jsDelivr 镜像。 */
export function getChinaHolidaySourceUrls(year: number): string[] {
    return [
        `https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`,
        `https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/${year}.json`
    ];
}

export interface ChinaHolidayHttpResponse {
    status: number;
    text: string;
}

export type ChinaHolidayHttpFetch = (url: string) => Promise<ChinaHolidayHttpResponse>;

export interface ChinaHolidayRefreshOptions {
    cache: ChinaHolidayCache | null | undefined;
    now: Date;
    fetch: ChinaHolidayHttpFetch;
    force?: boolean;
}

export interface ChinaHolidayRefreshOutcome {
    cache: ChinaHolidayCache;
    checked: boolean;
    changed: boolean;
    updatedYears: number[];
    missingYears: number[];
    failedYears: number[];
}

type YearFetchResult =
    | { status: "ok"; days: ChinaHolidayDay[]; sourceUrl: string }
    | { status: "missing" }
    | { status: "error"; message: string };

function hasHolidayYear(cache: ChinaHolidayCache, year: number): boolean {
    const entry = cache.years[String(year)];
    return !!entry && Array.isArray(entry.days) && entry.days.length > 0;
}

/** 只刷新当年和下一年；历史年份视为已经固定。 */
export function getChinaHolidayTargetYears(now: Date): number[] {
    const currentYear = now.getFullYear();
    return [currentYear, currentYear + 1];
}

/**
 * 缺少当年 / 下一年数据时：10 月至次年 1 月每天检查一次，其余月份每周一次；
 * 当年和下一年都已有数据后，每月兜底刷新一次。
 */
export function getChinaHolidayCheckIntervalMs(cache: ChinaHolidayCache | null | undefined, now: Date): number {
    const normalized = normalizeChinaHolidayCache(cache);
    const currentYear = now.getFullYear();
    const missingTarget = !hasHolidayYear(normalized, currentYear) || !hasHolidayYear(normalized, currentYear + 1);
    if (!missingTarget) return MONTHLY_CHECK_INTERVAL_MS;
    const month = now.getMonth() + 1;
    return month >= 10 || month === 1 ? FREQUENT_CHECK_INTERVAL_MS : WEEKLY_CHECK_INTERVAL_MS;
}

export function shouldCheckChinaHolidays(cache: ChinaHolidayCache | null | undefined, now: Date): boolean {
    const normalized = normalizeChinaHolidayCache(cache);
    if (!normalized.lastCheckedAt) return true;
    const lastChecked = Date.parse(normalized.lastCheckedAt);
    if (!Number.isFinite(lastChecked)) return true;
    const elapsed = now.getTime() - lastChecked;
    if (elapsed < 0) return true;
    return elapsed >= getChinaHolidayCheckIntervalMs(normalized, now);
}

function areHolidayDaysEqual(a: ChinaHolidayDay[], b: ChinaHolidayDay[]): boolean {
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index++) {
        if (a[index].date !== b[index].date || a[index].isOffDay !== b[index].isOffDay) return false;
    }
    return true;
}

async function fetchChinaHolidayYear(year: number, httpFetch: ChinaHolidayHttpFetch): Promise<YearFetchResult> {
    let missingCount = 0;
    let errorMessage = "";
    const urls = getChinaHolidaySourceUrls(year);
    for (const url of urls) {
        try {
            const response = await httpFetch(url);
            if (response.status === 404) {
                missingCount += 1;
                continue;
            }
            if (response.status < 200 || response.status >= 300) {
                errorMessage = `HTTP ${response.status} (${url})`;
                continue;
            }
            const payload = JSON.parse(response.text);
            const days = parseChinaHolidayYearPayload(payload, year);
            return { status: "ok", days, sourceUrl: url };
        } catch (error: any) {
            errorMessage = error && error.message ? String(error.message) : String(error);
        }
    }
    if (missingCount === urls.length) return { status: "missing" };
    return { status: "error", message: errorMessage || "holiday data request failed" };
}

export async function refreshChinaHolidayCache(options: ChinaHolidayRefreshOptions): Promise<ChinaHolidayRefreshOutcome> {
    const normalized = normalizeChinaHolidayCache(options.cache);
    if (!options.force && !shouldCheckChinaHolidays(normalized, options.now)) {
        return {
            cache: normalized,
            checked: false,
            changed: false,
            updatedYears: [],
            missingYears: [],
            failedYears: []
        };
    }

    const nowIso = options.now.toISOString();
    const next: ChinaHolidayCache = {
        years: { ...normalized.years },
        lastCheckedAt: nowIso
    };
    const targetYears = getChinaHolidayTargetYears(options.now);
    const fetched = await Promise.all(targetYears.map(async (year) => ({
        year,
        result: await fetchChinaHolidayYear(year, options.fetch)
    })));

    const updatedYears: number[] = [];
    const missingYears: number[] = [];
    const failedYears: number[] = [];
    let changed = false;

    fetched.forEach(({ year, result }) => {
        if (result.status === "ok") {
            const existing = normalized.years[String(year)];
            const yearChanged = !existing || !areHolidayDaysEqual(existing.days, result.days);
            next.years[String(year)] = {
                year,
                days: result.days,
                fetchedAt: nowIso,
                sourceUrl: result.sourceUrl
            };
            if (yearChanged) {
                changed = true;
                updatedYears.push(year);
            }
        } else if (result.status === "missing") {
            missingYears.push(year);
        } else {
            failedYears.push(year);
        }
    });

    updatedYears.sort((a, b) => a - b);
    missingYears.sort((a, b) => a - b);
    failedYears.sort((a, b) => a - b);

    return {
        cache: next,
        checked: true,
        changed,
        updatedYears,
        missingYears,
        failedYears
    };
}
