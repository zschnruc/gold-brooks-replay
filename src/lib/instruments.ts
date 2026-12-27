/** Active instrument helpers: URL (`?symbol=AU0`) takes priority over local storage. */
import type { InstrumentInfo } from "../types";

export const INSTRUMENT_STORAGE_KEY = "gold-pa-instrument-v1";
export const DEFAULT_INSTRUMENT = "XAUUSD";

const CUSTOM_FUTURES_RE = /^(?:[A-Z]{1,3}0|[A-Z]{1,2}\d{3,4})$/;
const CN_SECURITY_RE = /^(?:(?:SH|SZ|BJ)?\d{6})$/;
const HK_STOCK_RE = /^HK\d{5}$/;
const US_STOCK_RE = /^US[A-Z]{1,8}(?:\.[A-Z])?\.(?:OQ|N)$/;
const SYMBOL_RE = /^[A-Z0-9.]{2,16}$/;

export function normalizeSymbolInput(raw: string): string {
  return String(raw || "").trim().toUpperCase();
}

/** Custom futures, mainland securities, HK stocks or exchange-qualified US stocks. */
export function isValidCustomSymbol(raw: string): boolean {
  const symbol = normalizeSymbolInput(raw);
  return CUSTOM_FUTURES_RE.test(symbol) || CN_SECURITY_RE.test(symbol) || HK_STOCK_RE.test(symbol) || US_STOCK_RE.test(symbol);
}

export function loadStoredInstrument(): string {
  try {
    const value = window.localStorage.getItem(INSTRUMENT_STORAGE_KEY);
    if (value && SYMBOL_RE.test(value)) return value;
  } catch {
    // ignore storage failures
  }
  return DEFAULT_INSTRUMENT;
}

export function saveStoredInstrument(symbol: string): void {
  try {
    window.localStorage.setItem(INSTRUMENT_STORAGE_KEY, normalizeSymbolInput(symbol));
  } catch {
    // ignore storage failures
  }
}

export function initialInstrument(): string {
  const raw = new URLSearchParams(window.location.search).get("symbol");
  if (raw) {
    const sym = normalizeSymbolInput(raw);
    if (SYMBOL_RE.test(sym)) return sym;
  }
  return loadStoredInstrument();
}

export function groupInstruments(instruments: InstrumentInfo[]): { title: string; items: InstrumentInfo[] }[] {
  const groups: { title: string; items: InstrumentInfo[] }[] = [];
  for (const inst of instruments) {
    const title = inst.market === "xauusd" ? "现货黄金" : `${inst.market_label} · ${inst.exchange}`;
    let group = groups.find((g) => g.title === title);
    if (!group) {
      group = { title, items: [] };
      groups.push(group);
    }
    group.items.push(inst);
  }
  return groups;
}
