import test from "node:test";
import assert from "node:assert/strict";
import { EXTENDED_INSTRUMENTS, resolveExtendedInstrument } from "../src/standalone/extendedCatalog.ts";
import { STANDALONE_INSTRUMENTS, resolveInstrument } from "../src/standalone/marketData.ts";
import { isValidCustomSymbol } from "../src/lib/instruments.ts";
import { paperCurrencyFor, qtyUnitFor } from "../src/lib/replayTrading.ts";
import { parseTencentPayload, tencentUrl } from "../src/standalone/tencentData.ts";
import { timeframeFor } from "../src/standalone/timeframes.ts";

const NOW = Date.UTC(2026, 11, 27, 12, 0, 0);

test("extended catalog adds verified index, ETF, HK, US and global shortcuts", () => {
  assert.equal(EXTENDED_INSTRUMENTS.length, 28);
  assert.equal(STANDALONE_INSTRUMENTS.length, 119);
  assert.equal(resolveInstrument("SH000300")?.market, "cn_index");
  assert.equal(resolveInstrument("510300")?.market, "cn_etf");
  assert.equal(resolveInstrument("HK00700")?.min_timeframe, 1440);
  assert.equal(resolveInstrument("AAPL")?.tencent_symbol, "usAAPL.OQ");
  assert.equal(resolveInstrument("SPX")?.tencent_symbol, "usINX");
  assert.equal(resolveInstrument("600519")?.name, "贵州茅台");
});

test("custom HK and exchange-qualified US symbols resolve safely", () => {
  const hk = resolveExtendedInstrument("hk09988")!;
  const us = resolveExtendedInstrument("USIBM.N")!;
  assert.equal(hk.tencent_symbol, "hk09988");
  assert.equal(us.tencent_symbol, "usIBM.N");
  assert.equal(us.custom, true);
  assert.equal(isValidCustomSymbol("HK00700"), true);
  assert.equal(isValidCustomSymbol("USIBM.N"), true);
  assert.equal(isValidCustomSymbol("USIBM"), false);
});

test("daily-only markets reject minute URLs and retain non-A-share volume", () => {
  const hk = resolveInstrument("HK00700")!;
  assert.match(tencentUrl(hk, 5, "day_data", timeframeFor(1440)), /hk00700,day,,,5/);
  assert.throws(() => tencentUrl(hk, 5, "m5_data", timeframeFor(5)), /仅提供日线/);
  const parsed = parseTencentPayload({ code: 0, data: { hk00700: { day: [["2026-12-24", "356.8", "359", "361.6", "355.8", "10113183"]] } } }, "hk00700", NOW, timeframeFor(1440));
  assert.equal(parsed.rows[0].volume, 10113183);
  assert.equal(parsed.rows[0].close, 359);
});

test("global index response aliases and decimal precision are supported", () => {
  const parsed = parseTencentPayload({ code: 0, data: { "us.DJI": { day: [["2026-12-24", "50234.930", "50539.150", "50554.510", "50223.470", "12345"]] } } }, "usDJI", NOW, timeframeFor(1440), { priceDecimals: 3 });
  assert.equal(parsed.rows[0].close, 50539.15);
  assert.equal(parsed.rows[0].open, 50234.93);
  assert.equal(parsed.rows[0].volume, 12345);
});

test("new paper accounts use the correct currencies and training units", () => {
  assert.equal(paperCurrencyFor("hk_stock"), "HKD");
  assert.equal(paperCurrencyFor("us_stock"), "USD");
  assert.equal(paperCurrencyFor("cn_index"), "CNY");
  assert.equal(qtyUnitFor("cn_etf"), "股");
  assert.equal(qtyUnitFor("us_stock"), "股");
  assert.equal(qtyUnitFor("global_index"), "点");
});
