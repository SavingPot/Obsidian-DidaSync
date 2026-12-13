import { strict as assert } from "assert";

const { createRepeatDayMatcher } = require("../src/repeatDays");
const { isChinaWorkday, isChinaRestDay } = require("../src/chinaHolidays");

function day(year: number, month: number, date: number): Date {
    return new Date(year, month - 1, date);
}

function matcher(flag: string | null, base: Date) {
    const match = createRepeatDayMatcher(flag, base);
    assert.ok(match, `matcher expected for ${flag}`);
    return match!;
}

const dailyBase = day(2026, 12, 13); // 周日
assert.equal(matcher("RRULE:FREQ=DAILY;INTERVAL=1", dailyBase)(day(2026, 12, 13)), true);
assert.equal(matcher("RRULE:FREQ=DAILY;INTERVAL=1", dailyBase)(day(2026, 12, 14)), true);
assert.equal(matcher("RRULE:FREQ=DAILY;INTERVAL=1", dailyBase)(day(2026, 12, 12)), false);
assert.equal(matcher("RRULE:FREQ=DAILY;INTERVAL=2", dailyBase)(day(2026, 12, 15)), true);
assert.equal(matcher("RRULE:FREQ=DAILY;INTERVAL=2", dailyBase)(day(2026, 12, 14)), false);

const weeklySunday = matcher("RRULE:FREQ=WEEKLY;WKST=SU;INTERVAL=1;BYDAY=SU", dailyBase);
assert.equal(weeklySunday(day(2026, 12, 20)), true);
assert.equal(weeklySunday(day(2026, 12, 19)), false);
assert.equal(weeklySunday(day(2026, 12, 27)), true);

const weeklyWorkdays = matcher("RRULE:FREQ=WEEKLY;WKST=SU;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR", dailyBase);
assert.equal(weeklyWorkdays(day(2026, 12, 14)), true);
assert.equal(weeklyWorkdays(day(2026, 12, 19)), false);

const monthly31 = matcher("RRULE:FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=31", day(2027, 1, 31));
assert.equal(monthly31(day(2027, 1, 31)), true);
assert.equal(monthly31(day(2027, 2, 28)), false);
assert.equal(monthly31(day(2027, 3, 31)), true);
assert.equal(monthly31(day(2027, 4, 30)), false);

const yearly = matcher("RRULE:FREQ=YEARLY;INTERVAL=1;BYMONTH=12;BYMONTHDAY=13", dailyBase);
assert.equal(yearly(day(2026, 12, 13)), true);
assert.equal(yearly(day(2027, 12, 13)), true);
assert.equal(yearly(day(2027, 12, 14)), false);

// 法定节假日 = 非工作日：周末 + 法定假日，调休上班日照常工作
const statutoryHolidays = matcher("RRULE:FREQ=DAILY;INTERVAL=1;TT_SKIP=OFFICIAL_WORKDAY", dailyBase);
assert.equal(statutoryHolidays(day(2026, 12, 19)), true);
assert.equal(statutoryHolidays(day(2026, 12, 20)), true);
assert.equal(statutoryHolidays(day(2026, 12, 21)), false);
assert.equal(statutoryHolidays(day(2027, 1, 1)), true);
assert.equal(statutoryHolidays(day(2027, 1, 4)), false);
assert.equal(statutoryHolidays(day(2027, 1, 31)), false);
assert.equal(statutoryHolidays(day(2027, 2, 5)), true);

// 法定工作日 = 工作日：含调休上班日，跳过法定假日
const statutoryWorkdays = matcher("RRULE:FREQ=DAILY;INTERVAL=1;TT_SKIP=HOLIDAY,WEEKEND", dailyBase);
assert.equal(statutoryWorkdays(day(2026, 12, 14)), true);
assert.equal(statutoryWorkdays(day(2026, 12, 19)), false);
assert.equal(statutoryWorkdays(day(2027, 1, 4)), true);
assert.equal(statutoryWorkdays(day(2027, 1, 31)), true);
assert.equal(statutoryWorkdays(day(2027, 1, 1)), false);

// 艾宾浩斯：从基准日按 1/1/2/4/7/15 天累计
const ebbinghaus = matcher("ERULE:NAME=FORGETTINGCURVE;CYCLE=0", dailyBase);
assert.equal(ebbinghaus(day(2026, 12, 14)), true);
assert.equal(ebbinghaus(day(2026, 12, 15)), true);
assert.equal(ebbinghaus(day(2026, 12, 16)), false);
assert.equal(ebbinghaus(day(2026, 12, 17)), true);
assert.equal(ebbinghaus(day(2026, 12, 21)), true);
assert.equal(ebbinghaus(day(2026, 12, 28)), true);
assert.equal(ebbinghaus(day(2027, 1, 12)), true);

// 自定义日期（ERULE BYDATE=YYYYMMDD）
const custom = matcher("ERULE:NAME=CUSTOM;BYDATE=20261212,20270101,20270115", dailyBase);
assert.equal(custom(day(2026, 12, 12)), false);
assert.equal(custom(day(2027, 1, 1)), true);
assert.equal(custom(day(2027, 1, 15)), true);
assert.equal(custom(day(2027, 1, 16)), false);

assert.equal(createRepeatDayMatcher("", dailyBase), null);
assert.equal(createRepeatDayMatcher(null, dailyBase), null);
assert.equal(createRepeatDayMatcher("ERULE:NAME=UNKNOWN", dailyBase), null);
const unknownFreq = matcher("RRULE:FREQ=HOURLY", dailyBase);
assert.equal(unknownFreq(day(2026, 12, 14)), false);

assert.equal(isChinaWorkday(day(2026, 1, 4)), true);
assert.equal(isChinaWorkday(day(2026, 1, 1)), false);
assert.equal(isChinaWorkday(day(2026, 12, 19)), false);
assert.equal(isChinaWorkday(day(2026, 12, 14)), true);
assert.equal(isChinaWorkday(day(2027, 1, 31)), true);
assert.equal(isChinaRestDay(day(2027, 2, 5)), true);

console.log("repeat days tests passed");
