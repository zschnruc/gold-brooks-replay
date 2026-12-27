import test from "node:test";
import assert from "node:assert/strict";
import { A_SHARE_INSTRUMENTS, eastmoneySecid, resolveAShareInstrument } from "../src/standalone/aShareCatalog.ts";
import { STANDALONE_INSTRUMENTS, marketBarLimit, resolveInstrument } from "../src/standalone/marketData.ts";
import { paperCurrencyFor, qtyUnitFor } from "../src/lib/replayTrading.ts";

test("A-share shortcuts extend the catalog without changing TradingVue instruments", () => {
  assert.equal(A_SHARE_INSTRUMENTS.length, 20);
  assert.equal(STANDALONE_INSTRUMENTS.length, 119);
  assert.equal(STANDALONE_INSTRUMENTS[0].symbol, "XAUUSD");
  assert.equal(resolveInstrument("600519")?.name, "贵州茅台");
  assert.equal(resolveInstrument("AU0")?.market, "cn_futures");
});

test("A-share market id resolves Shanghai, Shenzhen and Beijing stock codes", () => {
  assert.equal(eastmoneySecid("600519"), "1.600519");
  assert.equal(eastmoneySecid("sh688981"), "1.688981");
  assert.equal(eastmoneySecid("000001"), "0.000001");
  assert.equal(eastmoneySecid("SZ300750"), "0.300750");
  assert.equal(eastmoneySecid("BJ430047"), "0.430047");
  assert.equal(eastmoneySecid("920002"), "0.920002");
  assert.equal(eastmoneySecid("123456"), null);
  assert.equal(eastmoneySecid("60051"), null);
});

test("arbitrary valid stock codes resolve as custom A-share instruments", () => {
  const inst = resolveAShareInstrument("SZ002594");
  assert.equal(inst?.symbol, "002594");
  assert.equal(inst?.name, "比亚迪");
  const custom = resolveAShareInstrument("601398");
  assert.equal(custom?.eastmoney_secid, "1.601398");
  assert.equal(custom?.custom, true);
  assert.equal(custom?.market, "a_share");
  assert.equal(resolveAShareInstrument("RB2705"), null);
  assert.equal(marketBarLimit(custom!), 320);
});

test("A-share paper account uses CNY and shares", () => {
  assert.equal(paperCurrencyFor("a_share"), "CNY");
  assert.equal(qtyUnitFor("a_share"), "股");
});
