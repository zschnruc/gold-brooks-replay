import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolveInstrument } from "../src/standalone/marketData.ts";
import { resolveExtendedInstrument } from "../src/standalone/extendedCatalog.ts";
import { isValidCustomSymbol } from "../src/lib/instruments.ts";
import { tencentSymbolFor, tencentUrl, parseTencentPayload, fetchTencentBars } from "../src/standalone/tencentData.ts";
import { fetchTradingVueBars, parseTradingVuePayload, rowsToBars } from "../src/standalone/tvData.ts";
import { TIMEFRAMES, aggregateRows, availableTimeframes, timeframeFor } from "../src/standalone/timeframes.ts";
import { buildSessionBands } from "../src/lib/sessionBands.ts";
import type { Bar, InstrumentInfo } from "../src/types.ts";

function makeBar(ts: string, overrides: Partial<Bar> = {}): Bar {
  return {
    ts,
    session_date: ts.slice(0, 10),
    gold_session: "day",
    open: 100,
    high: 110,
    low: 90,
    close: 105,
    volume: 10,
    is_complete: true,
    ema20: null,
    bar_type: null,
    bar_type_zh: null,
    market_cycle: null,
    ...overrides,
  } as Bar;
}

function row(time: string, close = 101, volume = 10) {
  return { time, open: close - 1, high: close + 2, low: close - 3, close, volume };
}

test("format and replay lookup are immune to non-Beijing process TZ", () => {
  const script = `
    import assert from "node:assert/strict";
    import { fmtShort, fmtDateTime, fmtClock, fmtDate, barTimeSec } from "./src/lib/format.ts";
    import { findReplayTime, toReplayInputValue } from "./src/lib/replayTime.ts";
    const ts = "2026-12-02 09:00";
    assert.equal(fmtShort(ts), "12-02 09:00");
    assert.equal(fmtDateTime(ts), "2026-12-02 09:00");
    assert.equal(fmtClock(ts), "09:00");
    assert.equal(fmtDate(ts), "2026-12-02");
    const expectedMs = Date.parse("2026-12-02T09:00:00+08:00");
    assert.equal(barTimeSec(ts) * 1000, expectedMs);
    assert.equal(toReplayInputValue(ts), "2026-12-02T09:00");
    const bars = [
      { ts: "2026-12-02 09:00" },
      { ts: "2026-12-02 09:05" },
      { ts: "2026-12-02 09:10" },
    ];
    assert.deepEqual(findReplayTime(bars, "2026-12-02T09:05"), { status: "ok", index: 1, exact: true });
    assert.deepEqual(findReplayTime(bars, "2026-12-02T09:03"), { status: "ok", index: 1, exact: false });
    assert.equal(findReplayTime(bars, "2026-12-02T08:59").status, "before");
    console.log("TZ-OK");
  `;
  for (const tz of ["UTC", "America/New_York", "Pacific/Honolulu"]) {
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: new URL("..", import.meta.url).pathname,
      env: { ...process.env, TZ: tz },
      encoding: "utf8",
    });
    assert.equal(out.trim(), "TZ-OK");
  }
});

test("custom US symbols including class shares resolve and build Tencent URLs", () => {
  for (const input of ["USBABA.N", "usbaba.n", "USBRK.B.N"]) {
    assert.equal(isValidCustomSymbol(input), true);
    const inst = resolveInstrument(input);
    assert.ok(inst, `should resolve ${input}`);
    assert.equal(inst!.custom, true);
  }
  const baba = resolveInstrument("USBABA.N")!;
  assert.equal(baba.tencent_symbol, "usBABA.N");
  assert.ok(new URL(tencentUrl(baba, 100, "day_data", timeframeFor(1440))).searchParams.get("param")!.startsWith("usBABA.N,day"));

  const brk = resolveExtendedInstrument("USBRK.B.N")!;
  assert.equal(brk.tencent_symbol, "usBRK.B.N");
  const brkUrl = new URL(tencentUrl(brk, 100, "day_data", timeframeFor(1440)));
  assert.ok(brkUrl.searchParams.get("param")!.includes("usBRK.B.N,day"));

  // Uppercase US prefix supplied directly in tencent_symbol is normalized too.
  const manual = { symbol: "BABA", tencent_symbol: "USBABA.N" } as InstrumentInfo;
  assert.equal(tencentSymbolFor(manual), "usBABA.N");
  assert.ok(tencentUrl(manual, 10, "cb", timeframeFor(1440)).includes("usBABA.N"));
});

