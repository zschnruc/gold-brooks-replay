import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeOpenQty,
  offlineDatasetKey,
  onlineTimeframeFor,
  roundToPriceDecimals,
  truncateCommandsAfterIndex,
} from "../src/lib/commandHistory.ts";
import { aggregateRows } from "../src/standalone/timeframes.ts";
import { rowsToBars } from "../src/standalone/tvData.ts";
import type { TradeCommand } from "../src/lib/replayTrading.ts";
import type { TvKlineRow } from "../src/standalone/tvData.ts";

const bars = [{ ts: "2026-12-02 09:00" }, { ts: "2026-12-02 09:05" }, { ts: "2026-12-02 09:10" }, { ts: "2026-12-02 09:15" }];

function cmd(id: string, bar_ts: string): TradeCommand {
  return { id, created_at: "2026-12-02T00:00:00Z", type: "close", qty: 1, bar_ts };
}

test("offline dataset keys never collide with online symbols or other files", () => {
  const row = (time: string, close: number) => ({ time, open: close - 1, high: close + 1, low: close - 2, close });
  const base = { symbol: "XAUUSD", market: "xauusd", intervalMinutes: 5 };
  const a = offlineDatasetKey({ ...base, rows: [row("2024-01-02 09:00", 2000), row("2024-01-02 09:05", 2001)] });
  const b = offlineDatasetKey({ ...base, rows: [row("2024-01-02 09:00", 2000), row("2024-01-02 09:05", 2002)] });
  const same = offlineDatasetKey({ ...base, rows: [row("2024-01-02 09:00", 2000), row("2024-01-02 09:05", 2001)] });
  assert.notEqual(a, "XAUUSD");
  assert.ok(a.startsWith("OFFLINE-"));
  assert.notEqual(a, b);
  assert.equal(a, same);
});

test("branch truncation removes strictly later commands while preserving same-bar and unknown commands", () => {
  const cmds = [cmd("a", bars[0].ts), cmd("b", bars[1].ts), cmd("c", bars[2].ts), cmd("d", bars[2].ts), cmd("e", "2020-01-01 00:00")];
  const res = truncateCommandsAfterIndex(cmds, bars, 1);
  assert.deepEqual(res.commands.map((c) => c.id), ["a", "b", "e"]);
  assert.equal(res.removed, 2);
  assert.deepEqual(truncateCommandsAfterIndex(cmds, bars, 3).removed, 0);
});

test("online timeframe selection and open qty normalization respect instrument specs", () => {
  assert.equal(onlineTimeframeFor(60, 1440), 1440);
  assert.equal(onlineTimeframeFor(60, 5), 60);
  assert.equal(onlineTimeframeFor(30, 5), 5);
  assert.equal(onlineTimeframeFor(5, 15), 15);
  assert.equal(normalizeOpenQty(250, 100), 200);
  assert.equal(normalizeOpenQty(99, 100), 0);
  assert.equal(normalizeOpenQty(1.23456, 0), 1.2346);
  assert.equal(roundToPriceDecimals(1.23456, 4), 1.2346);
  assert.ok(roundToPriceDecimals(0.00421, 4) > 0);
});

test("offline higher-timeframe bars never depend on source rows outside their bucket", () => {
  const src: TvKlineRow[] = [];
  const startMs = Date.parse("2024-01-02T09:00:00+08:00");
  for (let i = 0; i < 120; i++) {
    const t = new Date(startMs + i * 5 * 60000);
    const key = `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")} ${String(t.getUTCHours()).padStart(2, "0")}:${String(t.getUTCMinutes()).padStart(2, "0")}`;
    const base = 2000 + i;
    src.push({ time: key, open: base, high: base + 3, low: base - 2, close: base + 1, volume: i + 1 });
  }
  const fullAgg = aggregateRows(src, 15, { sourceIntervalMinutes: 5, tradingDayAware: true });
  const fullBars = rowsToBars(fullAgg, { athensGold: true, intervalMinutes: 15 });

  // Re-aggregate prefixes of source rows and compare every HTF bar they contain:
  // once a bucket is complete, appending later source rows must never change its OHLC or EMA.
  for (const cut of [9, 18, 45, 72]) {
    const prefixAgg = aggregateRows(src.slice(0, cut), 15, { sourceIntervalMinutes: 5, tradingDayAware: true });
    const prefixBars = rowsToBars(prefixAgg, { athensGold: true, intervalMinutes: 15 });
    const lastCompletePrefixCount = Math.floor(cut / 3);
    for (let k = 0; k < lastCompletePrefixCount; k++) {
      const p = prefixBars[k];
      const f = fullBars[k];
      assert.equal(p.ts, f.ts);
      assert.equal(p.open, f.open);
      assert.equal(p.high, f.high);
      assert.equal(p.low, f.low);
      assert.equal(p.close, f.close);
      assert.equal(p.volume, f.volume);
      assert.equal(p.ema20, f.ema20);
    }
  }
});
