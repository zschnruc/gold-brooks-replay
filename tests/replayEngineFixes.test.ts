import test from "node:test";
import assert from "node:assert/strict";
import {
  PAPER_INITIAL_BALANCE,
  closeReasonCN,
  computeStats,
  createTradingEvaluator,
  evaluateTrading,
  fillReasonCN,
  loadTradeCommands,
  saveTradeCommands,
  suggestBracketPrices,
  suggestPendingPrice,
  tradeCommandsStorageKey,
  type ClosedTrade,
  type TradeCommand,
  type TradingOptions,
} from "../src/lib/replayTrading.ts";
import type { Bar } from "../src/types";

let seq = 0;
function C(bar_ts: string, partial: Omit<TradeCommand, "id" | "created_at" | "bar_ts">): TradeCommand {
  seq += 1;
  return { id: `fx${seq}`, created_at: "2026-12-26T00:00:00Z", bar_ts, ...partial };
}

function makeBar(ts: string, o: number, h: number, l: number, c: number, extra: Partial<Bar> = {}): Bar {
  return {
    ts,
    session_date: "2026-12-25",
    gold_session: "us",
    open: o,
    high: h,
    low: l,
    close: c,
    is_complete: true,
    ema20: null,
    atr: 4,
    bar_type: null,
    bar_type_zh: null,
    market_cycle: null,
    ...extra,
    volume: extra.volume ?? 0,
  };
}

test("CloseReason and FillReason include liquidation and map to 强平", () => {
  assert.equal(closeReasonCN("liquidation"), "强平");
  assert.equal(fillReasonCN("liquidation"), "强平");
  assert.equal(closeReasonCN("reverse"), "反手");
});

test("margin check rejects oversized market orders and cancels under-margined pending orders", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100),
    makeBar("2026-12-25T01:05:00Z", 95, 96, 90, 92),
  ];
  const opts: TradingOptions = { leverage: 10 };
  // 10001 units @100 need 100010 initial margin > 100000 balance.
  const mkt = evaluateTrading(
    [C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 10001 })],
    bars,
    0,
    opts
  );
  assert.equal(mkt.position, null);
  assert.equal(mkt.fills.length, 0);
  assert.ok(mkt.last_rejection?.includes("保证金不足"));

  // Pending buy limit 12000 @98 triggers on gap open 95 -> margin 114000 > 100000 -> cancelled.
  const cmds = [C(bars[0].ts, { type: "place", side: "buy", kind: "limit", qty: 12000, price: 98 })];
  const pend = evaluateTrading(cmds, bars, 1, opts);
  assert.equal(pend.orders.length, 0);
  assert.equal(pend.position, null);
  assert.ok(pend.last_rejection?.includes("保证金不足"));

  // Reducing position frees margin so a smaller order still fits.
  const ok = evaluateTrading(
    [C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 5000 })],
    bars,
    0,
    opts
  );
  assert.equal(ok.position?.qty, 5000);
  assert.equal(ok.account.margin_used, 50000);
});

test("forced liquidation closes position below 50% margin level with reason liquidation", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 100.5, 99.5, 100),
    makeBar("2026-12-25T01:05:00Z", 100, 100.5, 97.6, 98), // margin level 60% -> still open
    makeBar("2026-12-25T01:10:00Z", 98, 98.2, 94, 95), // margin level (100k - 100k)/100k -> liquidated at close 95
  ];
  const opts: TradingOptions = { leverage: 20, multiplier: 1 };
  const cmds = [C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 20000 })];
  const r1 = evaluateTrading(cmds, bars, 1, opts);
  assert.equal(r1.position?.qty, 20000);
  assert.equal(r1.history.length, 0);

  const r2 = evaluateTrading(cmds, bars, 2, opts);
  assert.equal(r2.position, null);
  assert.equal(r2.history.length, 1);
  assert.equal(r2.history[0].reason, "liquidation");
  assert.equal(r2.history[0].exit_price, 95);
  const exitFill = r2.fills.find((f) => f.action === "exit");
  assert.equal(exitFill?.reason, "liquidation");
  assert.equal(closeReasonCN(r2.history[0].reason), "强平");
});

