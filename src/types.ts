export type GoldSession = "asian" | "european" | "us" | "day" | "night" | null;

/** Selectable data source / instrument (spot gold, Chinese futures, stocks, ETFs or indices). */
export interface InstrumentInfo {
  symbol: string;
  name: string;
  market: string;
  market_label: string;
  exchange: string;
  provider: string;
  provider_label: string;
  session_mode: string;
  price_decimals: number;
  tick_size: number;
  sina_symbol?: string;
  eastmoney_secid?: string;
  tencent_symbol?: string;
  /** Smallest native online timeframe; daily-only sources use 1440. */
  min_timeframe?: number;
  tradingvue_exchange?: string;
  tradingvue_symbol?: string;
  custom?: boolean;
  /** Paper-trading overrides (see paperSpecFor). */
  contract_multiplier?: number;
  leverage?: number;
  lot_size?: number;
  shortable?: boolean;
  t_plus?: number;
}

export interface Bar {
  ts: string;
  session_date: string;
  gold_session?: GoldSession;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  is_complete: boolean;
  ema20: number | null;
  ema50?: number | null;
  atr?: number | null;
  body_pct?: number | null;
  close_pos?: number | null;
  always_in?: string | null;
  bar_type: string | null;
  bar_type_zh: string | null;
  market_cycle: string | null;
}
