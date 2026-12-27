import Papa from "papaparse";
import type { InstrumentInfo } from "../types";
import { futuresSessionFor, goldSessionFor, rowsToBars, type TvKlineRow } from "./tvData.ts";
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

const STRONG_TIME_HEADERS = ["datetime", "timestamp", "交易时间", "日期时间"];
const TIME_HEADERS = [...STRONG_TIME_HEADERS, "time", "时间", "date", "日期"];
const DATE_HEADERS = ["date", "日期", "交易日期"];
const CLOCK_HEADERS = ["time", "时间", "时刻"];
const FIELD_HEADERS = {
  open: ["open", "o", "开盘", "开盘价", "历史开盘价"],
  high: ["high", "h", "最高", "最高价", "历史最高价"],
  low: ["low", "l", "最低", "最低价", "历史最低价"],
  close: ["close", "c", "收盘", "收盘价", "历史收盘价"],
} as const;
const FIELD_FUZZY = {
  open: /open$|开盘(价)?$/,
  high: /high$|最高(价)?$/,
  low: /low$|最低(价)?$/,
  close: /close$|收盘(价)?$/,
} as const;
const VOLUME_HEADERS = ["volume", "vol", "成交量", "交易量", "成交量(手)", "tick_volume", "历史成交量"];
const VOLUME_FUZZY = /volume$|成交量(手)?$|交易量$|tickvolume$/;
const EPOCH_MIN_MS = Date.UTC(1970, 0, 1);
const EPOCH_MAX_MS = Date.UTC(2100, 0, 1);
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

function normalizedHeader(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_\-[\]()（）【】"“”‘’':：,，.]/g, "");
}

function findExactHeader(headers: string[], aliases: readonly string[]): string | null {
  const keys = new Map<string, string>();
  for (const h of headers) {
    const norm = normalizedHeader(h);
    if (!keys.has(norm)) keys.set(norm, h);
  }
  for (const alias of aliases) {
    const hit = keys.get(normalizedHeader(alias));
    if (hit) return hit;
  }
  return null;
}

function findHeader(headers: string[], aliases: readonly string[], fuzzy?: RegExp): string | null {
  const exact = findExactHeader(headers, aliases);
  if (exact) return exact;
  if (fuzzy) {
    for (const h of headers) {
      if (fuzzy.test(normalizedHeader(h))) return h;
    }
  }
  return null;
}

function findTimeHeader(headers: string[]): string | null {
  const strong = findExactHeader(headers, STRONG_TIME_HEADERS);
  if (strong) return strong;
  const norm = headers.map((h) => ({ h, key: normalizedHeader(h) }));
  for (const entry of norm) {
    if (entry.key.endsWith("交易时间") || entry.key.endsWith("日期时间")) return entry.h;
  }
  for (const entry of norm) {
    if (entry.key.includes("交易时间") || entry.key.includes("datetime")) return entry.h;
  }
  return findExactHeader(headers, ["time", "时间"]) ?? findExactHeader(headers, ["date", "日期", "交易日期"]);
}

function validParts(y: number, mo: number, d: number, h: number, mi: number, s: number): boolean {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h < 0 || h >= 24 || mi < 0 || mi >= 60 || s < 0 || s >= 60) return false;
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