test("custom HK penny stocks keep source precision and use 3-decimal tick metadata", () => {
  const hk = resolveExtendedInstrument("HK00001")!;
  assert.equal(hk.price_decimals, 3);
  const parsed = parseTencentPayload(
    { code: 0, data: { hk00001: { day: [["2026-12-24", "0.234", "0.235", "0.238", "0.231", "1000"]] } } },
    "hk00001",
    Date.UTC(2026, 11, 26),
    timeframeFor(1440),
    { priceDecimals: hk.price_decimals },
  );
  assert.equal(parsed.rows[0].close, 0.235);
  assert.equal(parsed.rows[0].open, 0.234);
  assert.equal(parsed.rows[0].low, 0.231);
});

test("TV daily bars survive night/weekend wall clock while intraday future bars are filtered", () => {
  const fridayNightMs = Date.UTC(2026, 11, 25, 13, 45, 0); // Friday 2026-12-25 21:45 Beijing
  const daily = parseTradingVuePayload(
    {
      code: 200,
      data: {
        kline: [
          [20261225, 100, 110, 95, 108, 1000, 20261225],
          [20261228, 109, 115, 107, 113, 500, 20261228],
        ],
      },
    },
    { athensWallTime: false, nowMs: fridayNightMs, intervalMinutes: 1440, intervalLabel: "日线" },
  );
  assert.equal(daily.rows.length, 2);
  assert.equal(daily.futureSkipped, 0);
  assert.deepEqual(daily.rows.map((r) => r.time), ["2026-12-25 00:00", "2026-12-28 00:00"]);

  const intraday = parseTradingVuePayload(
    {
      code: 200,
      data: {
        kline: [
          ["20261225214000", 100, 101, 99, 100, 10, 20261228],
          ["20261225230000", 100, 101, 99, 100, 10, 20261228],
        ],
      },
    },
    { athensWallTime: false, nowMs: fridayNightMs, intervalMinutes: 5, intervalLabel: "5 分钟" },
  );
  assert.equal(intraday.rows.length, 1);
  assert.equal(intraday.futureSkipped, 1);
});

test("futures session_date uses tradeDay and priceDecimals controls rounding", () => {
  const parsed = parseTradingVuePayload(
    {
      code: 200,
      data: {
        kline: [
          ["20261225224000", "2976.1234", "2978.5678", "2975.1111", "2977.4321", 1283, 20261228],
        ],
      },
    },
    { athensWallTime: false, nowMs: Date.UTC(2026, 11, 26), priceDecimals: 4 },
  );
  assert.equal(parsed.rows[0].time, "2026-12-25 22:40");
  assert.equal(parsed.rows[0].session_date, "2026-12-28");
  assert.equal(parsed.rows[0].close, 2977.4321);
  const bars = rowsToBars(parsed.rows, { athensGold: false, intervalMinutes: 5, barEnd: true });
  assert.equal(bars[0].session_date, "2026-12-28");
  assert.equal(bars[0].gold_session, "night");
});

