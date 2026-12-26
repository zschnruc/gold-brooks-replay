import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const css = read("../src/styles.css");
const chart = read("../src/components/ChartPanel.tsx");
const app = read("../src/standalone/StandaloneApp.tsx");

test("clicked K-line is highlighted on the chart and wired to clickedBar", () => {
  assert.match(app, /pickedBarTs=\{replayActive \? null : \(clickedBar\?\.ts \?\? null\)\}/);
  assert.match(chart, /pickedBarTs\?: string \| null/);
  // Overlay paints a column sized to the candle spacing plus a pinned time tag.
  assert.match(chart, /className="picked-bar"/);
  assert.match(chart, /className="picked-bar-tag"/);
  assert.match(chart, /已选 K 线/);
  assert.match(chart, /logicalToCoordinate\(idx as unknown as Logical\)/);
  // Repaint when the picked bar changes.
  assert.match(chart, /useEffect\(\(\) => \{\s*scheduleOverlay\(\);\s*\}, \[pickedBarTs, scheduleOverlay\]\)/);
});

test("picked K-line highlight is subtle, visible above session bands and clipped to plot", () => {
  const tag = css.slice(css.indexOf(".picked-bar-tag {"), css.indexOf(".picked-bar-tag i {"));
  assert.match(tag, /z-index:\s*3/);
  assert.match(tag, /background:\s*rgba\(255, 250, 240, 0\.94\)/);
  assert.match(tag, /color:\s*#8a5a10/);
  assert.match(tag, /font-size:\s*10px/);
  const bar = css.slice(css.indexOf(".picked-bar {"), css.indexOf(".picked-bar::before"));
  assert.match(bar, /border:\s*1px solid rgba\(186, 130, 36, 0\.5\)/);
  // left/width are clamped to the plot area in the overlay calculation.
  assert.match(chart, /Math\.max\(0, center - half\)/);
  assert.match(chart, /Math\.min\(plotRight, center \+ half\)/);
});

test("selected-bar highlight is only shown while picking a replay start", () => {
  // Once replay is active the picked highlight prop is cleared.
  assert.match(app, /pickedBarTs=\{replayActive \? null : \(clickedBar\?\.ts \?\? null\)\}/);
  assert.match(chart, /if \(pickedTs\) \{/);
});