test("forced liquidation overrides T+1 same-day lock", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 100.5, 99.5, 100, { session_date: "2026-12-25" }),
    makeBar("2026-12-25T05:00:00Z", 98, 98, 90, 95, { session_date: "2026-12-25" }),
  ];
  const r = evaluateTrading(
    [C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 20000 })],
    bars,
    1,
    { leverage: 20, tPlus: 1 }
  );
  assert.equal(r.position, null);
  assert.equal(r.history[0]?.reason, "liquidation");
});

test("contract multiplier scales PnL, initial margin and risk amounts", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100),
    makeBar("2026-12-25T01:05:00Z", 101, 102, 100, 101),
  ];
  const cmds = [
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 1, stop: 99, target: 110 }),
    C(bars[1].ts, { type: "close" }),
  ];
  const open = evaluateTrading(cmds, bars, 0, { multiplier: 1000, leverage: 10 });
  assert.equal(open.position?.avg_price, 100);
  assert.equal(open.position?.margin, 10000); // 100 * 1 * 1000 / 10
  assert.equal(open.position?.risk_amount, 1000); // (100 - 99) * 1 * 1000
  assert.equal(open.position?.reward_amount, 10000);

  const closed = evaluateTrading(cmds, bars, 1, { multiplier: 1000, leverage: 10 });
  assert.equal(closed.history.length, 1);
  assert.equal(closed.history[0].pnl, 1000); // 1 CNY move * 1000 multiplier
  assert.equal(closed.account.balance, PAPER_INITIAL_BALANCE + 1000);
});

test("priceDecimals 4 preserves fill/bracket precision and rejects prices rounding to zero", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 1.2345, 1.235, 1.234, 1.2345),
    makeBar("2026-12-25T01:05:00Z", 1.2355, 1.236, 1.235, 1.2355),
  ];
  const cmds = [
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 10, stop: 1.2301, target: 1.2402 }),
  ];
  const open = evaluateTrading(cmds, bars, 0, { priceDecimals: 4 });
  assert.equal(open.fills[0].price, 1.2345);
  assert.equal(open.position?.stop, 1.2301);
  assert.equal(open.position?.target, 1.2402);

  const closed = evaluateTrading(
    [...cmds, C(bars[1].ts, { type: "close" })],
    bars,
    1,
    { priceDecimals: 4 }
  );
  assert.equal(closed.history[0].exit_price, 1.2355);
  assert.equal(closed.history[0].pnl, 0.01); // (1.2355 - 1.2345) * 10

  // Tiny positive price that would round to 0 at 2dp is rejected, not filled at 0.
  const tinyBars = [makeBar("2026-12-25T01:00:00Z", 0.004, 0.005, 0.003, 0.004)];
  const tiny2 = evaluateTrading(
    [C(tinyBars[0].ts, { type: "place", side: "buy", kind: "market", qty: 1 })],
    tinyBars,
    0,
    { priceDecimals: 2 }
  );
  assert.equal(tiny2.position, null);
  assert.ok(tiny2.last_rejection);

  const tiny4 = evaluateTrading(
    [C(tinyBars[0].ts, { type: "place", side: "buy", kind: "market", qty: 1 })],
    tinyBars,
    0,
    { priceDecimals: 4 }
  );
  assert.equal(tiny4.position?.avg_price, 0.004);

  const sug = suggestBracketPrices("buy", 10.1234, null, 2, 4);
  assert.equal(sug.stop, 6.1234);
  assert.equal(sug.target, 18.1234);
  assert.equal(suggestPendingPrice("buy", "limit", 100.1234, null, 4), 97.6234);
});

