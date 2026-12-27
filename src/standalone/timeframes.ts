import type { TvKlineRow } from "./tvData.ts";
import { beijingKeyToUtcMs } from "./tvData.ts";

export type TimeframeMinutes = number;

export interface TimeframeDefinition {
  minutes: TimeframeMinutes;
  label: string;
  name: string;
  tvPeriod: string;
  tvType: "min" | "day";
  tencentPeriod: "m5" | "m15" | "m60" | "day";
}

export const TIMEFRAMES: TimeframeDefinition[] = [
  { minutes: 5, label: "5M", name: "5 分钟", tvPeriod: "5", tvType: "min", tencentPeriod: "m5" },
  { minutes: 15, label: "15M", name: "15 分钟", tvPeriod: "15", tvType: "min", tencentPeriod: "m15" },
  { minutes: 60, label: "1H", name: "60 分钟", tvPeriod: "60", tvType: "min", tencentPeriod: "m60" },
  { minutes: 1440, label: "1D", name: "日线", tvPeriod: "1", tvType: "day", tencentPeriod: "day" },
];

export function timeframeFor(minutes: number): TimeframeDefinition {
  const standard = TIMEFRAMES.find((tf) => tf.minutes === minutes);
  if (standard) return standard;
  return {
    minutes,
    label: minutes >= 1440 && minutes % 1440 === 0 ? `${minutes / 1440}D` : `${minutes}M`,
    name: `${minutes} 分钟`,
    tvPeriod: String(minutes),
    tvType: minutes >= 1440 ? "day" : "min",
    tencentPeriod: minutes === 1440 ? "day" : minutes === 15 ? "m15" : minutes === 60 ? "m60" : "m5",
  };
}

export function availableTimeframes(sourceMinutes: number): TimeframeDefinition[] {
  return TIMEFRAMES.filter((tf) => {
    if (tf.minutes === 1440) return sourceMinutes < 1440 || sourceMinutes === 1440;
    if (sourceMinutes >= 1440 || tf.minutes < sourceMinutes) return false;
    return tf.minutes % sourceMinutes === 0;
  });
}

export interface AggregateOptions {
  /** True when row.time is the bar close stamp; normalized to bar-start before bucketing. */
  barEnd?: boolean;
  sourceIntervalMinutes?: number;
  marketMode?: string;
  /** Group daily bars by trading day (row.session_date or night-session rollover) rather than calendar date. */
  tradingDayAware?: boolean;
}

function inferSourceIntervalMinutes(rows: TvKlineRow[]): number {
  const deltas: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const a = beijingKeyToUtcMs(rows[i - 1].time);
    const b = beijingKeyToUtcMs(rows[i].time);
    const diff = (b - a) / 60000;
    if (Number.isFinite(diff) && diff > 0) deltas.push(diff);
  }
  if (!deltas.length) return 5;
  deltas.sort((x, y) => x - y);
  return deltas[Math.floor(deltas.length / 2)];
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Trading day for night-session bars: >=20:00 rolls to next calendar date, <04:00 stays on date;
 * weekend landing dates shift forward to Monday (Friday night session belongs to Monday's trading day). */
function tradingDayKey(row: TvKlineRow): string {
  if (row.session_date) return row.session_date;
  const datePart = row.time.slice(0, 10);
  const hour = Number(row.time.slice(11, 13));
  const ms = Date.parse(`${datePart}T00:00:00Z`);
  if (!Number.isFinite(ms)) return datePart;
  const base = hour >= 20 ? ms + 86400000 : ms;
  const dt = new Date(base);
  const wd = dt.getUTCDay();
  if (wd === 6) return new Date(base + 2 * 86400000).toISOString().slice(0, 10);
  if (wd === 0) return new Date(base + 86400000).toISOString().slice(0, 10);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

const A_SHARE_WINDOWS: Array<[number, number]> = [
  [9 * 60 + 30, 11 * 60 + 30],
  [13 * 60, 15 * 60],
];

/** Bucket start minute-of-day for a normalized bar-start minute; a_share windows anchor to 09:30 / 13:00. */
function bucketStartMin(minuteOfDay: number, targetMinutes: number, aShare: boolean): number {
  if (aShare) {
    for (const [open, close] of A_SHARE_WINDOWS) {
      if (minuteOfDay >= open && minuteOfDay < close) {
        return open + Math.floor((minuteOfDay - open) / targetMinutes) * targetMinutes;
      }
    }
  }
  return Math.floor(minuteOfDay / targetMinutes) * targetMinutes;
}

/**
 * Aggregate sorted local rows into OHLCV buckets. Output `time` is the first row's original `time`.
 * Non-divisor intraday targets (e.g. 10m source -> 15m) are returned unmerged.
 * Daily aggregation groups by calendar date unless `tradingDayAware` is set (then night session joins
 * the following trading day, or `row.session_date` when present).
 */
export function aggregateRows(rows: TvKlineRow[], targetMinutes: TimeframeMinutes, opts?: AggregateOptions): TvKlineRow[] {
  if (!rows.length) return [];
  const srcMin = opts?.sourceIntervalMinutes && opts.sourceIntervalMinutes > 0
    ? opts.sourceIntervalMinutes
    : inferSourceIntervalMinutes(rows);

  if (targetMinutes !== 1440 && (targetMinutes < srcMin || targetMinutes % srcMin !== 0)) {
    return rows.map((r) => ({ ...r }));
  }

  const barEnd = opts?.barEnd ?? false;
  const aShare = opts?.marketMode === "a_share";
  const out: TvKlineRow[] = [];
  let bucket = "";
  for (const row of rows) {
    let key: string;
    if (targetMinutes === 1440) {
      key = opts?.tradingDayAware ? tradingDayKey(row) : row.time.slice(0, 10);
    } else {
      const ms = beijingKeyToUtcMs(row.time);
      const startMs = barEnd ? ms - srcMin * 60000 : ms;
      const shifted = new Date(startMs + 8 * 3600 * 1000);
      const mod = shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
      const startBucket = bucketStartMin(mod, targetMinutes, aShare);
      key = `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())} ${startBucket}`;
    }
    if (key !== bucket) {
      bucket = key;
      out.push({ ...row });
    } else {
      const current = out[out.length - 1];
      current.high = Math.max(current.high, row.high);
      current.low = Math.min(current.low, row.low);
      current.close = row.close;
      current.volume += row.volume;
    }
  }
  return out;
}

export function stateKeyFor(symbol: string, minutes: number): string {
  return minutes === 5 ? symbol : `${symbol}:TF${minutes}`;
}
