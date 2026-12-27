import type { InstrumentInfo } from "../types";
import { formatBeijingKey, rawBeijingKey, rowsToBars, type FetchTvBarsOptions, type FetchTvBarsResult, type TvKlineRow } from "./tvData.ts";
import { timeframeFor, type TimeframeDefinition } from "./timeframes.ts";

export const TENCENT_API_HOST = "ifzq.gtimg.cn";
export const TENCENT_KLINE_PATH = "/appstock/app/kline/mkline";

export interface TencentParseResult {
  rows: TvKlineRow[];
  received: number;
  skipped: number;
  futureSkipped: number;
  duplicates: number;
  total: number | null;
  code: string | null;
}

interface TencentParseOptions {
  priceDecimals?: number;
  volumeMultiplier?: number;
}

function roundTo(n: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round((n + Number.EPSILON) * factor) / factor;
}

export function tencentSymbolFor(inst: Pick<InstrumentInfo, "symbol" | "eastmoney_secid" | "tencent_symbol">): string {
  if (inst.tencent_symbol) return inst.tencent_symbol.replace(/^US(?=[A-Z])/i, "us");
  const secid = String(inst.eastmoney_secid || "");
  const code = secid.slice(2) || inst.symbol;
  return `${secid.startsWith("1.") ? "sh" : /^(?:4|8|9)/.test(code) ? "bj" : "sz"}${code}`;
}

export function tencentUrl(inst: Pick<InstrumentInfo, "symbol" | "eastmoney_secid" | "tencent_symbol">, limit = 1500, callback = "m5_data", timeframe: TimeframeDefinition = timeframeFor(5)): string {
  const symbol = tencentSymbolFor(inst);
  if (!/^(?:(?:sh|sz|bj)\d{6}|hk(?:\d{5}|HSI|HSTECH)|us(?:[A-Z]{1,8}(?:\.[A-Z])?\.(?:OQ|N)|DJI|IXIC|INX))$/.test(symbol)) {
    throw new Error("该品种未配置有效的腾讯行情代码");
  }
  if (/^(?:hk|us)/.test(symbol) && timeframe.minutes !== 1440) throw new Error("腾讯港股、美股和国际指数当前仅提供日线");
  const count = Math.max(5, Math.floor(limit));
  const path = timeframe.minutes === 1440 ? "/appstock/app/kline/kline" : TENCENT_KLINE_PATH;
  const range = timeframe.minutes === 1440 ? `${symbol},day,,,${count}` : `${symbol},${timeframe.tencentPeriod},,${count}`;
  return `https://${TENCENT_API_HOST}${path}?param=${range}&_var=${encodeURIComponent(callback)}`;
}

/** Strip the `_var=...` JavaScript wrapper returned by Tencent's script endpoint. */
export function unwrapTencentPayload(text: string): unknown {
  const trimmed = text.trim().replace(/;$/, "");
  const eq = trimmed.indexOf("=");
  if (eq <= 0) throw new Error("腾讯行情返回内容不是合法 JSONP");
  return JSON.parse(trimmed.slice(eq + 1));
}

