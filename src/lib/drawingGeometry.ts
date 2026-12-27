import type { Drawing, DrawingPoint } from "./chartDrawings.ts";

export const TEXT_BOX_PADDING = 12;
export const TEXT_BOX_HEIGHT = 22;
export const TEXT_FONT = '600 12px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';

export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Distance from (px, py) to the half-line starting at (x0, y0) and passing through (x1, y1). */
export function distToRay(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-12) return Math.hypot(px - x0, py - y0);
  const rawT = ((px - x0) * dx + (py - y0) * dy) / len2;
  const t = Math.max(0, rawT);
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

export function textBoxSize(measuredTextWidth: number): { width: number; height: number } {
  const w = Number.isFinite(measuredTextWidth) && measuredTextWidth > 0 ? measuredTextWidth : 0;
  return { width: w + TEXT_BOX_PADDING, height: TEXT_BOX_HEIGHT };
}

/** Hit test matching the rendered text rectangle: left = originX, top = originY. */
export function hitTestTextBox(
  px: number,
  py: number,
  originX: number,
  originY: number,
  measuredTextWidth: number,
  pad = 0
): boolean {
  const box = textBoxSize(measuredTextWidth);
  return (
    px >= originX - pad &&
    px <= originX + box.width + pad &&
    py >= originY - pad &&
    py <= originY + box.height + pad
  );
}

export interface DrawingHandleSpec {
  kind: "point" | "offset";
  index?: number;
  pointIndex: number;
}

/** Single source of truth for draggable handle descriptors. */
export function drawingHandleSpecs(d: Pick<Drawing, "kind" | "points">): DrawingHandleSpec[] {
  if (d.kind === "hline" || d.kind === "vline") return [];
  const out: DrawingHandleSpec[] = [];
  d.points.slice(0, 2).forEach((_, index) => {
    out.push({ kind: "point", index, pointIndex: index });
  });
  if (d.kind === "channel") out.push({ kind: "offset", pointIndex: 0 });
  return out;
}

export function handleCountFor(d: Pick<Drawing, "kind" | "points">): number {
  return drawingHandleSpecs(d).length;
}

export function roundToDecimals(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return value;
  const d = Math.max(0, Math.min(10, Math.round(decimals)));
  const factor = 10 ** d;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

/** Logical index (possibly fractional) for a timestamp, extrapolating beyond loaded bars. */
export function logicalForTimestamp(
  ts: string,
  indexByTs: ReadonlyMap<string, number>,
  barCount: number,
  firstSec: number,
  lastSec: number,
  intervalSec: number,
  secOf: (ts: string) => number
): number | null {
  const known = indexByTs.get(ts);
  if (known !== undefined) return known;
  if (barCount <= 0) return null;
  const step = intervalSec > 0 ? intervalSec : 300;
  const sec = secOf(ts);
  if (!Number.isFinite(sec)) return null;
  if (sec >= lastSec && lastSec > 0) return barCount - 1 + (sec - lastSec) / step;
  if (firstSec > 0) return (sec - firstSec) / step;
  return barCount - 1 + (sec - lastSec) / step;
}

/**
 * Map an anchor to a timestamp for a requested fractional logical position:
 * snaps to an existing bar when its rounded index is in range, otherwise
 * extrapolates whole intervals beyond the last (or before the first) bar.
 */
export function anchorForLogical(
  logical: number,
  barCount: number,
  firstSec: number,
  lastSec: number,
  intervalSec: number,
  barTsAt: (index: number) => string,
  isoForSec: (sec: number) => string
): { ts: string; barIndex: number | null } | null {
  if (barCount <= 0 || !Number.isFinite(logical)) return null;
  const step = intervalSec > 0 ? intervalSec : 300;
  const clamped = Math.max(-100000, Math.min(barCount + 100000, logical));
  const idx = Math.round(clamped);
  if (idx >= 0 && idx < barCount) return { ts: barTsAt(idx), barIndex: idx };
  if (clamped > barCount - 1) {
    const steps = Math.round(clamped - (barCount - 1));
    return { ts: isoForSec(lastSec + steps * step), barIndex: null };
  }
  const steps = Math.round(clamped);
  return { ts: isoForSec(firstSec + steps * step), barIndex: null };
}

export function isoForTimestampSec(sec: number): string {
  return new Date(Math.round(sec * 1000)).toISOString();
}

/**
 * lwc 4.2 `logicalToCoordinate` returns 0 for non-integer Logical values, so
 * interpolate between adjacent integer logical coordinates (which also works
 * outside [0, barCount-1]).
 */
export function coordinateForLogical(
  logical: number,
  coordOfInteger: (index: number) => number | null,
  anchorIndex: number
): number | null {
  if (!Number.isFinite(logical)) return null;
  if (Number.isInteger(logical)) {
    const direct = coordOfInteger(logical);
    if (direct !== null) return direct;
  }
  const i0 = Math.floor(logical);
  const c0 = coordOfInteger(i0);
  const c1 = coordOfInteger(i0 + 1);
  if (c0 !== null && c1 !== null) return c0 + (logical - i0) * (c1 - c0);
  const anchor = Math.round(anchorIndex);
  const ca = coordOfInteger(anchor);
  const cb = coordOfInteger(anchor + 1);
  if (ca !== null && cb !== null) return ca + (logical - anchor) * (cb - ca);
  return c0 ?? null;
}

/** Shift drawing timestamps by a logical-bar delta without clamping to the loaded bar range. */
export function shiftDrawingPoint(
  point: DrawingPoint,
  indexByTs: ReadonlyMap<string, number>,
  barCount: number,
  firstSec: number,
  lastSec: number,
  intervalSec: number,
  deltaLogical: number,
  secOf: (ts: string) => number,
  tsAtIndex: (index: number) => string
): DrawingPoint {
  const baseLogical = logicalForTimestamp(point.ts, indexByTs, barCount, firstSec, lastSec, intervalSec, secOf);
  if (baseLogical === null) return { ...point };
  const targetLogical = baseLogical + deltaLogical;
  const idx = Math.round(targetLogical);
  if (Number.isInteger(baseLogical) && idx >= 0 && idx < barCount) {
    return { ...point, ts: tsAtIndex(idx) };
  }
  const step = intervalSec > 0 ? intervalSec : 300;
  const targetSec = secOf(point.ts) + (targetLogical - baseLogical) * step;
  return { ...point, ts: isoForTimestampSec(targetSec) };
}
