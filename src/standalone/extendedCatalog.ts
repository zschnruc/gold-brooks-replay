import type { InstrumentInfo } from "../types";

function tencentInstrument(
  symbol: string,
  name: string,
  market: string,
  marketLabel: string,
  exchange: string,
  tencentSymbol: string,
  dailyOnly = false,
  priceDecimals = 2,
): InstrumentInfo {
  return {
    symbol,
    name,
    market,
    market_label: marketLabel,
    exchange,
    provider: "tencent",
    provider_label: `腾讯${marketLabel}`,
    session_mode: dailyOnly ? "daily" : "cn_stock",
    price_decimals: priceDecimals,
    tick_size: 10 ** -priceDecimals,
    tencent_symbol: tencentSymbol,
    min_timeframe: dailyOnly ? 1440 : 5,
  };
}

const CN_INDEXES = [
  ["SH000001", "上证指数", "上交所", "sh000001"],
  ["SH000300", "沪深 300", "中证指数", "sh000300"],
  ["SH000905", "中证 500", "中证指数", "sh000905"],
  ["SZ399001", "深证成指", "深交所", "sz399001"],
  ["SZ399006", "创业板指", "深交所", "sz399006"],
  ["SH000688", "科创 50", "上交所", "sh000688"],
] as const;

const CN_ETFS = [
  ["510050", "上证 50ETF", "上交所", "sh510050"],
  ["510300", "沪深 300ETF", "上交所", "sh510300"],
  ["510500", "中证 500ETF", "上交所", "sh510500"],
  ["159915", "创业板 ETF", "深交所", "sz159915"],
  ["513100", "纳指 ETF", "上交所", "sh513100"],
  ["518880", "黄金 ETF", "上交所", "sh518880"],
] as const;

const HK_MARKETS = [
  ["HK00700", "腾讯控股", "港股", "香港交易所", "hk00700", 2],
  ["HK09988", "阿里巴巴-W", "港股", "香港交易所", "hk09988", 2],
  ["HK03690", "美团-W", "港股", "香港交易所", "hk03690", 2],
  ["HK00941", "中国移动", "港股", "香港交易所", "hk00941", 2],
  ["HK01810", "小米集团-W", "港股", "香港交易所", "hk01810", 2],
  ["HKHSI", "恒生指数", "港股指数", "香港交易所", "hkHSI", 3],
  ["HKHSTECH", "恒生科技指数", "港股指数", "香港交易所", "hkHSTECH", 3],
] as const;

const US_MARKETS = [
  ["AAPL", "苹果", "usAAPL.OQ"],
  ["MSFT", "微软", "usMSFT.OQ"],
  ["NVDA", "英伟达", "usNVDA.OQ"],
  ["TSLA", "特斯拉", "usTSLA.OQ"],
  ["AMZN", "亚马逊", "usAMZN.OQ"],
  ["GOOGL", "谷歌 A", "usGOOGL.OQ"],
] as const;

const GLOBAL_INDEXES = [
  ["DJI", "道琼斯工业指数", "usDJI"],
  ["IXIC", "纳斯达克综合指数", "usIXIC"],
  ["SPX", "标普 500 指数", "usINX"],
] as const;

export const EXTENDED_INSTRUMENTS: InstrumentInfo[] = [
  ...CN_INDEXES.map(([symbol, name, exchange, source]) => tencentInstrument(symbol, name, "cn_index", "中国指数", exchange, source, false, 3)),
  ...CN_ETFS.map(([symbol, name, exchange, source]) => tencentInstrument(symbol, name, "cn_etf", "ETF", exchange, source, false, 3)),
  ...HK_MARKETS.map(([symbol, name, market, exchange, source, decimals]) => tencentInstrument(symbol, name, market === "港股" ? "hk_stock" : "hk_index", market, exchange, source, true, decimals)),
  ...US_MARKETS.map(([symbol, name, source]) => tencentInstrument(symbol, name, "us_stock", "美股", "美国市场", source, true)),
  ...GLOBAL_INDEXES.map(([symbol, name, source]) => tencentInstrument(symbol, name, "global_index", "国际指数", "美国市场", source, true, 3)),
];

const EXTENDED_BY_SYMBOL = new Map(EXTENDED_INSTRUMENTS.map((inst) => [inst.symbol, inst]));

export function resolveExtendedInstrument(rawSymbol: string): InstrumentInfo | null {
  const symbol = String(rawSymbol || "").trim().toUpperCase();
  const known = EXTENDED_BY_SYMBOL.get(symbol) ?? EXTENDED_BY_SYMBOL.get(symbol.replace(/^(?:SH|SZ)/, ""));
  if (known) return known;
  if (/^HK\d{5}$/.test(symbol)) {
    return { ...tencentInstrument(symbol, `港股 ${symbol.slice(2)}`, "hk_stock", "港股", "香港交易所", symbol.toLowerCase(), true, 3), custom: true };
  }
  const us = /^US([A-Z]{1,8}(?:\.[A-Z])?)\.(OQ|N)$/.exec(symbol);
  if (us) {
    return { ...tencentInstrument(us[1], `美股 ${us[1]}`, "us_stock", "美股", us[2] === "N" ? "纽约证券交易所" : "纳斯达克", `us${us[1]}.${us[2]}`, true), custom: true };
  }
  return null;
}
