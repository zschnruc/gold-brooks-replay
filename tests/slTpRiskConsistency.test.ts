import test from "node:test";
import assert from "node:assert/strict";
import { evaluateTrading, type TradeCommand } from "../src/lib/replayTrading.ts";
import { paperSpecFor } from "../src/lib/paperSpec.ts";
import type { Bar } from "../src/types.ts";

function bar(ts: string, o: number, h: number, l: number, c: number): Bar {
  return {
    ts,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: 10,
    session_date: ts.slice(0, 10),
    is_complete: true,
    ema20: o,
    bar_type: null,
    bar_type_zh: null,
    market_cycle: null,
  };
}

let seq = 0;
function C(bar_ts: string, partial: Omit<TradeCommand, "id" | "created_at" | "bar_ts">): TradeCommand {
  seq += 1;
  return { id: `rk${seq}`, created_at: "2024-01-02T00:00:00Z", bar_ts, ...partial };
}

test("1-lot futures with multiplier: position risk_amount, chart multiplier and actual SL loss agree", () => {
  // RB: price in CNY/ton, 10 tons/lot -> contract multiplier 10. 3 yuan move on 1 lot = 30 CNY, not 3 CNY.
  const rbSpec = paperSpecFor({ market: "cn_futures", symbol: "RB0", price_decimals: 0 });
  assert.equal(rbSpec.multiplier, 10);
  const bars = [
    bar("2024-01-02 09:00", 3000, 3002, 2998, 3000),
    bar("2024-01-02 09:05", 3000, 3001, 2995, 2999), // touches SL 2997 -> exits at 2997
  ];
  const holdBars = [bars[0]];
  const rBefore = evaluateTrading([
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 1 }),
    C(bars[0].ts, { type: "bracket", stop: 2997, target: 3009 }),
  ], holdBars, 0, { spec: rbSpec });

  assert.equal(rBefore.multiplier, 10);
  assert.equal(rBefore.position?.risk_amount, 30); // |3000 - 2997| * 1 lot * 10
  assert.equal(rBefore.position?.reward_amount, 90); // |3009 - 3000| * 1 lot * 10
  // Live drag-preview formula with result.multiplier produces the exact same risk:
  const previewRisk = Math.abs(3000 - 2997) * 1 * (rBefore.multiplier ?? 1);
  assert.equal(previewRisk, rBefore.position?.risk_amount);

  const rAfter = evaluateTrading([
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 1 }),
    C(bars[0].ts, { type: "bracket", stop: 2997, target: 3009 }),
  ], bars, 1, { spec: rbSpec });
  assert.equal(rAfter.history[0].reason, "sl");
  assert.equal(rAfter.history[0].exit_price, 2997);
  assert.equal(rAfter.history[0].pnl, -rBefore.position!.risk_amount!); // -30, exactly the displayed risk
});

test("gold multiplier=1 risk_amount matches formula and exit loss", () => {
  const goldSpec = paperSpecFor({ market: "xauusd", symbol: "XAUUSD", price_decimals: 2 });
  const bars = [
    bar("2024-01-02 09:00", 2050, 2050.5, 2049, 2050),
    bar("2024-01-02 09:05", 2050, 2050.5, 2046, 2048),
  ];
  const rHold = evaluateTrading([
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 2 }),
    C(bars[0].ts, { type: "bracket", stop: 2047, target: 2056 }),
  ], [bars[0]], 0, { spec: goldSpec });
  assert.equal(rHold.position?.risk_amount, 6); // 3 * 2 oz * 1
  assert.equal(rHold.multiplier, 1);

  const rExit = evaluateTrading([
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 2 }),
    C(bars[0].ts, { type: "bracket", stop: 2047, target: 2056 }),
  ], bars, 1, { spec: goldSpec });
  assert.equal(rExit.history[0].pnl, -6);
  assert.equal(rExit.history[0].pnl, -rHold.position!.risk_amount!);
});
