import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  PAPER_INITIAL_BALANCE,
  evaluateTrading,
  loadTradeCommands,
  saveTradeCommands,
  type TradeCommand,
} from "../src/lib/replayTrading.ts";
import type { Bar } from "../src/types";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const app = read("../src/standalone/StandaloneApp.tsx");
const dock = read("../src/components/TradeDock.tsx");

let seq = 0;
function C(bar_ts: string, partial: Omit<TradeCommand, "id" | "created_at" | "bar_ts">): TradeCommand {
  seq += 1;
  return { id: `qa${seq}`, created_at: "2026-12-26T00:00:00Z", bar_ts, ...partial };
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

const BARS = [
  makeBar("2026-12-25T01:00:00Z", 100, 101, 99, 100),
  makeBar("2026-12-25T01:05:00Z", 100, 106, 99.5, 105),
  makeBar("2026-12-25T01:10:00Z", 105, 106, 103, 104),
  makeBar("2026-12-25T01:15:00Z", 104, 109, 103, 108),
];

test("reset_stats zeroes history / stats / realized PnL but keeps open position and working orders", () => {
  const cmds: TradeCommand[] = [
    C(BARS[0].ts, { type: "place", side: "buy", kind: "market", qty: 10 }),
    C(BARS[1].ts, { type: "close", qty: 10 }),
    C(BARS[1].ts, { type: "place", side: "sell", kind: "limit", qty: 5, price: 110 }),
    C(BARS[1].ts, { type: "place", side: "buy", kind: "market", qty: 4 }),
    C(BARS[2].ts, { type: "reset_stats" }),
  ];

  // Before the reset marker the closed trade is still visible (deterministic replay).
  const before = evaluateTrading(cmds, BARS, 1);
  assert.equal(before.history.length, 1);
  assert.equal(before.account.realized_pnl, 50);
  assert.equal(before.account.balance, PAPER_INITIAL_BALANCE + 50);
  assert.equal(before.stats.trades, 1);

  const r = evaluateTrading(cmds, BARS, 2);
  assert.equal(r.history.length, 0);
  assert.equal(r.stats.trades, 0);
  assert.equal(r.stats.win_rate, null);
  assert.equal(r.stats.net_pnl, 0);
  assert.equal(r.account.realized_pnl, 0);
  assert.equal(r.account.balance, PAPER_INITIAL_BALANCE);
  assert.equal(r.account.max_drawdown, 0);
  // Position and working order survive the stats reset.
  assert.equal(r.position?.side, "buy");
  assert.equal(r.position?.qty, 4);
  assert.equal(r.position?.avg_price, 105);
  assert.equal(r.position?.unrealized_pnl, -4); // (104 - 105) * 4
  assert.equal(r.account.equity, PAPER_INITIAL_BALANCE - 4);
  assert.equal(r.orders.length, 1);
  assert.equal(r.orders[0].price, 110);
  // Only the open position's entry fill remains as a chart marker.
  assert.equal(r.fills.length, 1);
  assert.equal(r.fills[0].action, "entry");
  assert.equal(r.fills[0].qty, 4);
  assert.equal(r.fills[0].id, "f1");
  // Equity curve restarts from the initial balance only.
  assert.equal(r.equity_curve.length, 1);
  assert.equal(r.equity_curve[0].value, PAPER_INITIAL_BALANCE);

  const later = evaluateTrading(cmds, BARS, 3);
  assert.equal(later.history.length, 0);
  assert.equal(later.position?.unrealized_pnl, 12); // (108 - 105) * 4
  assert.equal(later.account.equity, PAPER_INITIAL_BALANCE + 12);
});

test("trades after reset_stats count from a clean slate", () => {
  const cmds: TradeCommand[] = [
    C(BARS[0].ts, { type: "place", side: "buy", kind: "market", qty: 10 }),
    C(BARS[1].ts, { type: "close", qty: 10 }),
    C(BARS[1].ts, { type: "reset_stats" }),
    C(BARS[1].ts, { type: "place", side: "sell", kind: "market", qty: 10 }),
    C(BARS[3].ts, { type: "close", qty: 10 }),
  ];
  const r = evaluateTrading(cmds, BARS, 3);
  assert.equal(r.history.length, 1);
  assert.equal(r.history[0].position_side, "sell");
  assert.equal(r.history[0].pnl, -30); // (105 - 108) * 10
  assert.equal(r.stats.trades, 1);
  assert.equal(r.stats.net_pnl, -30);
  assert.equal(r.account.balance, PAPER_INITIAL_BALANCE - 30);
  // 1 short entry + 1 exit fill only (old long fills were cleared).
  assert.equal(r.fills.length, 2);
});

test("reset_stats with no open position leaves a clean initial account", () => {
  const cmds: TradeCommand[] = [
    C(BARS[0].ts, { type: "place", side: "buy", kind: "market", qty: 10 }),
    C(BARS[1].ts, { type: "close", qty: 10 }),
    C(BARS[1].ts, { type: "reset_stats" }),
  ];
  const r = evaluateTrading(cmds, BARS, 2);
  assert.equal(r.position, null);
  assert.equal(r.history.length, 0);
  assert.equal(r.fills.length, 0);
  assert.equal(r.account.balance, PAPER_INITIAL_BALANCE);
  assert.equal(r.account.equity, PAPER_INITIAL_BALANCE);
  assert.equal(r.account.realized_pnl, 0);
});

test("reset_stats command survives localStorage round-trip", () => {
  const store = new Map<string, string>();
  const g = globalThis as unknown as { window?: unknown };
  g.window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
  try {
    saveTradeCommands([C(BARS[2].ts, { type: "reset_stats" })], "XAUUSD");
    const loaded = loadTradeCommands("XAUUSD");
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].type, "reset_stats");
  } finally {
    delete g.window;
  }
});

test("UI wiring: one-click close in the always-visible ticket strip, stats reset in the stats tab", () => {
  // Ticket strip renders the one-click close next to the open position chip.
  const ticket = dock.slice(dock.indexOf('<div className="tv-ticket">'));
  assert.match(ticket, /className="tv-close-all-btn"/);
  assert.match(ticket, /onClick=\{handleCloseAll\}/);
  assert.match(ticket, /一键平仓/);
  assert.match(dock, /onCloseAll: \(\) => void;/);
  assert.match(dock, /onResetStats: \(\) => void;/);

  // Stats tab exposes 统计清零 next to CSV export.
  const statsTab = dock.slice(dock.indexOf('{tab === "stats"'));
  assert.match(statsTab, /onClick=\{onResetStats\}/);
  assert.match(statsTab, /统计清零/);
  assert.match(statsTab, /导出 CSV/);

  // App handlers: close-all sends a full close command; reset-stats sends reset_stats.
  const closeAll = app.slice(app.indexOf("const closeAllPosition = useCallback("));
  const closeAllBody = closeAll.slice(0, closeAll.indexOf("\n  }, ["));
  assert.match(closeAllBody, /type: "close", qty: pos\.qty/);
  const resetStats = app.slice(app.indexOf("const resetStats = useCallback("));
  const resetStatsBody = resetStats.slice(0, resetStats.indexOf("\n  }, ["));
  assert.match(resetStatsBody, /type: "reset_stats"/);
  assert.match(app, /onCloseAll=\{closeAllPosition\}/);
  assert.match(app, /onResetStats=\{resetStats\}/);
});
