import test from "node:test";
import assert from "node:assert/strict";
import { aggregateRows, stateKeyFor, timeframeFor } from "../src/standalone/timeframes.ts";
import { parseTradingVuePayload, rowsToBars, tradingVueUrl } from "../src/standalone/tvData.ts";
import { parseTencentPayload, tencentUrl } from "../src/standalone/tencentData.ts";
import { resolveInstrument } from "../src/standalone/marketData.ts";

const gold = resolveInstrument("XAUUSD")!;
const stock = resolveInstrument("600519")!;

test("TradingVue URLs select native 15m, 60m and daily periods", () => {
  for (const minutes of [5, 15, 60, 1440] as const) {
    const tf = timeframeFor(minutes);
    const url = new URL(tradingVueUrl(gold, 100, tf));
    assert.equal(url.searchParams.get("period"), tf.tvPeriod);
    assert.equal(url.searchParams.get("type"), tf.tvType);
  }
});

test("TradingVue daily gold dates stay on their trading date without a session badge", () => {
  const body = { code: 200, data: { kline: [[20261224, 100, 110, 90, 105, 1000, 20261224]] } };
  const parsed = parseTradingVuePayload(body, { athensWallTime: true, nowMs: Date.UTC(2026, 11, 25) });
  assert.equal(parsed.rows[0].time, "2026-12-24 00:00");
  const bars = rowsToBars(parsed.rows, { athensGold: true, nowMs: Date.UTC(2026, 11, 25), intervalMinutes: 1440 });
  assert.equal(bars[0].session_date, "2026-12-24");
  assert.equal(bars[0].gold_session, null);
});

test("Tencent URLs and parser select m15, m60 and daily arrays", () => {
  for (const minutes of [15, 60, 1440] as const) {
    const tf = timeframeFor(minutes);
    const url = new URL(tencentUrl(stock, 320, "cb", tf));
    assert.ok(url.searchParams.get("param")?.includes(`,${tf.tencentPeriod},`));
    assert.equal(url.pathname.includes("/kline/kline"), minutes === 1440);
  }
  const daily = { code: 0, data: { sh600519: { day: [["2026-12-25", "100", "105", "110", "95", "20"]] } } };
  const parsed = parseTencentPayload(daily, "sh600519", Date.UTC(2026, 11, 26), timeframeFor(1440));
  assert.equal(parsed.rows[0].time, "2026-12-25 00:00");
  assert.equal(parsed.rows[0].high, 110);
  assert.equal(parsed.rows[0].close, 105);
});

test("local rows aggregate OHLC and volume into 15m, hourly and daily bars", () => {
  const rows = [
    { time: "2024-01-02 09:00", open: 100, high: 103, low: 99, close: 102, volume: 10 },
    { time: "2024-01-02 09:05", open: 102, high: 108, low: 101, close: 106, volume: 20 },
    { time: "2024-01-02 09:10", open: 106, high: 107, low: 98, close: 101, volume: 30 },
    { time: "2024-01-02 09:15", open: 101, high: 104, low: 100, close: 103, volume: 40 },
  ];
  const fifteen = aggregateRows(rows, 15);
  assert.equal(fifteen.length, 2);
  assert.deepEqual(fifteen[0], { time: "2024-01-02 09:00", open: 100, high: 108, low: 98, close: 101, volume: 60 });
  const hourly = aggregateRows(rows, 60);
  assert.equal(hourly.length, 1);
  assert.equal(hourly[0].high, 108);
  assert.equal(hourly[0].low, 98);
  assert.equal(hourly[0].close, 103);
  assert.equal(aggregateRows(rows, 1440)[0].volume, 100);
});

test("state keys preserve legacy 5m storage and isolate other periods", () => {
  assert.equal(stateKeyFor("XAUUSD", 5), "XAUUSD");
  assert.equal(stateKeyFor("XAUUSD", 15), "XAUUSD:TF15");
  assert.equal(stateKeyFor("XAUUSD", 1440), "XAUUSD:TF1440");
});