test("lotSize 100 floors quantities to step and rejects sub-lot opens", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100),
    makeBar("2026-12-25T01:05:00Z", 101, 102, 100, 101),
  ];
  const opts: TradingOptions = { lotSize: 100 };
  const partial = evaluateTrading(
    [C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 150 })],
    bars,
    0,
    opts
  );
  assert.equal(partial.position?.qty, 100);

  const tooSmall = evaluateTrading(
    [C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 99 })],
    bars,
    0,
    opts
  );
  assert.equal(tooSmall.position, null);

  const closeStep = evaluateTrading(
    [
      C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 200 }),
      C(bars[1].ts, { type: "close", qty: 150 }),
    ],
    bars,
    1,
    opts
  );
  assert.equal(closeStep.position?.qty, 100);
});

test("shortable=false rejects short opens but allows closing longs", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100),
    makeBar("2026-12-25T01:05:00Z", 101, 102, 100, 101),
  ];
  const opts: TradingOptions = { shortable: false };
  const shortOpen = evaluateTrading(
    [C(bars[0].ts, { type: "place", side: "sell", kind: "market", qty: 100 })],
    bars,
    0,
    opts
  );
  assert.equal(shortOpen.position, null);
  assert.ok(shortOpen.last_rejection);

  const closeLong = evaluateTrading(
    [
      C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 200 }),
      C(bars[1].ts, { type: "place", side: "sell", kind: "market", qty: 300 }),
    ],
    bars,
    1,
    opts
  );
  assert.equal(closeLong.position, null);
  assert.equal(closeLong.history.length, 1);
  assert.equal(closeLong.history[0].qty, 200);

  const partialClose = evaluateTrading(
    [
      C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 200 }),
      C(bars[1].ts, { type: "close", qty: 50 }),
    ],
    bars,
    1,
    opts
  );
  assert.equal(partialClose.position?.qty, 150);
});

test("tPlus=1 blocks selling same-session buys until next session_date", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100, { session_date: "2026-12-25" }),
    makeBar("2026-12-25T05:00:00Z", 101, 102, 100, 101, { session_date: "2026-12-25" }),
    makeBar("2026-12-26T01:00:00Z", 102, 103, 101, 102, { session_date: "2026-12-26" }),
  ];
  const cmds = [
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 100 }),
    C(bars[1].ts, { type: "close", qty: 100 }),
  ];
  const opts: TradingOptions = { tPlus: 1, lotSize: 1, shortable: false };
  const sameDay = evaluateTrading(cmds, bars, 1, opts);
  assert.equal(sameDay.position?.qty, 100);
  assert.ok(sameDay.last_rejection?.includes("T+1"));

  const nextDayCmds = [
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 100 }),
    C(bars[2].ts, { type: "close", qty: 100 }),
  ];
  const nextDay = evaluateTrading(nextDayCmds, bars, 2, opts);
  assert.equal(nextDay.position, null);
  assert.equal(nextDay.history.length, 1);

  // Partial lot inventory: day-1 lot sellable on day 2, day-2 lot stays locked.
  const mixed = [
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 100 }),
    C(bars[2].ts, { type: "place", side: "buy", kind: "market", qty: 100 }),
  ];
  const bars4 = [...bars, makeBar("2026-12-26T02:00:00Z", 102, 103, 101, 102, { session_date: "2026-12-26" })];
  const withSameDaySell = [...mixed, C(bars4[3].ts, { type: "close", qty: 200 })];
  const rMixed = evaluateTrading(withSameDaySell, bars4, 3, opts);
  assert.equal(rMixed.position?.qty, 100); // only the 100 from session_date 2026-12-25 was closable
});

