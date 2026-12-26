import test from "node:test";
import assert from "node:assert/strict";
import { intervalLabel, parseOfflineCsv, parseOfflineTime } from "../src/standalone/offlineData.ts";

const options = { fileName: "gold-5m.csv", symbol: "XAUUSD", market: "xauusd" as const };

test("offline CSV parses quoted headers, sorts rows and keeps the last duplicate", () => {
  const csv = `time,open,high,low,close\n"2024-01-02 09:10",103,104,102,103.5\n"2024-01-02 09:00",100,102,99,101\n"2024-01-02 09:00",100,103,99,102\n`;
  const result = parseOfflineCsv(csv, options);
  assert.equal(result.bars.length, 2);
  assert.equal(result.meta.duplicates, 1);
  assert.equal(result.bars[0].close, 102);
  assert.deepEqual(result.bars.map((b) => b.ts), ["2024-01-02 09:00", "2024-01-02 09:10"]);
  assert.equal(result.intervalMinutes, 10);
  assert.equal(result.instrument.provider, "offline_csv");
});

test("offline CSV rejects inconsistent OHLC rows without losing valid history", () => {
  const csv = `datetime,open,high,low,close\n2024-01-02T09:00:00,100,102,99,101\nbad time,100,102,99,101\n2024-01-02T09:05:00,101,100,103,102\n2024-01-02T09:10:00,102,104,101,103\n`;
  const result = parseOfflineCsv(csv, options);
  assert.equal(result.bars.length, 2);
  assert.equal(result.meta.skipped, 2);
  assert.ok(result.bars.every((b) => b.is_complete));
});

test("offline CSV supports Chinese headers, split date/time and hourly detection", () => {
  const csv = `日期;时间;开盘价;最高价;最低价;收盘价\n2024/01/02;09:00;100;102;99;101\n2024/01/02;10:00;101;103;100;102\n`;
  const result = parseOfflineCsv(csv, { fileName: "黄金小时.csv", market: "xauusd" });
  assert.equal(result.bars.length, 2);
  assert.equal(result.intervalMinutes, 60);
  assert.equal(intervalLabel(result.intervalMinutes), "1H");
  assert.equal(result.bars[1].session_date, "2024-01-02");
});

test("offline timestamps accept compact, epoch and explicit UTC formats", () => {
  assert.equal(parseOfflineTime("20240102093000"), "2024-01-02 09:30");
  assert.equal(parseOfflineTime("1704159900"), "2024-01-02 09:45");
  assert.equal(parseOfflineTime("2024-01-02T01:30:00Z"), "2024-01-02 09:30");
  assert.equal(parseOfflineTime("2024-02-30 09:30"), null);
});

test("offline CSV gives actionable errors for missing columns and tiny files", () => {
  assert.throws(() => parseOfflineCsv("time,open,close\n2024-01-02,1,2", options), /缺少 OHLC 列/);
  assert.throws(() => parseOfflineCsv("time,open,high,low,close\n2024-01-02,1,2,1,2", options), /不足 2 根/);
});

test("Wind historical OHLC headers prefer transaction timestamp over trade date", () => {
  const csv = `Wind代码,历史开盘价,历史最高价,历史收盘价,历史最低价,交易时间,日期\nAU01.SHF,619.32,619.38,619.02,618.62,2024-12-25T21:05:00+08:00,20241226\nAU01.SHF,619.04,619.06,618.94,618.82,2024-12-25T21:10:00+08:00,20241226\n`;
  const result = parseOfflineCsv(csv, { fileName: "wind.csv", market: "cn_futures" });
  assert.equal(result.bars.length, 2);
  assert.deepEqual(result.bars.map((b) => b.ts), ["2024-12-25 21:05", "2024-12-25 21:10"]);
  assert.equal(result.bars[0].high, 619.38);
});
