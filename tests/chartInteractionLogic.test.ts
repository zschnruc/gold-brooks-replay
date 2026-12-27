import test from "node:test";
import assert from "node:assert/strict";

import {
  anchorForLogical,
  coordinateForLogical,
  distToRay,
  distToSegment,
  drawingHandleSpecs,
  hitTestTextBox,
  isoForTimestampSec,
  logicalForTimestamp,
  roundToDecimals,
  shiftDrawingPoint,
  textBoxSize,
} from "../src/lib/drawingGeometry.ts";
import { handleCount } from "../src/lib/chartDrawings.ts";

test("distToRay hits the extended half-line and rejects points behind or off the ray", () => {
  // Ray from (0, 0) toward (10, 0) continues along positive x only.
  assert.ok(distToRay(500, 3, 0, 0, 10, 0) <= 6, "far extension near line is clickable");
  assert.ok(distToRay(500, 40, 0, 0, 10, 0) > 6, "point far off ray line misses");
  assert.ok(distToRay(-120, 0, 0, 0, 10, 0) > 6, "point far behind origin misses");
  assert.ok(distToRay(-3, 0, 0, 0, 10, 0) <= 6, "origin endpoint handle proximity still hits");
  // Vertical ray pointing down: above the origin is behind the ray.
  assert.ok(distToRay(10, 80, 10, 10, 10, 0) > 6);
  assert.ok(distToRay(12, -80, 10, 10, 10, 0) <= 6);
  // Degenerate ray with coincident points behaves like a point.
  assert.equal(distToRay(3, 4, 0, 0, 0, 0), 5);
  assert.equal(distToSegment(3, 4, 0, 0, 0, 0), 5);
});

test("text hit box uses measured text width and exact render origin, not char count", () => {
  const label = "A".repeat(80);
  const measuredWidth = 430; // 80 chars at ~5.4px average, not 80 * 12
  const box = textBoxSize(measuredWidth);
  assert.equal(box.width, measuredWidth + 12);
  assert.equal(box.height, 22);
  // Render draws roundRect at (p.x, p.y, boxW, 22).
  assert.equal(hitTestTextBox(50, 60, 50, 60, measuredWidth), true);
  assert.equal(hitTestTextBox(50 + box.width, 60 + 22, 50, 60, measuredWidth), true);
  assert.equal(hitTestTextBox(800, 70, 50, 60, measuredWidth), false);
  assert.equal(hitTestTextBox(49, 70, 50, 60, measuredWidth, 0), false);
  assert.equal(hitTestTextBox(49, 70, 50, 60, measuredWidth, 2), true, "2px pad applies when requested");
  assert.equal(label.length, 80);
});

test("drawingHandleSpecs is the shared source of truth for draggable handles", () => {
  const pts = [
    { ts: "t0", price: 100 },
    { ts: "t1", price: 110 },
  ];
  assert.deepEqual(drawingHandleSpecs({ kind: "hline", points: [pts[0]] }), []);
  assert.deepEqual(drawingHandleSpecs({ kind: "vline", points: [pts[0]] }), []);
  assert.deepEqual(drawingHandleSpecs({ kind: "trendline", points: pts }), [
    { kind: "point", index: 0, pointIndex: 0 },
    { kind: "point", index: 1, pointIndex: 1 },
  ]);
  const channelHandles = drawingHandleSpecs({ kind: "channel", points: pts });
  assert.equal(channelHandles.length, 3);
  assert.deepEqual(channelHandles[2], { kind: "offset", pointIndex: 0 });
  for (const kind of ["hline", "vline", "trendline", "channel", "ray", "rect", "fib"] as const) {
    const p = kind === "hline" || kind === "vline" ? [pts[0]] : pts;
    assert.equal(handleCount({ kind, points: p }), drawingHandleSpecs({ kind, points: p }).length);
  }
});