test("processOpen runs protective SL before pending entries on gap open", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100),
    makeBar("2026-12-25T01:05:00Z", 90, 91, 89, 90),
  ];
  const cmds = [
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 10, stop: 95, target: 110 }),
    C(bars[0].ts, { type: "place", side: "buy", kind: "limit", qty: 20, price: 93 }),
  ];
  const r = evaluateTrading(cmds, bars, 1);
  assert.equal(r.history.length, 1);
  assert.equal(r.history[0].qty, 10);
  assert.equal(r.history[0].reason, "sl");
  assert.equal(r.history[0].exit_price, 90);
  assert.equal(r.history[0].pnl, -100);
  // Pending order then opens its own fresh 20-lot position at 90 (not 30 combined).
  assert.equal(r.position?.qty, 20);
  assert.equal(r.position?.avg_price, 90);
});

test("gap entry beyond attached SL drops invalid stop leg instead of instant fake SL", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100),
    makeBar("2026-12-25T01:05:00Z", 94, 95, 93.5, 94),
  ];
  const cmds = [
    C(bars[0].ts, { type: "place", side: "buy", kind: "limit", qty: 10, price: 98, stop: 95, target: 105 }),
  ];
  const r = evaluateTrading(cmds, bars, 1);
  assert.equal(r.history.length, 0);
  assert.equal(r.position?.qty, 10);
  assert.equal(r.position?.avg_price, 94);
  assert.equal(r.position?.stop, null);
  assert.equal(r.position?.target, 105);
});

test("pending reversal labels closed portion reason reverse", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100),
    makeBar("2026-12-25T01:05:00Z", 99, 99.5, 94, 96),
  ];
  const cmds = [
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 10 }),
    C(bars[0].ts, { type: "place", side: "sell", kind: "stop", qty: 20, price: 95 }),
  ];
  const r = evaluateTrading(cmds, bars, 1);
  assert.equal(r.history.length, 1);
  assert.equal(r.history[0].reason, "reverse");
  assert.equal(r.position?.side, "sell");
  assert.equal(r.position?.qty, 10);
});

test("more than 200 simultaneous orders all fill on gap open", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100),
    makeBar("2026-12-25T01:05:00Z", 95, 96, 94, 95.5),
  ];
  const cmds = Array.from({ length: 205 }, () =>
    C(bars[0].ts, { type: "place", side: "buy", kind: "limit", qty: 1, price: 98 })
  );
  const r = evaluateTrading(cmds, bars, 1);
  assert.equal(r.orders.length, 0);
  assert.equal(r.position?.qty, 205);
  assert.equal(r.fills.length, 205);
});

test("invalid brackets are rejected in place and bracket commands", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100),
    makeBar("2026-12-25T01:05:00Z", 100, 101, 99, 100),
  ];
  const badPlace = evaluateTrading(
    [C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 10, stop: 105 })],
    bars,
    0
  );
  assert.equal(badPlace.position, null);
  assert.ok(badPlace.last_rejection);

  const badModify = evaluateTrading(
    [
      C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 10, stop: 95 }),
      C(bars[1].ts, { type: "bracket", stop: 105 }),
    ],
    bars,
    1
  );
  assert.equal(badModify.position?.stop, 95);
  assert.ok(badModify.last_rejection);
});

test("returned snapshots do not mutate as evaluator advances or resets stats", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100),
    makeBar("2026-12-25T01:05:00Z", 101, 102, 100, 101),
    makeBar("2026-12-25T01:10:00Z", 102, 103, 101, 102),
  ];
  const cmds = [
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 10 }),
    C(bars[1].ts, { type: "close", qty: 10 }),
    C(bars[1].ts, { type: "place", side: "buy", kind: "market", qty: 4 }),
    C(bars[2].ts, { type: "reset_stats" }),
  ];
  const ev = createTradingEvaluator(cmds, bars);
  const r1 = ev(1);
  const fillsLen = r1.fills.length;
  const histLen = r1.history.length;
  const fillsJson = JSON.stringify(r1.fills);
  const histJson = JSON.stringify(r1.history);
  const r2 = ev(2);
  assert.equal(r2.fills.length, 1);
  assert.equal(r2.history.length, 0);
  assert.equal(r1.fills.length, fillsLen);
  assert.equal(r1.history.length, histLen);
  assert.equal(JSON.stringify(r1.fills), fillsJson);
  assert.equal(JSON.stringify(r1.history), histJson);
  assert.equal(r1.fills !== r2.fills, true);
});

