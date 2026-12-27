/**
 * Standalone (single-file HTML) market data layer.
 *
 * Pulls 5-minute klines straight from TradingVue's public chart endpoint
 * (`mkt.tradingvue.com`) in the browser — no backend, no local data store:
 *   - Spot gold  : /v1/X/other/spechisperiodkline      code=GOLD  (Athens wall time -> Beijing)
 *   - CN futures : /v1/{shfe|dce|zce}/other/spechisperiodkline code=au666 / rb666 / SA666 ... (Beijing wall time)
 *
 * The parsing / timezone / indicator logic here mirrors the backend provider
 * (backend/app/providers/tradingvue.py + cn_futures.py + sessions.py) so the
 * standalone page shows the same 5m bars as the full workbench.
 */
import type { Bar, GoldSession, InstrumentInfo } from "../types";
import { STANDALONE_CATALOG } from "./catalog.ts";

import type { TimeframeDefinition } from "./timeframes.ts";
import { timeframeFor } from "./timeframes.ts";

export const TV_API_HOST = "mkt.tradingvue.com";
export const TV_KLINE_PATH = "/v1/{exchange}/other/spechisperiodkline";
export const TV_SELECT_FIELDS = "date,open,high,low,close,volume,tradeDay";
/** ~5.4 trading days of 5m bars — same full-pull depth as the backend. */
export const TV_FULL_BARS = 1500;
export const INTERVAL_MINUTES = 5;

export const TV_INSTRUMENTS: InstrumentInfo[] = STANDALONE_CATALOG;

const CATALOG_BY_SYMBOL = new Map<string, InstrumentInfo>(TV_INSTRUMENTS.map((i) => [i.symbol, i]));
const CUSTOM_FUTURES_RE = /^(?:[A-Z]{1,3}0|[A-Z]{1,2}\d{3,4})$/;
const PRODUCT_SYMBOL_RE = /^([A-Z]{1,2})(\d+)$/;

/** Products TradingVue carries (shfe / dce / zce main contracts), keyed by product prefix. */
const PRODUCT_TV: Record<string, { exchange: string; base: string }> = {};
for (const inst of TV_INSTRUMENTS) {
  if (inst.market !== "cn_futures" || !inst.tradingvue_exchange || !inst.tradingvue_symbol) continue;
  if (!/0$/.test(inst.symbol)) continue;
  PRODUCT_TV[inst.symbol.slice(0, -1)] = {
    exchange: inst.tradingvue_exchange.toLowerCase(),
    base: inst.tradingvue_symbol.replace(/666$/, ""),
  };
}

export function normalizeSymbol(raw: string | null | undefined): string {
  return String(raw || "").trim().toUpperCase();
}

/**
 * Resolve a catalog symbol (XAUUSD / AU0 / RB0 ...) or a custom futures contract
 * (RB2705, SA2705, SA705 ...) into an instrument with TradingVue exchange/code.
 */
export function resolveTvInstrument(rawSymbol: string): InstrumentInfo | null {
  const symbol = normalizeSymbol(rawSymbol);
  const hit = CATALOG_BY_SYMBOL.get(symbol);
  if (hit) return hit;
  if (!CUSTOM_FUTURES_RE.test(symbol)) return null;
  const m = PRODUCT_SYMBOL_RE.exec(symbol);
  if (!m) return null;
  const product = m[1];
  const digits = m[2];
  const info = PRODUCT_TV[product];
  if (!info) return null;
  let code = "";
  if (digits === "0") {
    code = `${info.base}666`;
  } else if (info.exchange === "shfe" || info.exchange === "dce") {
    if (digits.length === 4) code = `${info.base}${digits}`;
  } else if (info.exchange === "zce") {
    const full = digits.length === 3 ? `2${digits}` : digits;
    if (full.length === 4) code = `${info.base}${full}`;
  }
  if (!code) return null;
  const baseInst = CATALOG_BY_SYMBOL.get(`${product}0`);
  return {
    symbol,
    name: `${symbol} 中国期货`,
    market: "cn_futures",
    market_label: "中国期货",
    exchange: baseInst?.exchange ?? "自定义合约",
    provider: "tradingvue_futures",
    provider_label: "TradingVue 期货",
    session_mode: "cn_futures",
    price_decimals: baseInst?.price_decimals ?? 2,
    tick_size: baseInst?.tick_size ?? 1,
    tradingvue_exchange: info.exchange,
    tradingvue_symbol: code,
    custom: true,
  };
}