test("is_complete and meta.bar_end_time reflect bar-end vs bar-start stamps", async () => {
  const closeMs = Date.parse("2026-12-25T15:00:00+08:00");
  const barEndRows = [row("2026-12-25 10:00", 101, 10), row("2026-12-25 15:00", 102, 20)];
  const bars = rowsToBars(barEndRows, { athensGold: false, intervalMinutes: 60, barEnd: true, nowMs: closeMs - 60_000 });
  assert.equal(bars[0].is_complete, true);
  assert.equal(bars[1].is_complete, false);
  assert.equal(rowsToBars(barEndRows, { athensGold: false, intervalMinutes: 60, barEnd: true, nowMs: closeMs })[1].is_complete, true);

  const futures = resolveInstrument("RB0")!;
  const tvStub = (async () => new Response(JSON.stringify({
    code: 200,
    data: { code: "rb666", kline: [["20261225090500", 3000, 3010, 2990, 3005, 10, 20261225]] },
  }))) as typeof fetch;
  const tvRes = await fetchTradingVueBars(futures, { fetchImpl: tvStub, nowMs: closeMs, timeframe: timeframeFor(5) });
  assert.equal(tvRes.meta.bar_end_time, true);

  const gold = resolveInstrument("XAUUSD")!;
  const goldStub = (async () => new Response(JSON.stringify({
    code: 200,
    data: { code: "GOLD", kline: [["20261225090000", 3000, 3010, 2990, 3005, 10, 20261225]] },
  }))) as typeof fetch;
  const goldRes = await fetchTradingVueBars(gold, { fetchImpl: goldStub, nowMs: closeMs, timeframe: timeframeFor(5) });
  assert.equal(goldRes.meta.bar_end_time, false);

  const stock = resolveInstrument("600519")!;
  const txRes = await fetchTencentBars(stock, {
    fetchImpl: (async () => new Response(`m5_data=${JSON.stringify({ code: 0, data: { sh600519: { m5: [["202612250935", "1500", "1501", "1502", "1499", "10"]] } } })}`)) as typeof fetch,
    nowMs: closeMs,
    timeframe: timeframeFor(5),
  });
  assert.equal(txRes.meta.bar_end_time, true);
});

test("session bands merge breaks for RB 5m/15m/60m and A-share m60 with explicit opts", () => {
  const rbCases: Array<{ interval: number; barEnd: boolean; stamps: string[] }> = [
    { interval: 60, barEnd: true, stamps: ["10:00", "11:15", "14:15", "15:00"] },
    { interval: 60, barEnd: false, stamps: ["09:00", "10:15", "13:30", "14:00"] },
    { interval: 15, barEnd: true, stamps: ["09:15", "10:15", "10:45", "11:30", "13:45", "14:15", "15:00"] },
    { interval: 5, barEnd: false, stamps: ["09:00", "10:10", "10:30", "11:25", "13:30", "14:55"] },
  ];
  for (const c of rbCases) {
    const bars = c.stamps.map((hm) => makeBar(`2026-12-25 ${hm}`));
    const bands = buildSessionBands(bars, { intervalMinutes: c.interval, barEnd: c.barEnd });
    assert.equal(bands.length, 1, JSON.stringify(c));
    assert.equal(bands[0].tone, "day");
    assert.equal(bands[0].label, "日盘");
    assert.equal(bands[0].timeRange, "09:00–15:00");
  }

  const aShareBars = ["10:30", "11:30", "14:00", "15:00"].map((hm) => makeBar(`2026-12-25 ${hm}`));
  const aBands = buildSessionBands(aShareBars, { intervalMinutes: 60, barEnd: true, marketMode: "a_share" });
  assert.equal(aBands.length, 1);
  assert.equal(aBands[0].timeRange, "09:30–15:00");

  const goldBars = ["14:30", "14:45"].map((hm) => makeBar(`2026-12-25 ${hm}`, { gold_session: "asian" }));
  const goldBands = buildSessionBands(goldBars, { intervalMinutes: 15, barEnd: false });
  assert.equal(goldBands.length, 1);
  assert.equal(goldBands[0].timeRange, "14:30–15:00");
});

test("timeframeFor custom definitions and divisor-only availableTimeframes", () => {
  assert.equal(TIMEFRAMES.length, 4);
  assert.deepEqual(timeframeFor(5).minutes, 5);
  assert.deepEqual(timeframeFor(10), {
    minutes: 10,
    label: "10M",
    name: "10 分钟",
    tvPeriod: "10",
    tvType: "min",
    tencentPeriod: "m5",
  });
  assert.equal(timeframeFor(2880).label, "2D");
  assert.equal(timeframeFor(2880).tvType, "day");
  assert.deepEqual(availableTimeframes(10).map((tf) => tf.minutes), [60, 1440]);
  assert.deepEqual(availableTimeframes(5).map((tf) => tf.minutes), [5, 15, 60, 1440]);
  assert.ok(!availableTimeframes(10).some((tf) => tf.minutes === 15));
});