test("reset_stats keeps only entry fills of current position instance on same bar", () => {
  const bars = [
    makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100),
    makeBar("2026-12-25T01:05:00Z", 101, 102, 100, 101),
  ];
  const cmds = [
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 10 }),
    C(bars[0].ts, { type: "close" }),
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 5 }),
    C(bars[1].ts, { type: "reset_stats" }),
  ];
  const r = evaluateTrading(cmds, bars, 1);
  assert.equal(r.position?.qty, 5);
  assert.equal(r.fills.length, 1);
  assert.equal(r.fills[0].qty, 5);
  assert.equal(r.fills[0].action, "entry");
  assert.equal(r.equity_curve.length, 1);
  assert.equal(r.equity_curve[0].bar_ts, bars[1].ts);
});

test("by_side avg_r divides by non-null R count", () => {
  const base: Omit<ClosedTrade, "position_side" | "r_multiple" | "pnl"> = {
    id: "x",
    qty: 1,
    entry_avg: 100,
    exit_price: 101,
    entry_bar_ts: "a",
    entry_index: 0,
    exit_bar_ts: "b",
    exit_index: 1,
    reason: "manual",
    pnl_pct: 1,
    bars_held: 1,
    session: "us",
  };
  const history: ClosedTrade[] = [
    { ...base, id: "1", position_side: "buy", r_multiple: 2, pnl: 20 },
    { ...base, id: "2", position_side: "buy", r_multiple: null, pnl: -5 },
    { ...base, id: "3", position_side: "sell", r_multiple: -1, pnl: -10 },
  ];
  const s = computeStats(history);
  assert.equal(s.by_side.buy.avg_r, 2);
  assert.equal(s.by_side.buy.rCount, 1);
  assert.equal(s.by_side.sell.avg_r, -1);
  assert.equal(s.avg_r, 0.5); // (2 - 1) / 2 non-null trades
});

test("computeStats handles 150k trades without call stack overflow", () => {
  const history: ClosedTrade[] = Array.from({ length: 150_000 }, (_, i) => ({
    id: `t${i}`,
    position_side: i % 2 === 0 ? "buy" : "sell",
    qty: 1,
    entry_avg: 100,
    exit_price: 100,
    entry_bar_ts: "2026-01-01",
    entry_index: i,
    exit_bar_ts: "2026-01-01",
    exit_index: i + 1,
    reason: "manual",
    pnl: i % 3 === 0 ? -50 : 80,
    pnl_pct: 1,
    r_multiple: i % 2 === 0 ? 1 : null,
    bars_held: 1,
    session: "us",
  }));
  const s = computeStats(history);
  assert.equal(s.trades, 150_000);
  assert.equal(s.largest_win, 80);
  assert.equal(s.largest_loss, -50);
});

test("evaluator caches stats by history changes and matches one-shot deepEqual", () => {
  const bars = Array.from({ length: 20 }, (_, i) =>
    makeBar(new Date(Date.UTC(2026, 11, 25, 1, i * 5)).toISOString(), 100 + i, 103 + i, 98 + i, 102 + i)
  );
  const cmds = [
    C(bars[0].ts, { type: "place", side: "buy", kind: "market", qty: 2, stop: 95, target: 115 }),
    C(bars[8].ts, { type: "close", qty: 1 }),
  ];
  const ev = createTradingEvaluator(cmds, bars);
  const r1 = ev(3);
  const r2 = ev(4);
  assert.equal(r1.stats, r2.stats); // history unchanged -> cached stats object reused
  for (const cursor of [0, 1, 2, 5, 8, 9, 19, 10, 3]) {
    assert.deepEqual(ev(cursor), evaluateTrading(cmds, bars, cursor));
  }
});