export const STANDALONE_SYMBOL_KEY = "gold-pa-instrument-v1";
export const DEFAULT_SYMBOL = "XAUUSD";

export function initialSymbol(): string {
  try {
    const qp = new URLSearchParams(window.location.search).get("symbol");
    if (qp) {
      const resolved = resolveTvInstrument(qp);
      if (resolved) return resolved.symbol;
    }
    const stored = window.localStorage.getItem(STANDALONE_SYMBOL_KEY);
    if (stored) {
      const resolved = resolveTvInstrument(stored);
      if (resolved) return resolved.symbol;
    }
  } catch {
    // storage / URL unavailable — fall through to default
  }
  return DEFAULT_SYMBOL;
}

export function saveStoredSymbol(symbol: string): void {
  try {
    window.localStorage.setItem(STANDALONE_SYMBOL_KEY, normalizeSymbol(symbol));
  } catch {
    // ignore storage failures
  }
}

/* ------------------------------------------------------------------ */
/* Time helpers (Beijing wall-clock "YYYY-MM-DD HH:MM")                */
/* ------------------------------------------------------------------ */

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatBeijingKey(utcMs: number): string {
  const d = new Date(utcMs + BEIJING_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(
    d.getUTCMinutes()
  )}`;
}

/** Beijing wall-clock key -> UTC epoch ms. */
export function beijingKeyToUtcMs(key: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(key);
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) - BEIJING_OFFSET_MS;
}

interface RawParts {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

/** Parse TradingVue's `YYYYMMDD` / `YYYYMMDDHHMMSS` / `YYYYMMDDHHMM` token. */
export function parseTvRawTime(raw: unknown): RawParts | null {
  const text = String(raw ?? "").trim();
  const size = text.length >= 14 ? 14 : text.length >= 12 ? 12 : text.length >= 8 ? 8 : 0;
  if (!size) return null;
  const digits = text.slice(0, size);
  if (!/^\d+$/.test(digits)) return null;
  const y = Number(digits.slice(0, 4));
  const mo = Number(digits.slice(4, 6));
  const d = Number(digits.slice(6, 8));
  const h = Number(digits.slice(8, 10));
  const mi = Number(digits.slice(10, 12));
  const s = size === 14 ? Number(digits.slice(12, 14)) : 0;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const check = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return { y, mo, d, h, mi, s };
}

const athensFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Athens",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function athensOffsetMinutes(utcMs: number): number {
  const arr = athensFormatter.formatToParts(new Date(utcMs));
  const get = (type: string) => Number(arr.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return Math.round((asUtc - utcMs) / 60000);
}

/** Europe/Athens wall-clock parts -> UTC epoch ms (DST aware, two-pass). */
function athensWallToUtcMs(p: RawParts): number {
  const guess = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  const off1 = athensOffsetMinutes(guess);
  const utc1 = guess - off1 * 60000;
  const off2 = athensOffsetMinutes(utc1);
  return off2 === off1 ? utc1 : guess - off2 * 60000;
}

/** TradingVue spot-gold timestamps are Athens wall time -> Beijing key (same as backend). */
export function athensRawToBeijingKey(raw: unknown): string | null {
  const p = parseTvRawTime(raw);
  if (!p) return null;
  return formatBeijingKey(athensWallToUtcMs(p));
}

/** TradingVue CN-futures timestamps are already Beijing wall time. */
export function rawBeijingKey(raw: unknown): string | null {
  const p = parseTvRawTime(raw);
  if (!p) return null;
  return `${p.y}-${pad2(p.mo)}-${pad2(p.d)} ${pad2(p.h)}:${pad2(p.mi)}`;
}

/* ------------------------------------------------------------------ */
/* Session classification (mirrors backend/app/services/sessions.py)   */
/* ------------------------------------------------------------------ */

function nthWeekdayUtcMs(year: number, month: number, weekday: number, nth: number): number {
  const firstMs = Date.UTC(year, month - 1, 1);
  const firstWd = new Date(firstMs).getUTCDay();
  const day = 1 + ((weekday - firstWd + 7) % 7) + (nth - 1) * 7;
  return Date.UTC(year, month - 1, day);
}

export function isUsDst(utcMs: number): boolean {
  const year = new Date(utcMs).getUTCFullYear();
  const start = nthWeekdayUtcMs(year, 3, 0, 2) + 7 * 3600 * 1000; // 2nd Sunday of March 07:00 UTC
  const end = nthWeekdayUtcMs(year, 11, 0, 1) + 6 * 3600 * 1000; // 1st Sunday of November 06:00 UTC
  return utcMs >= start && utcMs < end;
}

function beijingMinuteOfDay(utcMs: number): number {
  const d = new Date(utcMs + BEIJING_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** Classify a spot-gold bar (Beijing key) into asian / european / us (US DST aware). */
export function goldSessionFor(beijingKey: string): GoldSession {
  const utcMs = beijingKeyToUtcMs(beijingKey);
  if (!Number.isFinite(utcMs)) return null;
  const mod = beijingMinuteOfDay(utcMs);
  const windows: Record<"asian" | "european" | "us", [number, number]> = isUsDst(utcMs)
    ? { asian: [9 * 60, 15 * 60], european: [15 * 60, 21 * 60 + 30], us: [21 * 60 + 30, 28 * 60] }
    : { asian: [9 * 60, 15 * 60], european: [15 * 60, 22 * 60 + 30], us: [22 * 60 + 30, 29 * 60] };
  for (const name of ["asian", "european", "us"] as const) {
    const [start, end] = windows[name];
    if (mod >= start && mod < end) return name;
    if (end > 1440 && mod >= 0 && mod < end - 1440) return name;
  }
  return null;
}

/** Classify a CN-futures bar (Beijing key) into day / night. */
export function futuresSessionFor(beijingKey: string): GoldSession {
  const mod = beijingMinuteOfDay(beijingKeyToUtcMs(beijingKey));
  if (!Number.isFinite(mod)) return null;
  if (mod >= 21 * 60 || mod < 180) return "night";
  if (mod >= 9 * 60 && mod < 15 * 60 + 15) return "day";
  return null;
}

/* ------------------------------------------------------------------ */
/* TradingVue payload parsing                                          */
/* ------------------------------------------------------------------ */

export interface TvKlineRow {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Trading session date (from TradingVue tradeDay for CN futures). */
  session_date?: string;
}

export interface TvParseOptions {
  /** Spot gold (`X:GOLD`) uses Europe/Athens wall time; futures already use Beijing time. */
  athensWallTime: boolean;
  nowMs?: number;
  priceDecimals?: number;
  intervalMinutes?: number;
  intervalLabel?: string;
}

export interface TvParseResult {
  rows: TvKlineRow[];
  received: number;
  skipped: number;
  futureSkipped: number;
  duplicates: number;
  total: number | null;
  code: string | null;
  systime: number | null;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function roundTo(n: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((n + Number.EPSILON) * factor) / factor;
}

function formatTradeDay(raw: unknown): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(raw ?? "").trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

export function parseTradingVuePayload(payload: unknown, opts: TvParseOptions): TvParseResult {
  if (!payload || typeof payload !== "object") {
    throw new Error("TradingVue 返回内容不是 JSON 对象");
  }
  const body = payload as Record<string, unknown>;
  const code = body.code;
  if (code !== undefined && code !== null && code !== 200 && code !== "200" && code !== 0 && code !== "0") {
    throw new Error(`TradingVue 接口返回错误 code=${String(code)}：${String(body.message || "").slice(0, 120)}`);
  }
  const data = body.data;
  if (!data || typeof data !== "object") {
    throw new Error("TradingVue 返回缺少 data");
  }
  const d = data as Record<string, unknown>;
  const kline = d.kline;
  const label = opts.intervalLabel ?? "5 分钟";
  if (!Array.isArray(kline) || kline.length === 0) {
    throw new Error(`TradingVue 未返回 ${label} K 线（data.kline 为空）`);
  }
  const nowMs = opts.nowMs ?? Date.now();
  const latestAllowed = formatBeijingKey(nowMs + 15 * 60000);
  const decimals = opts.priceDecimals ?? 2;
  const eps = 1e-6;
  const byTime = new Map<string, TvKlineRow>();
  let skipped = 0;
  let futureSkipped = 0;
  let duplicates = 0;

  for (const item of kline) {
    if (!Array.isArray(item) || item.length < 6) {
      skipped += 1;
      continue;
    }
    const isDaily = opts.intervalMinutes === 1440 || /^\d{8}$/.test(String(item[0] ?? "").trim());
    const key = opts.athensWallTime && !/^\d{8}$/.test(String(item[0] ?? "").trim()) ? athensRawToBeijingKey(item[0]) : rawBeijingKey(item[0]);
    if (!key) {
      skipped += 1;
      continue;
    }
    if (!isDaily && key > latestAllowed) {
      futureSkipped += 1;
      continue;
    }
    const open = Number(item[1]);
    const high = Number(item[2]);
    const low = Number(item[3]);
    const close = Number(item[4]);
    const volume = Number(item[5] ?? 0);
    if (![open, high, low, close].every((v) => Number.isFinite(v) && v > 0)) {
      skipped += 1;
      continue;
    }
    if (volume !== 0 && (!Number.isFinite(volume) || volume < 0)) {
      skipped += 1;
      continue;
    }
    if (low > Math.min(open, close) + eps || high < Math.max(open, close) - eps || low > high + eps) {
      skipped += 1;
      continue;
    }
    const tradeDay = !opts.athensWallTime ? formatTradeDay(item[6]) : null;
    if (byTime.has(key)) duplicates += 1;
    byTime.set(key, {
      time: key,
      open: roundTo(open, decimals),
      high: roundTo(high, decimals),
      low: roundTo(low, decimals),
      close: roundTo(close, decimals),
      volume: Number.isFinite(volume) ? round2(volume) : 0,
      ...(tradeDay ? { session_date: tradeDay } : {}),
    });
  }

  const rows = Array.from(byTime.keys())
    .sort()
    .map((k) => byTime.get(k)!);
  if (rows.length === 0) {
    throw new Error(`TradingVue ${label} K 线字段解析失败`);
  }
  return {
    rows,
    received: kline.length,
    skipped,
    futureSkipped,
    duplicates,
    total: typeof d.total === "number" ? d.total : null,
    code: typeof d.code === "string" ? d.code : null,
    systime: typeof d.systime === "number" ? d.systime : null,
  };
}

/* ------------------------------------------------------------------ */
/* Rows -> Bar[] (EMA20 / EMA50 / ATR14 / sessions / completeness)      */
/* ------------------------------------------------------------------ */

export interface RowsToBarsOptions {
  athensGold: boolean;
  nowMs?: number;
  /** Used only for completeness; offline imports may contain non-5-minute bars. */
  intervalMinutes?: number;
  /** True when row.time is the bar close stamp (CN futures / Tencent intraday). */
  barEnd?: boolean;
}

export function rowsToBars(rows: TvKlineRow[], opts: RowsToBarsOptions): Bar[] {
  const nowMs = opts.nowMs ?? Date.now();
  const out: Bar[] = [];
  let ema20 = 0;
  let ema50 = 0;
  let prevClose: number | null = null;
  let atr: number | null = null;
  const trs: number[] = [];
  const k20 = 2 / 21;
  const k50 = 2 / 51;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (i === 0) {
      ema20 = r.close;
      ema50 = r.close;
    } else {
      ema20 = r.close * k20 + ema20 * (1 - k20);
      ema50 = r.close * k50 + ema50 * (1 - k50);
    }
    const tr = prevClose === null ? r.high - r.low : Math.max(r.high - r.low, Math.abs(r.high - prevClose), Math.abs(r.low - prevClose));
    prevClose = r.close;
    if (trs.length < 14) {
      trs.push(tr);
      if (trs.length === 14) {
        atr = trs.reduce((s, v) => s + v, 0) / 14;
      } else {
        atr = trs.reduce((s, v) => s + v, 0) / trs.length;
      }
    } else {
      atr = (atr ?? tr) * (13 / 14) + tr * (1 / 14);
    }
    const range = r.high - r.low;
    const sessionDate = r.session_date ?? r.time.slice(0, 10);
    const intervalMinutes = opts.intervalMinutes ?? INTERVAL_MINUTES;
    const daily = intervalMinutes >= 1440;
    const goldSession = daily ? null : opts.athensGold ? goldSessionFor(r.time) : futuresSessionFor(r.time);
    // Bar-end intraday stamps close at ts; bar-start stamps close at ts + interval; daily at next midnight Beijing.
    // Only the latest bar can still be forming — any row followed by a newer bar is complete.
    const closeMs = opts.barEnd && !daily
      ? beijingKeyToUtcMs(r.time)
      : beijingKeyToUtcMs(r.time) + intervalMinutes * 60000;
    out.push({
      ts: r.time,
      session_date: sessionDate,
      gold_session: goldSession,
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
      volume: r.volume,
      is_complete: i < rows.length - 1 || nowMs >= closeMs,
      ema20: Math.round(ema20 * 10000) / 10000,
      ema50: Math.round(ema50 * 10000) / 10000,
      atr: atr !== null ? Math.round(atr * 10000) / 10000 : null,
      body_pct: range > 0 ? round2(((r.close - r.open) / range) * 100) : 0,
      close_pos: range > 0 ? round2(((r.close - r.low) / range) * 100) : 50,
      always_in: null,
      bar_type: null,
      bar_type_zh: null,
      market_cycle: null,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Browser fetch                                                       */
/* ------------------------------------------------------------------ */

export function tradingVueUrl(inst: Pick<InstrumentInfo, "tradingvue_exchange" | "tradingvue_symbol">, limit = TV_FULL_BARS, timeframe: TimeframeDefinition = timeframeFor(5)): string {
  const exchange = String(inst.tradingvue_exchange || "").trim();
  const code = String(inst.tradingvue_symbol || "").trim();
  if (!exchange || !code) throw new Error("该品种未配置 TradingVue 代码");
  const params = new URLSearchParams({
    select: TV_SELECT_FIELDS,
    period: timeframe.tvPeriod,
    code,
    type: timeframe.tvType,
    exempt: "0",
    dtbeocflag: "open",
    begin: `-${Math.max(1, Math.floor(limit))}`,
  });
  const path = TV_KLINE_PATH.replace("{exchange}", encodeURIComponent(exchange));
  return `https://${TV_API_HOST}${path}?${params.toString()}`;
}

