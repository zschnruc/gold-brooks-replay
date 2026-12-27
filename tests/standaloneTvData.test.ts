import test from "node:test";
import assert from "node:assert/strict";
import {
  TV_INSTRUMENTS,
  athensRawToBeijingKey,
  beijingKeyToUtcMs,
  fetchTradingVueBars,
  formatBeijingKey,
  futuresSessionFor,
  goldSessionFor,
  isUsDst,
  parseTradingVuePayload,
  parseTvRawTime,
  rawBeijingKey,
  resolveTvInstrument,
  rowsToBars,
  tradingVueUrl,
} from "../src/standalone/tvData.ts";

/** 2026-12-26 19:00 Beijing = 11:00 UTC (weekend, after the last bar of the sample below). */
const NOW_MS = Date.UTC(2026, 11, 26, 11, 0, 0);

function goldPayload(kline: unknown[]) {
  return {
    code: 200,
    message: "操作成功",
    data: { code: "GOLD", total: 231510, systime: 20261226130032, kline },
  };
}

test("TradingVue catalog embeds 71 covered instruments (gold + 70 CN futures)", () => {
  assert.equal(TV_INSTRUMENTS.length, 71);
  assert.equal(TV_INSTRUMENTS[0].symbol, "XAUUSD");
  assert.equal(TV_INSTRUMENTS.filter((i) => i.market === "cn_futures").length, 70);
});

test("raw TradingVue timestamps parse and convert: gold Athens -> Beijing, futures raw Beijing", () => {
  assert.deepEqual(parseTvRawTime("20261224193000"), { y: 2026, mo: 12, d: 24, h: 19, mi: 30, s: 0 });
  assert.deepEqual(parseTvRawTime("202612241930"), { y: 2026, mo: 12, d: 24, h: 19, mi: 30, s: 0 });
  assert.equal(parseTvRawTime("20261324193000"), null);
  assert.equal(parseTvRawTime("abc"), null);

  // Winter (Athens UTC+2): 19:30 Athens = 17:30 UTC = 01:30 next day Beijing (+6h)
  assert.equal(athensRawToBeijingKey("20261224193000"), "2026-12-25 01:30");
  // Summer (Athens UTC+3): 19:30 Athens = 16:30 UTC = 00:30 next day Beijing (+5h)
  assert.equal(athensRawToBeijingKey("20260701193000"), "2026-07-02 00:30");
  // Futures timestamps are already Beijing wall time
  assert.equal(rawBeijingKey("20261226022500"), "2026-12-26 02:25");
  assert.equal(formatBeijingKey(beijingKeyToUtcMs("2026-12-26 02:25")), "2026-12-26 02:25");
});

test("parseTradingVuePayload converts times, sorts, dedupes and drops invalid bars", () => {
  const res = parseTradingVuePayload(
    goldPayload([
      [20261224193500, 3632.76, 3633.09, 3631.5, 3632.64, 942, 20261224],
      [20261224193000, 3631.2, 3632.91, 3629.81, 3632.75, 1007, 20261224],
      [20261224193000, 3631.3, 3632.95, 3629.9, 3632.8, 1008, 20261224], // duplicate time (last wins)
      [20261224194000, 3632.64, 3632.64, 3633.6, 3633.29, 1133, 20261224], // high < close -> invalid
      [20261224194500, 0, 1, 1, 1, 10, 20261224], // non-positive price -> invalid
      [20261224200000, 1, 2, 1, 2, 10], // only 6 fields? still valid (len >= 6)
    ]),
    { athensWallTime: true, nowMs: NOW_MS }
  );
  assert.deepEqual(
    res.rows.map((r) => r.time),
    ["2026-12-25 01:30", "2026-12-25 01:35", "2026-12-25 02:00"]
  );
  assert.equal(res.rows[0].close, 3632.8);
  assert.equal(res.received, 6);
  assert.equal(res.skipped, 2);
  assert.equal(res.duplicates, 1);
  assert.equal(res.futureSkipped, 0);
  assert.equal(res.code, "GOLD");
  assert.equal(res.total, 231510);
});

