import test from "node:test";
import assert from "node:assert/strict";
import { createTradingEvaluator, evaluateTrading, tradesToCsv, type TradeCommand } from "../src/lib/replayTrading.ts";
import { paperSpecFor } from "../src/lib/paperSpec.ts";
import type { Bar } from "../src/types.ts";

const spec = paperSpecFor({ market: "xauusd", symbol: "XAUUSD", price_decimals: 2 });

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
  return { id: `sltp${seq}`, created_at: "2024-01-02T00:00:00Z", bar_ts, ...partial };
}

test("long TP exits at exact target price intrabar even when bar closes far below target", () => {
  const bars = [
    bar("2024-01-02 09:00", 100, 100.5, 99.5, 100),
    bar("2024-01-02 09:05", 100, 113, 99.5, 104), // high hits TP 110, closes 104
  ];
  const r = evaluateTrading([
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 10 }),
    C(bars[0].ts, { type: "bracket", stop: 95, target: 110 }),
  ], bars, 1, { spec });
  assert.equal(r.position, null);
  assert.equal(r.history.length, 1);
  assert.equal(r.history[0].reason, "tp");
  assert.equal(r.history[0].exit_price, 110);
  assert.equal(r.history[0].pnl, 100); // (110 - 100) * 10, NOT (104 - 100) * 10
  const exitFill = r.fills.find((f) => f.action === "exit");
  assert.equal(exitFill?.price, 110);
});

test("long SL exits at exact stop price intrabar even when bar closes back above stop", () => {
  const bars = [
    bar("2024-01-02 09:00", 100, 100.5, 99.5, 100),
    bar("2024-01-02 09:05", 100, 103, 94, 102), // low hits SL 95, closes 102
  ];
  const r = evaluateTrading([
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 10 }),
    C(bars[0].ts, { type: "bracket", stop: 95, target: 110 }),
  ], bars, 1, { spec });
  assert.equal(r.history.length, 1);
  assert.equal(r.history[0].reason, "sl");
  assert.equal(r.history[0].exit_price, 95);
  assert.equal(r.history[0].pnl, -50); // (95 - 100) * 10, NOT (102 - 100) * 10
});

test("short TP and SL also fill at exact trigger levels intrabar", () => {
  const tpBars = [
    bar("2024-01-02 09:00", 100, 100.5, 99.5, 100),
    bar("2024-01-02 09:05", 100, 101, 88, 96), // short TP 90 hit, closes 96
  ];
  const rTp = evaluateTrading([
    C(tpBars[0].ts, { type: "place", side: "sell", kind: "market", qty: 10 }),
    C(tpBars[0].ts, { type: "bracket", stop: 105, target: 90 }),
  ], tpBars, 1, { spec });
  assert.equal(rTp.history[0].reason, "tp");
  assert.equal(rTp.history[0].exit_price, 90);
  assert.equal(rTp.history[0].pnl, 100);

  const slBars = [
    bar("2024-01-02 09:00", 100, 100.5, 99.5, 100),
    bar("2024-01-02 09:05", 100, 108, 99, 101), // short SL 105 hit, closes 101
  ];
  const rSl = evaluateTrading([
    C(slBars[0].ts, { type: "place", side: "sell", kind: "market", qty: 10 }),
    C(slBars[0].ts, { type: "bracket", stop: 105, target: 90 }),
  ], slBars, 1, { spec });
  assert.equal(rSl.history[0].reason, "sl");
  assert.equal(rSl.history[0].exit_price, 105);
  assert.equal(rSl.history[0].pnl, -50);
});

test("gap open beyond SL/TP fills at bar open price (slippage), not bar close", () => {
  const bars = [
    bar("2024-01-02 09:00", 100, 100.5, 99.5, 100),
    bar("2024-01-02 09:05", 92, 97, 91, 96), // opens below SL 95 -> fills at open 92, closes 96
  ];
  const r = evaluateTrading([
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 10 }),
    C(bars[0].ts, { type: "bracket", stop: 95, target: 110 }),
  ], bars, 1, { spec });
  assert.equal(r.history[0].reason, "sl");
  assert.equal(r.history[0].exit_price, 92);
});

test("bracket set after entry on current replay bar activates from next bar and exits at exact level", () => {
  const bars = [
    bar("2024-01-02 09:00", 100, 100.5, 99.5, 100),
    bar("2024-01-02 09:05", 100, 100.8, 99.8, 100.2),
    bar("2024-01-02 09:10", 100.2, 112, 100, 105), // TP 108 hit intrabar, closes 105
  ];
  const ev = createTradingEvaluator([], bars, { spec });
  ev(0);
  let cmds = [C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 5 })];
  ev.updateCommands?.(cmds);
  assert.equal(ev(0).position?.avg_price, 100);

  cmds = [...cmds, C(bars[1].ts, { type: "bracket", stop: 95, target: 108 })];
  ev.updateCommands?.(cmds);
  const atBar1 = ev(1);
  assert.equal(atBar1.position?.target, 108);
  assert.equal(atBar1.position?.stop, 95);
  assert.equal(atBar1.history.length, 0); // not retroactively applied to bar 1

  const atBar2 = ev(2);
  assert.equal(atBar2.history.length, 1);
  assert.equal(atBar2.history[0].exit_price, 108);
  assert.equal(atBar2.history[0].reason, "tp");
});

test("tradesToCsv exports exit_price with requested priceDecimals", () => {
  const bars = [
    bar("2024-01-02 09:00", 1.2345, 1.235, 1.233, 1.2345),
    bar("2024-01-02 09:05", 1.2345, 1.25, 1.234, 1.236),
  ];
  const fxSpec = paperSpecFor({ market: "xauusd", symbol: "FX", price_decimals: 4 });
  const r = evaluateTrading([
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 10 }),
    C(bars[0].ts, { type: "bracket", stop: 1.2, target: 1.24 }),
  ], bars, 1, { spec: fxSpec });
  assert.equal(r.history[0].exit_price, 1.24);
  const csv = tradesToCsv(r.history, { priceDecimals: 4 });
  assert.ok(csv.includes('"1.2400"'));
  assert.ok(csv.includes('"1.2345"'));
});
