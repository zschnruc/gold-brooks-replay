import type { InstrumentInfo } from "../types";

/** Common A-share shortcuts; any valid SH / SZ / BJ six-digit stock code is also accepted. */
export const A_SHARE_INSTRUMENTS: InstrumentInfo[] = [
  ["600519", "贵州茅台", "上交所"],
  ["601318", "中国平安", "上交所"],
  ["600036", "招商银行", "上交所"],
  ["601899", "紫金矿业", "上交所"],
  ["600030", "中信证券", "上交所"],
  ["603259", "药明康德", "上交所"],
  ["601127", "赛力斯", "上交所"],
  ["688981", "中芯国际", "上交所"],
  ["000001", "平安银行", "深交所"],
  ["000333", "美的集团", "深交所"],
  ["000858", "五粮液", "深交所"],
  ["000651", "格力电器", "深交所"],
  ["002594", "比亚迪", "深交所"],
  ["002415", "海康威视", "深交所"],
  ["300750", "宁德时代", "深交所"],
  ["300059", "东方财富", "深交所"],
  ["300308", "中际旭创", "深交所"],
  ["430047", "诺思兰德", "北交所"],
  ["830799", "艾融软件", "北交所"],
  ["920002", "万达轴承", "北交所"],
].map(([symbol, name, exchange]) => ({
  symbol,
  name,
  market: "a_share",
  market_label: "A 股",
  exchange,
  provider: "tencent",
  provider_label: "腾讯证券",
  session_mode: "cn_stock",
  price_decimals: 2,
  tick_size: 0.01,
  eastmoney_secid: eastmoneySecid(symbol)!,
}));

/** Eastmoney market id: Shanghai = 1; Shenzhen and Beijing = 0. */
export function eastmoneySecid(rawSymbol: string): string | null {
  const symbol = String(rawSymbol || "").trim().toUpperCase();
  const prefixed = /^(SH|SZ|BJ)?(\d{6})$/.exec(symbol);
  if (!prefixed) return null;
  const prefix = prefixed[1] || "";
  const code = prefixed[2];
  if (prefix === "SH" || (!prefix && /^(?:60[0135]|68[89])/.test(code))) {
    if (!prefix && !/^(?:60[0135]|68[89])/.test(code)) return null;
    return `1.${code}`;
  }
  if (prefix === "SZ" || (!prefix && /^(?:00[0123]|30[01])/.test(code))) {
    if (!prefix && !/^(?:00[0123]|30[01])/.test(code)) return null;
    return `0.${code}`;
  }
  if (prefix === "BJ" || (!prefix && /^(?:4[38]|8[23478]|92)/.test(code))) return `0.${code}`;
  return null;
}

export function resolveAShareInstrument(rawSymbol: string): InstrumentInfo | null {
  const symbol = String(rawSymbol || "").trim().toUpperCase();
  const secid = eastmoneySecid(symbol);
  if (!secid) return null;
  const code = secid.slice(2);
  const known = A_SHARE_INSTRUMENTS.find((inst) => inst.symbol === code);
  if (known) return known;
  const market = symbol.startsWith("SH") || secid.startsWith("1.") ? "上交所" : symbol.startsWith("BJ") || /^(?:4[38]|8[23478]|92)/.test(code) ? "北交所" : "深交所";
  return {
    symbol: code,
    name: `${market} A 股`,
    market: "a_share",
    market_label: "A 股",
    exchange: market,
    provider: "tencent",
    provider_label: "腾讯证券",
    session_mode: "cn_stock",
    price_decimals: 2,
    tick_size: 0.01,
    eastmoney_secid: secid,
    custom: !A_SHARE_INSTRUMENTS.some((inst) => inst.symbol === code),
  };
}