test("parseTradingVuePayload rejects API errors / empty data with clear messages", () => {
  assert.throws(() => parseTradingVuePayload({ code: 500, message: "busy" }, { athensWallTime: true }), /code=500/);
  assert.throws(() => parseTradingVuePayload({ code: 200, data: { kline: [] } }, { athensWallTime: true }), /data\.kline/);
  assert.throws(() => parseTradingVuePayload(null, { athensWallTime: true }), /JSON 对象/);
  assert.throws(
    () => parseTradingVuePayload(goldPayload([[20261301090000, 1, 1, 1, 1, 1]]), { athensWallTime: false, nowMs: NOW_MS }),
    /解析失败/
  );
});

test("parseTradingVuePayload skips future-dated futures bars (Beijing wall time)", () => {
  const futureKey = formatBeijingKey(NOW_MS + 60 * 60000).replace(/[- :]/g, "").padEnd(14, "0");
  const res = parseTradingVuePayload(
    {
      code: 200,
      data: {
        code: "au666",
        kline: [
          ["20261226022500", 786.6, 787.3, 786.56, 786.96, 591],
          [futureKey, 800, 801, 799, 800.5, 10],
        ],
      },
    },
    { athensWallTime: false, nowMs: NOW_MS }
  );
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].time, "2026-12-26 02:25");
  assert.equal(res.futureSkipped, 1);
});

test("rowsToBars computes EMA20/EMA50/ATR, sessions and completeness", () => {
  const rows = [
    { time: "2026-12-25 01:30", open: 10, high: 12, low: 9, close: 11, volume: 100 },
    { time: "2026-12-25 01:35", open: 11, high: 13, low: 10, close: 12, volume: 110 },
    { time: "2026-12-25 01:40", open: 12, high: 12.5, low: 8, close: 9, volume: 90 },
  ];
  const bars = rowsToBars(rows, { athensGold: true, nowMs: NOW_MS });
  assert.equal(bars.length, 3);
  assert.equal(bars[0].ema20, 11);
  assert.equal(bars[0].ema50, 11);
  assert.ok(Math.abs((bars[2].ema20 ?? 0) - 10.895) < 0.001);
  assert.ok(Math.abs((bars[2].ema50 ?? 0) - 10.9592) < 0.001);
  assert.ok((bars[2].ema20 ?? 0) < (bars[2].ema50 ?? 0));
  assert.ok(Math.abs((bars[2].atr ?? 0) - 3.5) < 0.001);
  assert.equal(bars.every((b) => b.is_complete), true);
  assert.equal(bars[0].session_date, "2026-12-25");
  // 01:30 Beijing falls in the US session (winter window 22:30–05:00 next day)
  assert.equal(bars[0].gold_session, "us");
  assert.equal(bars[2].body_pct, -66.67);
  assert.equal(bars[2].close_pos, 22.22);

  // A bar still forming at nowMs is marked incomplete
  const liveNow = beijingKeyToUtcMs("2026-12-25 01:38");
  const liveBars = rowsToBars(rows.slice(0, 2), { athensGold: true, nowMs: liveNow });
  assert.equal(liveBars[0].is_complete, true); // 01:30-01:35 finished
  assert.equal(liveBars[1].is_complete, false); // 01:35-01:40 still open
});

test("session classification: gold DST windows and futures day/night", () => {
  assert.equal(isUsDst(Date.UTC(2026, 6, 1, 12, 0, 0)), true);
  assert.equal(isUsDst(Date.UTC(2026, 11, 26, 12, 0, 0)), false);
  assert.equal(goldSessionFor("2026-12-26 01:30"), "us"); // winter US window until 05:00
  assert.equal(goldSessionFor("2026-12-25 10:00"), "asian");
  assert.equal(goldSessionFor("2026-12-25 16:00"), "european");
  assert.equal(goldSessionFor("2026-12-25 06:00"), null); // between sessions
  assert.equal(goldSessionFor("2026-07-02 01:00"), "us"); // summer US window 21:30–04:00
  assert.equal(futuresSessionFor("2026-12-26 02:25"), "night");
  assert.equal(futuresSessionFor("2026-12-25 10:00"), "day");
  assert.equal(futuresSessionFor("2026-12-25 16:00"), null);
});

