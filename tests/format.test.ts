import test from "node:test";
import assert from "node:assert/strict";
import {
  barTimeSec,
  fmtClock,
  fmtDate,
  fmtDateTime,
  fmtMonth,
  fmtMonthDay,
  fmtPlainPriceDigits,
  fmtPriceDigits,
  fmtShort,
  fmtYear,
  parseBarTimeMs,
  weekdayCN,
} from "../src/lib/format.ts";

test("parseBarTimeMs treats naive strings as Beijing UTC+8 and honors explicit zones", () => {
  const expected = Date.parse("2026-12-02T09:00:00+08:00");
  assert.equal(parseBarTimeMs("2026-12-02 09:00"), expected);
  assert.equal(parseBarTimeMs("2026-12-02T09:00"), expected);
  assert.equal(parseBarTimeMs("2026-12-02 09:00:30"), expected + 30_000);
  assert.equal(parseBarTimeMs("2026-12-02T01:00:00.000Z"), expected);
  assert.equal(parseBarTimeMs("2026-12-02 09:00:00+08:00"), expected);
  assert.ok(Number.isNaN(parseBarTimeMs("bad")));
  assert.ok(Number.isNaN(parseBarTimeMs("")));
  assert.ok(Number.isNaN(parseBarTimeMs("2026-02-30 09:00")));
  assert.ok(Number.isNaN(parseBarTimeMs("2026-12-02 25:00")));
});

test("string date formatters render Beijing wall clock regardless of browser TZ", () => {
  const ts = "2026-12-02 09:00";
  assert.equal(fmtShort(ts), "12-02 09:00");
  assert.equal(fmtDateTime(ts), "2026-12-02 09:00");
  assert.equal(fmtClock(ts), "09:00");
  assert.equal(fmtDate(ts), "2026-12-02");
  assert.equal(fmtMonthDay(ts), "12/02");
  assert.equal(fmtYear(ts), "2026");
  assert.equal(fmtMonth(ts), "12月");
  assert.equal(weekdayCN(ts), "周三");
  assert.equal(fmtShort("2026-12-02T01:00:00.000Z"), "12-02 09:00");
  const epochMs = Date.parse("2026-12-02T01:00:00.000Z");
  assert.equal(fmtShort(epochMs), "12-02 09:00");
  assert.equal(barTimeSec(ts), epochMs / 1000);
  assert.equal(fmtShort("not-a-date"), "—");
});

test("variable-decimal price formatters keep separator style and guard non-finite values", () => {
  assert.equal(fmtPriceDigits(1234.5, 3), "1,234.500");
  assert.equal(fmtPriceDigits(12, 0), "12");
  assert.equal(fmtPlainPriceDigits(1234.5, 3), "1234.500");
  assert.equal(fmtPlainPriceDigits(12, 0), "12");
  assert.equal(fmtPriceDigits(null, 3), "—");
  assert.equal(fmtPriceDigits(Number.NaN, 3), "—");
  assert.equal(fmtPlainPriceDigits(undefined, 3), "—");
  assert.equal(fmtPlainPriceDigits(Infinity, 3), "—");
});