export interface FetchTvBarsOptions {
  limit?: number;
  timeframe?: TimeframeDefinition;
  signal?: AbortSignal;
  nowMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface FetchTvBarsResult {
  bars: Bar[];
  rows: TvKlineRow[];
  meta: {
    endpoint: string;
    code: string;
    total: number | null;
    received: number;
    skipped: number;
    futureSkipped: number;
    duplicates: number;
    fetchedAt: string;
    fetchedMs: number;
    /** True when bar.ts is a bar-close stamp (CN futures / Tencent intraday), false for gold and daily. */
    bar_end_time?: boolean;
  };
}

export async function fetchTradingVueBars(inst: InstrumentInfo, opts: FetchTvBarsOptions = {}): Promise<FetchTvBarsResult> {
  const timeframe = opts.timeframe ?? timeframeFor(5);
  const url = tradingVueUrl(inst, opts.limit ?? TV_FULL_BARS, timeframe);
  const doFetch = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = opts.timeoutMs ?? 15000;
  const ctrl = new AbortController();
  let timedOut = false;
  let rejectGuard: ((reason: Error) => void) | null = null;
  const guard = new Promise<never>((_, reject) => {
    rejectGuard = reject;
  });
  const onAbort = () => {
    ctrl.abort();
    rejectGuard?.(new Error("请求已取消"));
  };
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
    rejectGuard?.(new Error(`TradingVue 请求超时（${Math.round(timeoutMs / 1000)} 秒）`));
  }, timeoutMs);
  if (opts.signal) {
    if (opts.signal.aborted) onAbort();
    else opts.signal.addEventListener("abort", onAbort, { once: true });
  }

  let payload: unknown;
  try {
    if (ctrl.signal.aborted && opts.signal?.aborted) throw new Error("请求已取消");
    const res = await Promise.race([
      doFetch(url, {
        method: "GET",
        mode: "cors",
        cache: "no-store",
        headers: { Accept: "application/json, text/plain, */*" },
        signal: ctrl.signal,
      }),
      guard,
    ]);
    if (!res.ok) throw new Error(`TradingVue 接口 HTTP ${res.status}`);
    try {
      payload = await Promise.race([res.json(), guard]);
    } catch (e) {
      if (opts.signal?.aborted || timedOut) throw e;
      throw new Error("TradingVue 返回内容不是合法 JSON");
    }
  } catch (e) {
    if (opts.signal?.aborted) throw new Error("请求已取消");
    if (timedOut) throw new Error(`TradingVue 请求超时（${Math.round(timeoutMs / 1000)} 秒）`);
    const reason = e instanceof Error ? e.message : String(e);
    if (reason.startsWith("TradingVue ") || reason === "请求已取消") throw e;
    if (/abort/i.test(reason)) throw new Error(`TradingVue 请求超时（${Math.round(timeoutMs / 1000)} 秒）`);
    throw new Error(`无法连接 TradingVue 行情接口：${reason}`);
  } finally {
    clearTimeout(timer);
    rejectGuard = null;
    opts.signal?.removeEventListener("abort", onAbort);
  }

  const nowMs = opts.nowMs ?? Date.now();
  const athensGold = inst.market === "xauusd";
  const barEnd = !athensGold && timeframe.minutes < 1440;
  const parsed = parseTradingVuePayload(payload, {
    athensWallTime: athensGold,
    nowMs,
    priceDecimals: inst.price_decimals,
    intervalMinutes: timeframe.minutes,
    intervalLabel: timeframe.name,
  });
  const bars = rowsToBars(parsed.rows, { athensGold, nowMs, intervalMinutes: timeframe.minutes, barEnd });
  if (bars.length === 0) throw new Error(`TradingVue 未返回有效${timeframe.name} K 线`);
  return {
    bars,
    rows: parsed.rows,
    meta: {
      endpoint: `${inst.tradingvue_exchange}:${inst.tradingvue_symbol}`,
      code: parsed.code ?? String(inst.tradingvue_symbol),
      total: parsed.total,
      received: parsed.received,
      skipped: parsed.skipped,
      futureSkipped: parsed.futureSkipped,
      duplicates: parsed.duplicates,
      fetchedAt: new Date(nowMs).toISOString(),
      fetchedMs: nowMs,
      bar_end_time: barEnd,
    },
  };
}
