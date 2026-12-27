import type { InstrumentInfo } from "../types";

export type PaperSpecCurrency = "USD" | "CNY" | "HKD";

export interface PaperSpec {
  currency: PaperSpecCurrency;
  qtyUnit: string;
  multiplier: number;
  leverage: number;
  lotSize: number;
  shortable: boolean;
  tPlus: number;
  priceDecimals: number;
}

/** Contract multipliers (quoted units per 1 lot) by CFFEX/SHFE/DCE/CZCE/INE root. */
const CN_FUTURES_MULTIPLIER: Record<string, number> = {
  AU: 1000,
  AG: 15,
  RB: 10,
  HC: 10,
  CU: 5,
  AL: 5,
  ZN: 5,
  PB: 5,
  NI: 1,
  SN: 1,
  SS: 5,
  BU: 10,
  FU: 10,
  RU: 10,
  SP: 10,
  AO: 20,
  BR: 5,
  SC: 1000,
  LU: 10,
  NR: 10,
  BC: 5,
  EC: 50,
  M: 10,
  Y: 10,
  P: 10,
  C: 10,
  CS: 10,
  A: 10,
  B: 10,
  JD: 10,
  LH: 16,
  JM: 60,
  J: 100,
  I: 100,
  FB: 10,
  EG: 10,
  EB: 5,
  PG: 20,
  PP: 5,
  L: 5,
  V: 5,
  TA: 5,
  MA: 10,
  FG: 20,
  SA: 20,
  UR: 20,
  SF: 5,
  SM: 5,
  CF: 5,
  SR: 10,
  OI: 10,
  RM: 10,
  AP: 10,
  CJ: 5,
  PK: 5,
  PF: 5,
  PX: 5,
  SH: 30,
  IF: 300,
  IH: 300,
  IC: 200,
  IM: 200,
  TF: 10000,
  T: 10000,
  TS: 20000,
};

function futuresMultiplier(symbol: string): number {
  const root = (symbol || "").trim().toUpperCase().match(/^[A-Z]+/)?.[0] ?? "";
  // Unknown futures roots fall back to 1 until explicitly provided on the instrument.
  return CN_FUTURES_MULTIPLIER[root] ?? 1;
}

function currencyForMarket(market: string): PaperSpecCurrency {
  if (market === "hk_stock" || market === "hk_index") return "HKD";
  if (["cn_futures", "a_share", "cn_index", "cn_etf"].includes(market)) return "CNY";
  return "USD";
}

function qtyUnitForMarket(market: string): string {
  if (market === "cn_futures") return "手";
  if (["a_share", "cn_etf", "hk_stock", "us_stock"].includes(market)) return "股";
  if (["cn_index", "hk_index", "global_index"].includes(market)) return "点";
  return "盎司";
}

type PaperSpecInput = Pick<InstrumentInfo, "market" | "symbol" | "price_decimals"> &
  Partial<Pick<InstrumentInfo, "leverage" | "contract_multiplier" | "lot_size" | "shortable" | "t_plus">>;

export function paperSpecFor(inst: PaperSpecInput): PaperSpec {
  const market = inst.market || "";
  const priceDecimals =
    typeof inst.price_decimals === "number" && Number.isFinite(inst.price_decimals) && inst.price_decimals >= 0
      ? Math.floor(inst.price_decimals)
      : 2;

  let spec: PaperSpec;
  if (market === "xauusd") {
    spec = {
      currency: "USD",
      qtyUnit: "盎司",
      multiplier: 1,
      leverage: 100,
      lotSize: 0,
      shortable: true,
      tPlus: 0,
      priceDecimals,
    };
  } else if (market === "cn_futures") {
    spec = {
      currency: "CNY",
      qtyUnit: "手",
      multiplier: futuresMultiplier(inst.symbol),
      leverage: 10,
      lotSize: 1,
      shortable: true,
      tPlus: 0,
      priceDecimals,
    };
  } else if (market === "a_share" || market === "cn_etf") {
    spec = {
      currency: "CNY",
      qtyUnit: "股",
      multiplier: 1,
      leverage: 1,
      lotSize: 100,
      shortable: false,
      tPlus: 1,
      priceDecimals,
    };
  } else if (market === "hk_stock") {
    // HK board lots vary by issuer; 1 share avoids rejecting existing flows unless lot_size overrides.
    spec = {
      currency: "HKD",
      qtyUnit: "股",
      multiplier: 1,
      leverage: 2,
      lotSize: 1,
      shortable: true,
      tPlus: 0,
      priceDecimals,
    };
  } else if (market === "us_stock") {
    spec = {
      currency: "USD",
      qtyUnit: "股",
      multiplier: 1,
      leverage: 2,
      lotSize: 1,
      shortable: true,
      tPlus: 0,
      priceDecimals,
    };
  } else if (["global_index", "hk_index", "cn_index"].includes(market)) {
    spec = {
      currency: currencyForMarket(market),
      qtyUnit: qtyUnitForMarket(market),
      multiplier: 1,
      leverage: 10,
      lotSize: 1,
      shortable: true,
      tPlus: 0,
      priceDecimals,
    };
  } else {
    spec = {
      currency: currencyForMarket(market),
      qtyUnit: qtyUnitForMarket(market),
      multiplier: 1,
      leverage: 100,
      lotSize: 0,
      shortable: true,
      tPlus: 0,
      priceDecimals,
    };
  }

  if (typeof inst.contract_multiplier === "number" && Number.isFinite(inst.contract_multiplier) && inst.contract_multiplier > 0) {
    spec.multiplier = inst.contract_multiplier;
  }
  if (typeof inst.leverage === "number" && Number.isFinite(inst.leverage) && inst.leverage > 0) {
    spec.leverage = inst.leverage;
  }
  if (typeof inst.lot_size === "number" && Number.isFinite(inst.lot_size) && inst.lot_size >= 0) {
    spec.lotSize = inst.lot_size;
  }
  if (typeof inst.shortable === "boolean") {
    spec.shortable = inst.shortable;
  }
  if (typeof inst.t_plus === "number" && Number.isFinite(inst.t_plus) && inst.t_plus >= 0) {
    spec.tPlus = inst.t_plus;
  }
  return spec;
}
