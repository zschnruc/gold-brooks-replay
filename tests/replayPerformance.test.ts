import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTradingEvaluator, evaluateTrading, type TradeCommand } from "../src/lib/replayTrading.ts";
import type { Bar } from "../src/types.ts";

const bars: Bar[] = Array.from({ length: 40 }, (_, i) => ({
  ts: new Date(Date.UTC(2026, 0, 1, 0, i * 5)).toISOString(),
  open: 100 + i,
  high: 104 + i,
  low: 98 + i,
  close: 102 + i,
  volume: 10,
  session_date: "2026-01-01",
  gold_session: "asian",
  ema20: 100 + i,
  ema50: 100 + i,
  atr: 2,
  is_complete: true,
  bar_type: null,
  bar_type_zh: null,
  market_cycle: null,
}));

const commands: TradeCommand[] = [
  { id: "p1", created_at: "2026-01-01T00:00:00Z", type: "place", bar_ts: bars[1].ts, side: "buy", kind: "market", qty: 2, stop: 95, target: 125 },
  { id: "p2", created_at: "2026-01-01T00:00:00Z", type: "place", bar_ts: bars[8].ts, side: "sell", kind: "limit", qty: 1, price: 115 },
  { id: "c1", created_at: "2026-01-01T00:00:00Z", type: "close", bar_ts: bars[18].ts, qty: 1 },
  { id: "p3", created_at: "2026-01-01T00:00:00Z", type: "place", bar_ts: bars[23].ts, side: "sell", kind: "market", qty: 1 },
];

test("incremental trading matches one-shot results forward, backward and after repeated cursors", () => {
  const evaluate = createTradingEvaluator(commands, bars, { currency: "USD" });
  for (const cursor of [0, 1, 2, 8, 9, 10, 18, 23, 30, 39, 20, 8, 9, 39, 39]) {
    assert.deepEqual(evaluate(cursor), evaluateTrading(commands, bars, cursor, { currency: "USD" }));
  }
});

test("forward chart steps append one bar instead of resetting the full dataset", () => {
  const source = readFileSync(new URL("../src/components/ChartPanel.tsx", import.meta.url), "utf8");
  assert.match(source, /if \(canAppend\) \{[\s\S]*?candle\.update\(/);
  assert.match(source, /if \(canAppend\) \{[\s\S]*?ema\.update\(/);
  assert.match(source, /\} else \{\s*candle\.setData\(/);
  assert.match(source, /const bandFrom = Math\.max\(0, visibleFrom - 400\)/);
  assert.doesNotMatch(source, /for \(const seg of buildSessionBands\(bs\)\)/);
});

test("large forward replay reuses trading state rather than rescanning prior bars", () => {
  const manyBars: Bar[] = Array.from({ length: 50_000 }, (_, i) => ({
    ...bars[i % bars.length],
    ts: new Date(Date.UTC(2020, 0, 1) + i * 300_000).toISOString(),
  }));
  const evaluate = createTradingEvaluator([], manyBars);
  evaluate(20_000);
  const start = performance.now();
  for (let i = 20_001; i <= 30_000; i++) evaluate(i);
  const elapsed = performance.now() - start;
  // Generous ceiling detects accidental O(history) scans without depending on CI speed.
  assert.ok(elapsed < 2_000, `10,000 incremental bars took ${elapsed.toFixed(1)}ms`);
});
