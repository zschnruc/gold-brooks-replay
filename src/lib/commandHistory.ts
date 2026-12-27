import type { TradeCommand } from "./replayTrading";

/** Deterministic offline storage namespace derived from dataset identity so
 * offline CSVs never read or overwrite online instruments (or each other). */
export function offlineDatasetKey(input: {
  symbol: string;
  market: string;
  intervalMinutes: number;
  rows: readonly { time: string; open: number; high: number; low: number; close: number }[];
}): string {
  const { rows } = input;
  const sample = [rows[0], rows[Math.floor(rows.length / 2)], rows[rows.length - 1]]
    .map((r) => (r ? `${r.time},${r.open},${r.high},${r.low},${r.close}` : ""))
    .join("|");
  const raw = `${input.symbol}|${input.market}|${input.intervalMinutes}|${rows.length}|${sample}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const cleanSymbol = input.symbol.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) || "DATA";
  return `OFFLINE-${(h >>> 0).toString(36).toUpperCase()}-${cleanSymbol}`;
}

/** When appending a trade at an earlier replay cursor, drop commands recorded on
 * later bars so abandoned branch orders do not re-execute as replay advances. */
export function truncateCommandsAfterIndex(
  commands: readonly TradeCommand[],
  bars: readonly { ts: string }[],
  cursorIndex: number
): { commands: TradeCommand[]; removed: number } {
  const indexByTs = new Map<string, number>();
  bars.forEach((b, i) => {
    if (!indexByTs.has(b.ts)) indexByTs.set(b.ts, i);
  });
  const kept: TradeCommand[] = [];
  let removed = 0;
  for (const cmd of commands) {
    const idx = indexByTs.get(cmd.bar_ts);
    if (idx !== undefined && idx > cursorIndex) {
      removed++;
    } else {
      kept.push(cmd);
    }
  }
  return { commands: kept, removed };
}

/** Online instruments only support native standard periods (5/15/60, or 1440 for daily-only markets). */
export function onlineTimeframeFor(current: number, minTimeframe: number | undefined): number {
  const min = minTimeframe ?? 5;
  if (min >= 1440) return 1440;
  if ((current === 5 || current === 15 || current === 60) && current >= min) return current;
  return min >= 5 && min < 1440 ? min : 5;
}

/** Round an opening quantity down to the instrument lot step (0 = fractional allowed). */
export function normalizeOpenQty(qty: number, lotSize: number): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  if (!(lotSize > 0)) return Math.round(qty * 10000) / 10000;
  const n = Math.floor((qty + 1e-9) / lotSize) * lotSize;
  return Math.round(n * 10000) / 10000;
}

/** Round a price to instrument decimals (never rounds a positive price to 0 silently in callers). */
export function roundToPriceDecimals(n: number, decimals: number): number {
  const d = Math.max(0, Math.min(10, Math.floor(decimals)));
  const factor = 10 ** d;
  return Math.round((n + Number.EPSILON) * factor) / factor;
}
