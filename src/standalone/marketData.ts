import type { InstrumentInfo } from "../types";
import { timeframeFor, type TimeframeDefinition } from "./timeframes.ts";
import { A_SHARE_INSTRUMENTS, resolveAShareInstrument } from "./aShareCatalog.ts";
import { EXTENDED_INSTRUMENTS, resolveExtendedInstrument } from "./extendedCatalog.ts";
import { fetchTencentBars, tencentSymbolFor } from "./tencentData.ts";
import {
  TV_FULL_BARS,
  TV_INSTRUMENTS,
  fetchTradingVueBars,
  initialSymbol as initialTvSymbol,
  resolveTvInstrument,
  saveStoredSymbol,
  type FetchTvBarsResult,
} from "./tvData.ts";

export { TV_FULL_BARS, saveStoredSymbol };
export type MarketDataResult = FetchTvBarsResult;

export const STANDALONE_INSTRUMENTS: InstrumentInfo[] = [...TV_INSTRUMENTS, ...A_SHARE_INSTRUMENTS, ...EXTENDED_INSTRUMENTS];

export function resolveInstrument(rawSymbol: string): InstrumentInfo | null {
  return resolveTvInstrument(rawSymbol) ?? resolveExtendedInstrument(rawSymbol) ?? resolveAShareInstrument(rawSymbol);
}

export function initialSymbol(): string {
  try {
    const query = new URLSearchParams(window.location.search).get("symbol");
    const fromQuery = query ? resolveInstrument(query) : null;
    if (fromQuery) return fromQuery.symbol;
    const stored = window.localStorage.getItem("gold-pa-instrument-v1");
    const fromStorage = stored ? resolveInstrument(stored) : null;
    if (fromStorage) return fromStorage.symbol;
  } catch {
    // Fall through to the original TradingVue default.
  }
  return initialTvSymbol();
}

export function marketBarLimit(inst: InstrumentInfo): number {
  return inst.provider === "tencent" ? 320 : TV_FULL_BARS;
}

export function fetchInstrumentBars(inst: InstrumentInfo, timeframe: TimeframeDefinition = timeframeFor(5), signal?: AbortSignal): Promise<MarketDataResult> {
  return inst.provider === "tencent"
    ? fetchTencentBars(inst, { limit: marketBarLimit(inst), timeframe, signal })
    : fetchTradingVueBars(inst, { timeframe, signal });
}

export function dataSourceLabel(inst: InstrumentInfo): string {
  return inst.provider_label;
}

export function dataEndpoint(inst: InstrumentInfo): string {
  if (inst.provider === "offline_csv") return inst.name;
  return inst.provider === "tencent" ? tencentSymbolFor(inst) : `${inst.tradingvue_exchange}:${inst.tradingvue_symbol}`;
}
