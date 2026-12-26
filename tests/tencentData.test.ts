import test from "node:test";
import assert from "node:assert/strict";
import { resolveAShareInstrument } from "../src/standalone/aShareCatalog.ts";
import { fetchTencentBars, parseTencentPayload, tencentSymbolFor, tencentUrl, unwrapTencentPayload } from "../src/standalone/tencentData.ts";

const NOW_MS = Date.UTC(2026, 11, 26, 11, 0, 0);
const inst = resolveAShareInstrument("600519")!;

function payload(m5: unknown[]) {
  return { code: 0, msg: "", data: { sh600519: { m5 } } };
}

test("Tencent A-share URL uses exchange-prefixed symbols and 5-minute bars", () => {
  assert.equal(tencentSymbolFor(inst), "sh600519");
  assert.equal(tencentSymbolFor(resolveAShareInstrument("300750")!), "sz300750");
  assert.equal(tencentSymbolFor(resolveAShareInstrument("430047")!), "bj430047");
  const url = new URL(tencentUrl(inst, 1500));
  assert.equal(url.host, "ifzq.gtimg.cn");
  assert.equal(url.searchParams.get("param"), "sh600519,m5,,1500");
});

test("Tencent JSONP unwrap and m5 parser preserve OHLC order and convert lots to shares", () => {
  const body = payload([
    ["202612251500", "1532.56", "1531.49", "1534.28", "1531.49", "548.00", {}, "0.44"],
    ["202612250935", "1530.00", "1531.00", "1532.00", "1529.00", "500.00", {}, "0.30"],
    ["202612251500", "1532.56", "1531.50", "1534.28", "1531.49", "550.00", {}, "0.44"],
  ]);
  const parsed = parseTencentPayload(JSON.parse(JSON.stringify(body)), "sh600519", NOW_MS);
  assert.deepEqual(parsed.rows.map((r) => r.time), ["2026-12-25 09:35", "2026-12-25 15:00"]);
  assert.equal(parsed.rows[1].close, 1531.5);
  assert.equal(parsed.rows[1].volume, 55000);
  assert.equal(parsed.duplicates, 1);
  assert.equal(unwrapTencentPayload(`m5_data=${JSON.stringify(body)};`) !== null, true);
});

test("Tencent fetch stub produces Bars and provider metadata", async () => {
  const body = payload([["202612251500", "1532.56", "1531.49", "1534.28", "1531.49", "548.00", {}, "0.44"]]);
  const stub = (async () => new Response(`m5_data=${JSON.stringify(body)}`, { status: 200 })) as typeof fetch;
  const res = await fetchTencentBars(inst, { fetchImpl: stub, nowMs: NOW_MS });
  assert.equal(res.bars.length, 1);
  assert.equal(res.bars[0].gold_session, "day");
  assert.equal(res.meta.endpoint, "sh600519");
});
