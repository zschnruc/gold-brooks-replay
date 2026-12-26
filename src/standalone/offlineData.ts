import Papa from "papaparse";
import type { InstrumentInfo } from "../types";
import { formatBeijingKey, rowsToBars, type TvKlineRow } from "./tvData.ts";
import type { MarketDataResult } from "./marketData.ts";

export type OfflineMarket = "xauusd" | "cn_futures" | "a_share";

export interface OfflineImportOptions {
  fileName: string;
  symbol?: string;
  market?: OfflineMarket;
}

export interface OfflineImportResult extends MarketDataResult {
  instrument: InstrumentInfo;
  intervalMinutes: number;
  fileName: string;
}

const TIME_HEADERS = ["datetime", "timestamp", "交易时间", "日期时间", "time", "时间", "date", "日期"];
const DATE_HEADERS = ["date", "日期", "交易日期"];
const CLOCK_HEADERS = ["time", "时间", "时刻"];
const FIELD_HEADERS = {
  open: ["open", "o", "开盘", "开盘价", "历史开盘价"],
  high: ["high", "h", "最高", "最高价", "历史最高价"],
  low: ["low", "l", "最低", "最低价", "历史最低价"],
  close: ["close", "c", "收盘", "收盘价", "历史收盘价"],
} as const;

function normalizedHeader(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/[\s_\-[\]()（）]/g, "");
}

function findHeader(headers: string[], aliases: readonly string[]): string | null {
  const keys = new Map(headers.map((h) => [normalizedHeader(h), h]));
  for (const alias of aliases) {
    const hit = keys.get(normalizedHeader(alias));
    if (hit) return hit;
  }
  return null;
}

function validParts(y: number, mo: number, d: number, h: number, mi: number, s: number): boolean {
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d && h >= 0 && h < 24 && mi >= 0 && mi < 60 && s >= 0 && s < 60;
}

function wallKey(y: number, mo: number, d: number, h: number, mi: number, s = 0): string | null {
  if (!validParts(y, mo, d, h, mi, s)) return null;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${y}-${p(mo)}-${p(d)} ${p(h)}:${p(mi)}`;
}

/** Convert common export timestamps to Beijing wall-clock keys. Naive values are
 * deliberately treated as Beijing time, matching the rest of this standalone app. */
export function parseOfflineTime(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  if (/^\d{10}(?:\.\d+)?$/.test(text) || /^\d{13}$/.test(text)) {
    const n = Number(text);
    const ms = text.length === 10 ? n * 1000 : n;
    return Number.isFinite(ms) && ms > 0 ? formatBeijingKey(ms) : null;
  }
  const compact = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})?)?$/.exec(text);
  if (compact) return wallKey(+compact[1], +compact[2], +compact[3], +(compact[4] ?? 0), +(compact[5] ?? 0), +(compact[6] ?? 0));
  const normal = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(text);
  if (!normal) return null;
  const key = wallKey(+normal[1], +normal[2], +normal[3], +(normal[4] ?? 0), +(normal[5] ?? 0), +(normal[6] ?? 0));
  if (!key) return null;
  if (!normal[7]) return key;
  const parsedMs = Date.parse(text.replace(/(\d{2})(\d{2})$/, "$1:$2"));
  return Number.isFinite(parsedMs) ? formatBeijingKey(parsedMs) : null;
}

function numeric(raw: unknown): number {
  const text = String(raw ?? "").trim().replace(/\s/g, "");
  return text ? Number(text) : NaN;
}

function detectInterval(rows: TvKlineRow[]): number {
  const diffs: number[] = [];
  for (let i = 1; i < rows.length && diffs.length < 2000; i++) {
    const diff = Date.parse(rows[i].time.replace(" ", "T") + ":00+08:00") - Date.parse(rows[i - 1].time.replace(" ", "T") + ":00+08:00");
    const mins = diff / 60000;
    if (mins > 0 && mins <= 24 * 60) diffs.push(mins);
  }
  diffs.sort((a, b) => a - b);
  return Math.max(1, Math.round(diffs[Math.floor(diffs.length / 2)] ?? 5));
}

export function intervalLabel(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440}D`;
  if (minutes % 60 === 0) return `${minutes / 60}H`;
  return `${minutes}M`;
}