test("coordinateForLogical interpolates fractional and out-of-range logical positions", () => {
  const coordOf = (i: number) => 100 + i * 8;
  assert.equal(coordinateForLogical(3, coordOf, 50), 124);
  assert.equal(coordinateForLogical(12.5, coordOf, 50), 200);
  assert.equal(coordinateForLogical(105.25, coordOf, 99), 942);
  assert.equal(coordinateForLogical(-2.5, coordOf, 0), 80);
  assert.equal(coordinateForLogical(Number.NaN, coordOf, 0), null);
});

test("right-margin anchors extrapolate timestamps and round-trip back to logical positions", () => {
  const barCount = 100;
  const firstSec = 1_700_000_000;
  const intervalSec = 300;
  const lastSec = firstSec + (barCount - 1) * intervalSec;
  const tsList = Array.from({ length: barCount }, (_, i) => isoForTimestampSec(firstSec + i * intervalSec));
  const indexByTs = new Map(tsList.map((ts, i) => [ts, i] as const));
  const secOf = (ts: string) => Math.round(Date.parse(ts) / 1000);

  // In-range click snaps to the actual bar timestamp.
  const inRange = anchorForLogical(42.3, barCount, firstSec, lastSec, intervalSec, (i) => tsList[i], isoForTimestampSec);
  assert.deepEqual(inRange, { ts: tsList[42], barIndex: 42 });

  // Right-margin click maps to a future timestamp and maps back to its logical index.
  const rightMargin = anchorForLogical(110.2, barCount, firstSec, lastSec, intervalSec, (i) => tsList[i], isoForTimestampSec);
  assert.ok(rightMargin && rightMargin.barIndex === null);
  assert.equal(secOf(rightMargin.ts), lastSec + 11 * intervalSec);
  assert.equal(logicalForTimestamp(rightMargin.ts, indexByTs, barCount, firstSec, lastSec, intervalSec, secOf), 110);

  // Before-first-bar click extrapolates backwards too.
  const leftMargin = anchorForLogical(-4, barCount, firstSec, lastSec, intervalSec, (i) => tsList[i], isoForTimestampSec);
  assert.ok(leftMargin && leftMargin.barIndex === null);
  assert.equal(logicalForTimestamp(leftMargin.ts, indexByTs, barCount, firstSec, lastSec, intervalSec, secOf), -4);

  // Dragging an extrapolated anchor further right is never clamped to the last bar.
  const dragged = shiftDrawingPoint({ ...rightMargin, price: 10 }, indexByTs, barCount, firstSec, lastSec, intervalSec, 20, secOf, (i) => tsList[i]);
  assert.equal(logicalForTimestamp(dragged.ts, indexByTs, barCount, firstSec, lastSec, intervalSec, secOf), 130);

  // Dragging a bar-anchored point way into the right margin extrapolates instead of sticking.
  const fromBar = shiftDrawingPoint({ ts: tsList[50], price: 10 }, indexByTs, barCount, firstSec, lastSec, intervalSec, 80, secOf, (i) => tsList[i]);
  assert.equal(logicalForTimestamp(fromBar.ts, indexByTs, barCount, firstSec, lastSec, intervalSec, secOf), 130);

  // Shift inside the dataset snaps to the target bar's exact timestamp.
  const inside = shiftDrawingPoint({ ts: tsList[10], price: 10 }, indexByTs, barCount, firstSec, lastSec, intervalSec, 5, secOf, (i) => tsList[i]);
  assert.equal(inside.ts, tsList[15]);
});

test("roundToDecimals respects instrument price precision", () => {
  assert.equal(roundToDecimals(1234.5678, 2), 1234.57);
  assert.equal(roundToDecimals(1234.5678, 4), 1234.5678);
  assert.equal(roundToDecimals(1234.6, 0), 1235);
  assert.equal(roundToDecimals(0.1234567, 5), 0.12346);
  assert.equal(roundToDecimals(-0.004, 2), 0);
  assert.ok(Number.isNaN(roundToDecimals(Number.NaN, 2)));
});
