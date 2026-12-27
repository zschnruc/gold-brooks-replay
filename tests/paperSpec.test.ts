import test from "node:test";
import assert from "node:assert/strict";
import { paperSpecFor } from "../src/lib/paperSpec.ts";
import { paperSpecFor as reExported, type TradingSpec } from "../src/lib/replayTrading.ts";

test("paperSpecFor is re-exported from replayTrading", () => {
  assert.equal(reExported, paperSpecFor);
});

test("xauusd defaults and price decimals", () => {
  const s = paperSpecFor({ market: "xauusd", symbol: "XAUUSD", price_decimals: 3 });
  assert.deepEqual(s, {
    currency: "USD",
    qtyUnit: "盎司",
    multiplier: 1,
    leverage: 100,
    lotSize: 0,
    shortable: true,
    tPlus: 0,
    priceDecimals: 3,
  });
});

test("cn_futures multipliers by leading root including suffix 0 and contract months", () => {
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "AU0", price_decimals: 2 }).multiplier, 1000);
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "au2612", price_decimals: 2 }).multiplier, 1000);
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "RB0", price_decimals: 1 }).multiplier, 10);
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "RB2505", price_decimals: 1 }).multiplier, 10);
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "IF2601", price_decimals: 2 }).multiplier, 300);
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "IM0", price_decimals: 2 }).multiplier, 200);
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "TF2603", price_decimals: 3 }).multiplier, 10000);
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "T2603", price_decimals: 3 }).multiplier, 10000);
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "TS2603", price_decimals: 3 }).multiplier, 20000);
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "LH2601", price_decimals: 2 }).multiplier, 16);
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "MA2605", price_decimals: 2 }).multiplier, 10);
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "M2605", price_decimals: 2 }).multiplier, 10);
  // Fallback unknown futures root
  assert.equal(paperSpecFor({ market: "cn_futures", symbol: "ZZZ2601", price_decimals: 2 }).multiplier, 1);

  const rb = paperSpecFor({ market: "cn_futures", symbol: "RB0", price_decimals: 1 });
  assert.equal(rb.currency, "CNY");
  assert.equal(rb.qtyUnit, "手");
  assert.equal(rb.leverage, 10);
  assert.equal(rb.lotSize, 1);
  assert.equal(rb.shortable, true);
  assert.equal(rb.tPlus, 0);
});

test("a_share and cn_etf are T+1 100-share CNY lots without shorts", () => {
  const a = paperSpecFor({ market: "a_share", symbol: "600519", price_decimals: 2 });
  assert.deepEqual(a, {
    currency: "CNY",
    qtyUnit: "股",
    multiplier: 1,
    leverage: 1,
    lotSize: 100,
    shortable: false,
    tPlus: 1,
    priceDecimals: 2,
  });
  const etf = paperSpecFor({ market: "cn_etf", symbol: "510300", price_decimals: 3 });
  assert.equal(etf.lotSize, 100);
  assert.equal(etf.tPlus, 1);
  assert.equal(etf.shortable, false);
});

test("HK, US, index and fallback market specs", () => {
  const hk = paperSpecFor({ market: "hk_stock", symbol: "HK00700", price_decimals: 2 });
  assert.equal(hk.currency, "HKD");
  assert.equal(hk.leverage, 2);
  assert.equal(hk.lotSize, 1);

  const us = paperSpecFor({ market: "us_stock", symbol: "AAPL", price_decimals: 2 });
  assert.equal(us.currency, "USD");
  assert.equal(us.leverage, 2);
  assert.equal(us.qtyUnit, "股");

  const hsi = paperSpecFor({ market: "hk_index", symbol: "HKHSI", price_decimals: 3 });
  assert.equal(hsi.currency, "HKD");
  assert.equal(hsi.leverage, 10);
  const spx = paperSpecFor({ market: "global_index", symbol: "SPX", price_decimals: 3 });
  assert.equal(spx.currency, "USD");
  assert.equal(spx.leverage, 10);

  const unk = paperSpecFor({ market: "other_market", symbol: "FOO", price_decimals: 4 });
  assert.equal(unk.leverage, 100);
  assert.equal(unk.lotSize, 0);
  assert.equal(unk.currency, "USD");
});

test("explicit fields on inst override defaults", () => {
  const s = paperSpecFor({
    market: "a_share",
    symbol: "600519",
    price_decimals: 2,
    leverage: 5,
    contract_multiplier: 10,
    lot_size: 50,
    shortable: true,
    t_plus: 0,
  });
  assert.equal(s.leverage, 5);
  assert.equal(s.multiplier, 10);
  assert.equal(s.lotSize, 50);
  assert.equal(s.shortable, true);
  assert.equal(s.tPlus, 0);

  const fut = paperSpecFor({
    market: "cn_futures",
    symbol: "AU0",
    price_decimals: 2,
    contract_multiplier: 500,
  });
  assert.equal(fut.multiplier, 500);

  const specCompat: TradingSpec = s;
  assert.equal(specCompat.lotSize, 50);
});
