/**
 * Vertical (price axis) zoom helpers.
 *
 * lightweight-charts exposes price-axis zoom only through dragging the axis or
 * changing `scaleMargins` in auto-scale mode. We keep the default margins as a
 * shared constant so a wheel zoom over the price axis, a reset (double click /
 * dataset switch) and the initial chart options all agree.
 */

export interface PriceMargins {
  top: number;
  bottom: number;
}

/** Default auto-scale padding of the chart's plot area (top 12%, bottom 10%). */
export const DEFAULT_PRICE_MARGINS: PriceMargins = { top: 0.12, bottom: 0.1 };

/** Data must occupy at least 15% (max margins) and at most 97% (min margins) of the pane. */
export const PRICE_MARGIN_MIN = 0.03;
export const PRICE_MARGIN_MAX = 0.85;

/** One wheel notch changes the visible price span by 12%. */
export const PRICE_ZOOM_FACTOR = 0.88;

const round4 = (v: number) => Math.round(v * 10000) / 10000;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function sanitize(current: PriceMargins | undefined | null): PriceMargins {
  if (!current || !Number.isFinite(current.top) || !Number.isFinite(current.bottom)) {
    return { ...DEFAULT_PRICE_MARGINS };
  }
  const top = clamp(current.top, 0, 0.95);
  const bottom = clamp(current.bottom, 0, 0.95);
  if (!(top + bottom > 0)) return { ...DEFAULT_PRICE_MARGINS };
  return { top, bottom };
}

/**
 * Compute the next `scaleMargins` pair for a price-axis zoom step.
 * Zooming in shrinks the margins (data fills more of the pane → taller candles),
 * zooming out grows them; the top/bottom split of the current margins is kept
 * so the price range stays roughly centred where the user left it.
 */
export function nextPriceMargins(
  current: PriceMargins | undefined | null,
  direction: "in" | "out"
): PriceMargins {
  const cur = sanitize(current);
  const span = cur.top + cur.bottom;
  const ratioTop = cur.top / span;
  const factor = direction === "in" ? PRICE_ZOOM_FACTOR : 1 / PRICE_ZOOM_FACTOR;
  const nextSpan = clamp(span * factor, PRICE_MARGIN_MIN, PRICE_MARGIN_MAX);
  const top = round4(nextSpan * ratioTop);
  const bottom = round4(nextSpan - top);
  return { top, bottom };
}