/** Tencent minute rows: YYYYMMDDHHMM; daily rows: YYYY-MM-DD. OHLC order is open, close, high, low. */
export function parseTencentPayload(
  payload: unknown,
  symbol: string,
  nowMs = Date.now(),
  timeframe: TimeframeDefinition = timeframeFor(5),
  options: TencentParseOptions = {},
): TencentParseResult {
  if (!payload || typeof payload !== "object") throw new Error("腾讯行情返回内容不是 JSON 对象");
  const body = payload as Record<string, unknown>;
  if (body.code !== 0 && body.code !== "0") throw new Error(`腾讯行情接口返回错误 code=${String(body.code)}`);
  const root = body.data;
  const records = root && typeof root === "object" ? root as Record<string, unknown> : {};
  const canonicalSymbol = symbol.replace(/^US(?=[A-Z])/i, "us");
  const normalizedSymbol = canonicalSymbol.replace(/^us(DJI|IXIC|INX)$/, "us.$1");
  const stock = records[symbol] ?? records[canonicalSymbol] ?? records[normalizedSymbol];
  if (!stock || typeof stock !== "object") throw new Error("腾讯行情未返回该品种的数据，请检查代码");
  const klines = (stock as Record<string, unknown>)[timeframe.tencentPeriod];
  if (!Array.isArray(klines) || !klines.length) throw new Error(`腾讯行情未返回${timeframe.name} K 线（${timeframe.tencentPeriod} 为空）`);
  const latestAllowed = formatBeijingKey(nowMs + 15 * 60000);
  const byTime = new Map<string, TvKlineRow>();
  const volumeMultiplier = options.volumeMultiplier ?? (/^(?:sh|sz|bj)/.test(canonicalSymbol) ? 100 : 1);
  let skipped = 0;
  let futureSkipped = 0;
  let duplicates = 0;
  for (const item of klines) {
    if (!Array.isArray(item) || item.length < 6) {
      skipped += 1;
      continue;
    }
    const time = timeframe.minutes === 1440 ? rawBeijingKey(String(item[0]).replace(/-/g, "")) : rawBeijingKey(item[0]);
    if (!time) {
      skipped += 1;
      continue;
    }
    if (time > latestAllowed) {
      futureSkipped += 1;
      continue;
    }
    const open = Number(item[1]);
    const close = Number(item[2]);
    const high = Number(item[3]);
    const low = Number(item[4]);
    const volume = Number(item[5]);
    if (![open, high, low, close].every((v) => Number.isFinite(v) && v > 0) || !Number.isFinite(volume) || volume < 0 || low > Math.min(open, close) || high < Math.max(open, close) || low > high) {
      skipped += 1;
      continue;
    }
    if (byTime.has(time)) duplicates += 1;
    byTime.set(time, {
      time,
      open,
      high,
      low,
      close,
      volume: roundTo(volume * volumeMultiplier, 2),
    });
  }
  const rows = Array.from(byTime.keys()).sort().map((key) => byTime.get(key)!);
  if (!rows.length) throw new Error(`腾讯行情${timeframe.name} K 线字段解析失败`);
  return { rows, received: klines.length, skipped, futureSkipped, duplicates, total: null, code: symbol.slice(2) };
}

function loadTencentScript(url: string, callback: string, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    let timer = 0;
    const cleanup = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      (window as unknown as Record<string, unknown>)[callback] = undefined;
      script.remove();
    };
    const onAbort = () => {
      cleanup();
      reject(new Error("请求已取消"));
    };
    script.onload = () => {
      const payload = (window as unknown as Record<string, unknown>)[callback];
      cleanup();
      if (payload === undefined) reject(new Error("腾讯行情脚本未返回数据"));
      else resolve(payload);
    };
    script.onerror = () => {
      cleanup();
      reject(new Error("无法连接腾讯行情接口"));
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    timer = window.setTimeout(() => {
      cleanup();
      reject(new Error(`腾讯行情请求超时（${Math.round(timeoutMs / 1000)} 秒）`));
    }, timeoutMs);
    script.src = url;
    document.head.appendChild(script);
  });
}

function resultFromPayload(payload: unknown, inst: InstrumentInfo, nowMs: number, timeframe: TimeframeDefinition): FetchTvBarsResult {
  const symbol = tencentSymbolFor(inst);
  const barEnd = timeframe.minutes < 1440;
  const parsed = parseTencentPayload(payload, symbol, nowMs, timeframe, { priceDecimals: inst.price_decimals });
  return {
    bars: rowsToBars(parsed.rows, { athensGold: false, nowMs, intervalMinutes: timeframe.minutes, barEnd }),
    rows: parsed.rows,
    meta: {
      endpoint: symbol,
      code: parsed.code ?? inst.symbol,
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

export async function fetchTencentBars(inst: InstrumentInfo, opts: FetchTvBarsOptions = {}): Promise<FetchTvBarsResult> {
  const nowMs = opts.nowMs ?? Date.now();
  const timeoutMs = opts.timeoutMs ?? 15000;
  const timeframe = opts.timeframe ?? timeframeFor(5);
  if (!opts.fetchImpl) {
    const callback = `__goldReplayTencent${Date.now()}${Math.random().toString(36).slice(2)}`;
    const payload = await loadTencentScript(tencentUrl(inst, opts.limit ?? 1500, callback, timeframe), callback, timeoutMs, opts.signal);
    return resultFromPayload(payload, inst, nowMs, timeframe);
  }
  const url = tencentUrl(inst, opts.limit ?? 1500, "m5_data", timeframe);
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (opts.signal) {
    if (opts.signal.aborted) ctrl.abort();
    else opts.signal.addEventListener("abort", onAbort, { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(new Error(`腾讯行情请求超时（${Math.round(timeoutMs / 1000)} 秒）`));
    }, timeoutMs);
  });
  try {
    const res = await Promise.race([
      opts.fetchImpl(url, { method: "GET", mode: "cors", cache: "no-store", signal: ctrl.signal }),
      guard,
    ]);
    if (!res.ok) throw new Error(`腾讯行情接口 HTTP ${res.status}`);
    const text = await Promise.race([res.text(), guard]);
    return resultFromPayload(unwrapTencentPayload(text), inst, nowMs, timeframe);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}