function wallKey(y: number, mo: number, d: number, h: number, mi: number, s = 0): string | null {
  if (!validParts(y, mo, d, h, mi, s)) return null;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${y}-${p(mo)}-${p(d)} ${p(h)}:${p(mi)}${s !== 0 ? `:${p(s)}` : ""}`;
}

function beijingPartsFromUtcMs(ms: number) {
  const d = new Date(Math.floor(ms) + BEIJING_OFFSET_MS);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() };
}

function keyFromBeijingUtcMs(ms: number): string | null {
  if (!Number.isFinite(ms)) return null;
  const b = beijingPartsFromUtcMs(ms);
  return wallKey(b.y, b.mo, b.d, b.h, b.mi, b.s);
}

/** Convert common export timestamps to Beijing wall-clock keys. Naive values are
 * deliberately treated as Beijing time, matching the rest of this standalone app. */
export function parseOfflineTime(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;

  const compact = /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})?(\d{2})?)?$/.exec(text);
  if (compact) {
    const key = wallKey(+compact[1], +compact[2], +compact[3], +(compact[4] ?? 0), +(compact[5] ?? 0), +(compact[6] ?? 0));
    if (key) return key;
    if (+compact[1] >= 1900 && +compact[1] <= 2099) return null;
  }

  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const n = Number(text);
    const ms = n >= 1e8 && n < 1e11 ? n * 1000 : n >= 1e11 && n < 1e14 ? n : NaN;
    if (Number.isFinite(ms) && ms >= EPOCH_MIN_MS && ms < EPOCH_MAX_MS) return keyFromBeijingUtcMs(ms);
  }

  const compactClock = /^(\d{4})(\d{2})(\d{2})[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (compactClock) return wallKey(+compactClock[1], +compactClock[2], +compactClock[3], +compactClock[4], +compactClock[5], +(compactClock[6] ?? 0));

  const normal = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(text);
  if (normal) {
    const y = +normal[1];
    const mo = +normal[2];
    const d = +normal[3];
    const h = +(normal[4] ?? 0);
    const mi = +(normal[5] ?? 0);
    const s = +(normal[6] ?? 0);
    const key = wallKey(y, mo, d, h, mi, s);
    if (!key) return null;
    if (!normal[7] || normal[4] === undefined) return key;
    const p = (n: number) => String(n).padStart(2, "0");
    const tz = normal[7] === "Z" ? "Z" : normal[7].replace(/^([+-]\d{2})(\d{2})$/, "$1:$2");
    const parsedMs = Date.parse(`${p(y)}-${p(mo)}-${p(d)}T${p(h)}:${p(mi)}:${p(s)}${tz}`);
    return Number.isFinite(parsedMs) ? keyFromBeijingUtcMs(parsedMs) : null;
  }

  const us = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec(text);
  if (us) return wallKey(+us[3], +us[1], +us[2], +(us[4] ?? 0), +(us[5] ?? 0), +(us[6] ?? 0));

  return null;
}

function numeric(raw: unknown): number {
  const text = String(raw ?? "").trim().replace(/\s/g, "");
  return text ? Number(text) : NaN;
}

function decimalPlaces(raw: unknown): number {
  const m = /^[+-]?\d+\.(\d+)$/.exec(String(raw ?? "").trim());
  return m ? m[1].length : 0;
}

function wallToUtcMs(key: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(key);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)) - BEIJING_OFFSET_MS;
}

function detectInterval(rows: TvKlineRow[]): number {
  const diffsSec: number[] = [];
  for (let i = 1; i < rows.length && diffsSec.length < 2000; i++) {
    const diffSec = (wallToUtcMs(rows[i].time) - wallToUtcMs(rows[i - 1].time)) / 1000;
    if (diffSec > 0 && diffSec <= 24 * 3600) diffsSec.push(diffSec);
  }
  diffsSec.sort((a, b) => a - b);
  const medianMin = (diffsSec[Math.floor(diffsSec.length / 2)] ?? 300) / 60;
  return Math.max(1, Math.round(medianMin));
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
  const fields = Object.fromEntries(
    (Object.keys(FIELD_HEADERS) as (keyof typeof FIELD_HEADERS)[]).map((key) => [key, findHeader(headers, FIELD_HEADERS[key], FIELD_FUZZY[key])]),
  );
  if (Object.values(fields).some((v) => !v)) {
    throw new Error("缺少 OHLC 列。表头需包含 time/date、open、high、low、close（也支持中文表头）");
  }
  const volumeKey = findHeader(headers, VOLUME_HEADERS, VOLUME_FUZZY);
  const dateKey = findHeader(headers, DATE_HEADERS);
  const clockKey = findHeader(headers, CLOCK_HEADERS);
  const timeKey = findTimeHeader(headers) ?? findHeader(headers, TIME_HEADERS);
  if (!timeKey && !dateKey) throw new Error("缺少时间列：请提供 datetime，或 date 与 time 两列");

  const byTime = new Map<string, TvKlineRow>();
  let duplicates = 0;
  let skipped = 0;
  let maxDecimals = 0;
  for (const row of parsed.data) {
    const rawTime =
      dateKey && clockKey && dateKey !== clockKey && (!timeKey || timeKey === dateKey || timeKey === clockKey)
        ? `${String(row[dateKey] ?? "").trim()} ${String(row[clockKey] ?? "").trim()}`
        : row[timeKey ?? dateKey!];
    const time = parseOfflineTime(rawTime);
    const openRaw = row[fields.open!];
    const closeRaw = row[fields.close!];
    const open = numeric(openRaw);
    const high = numeric(row[fields.high!]);
    const low = numeric(row[fields.low!]);
    const close = numeric(closeRaw);
    if (!time || ![open, high, low, close].every((v) => Number.isFinite(v) && v > 0) || low > Math.min(open, close) || high < Math.max(open, close) || low > high) {
      skipped++;
      continue;
    }
    if (maxDecimals < 6) maxDecimals = Math.max(maxDecimals, decimalPlaces(openRaw), decimalPlaces(closeRaw));
    const vol = volumeKey ? numeric(row[volumeKey]) : 0;
    const volume = Number.isFinite(vol) && vol >= 0 ? vol : 0;
    if (byTime.has(time)) duplicates++;
    byTime.set(time, { time, open, high, low, close, volume });
  }
  const rows = [...byTime.values()].sort((a, b) => a.time.localeCompare(b.time));
  if (rows.length < 2) throw new Error("有效 K 线不足 2 根，请检查时间格式和 OHLC 数值");
  if (rows.length > 500000) throw new Error("单个文件最多导入 500,000 根有效 K 线；多年分钟数据请按年份拆分");

  const market = options.market ?? "xauusd";
  const fileBase = options.fileName.replace(/\.[^.]+$/, "").trim();
  const symbol = (options.symbol?.trim() || fileBase || "OFFLINE").toUpperCase().slice(0, 32);
  const intervalMinutes = detectInterval(rows);
  const priceDecimals = Math.min(6, Math.max(2, maxDecimals));
  const instrument: InstrumentInfo = {
    symbol,
    name: options.fileName,
    market,
    market_label: market === "xauusd" ? "本地贵金属" : market === "a_share" ? "本地 A 股" : "本地期货",
    exchange: "本地 CSV",
    provider: "offline_csv",
    provider_label: "本地 CSV",
    session_mode: market === "xauusd" ? "gold" : market === "a_share" ? "a_share" : "cn_futures",
    price_decimals: priceDecimals,
    tick_size: Number(Math.pow(10, -priceDecimals).toFixed(priceDecimals)),
    min_timeframe: intervalMinutes,
    custom: true,
  };
  const nowMs = Date.UTC(2999, 0, 1);
  const bars = rowsToBars(rows, { athensGold: market === "xauusd", nowMs, intervalMinutes });
  const daily = intervalMinutes >= 1440;
  for (let i = 0; i < bars.length; i++) {
    const time = rows[i].time;
    if (time.length > 16) {
      const closeMs = wallToUtcMs(time) + intervalMinutes * 60000;
      bars[i].is_complete = Number.isFinite(closeMs) ? nowMs >= closeMs : true;
      bars[i].gold_session = daily ? null : market === "xauusd" ? goldSessionFor(time.slice(0, 16)) : futuresSessionFor(time.slice(0, 16));
    }
    if (market === "a_share" && !daily) {
      const mod = Number(time.slice(11, 13)) * 60 + Number(time.slice(14, 16));
      bars[i].gold_session = (mod >= 9 * 60 + 30 && mod < 11 * 60 + 30) || (mod >= 13 * 60 && mod < 15 * 60) ? "day" : null;
    }
  }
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

export function decodeOfflineBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(buffer);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(buffer);
  }
  // UTF-16LE without BOM passes a strict UTF-8 check because NUL is valid UTF-8.
  const probe = bytes.subarray(0, Math.min(512, bytes.length));
  let evenZeros = 0;
  let oddZeros = 0;
  for (let i = 0; i < probe.length; i++) {
    if (probe[i] === 0) {
      if (i % 2 === 0) evenZeros++;
      else oddZeros++;
    }
  }
  if (oddZeros > 8 && oddZeros > evenZeros * 4) return new TextDecoder("utf-16le").decode(buffer);
  if (evenZeros > 8 && evenZeros > oddZeros * 4) return new TextDecoder("utf-16be").decode(buffer);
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

export async function decodeOfflineFile(file: File): Promise<string> {
  if (file.size > 100 * 1024 * 1024) throw new Error("文件超过 100 MB，请按年份或月份拆分后导入");
  const buffer = await file.arrayBuffer();
  return decodeOfflineBuffer(buffer);
}

export const OFFLINE_SAMPLE_CSV = `time,open,high,low,close\n2024-01-02 09:00,2045.20,2048.60,2043.80,2047.10\n2024-01-02 09:05,2047.10,2049.30,2046.20,2048.50\n2024-01-02 09:10,2048.50,2050.10,2045.90,2046.40\n`;
