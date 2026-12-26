import type { TvKlineRow } from "./tvData.ts";

export type TimeframeMinutes = 5 | 15 | 60 | 1440;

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
  return TIMEFRAMES.find((tf) => tf.minutes === minutes) ?? TIMEFRAMES[0];
}

export function availableTimeframes(sourceMinutes: number): TimeframeDefinition[] {
  return TIMEFRAMES.filter((tf) => tf.minutes >= sourceMinutes);
}

/** Aggregate already-sorted local rows. Intraday buckets align to Beijing midnight;
 * daily buckets use the source calendar date. Partial leading/trailing buckets remain. */
export function aggregateRows(rows: TvKlineRow[], targetMinutes: TimeframeMinutes): TvKlineRow[] {
  if (!rows.length) return [];
  const out: TvKlineRow[] = [];
  let bucket = "";
  for (const row of rows) {
    const date = row.time.slice(0, 10);
    const hour = Number(row.time.slice(11, 13));
    const minute = Number(row.time.slice(14, 16));
    const key = targetMinutes === 1440
      ? date
      : `${date} ${String(Math.floor((hour * 60 + minute) / targetMinutes) * targetMinutes).padStart(4, "0")}`;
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