test("aggregateRows buckets bar-end and bar-start rows into matching session windows", () => {
  const barEndRows = ["09:35", "09:40", "09:45", "09:50", "09:55", "10:00"].map((hm, i) => row(`2026-12-25 ${hm}`, 100 + i, 10));
  const aggEnd = aggregateRows(barEndRows, 15, { barEnd: true });
  assert.equal(aggEnd.length, 2);
  assert.equal(aggEnd[0].time, "2026-12-25 09:35");
  assert.equal(aggEnd[0].volume, 30);
  assert.equal(aggEnd[0].close, 102);
  assert.equal(aggEnd[1].time, "2026-12-25 09:50");
  assert.equal(aggEnd[1].volume, 30);

  const barStartRows = ["09:30", "09:35", "09:40", "09:45", "09:50", "09:55"].map((hm, i) => row(`2026-12-25 ${hm}`, 100 + i, 10));
  const aggStart = aggregateRows(barStartRows, 15, { barEnd: false });
  assert.equal(aggStart.length, 2);
  assert.equal(aggStart[0].close, aggEnd[0].close);
  assert.equal(aggStart[1].close, aggEnd[1].close);
  assert.equal(aggStart[0].volume, 30);

  // A-share 09:30-10:25 is one 60m bucket rather than clock-hour 09/10 splits.
  const aRows: ReturnType<typeof row>[] = [];
  for (let m = 9 * 60 + 30; m <= 10 * 60 + 25; m += 5) {
    aRows.push(row(`2026-12-25 ${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, 100, 5));
  }
  const aAgg = aggregateRows(aRows, 60, { barEnd: false, sourceIntervalMinutes: 5, marketMode: "a_share" });
  assert.equal(aAgg.length, 1);
  assert.equal(aAgg[0].time, "2026-12-25 09:30");
  assert.equal(aAgg[0].volume, 60);

  // Non-divisor targets never merge 10m rows into 15m.
  const tenMin = [row("2026-12-25 09:30", 100, 10), row("2026-12-25 09:40", 102, 10)];
  assert.equal(aggregateRows(tenMin, 15, { sourceIntervalMinutes: 10 }).length, 2);
});

test("tradingDayAware daily aggregation groups night session with following trading day", () => {
  const rows = [
    { ...row("2026-12-25 22:40", 100, 10) },
    { ...row("2026-12-28 01:00", 103, 10) },
    { ...row("2026-12-28 09:35", 105, 20) },
  ];
  const grouped = aggregateRows(rows, 1440, { tradingDayAware: true });
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].volume, 40);
  assert.equal(grouped[0].close, 105);

  const withSessionDate = [
    { ...row("2026-12-25 22:40", 100, 10), session_date: "2026-12-28" },
    { ...row("2026-12-28 09:35", 105, 20), session_date: "2026-12-28" },
  ];
  assert.equal(aggregateRows(withSessionDate, 1440, { tradingDayAware: true }).length, 1);
});

test("TradingVue fetch timeout covers stalled body and external signal aborts promptly", async () => {
  const inst = resolveInstrument("XAUUSD")!;
  const hangingFetch = (async () => ({
    ok: true,
    status: 200,
    json: () => new Promise(() => {}),
  })) as unknown as typeof fetch;

  const start = Date.now();
  await assert.rejects(
    () => fetchTradingVueBars(inst, { fetchImpl: hangingFetch, timeoutMs: 60 }),
    /超时/,
  );
  assert.ok(Date.now() - start < 2000, "timeout race should reject promptly");

  const ac = new AbortController();
  setTimeout(() => ac.abort(), 30);
  const start2 = Date.now();
  await assert.rejects(
    () => fetchTradingVueBars(inst, { fetchImpl: hangingFetch, timeoutMs: 10000, signal: ac.signal }),
    /请求已取消/,
  );
  assert.ok(Date.now() - start2 < 2000, "external abort should reject promptly");

  const intervalErrFetch = (async () => new Response(JSON.stringify({ code: 200, data: { code: "X", kline: [] } }))) as typeof fetch;
  await assert.rejects(
    () => fetchTradingVueBars(inst, { fetchImpl: intervalErrFetch, timeframe: timeframeFor(15) }),
    /15 分钟/,
  );
});
