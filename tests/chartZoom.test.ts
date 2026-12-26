import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_PRICE_MARGINS,
  PRICE_MARGIN_MAX,
  PRICE_MARGIN_MIN,
  PRICE_ZOOM_FACTOR,
  nextPriceMargins,
} from "../src/lib/chartZoom.ts";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const chart = read("../src/components/ChartPanel.tsx");

const sum = (m: { top: number; bottom: number }) => m.top + m.bottom;

test("price-axis wheel zoom shrinks/grows the margins around the default split", () => {
  const baseSpan = DEFAULT_PRICE_MARGINS.top + DEFAULT_PRICE_MARGINS.bottom;
  const zoomIn = nextPriceMargins(DEFAULT_PRICE_MARGINS, "in");
  assert.ok(Math.abs(sum(zoomIn) - baseSpan * PRICE_ZOOM_FACTOR) < 1e-3);
  assert.ok(sum(zoomIn) < baseSpan);
  // Split ratio preserved (top 12 : bottom 10).
  assert.ok(Math.abs(zoomIn.top / sum(zoomIn) - DEFAULT_PRICE_MARGINS.top / baseSpan) < 1e-3);

  const zoomOut = nextPriceMargins(DEFAULT_PRICE_MARGINS, "out");
  assert.ok(Math.abs(sum(zoomOut) - baseSpan / PRICE_ZOOM_FACTOR) < 1e-3);
  assert.ok(sum(zoomOut) > baseSpan);
  // Zooming in then out returns to the starting span (rounded to 4 decimals).
  const back = nextPriceMargins(zoomIn, "out");
  assert.ok(Math.abs(sum(back) - baseSpan) < 1e-3);
});

test("price-axis zoom clamps and tolerates missing or invalid margins", () => {
  let m = { ...DEFAULT_PRICE_MARGINS };
  for (let i = 0; i < 60; i++) m = nextPriceMargins(m, "in");
  assert.ok(sum(m) >= PRICE_MARGIN_MIN - 1e-4 && sum(m) <= PRICE_MARGIN_MIN + 1e-3);
  assert.ok(m.top > 0 && m.bottom > 0);
  for (let i = 0; i < 80; i++) m = nextPriceMargins(m, "out");
  assert.ok(sum(m) <= PRICE_MARGIN_MAX + 1e-3 && sum(m) >= PRICE_MARGIN_MAX - 1e-2);
  // Missing/invalid input falls back to defaults.
  assert.deepEqual(nextPriceMargins(undefined, "in"), nextPriceMargins(DEFAULT_PRICE_MARGINS, "in"));
  assert.deepEqual(nextPriceMargins({ top: NaN, bottom: 0 }, "in"), nextPriceMargins(DEFAULT_PRICE_MARGINS, "in"));
});

test("chart enables touch price-axis drag, axis drag scaling and wheel-on-axis zoom", () => {
  assert.match(chart, /vertTouchDrag:\s*true/);
  assert.doesNotMatch(chart, /vertTouchDrag:\s*false/);
  assert.match(chart, /axisPressedMouseMove:\s*\{\s*time:\s*true,\s*price:\s*true\s*\}/);
  assert.match(chart, /axisDoubleClickReset:\s*\{\s*time:\s*true,\s*price:\s*true\s*\}/);
  assert.match(chart, /addEventListener\("wheel", onPriceAxisWheel, \{ passive: false, capture: true \}\)/);
  assert.match(chart, /addEventListener\("dblclick", onPriceAxisDoubleClick, true\)/);
  assert.match(chart, /nextPriceMargins\(opts\.scaleMargins, ev\.deltaY < 0 \? "in" : "out"\)/);
  assert.match(chart, /removeEventListener\("wheel", onPriceAxisWheel, \{ capture: true \}\)/);
});
