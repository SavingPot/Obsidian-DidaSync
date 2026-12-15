import { strict as assert } from "assert";

const {
    applyChinaHolidayCache,
    isChinaRestDay,
    isChinaWorkday,
    normalizeChinaHolidayCache,
    parseChinaHolidayYearPayload
} = require("../src/chinaHolidays");
const {
    getChinaHolidayCheckIntervalMs,
    refreshChinaHolidayCache,
    shouldCheckChinaHolidays
} = require("../src/chinaHolidayService");

function day(year: number, month: number, date: number): Date {
    return new Date(year, month - 1, date);
}

function payload(year: number, days: any[]) {
    return { year, days };
}

// ---- parsing / normalization ----
const parsed = parseChinaHolidayYearPayload(payload(2028, [
    { date: "2028-01-02", isOffDay: false },
    { date: "2028-01-01", isOffDay: true }
]), 2028);
assert.deepEqual(parsed, [
    { date: "2028-01-01", isOffDay: true },
    { date: "2028-01-02", isOffDay: false }
]);
assert.throws(() => parseChinaHolidayYearPayload(payload(2028, []), 2028));
assert.throws(() => parseChinaHolidayYearPayload(payload(2027, [{ date: "2027-01-01", isOffDay: true }]), 2028));
assert.throws(() => parseChinaHolidayYearPayload(payload(2028, [{ date: "2028-02-30", isOffDay: true }]), 2028));
assert.throws(() => parseChinaHolidayYearPayload(payload(2028, [{ date: "2028-01-01", isOffDay: "yes" }]), 2028));
assert.throws(() => parseChinaHolidayYearPayload(payload(2028, [
    { date: "2028-01-01", isOffDay: true },
    { date: "2028-01-01", isOffDay: false }
]), 2028));

const normalized = normalizeChinaHolidayCache({
    lastCheckedAt: "2026-10-15T00:00:00.000Z",
    years: {
        "2028": {
            days: [
                { date: "2028-01-01", isOffDay: true },
                { date: "bad-date", isOffDay: true },
                { date: "2027-01-01", isOffDay: true }
            ],
            fetchedAt: "2026-10-15T00:00:00.000Z"
        },
        "not-a-year": { days: [{ date: "2028-01-01", isOffDay: true }] },
        "2029": { days: [] }
    }
});
assert.deepEqual(Object.keys(normalized.years), ["2028"]);
assert.deepEqual(normalized.years["2028"].days, [{ date: "2028-01-01", isOffDay: true }]);
assert.equal(normalized.lastCheckedAt, "2026-10-15T00:00:00.000Z");
assert.deepEqual(normalizeChinaHolidayCache(null).years, {});

// ---- applying cache over built-in snapshot ----
// Built-in 2026-01-04 is a makeup workday.
applyChinaHolidayCache(normalizeChinaHolidayCache(null));
assert.equal(isChinaWorkday(day(2026, 1, 4)), true);

// Remote data for 2026 overrides the built-in year as a whole.
applyChinaHolidayCache({
    lastCheckedAt: "2026-10-15T00:00:00.000Z",
    years: {
        "2026": {
            year: 2026,
            fetchedAt: "2026-10-15T00:00:00.000Z",
            days: [
                { date: "2026-01-04", isOffDay: true },
                { date: "2026-01-05", isOffDay: false }
            ]
        }
    }
});
assert.equal(isChinaWorkday(day(2026, 1, 4)), false);
assert.equal(isChinaWorkday(day(2026, 1, 5)), true);
// 2027 has no cached entry, so it keeps using the built-in snapshot.
assert.equal(isChinaWorkday(day(2027, 1, 31)), true);
// Years with no data fall back to weekends.
assert.equal(isChinaWorkday(day(2030, 1, 5)), false);
assert.equal(isChinaRestDay(day(2030, 1, 5)), true);
assert.equal(isChinaWorkday(day(2030, 1, 7)), true);

// Reset for repeatDays test isolation if modules are ever shared.
applyChinaHolidayCache(normalizeChinaHolidayCache(null));

// ---- refresh scheduling ----
const emptyCache = { years: {}, lastCheckedAt: "" };
assert.equal(getChinaHolidayCheckIntervalMs(emptyCache, day(2026, 10, 15)), 24 * 60 * 60 * 1000);
assert.equal(getChinaHolidayCheckIntervalMs(emptyCache, day(2026, 1, 15)), 24 * 60 * 60 * 1000);
assert.equal(getChinaHolidayCheckIntervalMs(emptyCache, day(2026, 4, 15)), 7 * 24 * 60 * 60 * 1000);

const checkedAt = new Date(2026, 9, 14, 12, 0, 0).toISOString();
assert.equal(shouldCheckChinaHolidays({ years: {}, lastCheckedAt: checkedAt }, day(2026, 10, 15)), false);
assert.equal(shouldCheckChinaHolidays({ years: {}, lastCheckedAt: checkedAt }, new Date(2026, 9, 16, 13, 0, 0)), true);