test("updateCommands keeps evaluator equivalent to fresh evaluateTrading", () => {
  const bars = Array.from({ length: 12 }, (_, i) =>
    makeBar(`2026-12-25T01:${String(i * 5).padStart(2, "0")}:00Z`, 100 + i, 104 + i, 97 + i, 101 + i)
  );
  const opts: TradingOptions = { currency: "CNY", leverage: 10, priceDecimals: 2 };
  const a: TradeCommand[] = [
    C(bars[1].ts, { type: "place", side: "buy", kind: "market", qty: 5, stop: 96, target: 120 }),
  ];
  const b: TradeCommand[] = [
    C(bars[0].ts, { type: "place", side: "buy", kind: "limit", qty: 8, price: 101, stop: 97 }),
    C(bars[4].ts, { type: "place", side: "sell", kind: "market", qty: 4 }),
    C(bars[6].ts, { type: "reset_stats" }),
    C(bars[8].ts, { type: "place", side: "sell", kind: "market", qty: 2, stop: 120 }),
  ];
  const ev = createTradingEvaluator(a, bars, opts);
  ev(2);
  ev(7);

  ev.updateCommands?.(b);
  for (const cursor of [0, 3, 8, 11, 5, 5, 2, 9]) {
    assert.deepEqual(ev(cursor), evaluateTrading(b, bars, cursor, opts));
  }

  // Unchanged updateCommands must not disturb forward incremental state.
  const before = ev(6);
  ev.updateCommands?.(b.map((c) => ({ ...c })));
  const after = ev(6);
  assert.equal(before.stats, after.stats);

  const edited = [...b, C(bars[2].ts, { type: "close", qty: 3 })];
  ev.updateCommands?.(edited);
  assert.deepEqual(ev(9), evaluateTrading(edited, bars, 9, opts));
  assert.deepEqual(ev(1), evaluateTrading(edited, bars, 1, opts));
});

test("saveTradeCommands returns boolean and loadTradeCommands drops malformed numeric fields", () => {
  const key = tradeCommandsStorageKey("TESTS");
  const g = globalThis as unknown as { localStorage?: Storage; window?: unknown };
  const hadWindow = "window" in g;
  const prevWindow = g.window;
  const desc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  try {
    delete g.window;
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, String(v)),
        removeItem: (k: string) => void store.delete(k),
      },
    });

    const valid = C("2026-12-25T01:00:00Z", { type: "place", side: "buy", kind: "market", qty: 2 });
    assert.equal(saveTradeCommands([valid], "TESTS"), true);
    assert.deepEqual(loadTradeCommands("TESTS"), [valid]);

    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: () => {
          throw new Error("QuotaExceededError");
        },
        removeItem: () => {},
      },
    });
    assert.equal(saveTradeCommands([valid], "TESTS"), false);

    const corrupted = [
      valid,
      { ...valid, id: "b1", qty: "10" },
      { ...valid, id: "b2", qty: -3 },
      { ...valid, id: "b3", qty: 0 },
      { ...valid, id: "b4", price: "oops" },
      { ...valid, id: "b5", stop: -50 },
      { ...valid, id: "b7", qty: 1e999 },
      null,
      42,
      { id: "b6" },
    ];
    store.set(key, JSON.stringify(corrupted));
    assert.deepEqual(loadTradeCommands("TESTS"), [valid]);

    store.set(key, "{not json");
    assert.deepEqual(loadTradeCommands("TESTS"), []);
  } finally {
    if (desc) Object.defineProperty(globalThis, "localStorage", desc);
    else delete (globalThis as Record<string, unknown>).localStorage;
    if (hadWindow) g.window = prevWindow;
  }
});
