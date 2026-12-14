import { strict as assert } from "assert";

const { addDays, nextMonday, startOfDay } = require("../src/dateUtils");

const base = new Date(2026, 11, 14, 15, 30, 45, 123);
const start = startOfDay(base);
assert.equal(start.getHours(), 0);
assert.equal(start.getMinutes(), 0);
assert.equal(start.getSeconds(), 0);
assert.equal(start.getMilliseconds(), 0);
assert.equal(start.getDate(), 14);
assert.equal(base.getHours(), 15);

assert.equal(addDays(new Date(2026, 11, 31), 1).getMonth(), 0);
assert.equal(addDays(new Date(2026, 11, 31), 1).getFullYear(), 2027);
assert.equal(addDays(new Date(2026, 0, 5), -1).getDate(), 4);

// 2026-01-05 是周一：周一取 7 天后，其余日子取本周或下周的周一。
const monday = new Date(2026, 0, 5);
assert.equal(nextMonday(monday).getDate(), 12);
assert.equal(nextMonday(new Date(2026, 0, 6)).getDate(), 12);
assert.equal(nextMonday(new Date(2026, 0, 11)).getDate(), 12);
assert.equal(nextMonday(new Date(2026, 0, 12)).getDate(), 19);

console.log("date utils tests passed");