const recentCache = { years: {}, lastCheckedAt: new Date(2026, 9, 15, 12, 0, 0).toISOString() };
assert.equal(shouldCheckChinaHolidays(recentCache, new Date(2026, 9, 15, 20, 0, 0)), false);
assert.equal(shouldCheckChinaHolidays(recentCache, new Date(2026, 9, 16, 13, 0, 0)), true);

const fullCache = {
    lastCheckedAt: new Date(2026, 4, 1, 12, 0, 0).toISOString(),
    years: {
        "2026": { year: 2026, days: [{ date: "2026-01-01", isOffDay: true }], fetchedAt: "" },
        "2027": { year: 2027, days: [{ date: "2027-01-01", isOffDay: true }], fetchedAt: "" }
    }
};
assert.equal(getChinaHolidayCheckIntervalMs(fullCache, day(2026, 5, 2)), 30 * 24 * 60 * 60 * 1000);
assert.equal(shouldCheckChinaHolidays(fullCache, new Date(2026, 4, 20, 12, 0, 0)), false);
assert.equal(shouldCheckChinaHolidays(fullCache, new Date(2026, 5, 1, 12, 0, 0)), true);

// ---- refresh behavior ----
async function run() {
    let calls: string[] = [];
    const skipped = await refreshChinaHolidayCache({
        cache: recentCache,
        now: new Date(2026, 9, 15, 20, 0, 0),
        fetch: async (url: string) => {
            calls.push(url);
            return { status: 500, text: "" };
        }
    });
    assert.equal(skipped.checked, false);
    assert.equal(skipped.changed, false);
    assert.equal(calls.length, 0);

    const now = new Date(2026, 9, 15, 20, 0, 0);
    const fetched = await refreshChinaHolidayCache({
        cache: { years: {}, lastCheckedAt: "" },
        now,
        fetch: async (url: string) => {
            calls.push(url);
            if (url.includes("/2026.json")) {
                return {
                    status: 200,
                    text: JSON.stringify(payload(2026, [
                        { date: "2026-01-01", isOffDay: true },
                        { date: "2026-01-04", isOffDay: false }
                    ]))
                };
            }
            return { status: 404, text: "" };
        }
    });
    assert.equal(fetched.checked, true);
    assert.equal(fetched.changed, true);
    assert.deepEqual(fetched.updatedYears, [2026]);
    assert.deepEqual(fetched.missingYears, [2027]);
    assert.deepEqual(fetched.failedYears, []);
    assert.equal(fetched.cache.lastCheckedAt, now.toISOString());
    assert.equal(fetched.cache.years["2026"].days.length, 2);
    assert.equal(fetched.cache.years["2027"], undefined);
    assert.ok(calls.some((url) => url.includes("raw.githubusercontent.com")));
    assert.equal(calls.filter((url) => url.includes("/2027.json")).length, 2);

    // Same data again: timestamps update, but data is not marked changed.
    calls = [];
    const unchanged = await refreshChinaHolidayCache({
        cache: fetched.cache,
        now: new Date(2026, 10, 15, 20, 0, 0),
        force: true,
        fetch: async (url: string) => {
            calls.push(url);
            if (url.includes("/2026.json")) {
                return {
                    status: 200,
                    text: JSON.stringify(payload(2026, [
                        { date: "2026-01-01", isOffDay: true },
                        { date: "2026-01-04", isOffDay: false }
                    ]))
                };
            }
            return { status: 404, text: "" };
        }
    });
    assert.equal(unchanged.checked, true);
    assert.equal(unchanged.changed, false);
    assert.deepEqual(unchanged.updatedYears, []);
    assert.equal(unchanged.cache.years["2026"].fetchedAt, new Date(2026, 10, 15, 20, 0, 0).toISOString());

    // Primary mirror fails, jsDelivr fallback succeeds.
    const fallback = await refreshChinaHolidayCache({
        cache: { years: {}, lastCheckedAt: "" },
        now,
        fetch: async (url: string) => {
            if (url.includes("raw.githubusercontent.com")) throw new Error("blocked");
            if (url.includes("/2026.json")) {
                return {
                    status: 200,
                    text: JSON.stringify(payload(2026, [{ date: "2026-01-01", isOffDay: true }]))
                };
            }
            return { status: 404, text: "" };
        }
    });
    assert.equal(fallback.changed, true);
    assert.ok(fallback.cache.years["2026"].sourceUrl.includes("jsdelivr"));

    // Network failure keeps the old cache.
    const failed = await refreshChinaHolidayCache({
        cache: fetched.cache,
        now: new Date(2026, 10, 15, 20, 0, 0),
        force: true,
        fetch: async () => {
            throw new Error("offline");
        }
    });
    assert.equal(failed.checked, true);
    assert.equal(failed.changed, false);
    assert.deepEqual(failed.failedYears, [2026, 2027]);
    assert.deepEqual(failed.cache.years, fetched.cache.years);

    console.log("china holidays tests passed");
}

run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