export function parseOfflineCsv(text: string, options: OfflineImportOptions): OfflineImportResult {
  const parsed = Papa.parse<Record<string, unknown>>(text.replace(/^\uFEFF/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });
  const headers = parsed.meta.fields ?? [];
  const fields = Object.fromEntries(Object.entries(FIELD_HEADERS).map(([key, aliases]) => [key, findHeader(headers, aliases)]));
  if (Object.values(fields).some((v) => !v)) {
    throw new Error("缺少 OHLC 列。表头需包含 time/date、open、high、low、close（也支持中文表头）");
  }
  const dateKey = findHeader(headers, DATE_HEADERS);
  const clockKey = findHeader(headers, CLOCK_HEADERS);
  const timeKey = findHeader(headers, TIME_HEADERS);
  if (!timeKey && !dateKey) throw new Error("缺少时间列：请提供 datetime，或 date 与 time 两列");

  const byTime = new Map<string, TvKlineRow>();
  let duplicates = 0;
  let skipped = 0;
  for (const row of parsed.data) {
    // When date and clock are separate columns, combine them instead of losing the clock.
    const rawTime = dateKey && clockKey && dateKey !== clockKey ? `${String(row[dateKey] ?? "").trim()} ${String(row[clockKey] ?? "").trim()}` : row[timeKey ?? dateKey!];
    const time = parseOfflineTime(rawTime);
    const open = numeric(row[fields.open!]);
    const high = numeric(row[fields.high!]);
    const low = numeric(row[fields.low!]);
    const close = numeric(row[fields.close!]);
    if (!time || ![open, high, low, close].every((v) => Number.isFinite(v) && v > 0) || low > Math.min(open, close) || high < Math.max(open, close) || low > high) {
      skipped++;
      continue;
    }
    if (byTime.has(time)) duplicates++;
    byTime.set(time, { time, open, high, low, close, volume: 0 });
  }
  const rows = [...byTime.values()].sort((a, b) => a.time.localeCompare(b.time));
  if (rows.length < 2) throw new Error("有效 K 线不足 2 根，请检查时间格式和 OHLC 数值");
  if (rows.length > 500000) throw new Error("单个文件最多导入 500,000 根有效 K 线；多年分钟数据请按年份拆分");

  const market = options.market ?? "xauusd";
  const fileBase = options.fileName.replace(/\.[^.]+$/, "").trim();
  const symbol = (options.symbol?.trim() || fileBase || "OFFLINE").toUpperCase().slice(0, 32);
  const intervalMinutes = detectInterval(rows);
  const instrument: InstrumentInfo = {
    symbol,
    name: options.fileName,
    market,
    market_label: market === "xauusd" ? "本地贵金属" : market === "a_share" ? "本地 A 股" : "本地期货",
    exchange: "本地 CSV",
    provider: "offline_csv",
    provider_label: "本地 CSV",
    session_mode: market === "xauusd" ? "gold" : "cn_futures",
    price_decimals: 4,
    tick_size: 0.0001,
    custom: true,
  };
  // Historical files are immutable: every row is complete, including the latest one.
  const nowMs = Date.UTC(2999, 0, 1);
  const bars = rowsToBars(rows, { athensGold: market === "xauusd", nowMs, intervalMinutes });
  return {
    instrument,
    intervalMinutes,
    fileName: options.fileName,
    bars,
    rows,
    meta: {
      endpoint: options.fileName,
      code: symbol,
      total: rows.length,
      received: parsed.data.length,
      skipped: skipped + parsed.errors.length,
      futureSkipped: 0,
      duplicates,
      fetchedAt: new Date().toISOString(),
      fetchedMs: Date.now(),
    },
  };
}

export async function decodeOfflineFile(file: File): Promise<string> {
  if (file.size > 100 * 1024 * 1024) throw new Error("文件超过 100 MB，请按年份或月份拆分后导入");
  const buffer = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    try {
      return new TextDecoder("gb18030").decode(buffer);
    } catch {
      throw new Error("无法识别文件编码，请另存为 UTF-8 CSV 后重试");
    }
  }
}

export const OFFLINE_SAMPLE_CSV = `time,open,high,low,close\n2024-01-02 09:00,2045.20,2048.60,2043.80,2047.10\n2024-01-02 09:05,2047.10,2049.30,2046.20,2048.50\n2024-01-02 09:10,2048.50,2050.10,2045.90,2046.40\n`;