test("resolveTvInstrument maps catalog / custom futures contracts to TradingVue codes", () => {
  assert.equal(resolveTvInstrument("xauusd")?.tradingvue_symbol, "GOLD");
  assert.equal(resolveTvInstrument("AU0")?.tradingvue_exchange, "shfe");
  assert.equal(resolveTvInstrument("AU0")?.tradingvue_symbol, "au666");
  assert.equal(resolveTvInstrument("SA0")?.tradingvue_symbol, "SA666");
  // custom months
  assert.equal(resolveTvInstrument("RB2705")?.tradingvue_symbol, "rb2705");
  assert.equal(resolveTvInstrument("M2705")?.tradingvue_exchange, "dce");
  assert.equal(resolveTvInstrument("m2705")?.tradingvue_symbol, "m2705");
  assert.equal(resolveTvInstrument("SA2705")?.tradingvue_symbol, "SA2705");
  assert.equal(resolveTvInstrument("SA705")?.tradingvue_symbol, "SA2705"); // CZCE 3-digit short form
  assert.equal(resolveTvInstrument("RB2705")?.custom, true);
  // products not carried by TradingVue or unknown
  assert.equal(resolveTvInstrument("SC0"), null);
  assert.equal(resolveTvInstrument("IF0"), null);
  assert.equal(resolveTvInstrument("ZZ2705"), null);
  assert.equal(resolveTvInstrument(""), null);
});

test("tradingVueUrl builds gold / futures endpoints with 5m params", () => {
  const gold = new URL(tradingVueUrl(resolveTvInstrument("XAUUSD")!, 1500));
  assert.equal(gold.host, "mkt.tradingvue.com");
  assert.equal(gold.pathname, "/v1/X/other/spechisperiodkline");
  assert.equal(gold.searchParams.get("code"), "GOLD");
  assert.equal(gold.searchParams.get("period"), "5");
  assert.equal(gold.searchParams.get("type"), "min");
  assert.equal(gold.searchParams.get("begin"), "-1500");

  const au = new URL(tradingVueUrl(resolveTvInstrument("AU0")!, 800));
  assert.equal(au.pathname, "/v1/shfe/other/spechisperiodkline");
  assert.equal(au.searchParams.get("code"), "au666");
  assert.equal(au.searchParams.get("begin"), "-800");

  const zc = new URL(tradingVueUrl(resolveTvInstrument("SA2705")!, 20));
  assert.equal(zc.pathname, "/v1/zce/other/spechisperiodkline");
  assert.equal(zc.searchParams.get("code"), "SA2705");
});

test("fetchTradingVueBars parses a stubbed TradingVue response into Bars", async () => {
  const calls: string[] = [];
  const stub = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(
      JSON.stringify(
        goldPayload([
          [20261224193000, 3631.2, 3632.91, 3629.81, 3632.75, 1007, 20261224],
          [20261224193500, 3632.76, 3633.09, 3631.5, 3632.64, 942, 20261224],
        ])
      ),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as typeof fetch;

  const inst = resolveTvInstrument("XAUUSD")!;
  const res = await fetchTradingVueBars(inst, { fetchImpl: stub, nowMs: NOW_MS, limit: 10 });
  assert.equal(calls.length, 1);
  assert.equal(res.bars.length, 2);
  assert.equal(res.bars[0].ts, "2026-12-25 01:30");
  assert.equal(res.bars[1].ts, "2026-12-25 01:35");
  assert.equal(res.meta.endpoint, "X:GOLD");
  assert.equal(res.meta.received, 2);
  assert.equal(res.meta.skipped, 0);

  const failing = (async () => new Response("nope", { status: 502 })) as typeof fetch;
  await assert.rejects(() => fetchTradingVueBars(inst, { fetchImpl: failing, nowMs: NOW_MS }), /HTTP 502/);

  const netFail = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  await assert.rejects(() => fetchTradingVueBars(inst, { fetchImpl: netFail, nowMs: NOW_MS }), /无法连接 TradingVue/);
});
