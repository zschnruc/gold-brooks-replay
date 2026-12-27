import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  TickMarkType,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineWidth,
  type Logical,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";

import type { TradingResult } from "../lib/replayTrading";
import type { ChartLayers } from "../lib/chartLayers";
import { buildSessionBands, type SessionTone } from "../lib/sessionBands";
import { DEFAULT_PRICE_MARGINS, nextPriceMargins } from "../lib/chartZoom";
import {
  FIB_LEVELS,
  computeChannelOffset,
  createDrawingId,
  fibLevelPrice,
  requiredClicks,
  type Drawing,
  type DrawingKind,
  type DrawingPoint,
  type DrawingTool,
} from "../lib/chartDrawings";
import {
  TEXT_FONT,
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
} from "../lib/drawingGeometry";
import type { Bar } from "../types";
import {
  barTimeSec,
  fmtClock,
  fmtDateTime,
  fmtMoney,
  fmtPlainPriceDigits,
  fmtPriceDigits,
  fmtQty,
  goldSessionCN,
  fmtMonth,
  fmtMonthDay,
  fmtShort,
  fmtYear,
  sessionLabel,
  signedMoney,
  signedPct,
} from "../lib/format";

const C = {
  bg: "#FBF8F2",
  text: "#6E6658",
  grid: "#EFE8DB",
  border: "#E4DBCB",
  bull: "#C94B3C",
  bear: "#1F8A70",
  ema: "#B2863B",
  ink: "#1D1B18",
  tradeSl: "#B0693C",
  tradeTp: "#3B6FA1",
  tradeOrder: "#B2863B",
};

interface Band {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface OverlayLine {
  key: string;
  kind: "entry" | "stop" | "target" | "order";
  y: number;
  top: number;
  price: number;
  label: string;
  sub: string;
  tone: "long" | "short" | "sl" | "tp" | "order";
  draggable: boolean;
  orderId?: string;
}

interface SessionBandView {
  key: string;
  tone: SessionTone;
  label: string;
  timeRange: string;
  left: number;
  width: number;
}

interface OverlayState {
  separators: { x: number; label: string; key: string }[];
  sessionBands: SessionBandView[];
  /** Highlight for the K-line clicked as replay start / selected bar. */
  picked: { left: number; width: number; tagLeft: number; time: string } | null;
  /** Bottom of the plot area (above the time axis), used to size session bands. */
  plotBottom: number;
  tradeRisk: Band | null;
  tradeReward: Band | null;
  tradeLines: OverlayLine[];
  width: number;
  height: number;
}

interface LineDrag {
  key: string;
  kind: "stop" | "target" | "order";
  orderId?: string;
  price: number;
  y: number;
  startPrice: number;
  moved: boolean;
}

interface Props {
  bars: Bar[];
  /** Paper trading state evaluated at the current replay cursor. */
  trading: TradingResult | null;
  onUpdateBracket: (patch: { stop?: number | null; target?: number | null }) => void;
  onCancelOrder: (id: string) => void;
  onModifyOrder: (id: string, price: number) => void;
  /** Which chart overlays are visible (toggled from the toolbar "显示" menu). */
  layers: ChartLayers;
  /** Hand-drawn tools (trend lines, channels, rectangles, fibonacci, text). */
  drawings: Drawing[];
  activeTool: DrawingTool;
  drawingColor: string;
  drawingLineWidth: number;
  onDrawingsChange: (next: Drawing[]) => void;
  /** Called after a drawing is placed / text committed / tool cancelled (resets to cursor). */
  onToolFinish: () => void;
  /** When filtering to Asian/US only, compress away the hidden-session whitespace. */
  compactSession?: boolean;
  /** Price quote decimals for axes, crosshair labels, tooltips and drawing tags. */
  priceDecimals?: number;
  /** Bar interval in minutes (used for session bands and margin time extrapolation). */
  barIntervalMinutes?: number;
  /** Whether bar timestamps are stamped at bar end rather than bar start. */
  stampIsBarEnd?: boolean;
  /** In replay mode, stepping one bar keeps the user's current zoom/pan instead of resetting the view. */
  replayActive: boolean;
  viewRequest: { mode: "recent" | "all"; token: number } | null;
  onBarClick: (bar: Bar) => void;
  /** Timestamp of the clicked K-line (replay-start pick); highlighted on the chart. */
  pickedBarTs?: string | null;
  /** Optional idle hint override. */
  hintIdle?: string;
}

interface TimeMap {
  toPlot: (realSec: number) => UTCTimestamp | null;
  toReal: (plotSec: number) => number;
  barByPlot: Map<number, Bar>;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function emaSeriesData(
  bars: Bar[],
  tm: TimeMap,
  compact: boolean,
  stepSec: number
): ({ time: UTCTimestamp; value: number } | { time: UTCTimestamp })[] {
  return bars.flatMap((b, i) => {
    const time = tm.toPlot(barTimeSec(b.ts));
    if (time === null) return [];
    const points: ({ time: UTCTimestamp; value: number } | { time: UTCTimestamp })[] = [];
    // In a compressed session view, break the EMA line at real-time jumps
    // so two separate sessions are not visually joined together.
    if (compact && i > 0) {
      const prevReal = barTimeSec(bars[i - 1].ts);
      if (barTimeSec(b.ts) - prevReal > stepSec) {
        const prevPlot = tm.toPlot(prevReal);
        if (prevPlot !== null && time - prevPlot > 1) {
          points.push({ time: (prevPlot + 1) as UTCTimestamp });
        }
      }
    }
    if (b.ema20 !== null && b.ema20 !== undefined) {
      points.push({ time, value: b.ema20 as number });
    }
    return points;
  });
}

function bandEquals(a: Band | null, b: Band | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
}

function overlayEquals(a: OverlayState, b: OverlayState): boolean {
  if (
    a.plotBottom !== b.plotBottom ||
    a.width !== b.width ||
    a.height !== b.height ||
    a.separators.length !== b.separators.length ||
    a.sessionBands.length !== b.sessionBands.length ||
    a.tradeLines.length !== b.tradeLines.length ||
    !bandEquals(a.tradeRisk, b.tradeRisk) ||
    !bandEquals(a.tradeReward, b.tradeReward)
  ) {
    return false;
  }
  if ((a.picked === null) !== (b.picked === null)) return false;
  if (a.picked && b.picked && (a.picked.left !== b.picked.left || a.picked.width !== b.picked.width || a.picked.tagLeft !== b.picked.tagLeft || a.picked.time !== b.picked.time)) {
    return false;
  }
  for (let i = 0; i < a.separators.length; i++) {
    const x = a.separators[i];
    const y = b.separators[i];
    if (x.key !== y.key || x.x !== y.x || x.label !== y.label) return false;
  }
  for (let i = 0; i < a.sessionBands.length; i++) {
    const x = a.sessionBands[i];
    const y = b.sessionBands[i];
    if (x.key !== y.key || x.tone !== y.tone || x.label !== y.label || x.timeRange !== y.timeRange || x.left !== y.left || x.width !== y.width) return false;
  }
  for (let i = 0; i < a.tradeLines.length; i++) {
    const x = a.tradeLines[i];
    const y = b.tradeLines[i];
    if (
      x.key !== y.key ||
      x.kind !== y.kind ||
      x.y !== y.y ||
      x.top !== y.top ||
      x.price !== y.price ||
      x.label !== y.label ||
      x.sub !== y.sub ||
      x.tone !== y.tone ||
      x.draggable !== y.draggable ||
      x.orderId !== y.orderId
    ) {
      return false;
    }
  }
  return true;
}

/** Money labels follow the paper-account currency. */
function tradeMoney(n: number | null | undefined, currency: string | undefined): string {
  return fmtMoney(n, currency === "CNY" || currency === "HKD" ? currency : "USD");
}

function tradeMoneySigned(n: number | null | undefined, currency: string | undefined): string {
  return signedMoney(n, currency === "CNY" || currency === "HKD" ? currency : "USD");
}

export default function ChartPanel({
  bars,
  trading,
  onUpdateBracket,
  onCancelOrder,
  onModifyOrder,
  layers,
  drawings,
  activeTool,
  drawingColor,
  drawingLineWidth,
  onDrawingsChange,
  onToolFinish,
  compactSession = false,
  priceDecimals = 2,
  barIntervalMinutes = 5,
  stampIsBarEnd = false,
  replayActive,
  viewRequest,
  onBarClick,
  pickedBarTs = null,
  hintIdle,
}: Props) {
  const decimals = Number.isFinite(priceDecimals) ? Math.max(0, Math.min(10, Math.round(priceDecimals))) : 2;
  const intervalSec = Number.isFinite(barIntervalMinutes) && barIntervalMinutes > 0 ? Math.max(1, Math.round(barIntervalMinutes * 60)) : 300;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const emaRef = useRef<ISeriesApi<"Line"> | null>(null);
  const tradePriceLinesRef = useRef<IPriceLine[]>([]);
  const overlayRafRef = useRef<number | null>(null);
  const datasetKeyRef = useRef<string>("");
  const prevBarsMetaRef = useRef<{ len: number; firstTs: string; replay: boolean } | null>(null);
  const replayRightPadRef = useRef<number>(4);
  // While a "fit all" view request is settling (e.g. entering the maximized
  // window on a phone where layout + resize land a few frames later), keep
  // re-fitting so the full history stays visible after the container resizes.
  const fitAllUntilRef = useRef<number>(0);

  const barsRef = useRef(bars);
  barsRef.current = bars;
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const tradingRef = useRef<TradingResult | null>(trading);
  tradingRef.current = trading;
  const dragRef = useRef<LineDrag | null>(null);
  const onBarClickRef = useRef(onBarClick);
  onBarClickRef.current = onBarClick;
  const onUpdateBracketRef = useRef(onUpdateBracket);
  onUpdateBracketRef.current = onUpdateBracket;
  const onCancelOrderRef = useRef(onCancelOrder);
  onCancelOrderRef.current = onCancelOrder;
  const onModifyOrderRef = useRef(onModifyOrder);
  onModifyOrderRef.current = onModifyOrder;
  const decimalsRef = useRef(decimals);
  decimalsRef.current = decimals;
  const intervalSecRef = useRef(intervalSec);
  intervalSecRef.current = intervalSec;
  const compactSessionRef = useRef(compactSession);
  compactSessionRef.current = compactSession;
  const layersEmaRef = useRef(layers.ema);
  layersEmaRef.current = layers.ema;
  const emaDirtyRef = useRef(true);

  // In a session-only view, map the visible bars onto a continuous timeline so
  // hidden sessions do not leave huge empty gaps while keeping real timestamps
  // for axis labels and tooltips. Without compression, reuse one TimeMap object
  // and mutate barByPlot in place so identity-stable consumers (markers, etc.)
  // do not re-run on every bar update.
  const timeMapCacheRef = useRef<{
    bars: Bar[];
    compact: boolean;
    map: TimeMap;
    plotByReal: Map<number, number>;
    realByPlot: Map<number, number>;
  } | null>(null);
  const plainTimeMapRef = useRef<TimeMap | null>(null);
  const timeMap = useMemo<TimeMap>(() => {
    if (!compactSession) {
      let map = plainTimeMapRef.current;
      if (!map) {
        map = {
          toPlot: (realSec: number) => realSec as UTCTimestamp,
          toReal: (plotSec: number) => plotSec,
          barByPlot: new Map<number, Bar>(),
        };
        plainTimeMapRef.current = map;
      }
      const lookup = map.barByPlot;
      lookup.clear();
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        lookup.set(barTimeSec(b.ts), b);
      }
      return map;
    }
    const cache = timeMapCacheRef.current;
    const canAppend = Boolean(cache && cache.compact && cache.bars.length + 1 === bars.length
      && cache.bars[cache.bars.length - 1]?.ts === bars[bars.length - 2]?.ts);
    const prevMaps = canAppend && cache ? cache : null;
    const plotByReal = prevMaps ? prevMaps.plotByReal : new Map<number, number>();
    const realByPlot = prevMaps ? prevMaps.realByPlot : new Map<number, number>();
    const barByPlot = prevMaps ? prevMaps.map.barByPlot : new Map<number, Bar>();
    const anchor = bars.length ? barTimeSec(bars[0].ts) : 0;
    for (let i = prevMaps ? bars.length - 1 : 0; i < bars.length; i++) {
      const b = bars[i];
      const real = barTimeSec(b.ts);
      const plot = anchor + i * intervalSec;
      plotByReal.set(real, plot);
      realByPlot.set(plot, real);
      barByPlot.set(plot, b);
    }
    const map: TimeMap = prevMaps ? prevMaps.map : {
      toPlot: (realSec: number) => (plotByReal.get(realSec) ?? null) as UTCTimestamp | null,
      toReal: (plotSec: number) => realByPlot.get(plotSec) ?? plotSec,
      barByPlot,
    };
    timeMapCacheRef.current = { bars, compact: true, map, plotByReal, realByPlot };
    return map;
  }, [bars, compactSession, intervalSec]);
  const timeMapRef = useRef(timeMap);
  timeMapRef.current = timeMap;

  const [hover, setHover] = useState<{ bar: Bar } | null>(null);
  const hoverBarRef = useRef<Bar | null>(null);
  const hoverPosRef = useRef<{ x: number; y: number }>({ x: 16, y: 16 });
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const positionTooltipDom = useCallback(() => {
    const node = tooltipRef.current;
    if (!node) return;
    const el = containerRef.current;
    const { x, y } = hoverPosRef.current;
    node.style.left = `${Math.max(8, Math.min(x + 16, (el?.clientWidth ?? 800) - 214))}px`;
    node.style.top = `${Math.max(8, Math.min(y - 12, (el?.clientHeight ?? 480) - 104))}px`;
  }, []);
  const tooltipRefCallback = useCallback((node: HTMLDivElement | null) => {
    tooltipRef.current = node;
    if (node) positionTooltipDom();
  }, [positionTooltipDom]);
  const [overlay, setOverlay] = useState<OverlayState>({
    separators: [],
    sessionBands: [],
    picked: null,
    plotBottom: 0,
    tradeRisk: null,
    tradeReward: null,
    tradeLines: [],
    width: 0,
    height: 0,
  });
  const [denseView, setDenseView] = useState(false);
  const [drag, setDrag] = useState<LineDrag | null>(null);
  const dragActive = drag !== null;

  // ------------------------------------------------------------------
  // Hand-drawn overlays (TradingView-style drawing tools)
  // ------------------------------------------------------------------
  const idxCacheRef = useRef<{ bars: Bar[]; map: Map<string, number> } | null>(null);
  const idxByTs = useMemo(() => {
    const cache = idxCacheRef.current;
    const canAppend = cache && cache.bars.length + 1 === bars.length
      && cache.bars[cache.bars.length - 1]?.ts === bars[bars.length - 2]?.ts;
    const map = canAppend ? cache.map : new Map<string, number>();
    for (let i = canAppend ? bars.length - 1 : 0; i < bars.length; i++) map.set(bars[i].ts, i);
    idxCacheRef.current = { bars, map };
    return map;
  }, [bars]);
  const idxByTsRef = useRef(idxByTs);
  idxByTsRef.current = idxByTs;

  const pickedTsRef = useRef<string | null>(pickedBarTs);
  pickedTsRef.current = pickedBarTs;

  const drawingsRef = useRef(drawings);
  drawingsRef.current = drawings;
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const drawingColorRef = useRef(drawingColor);
  drawingColorRef.current = drawingColor;
  const drawingLineWidthRef = useRef(drawingLineWidth);
  drawingLineWidthRef.current = drawingLineWidth;
  const onDrawingsChangeRef = useRef(onDrawingsChange);
  onDrawingsChangeRef.current = onDrawingsChange;
  const onToolFinishRef = useRef(onToolFinish);
  onToolFinishRef.current = onToolFinish;

  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const selectedDrawingIdRef = useRef<string | null>(null);
  selectedDrawingIdRef.current = selectedDrawingId;
  const [textDraft, setTextDraft] = useState<{ point: DrawingPoint; x: number; y: number; value: string; id?: string } | null>(null);
  const textDraftRef = useRef(textDraft);
  textDraftRef.current = textDraft;

  const draftRef = useRef<{ kind: DrawingKind; points: DrawingPoint[]; hover: DrawingPoint | null } | null>(null);
  const dragDrawingRef = useRef<{
    id: string;
    mode: "move" | "handle";
    handle: { kind: "point" | "offset"; index?: number } | null;
    startPoint: DrawingPoint;
    startLogical: number;
    orig: Drawing;
    current: Drawing;
  } | null>(null);
  const activeTouchesRef = useRef<Set<number>>(new Set());
  const drawingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintRafRef = useRef<number | null>(null);
  const lastPaintFrameTsRef = useRef<number | null>(null);

  const getStageMetrics = useCallback(() => {
    const el = containerRef.current;
    const chart = chartRef.current;
    if (!el || !chart) return null;
    const width = el.clientWidth;
    const height = el.clientHeight;
    if (width <= 0 || height <= 0) return null;
    let plotRight = width;
    let plotBottom = height;
    try {
      plotRight = Math.max(40, width - chart.priceScale("right").width());
      plotBottom = Math.max(40, height - chart.timeScale().height());
    } catch {
      // chart not fully laid out yet
    }
    return { width, height, plotRight, plotBottom };
  }, []);

  const logicalForPointTs = useCallback((ts: string): number | null => {
    const bs = barsRef.current;
    if (!bs.length) return null;
    return logicalForTimestamp(
      ts,
      idxByTsRef.current,
      bs.length,
      barTimeSec(bs[0].ts),
      barTimeSec(bs[bs.length - 1].ts),
      intervalSecRef.current,
      barTimeSec
    );
  }, []);

  const pixelForPoint = useCallback((point: DrawingPoint): { x: number; y: number } | null => {
    const chart = chartRef.current;
    const series = candleRef.current;
    if (!chart || !series) return null;
    const logical = logicalForPointTs(point.ts);
    if (logical === null) return null;
    const tsApi = chart.timeScale();
    const x = coordinateForLogical(
      logical,
      (i) => {
        const raw = tsApi.logicalToCoordinate(i as unknown as Logical);
        return raw === null ? null : Number(raw);
      },
      Math.round(logical)
    );
    const y = series.priceToCoordinate(point.price);
    if (x === null || y === null) return null;
    const px = Number(x);
    const py = Number(y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
    return { x: px, y: py };
  }, [logicalForPointTs]);

  /** Convert a client (mouse) position into a bar timestamp + price anchor (supports right-margin extrapolation). */
  const drawingPointAt = useCallback((clientX: number, clientY: number): { point: DrawingPoint; x: number; y: number } | null => {
    const el = containerRef.current;
    const chart = chartRef.current;
    const series = candleRef.current;
    if (!el || !chart || !series) return null;
    const bs = barsRef.current;
    if (!bs.length) return null;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const logical = chart.timeScale().coordinateToLogical(x);
    if (logical === null || !Number.isFinite(Number(logical))) return null;
    const anchor = anchorForLogical(
      Number(logical),
      bs.length,
      barTimeSec(bs[0].ts),
      barTimeSec(bs[bs.length - 1].ts),
      intervalSecRef.current,
      (i) => bs[i].ts,
      isoForTimestampSec
    );
    if (!anchor) return null;
    const rawPrice = series.coordinateToPrice(y);
    if (rawPrice === null || !Number.isFinite(Number(rawPrice))) return null;
    return {
      point: { ts: anchor.ts, price: roundToDecimals(Number(rawPrice), decimalsRef.current) },
      x,
      y,
    };
  }, []);

  const handlesForDrawingPx = useCallback((d: Drawing) => {
    const out: { x: number; y: number; kind: "point" | "offset"; index?: number }[] = [];
    for (const spec of drawingHandleSpecs(d)) {
      const p = d.points[spec.pointIndex];
      if (!p) continue;
      const target = spec.kind === "offset" ? { ts: p.ts, price: p.price + (d.offset ?? 0) } : p;
      const px = pixelForPoint(target);
      if (px) {
        if (spec.kind === "point") out.push({ x: px.x, y: px.y, kind: "point", index: spec.index });
        else out.push({ x: px.x, y: px.y, kind: "offset" });
      }
    }
    return out;
  }, [pixelForPoint]);

  const hitTestDrawing = useCallback((d: Drawing, x: number, y: number): boolean => {
    const series = candleRef.current;
    if (!series) return false;
    const tol = 6;
    if (d.kind === "hline") {
      const py = series.priceToCoordinate(d.points[0].price);
      return py !== null && Math.abs(Number(py) - y) <= tol;
    }
    if (d.kind === "vline") {
      const p = pixelForPoint(d.points[0]);
      return p !== null && Math.abs(p.x - x) <= tol;
    }
    if (d.kind === "text") {
      const p = pixelForPoint(d.points[0]);
      if (!p) return false;
      const label = d.text ?? "";
      const ctx = drawingCanvasRef.current?.getContext("2d");
      let measured = label.length * 7;
      if (ctx) {
        ctx.save();
        ctx.font = TEXT_FONT;
        measured = ctx.measureText(label).width;
        ctx.restore();
      }
      return hitTestTextBox(x, y, p.x, p.y, measured, 2);
    }
    const pts = d.points.map(pixelForPoint);
    if (pts.length < 2 || pts.some((p) => p === null)) return false;
    const p0 = pts[0] as { x: number; y: number };
    const p1 = pts[1] as { x: number; y: number };
    if (d.kind === "ray") {
      return distToRay(x, y, p0.x, p0.y, p1.x, p1.y) <= tol;
    }
    if (d.kind === "trendline") {
      return distToSegment(x, y, p0.x, p0.y, p1.x, p1.y) <= tol;
    }
    if (d.kind === "channel") {
      const off = d.offset ?? 0;
      const y0 = series.priceToCoordinate(d.points[0].price + off);
      const y1 = series.priceToCoordinate(d.points[1].price + off);
      if (y0 === null || y1 === null) return distToSegment(x, y, p0.x, p0.y, p1.x, p1.y) <= tol;
      const q0 = { x: p0.x, y: Number(y0) };
      const q1 = { x: p1.x, y: Number(y1) };
      return (
        distToSegment(x, y, p0.x, p0.y, p1.x, p1.y) <= tol ||
        distToSegment(x, y, q0.x, q0.y, q1.x, q1.y) <= tol ||
        distToSegment(x, y, p0.x, p0.y, q0.x, q0.y) <= tol ||
        distToSegment(x, y, p1.x, p1.y, q1.x, q1.y) <= tol
      );
    }
    if (d.kind === "rect") {
      const left = Math.min(p0.x, p1.x);
      const right = Math.max(p0.x, p1.x);
      const top = Math.min(p0.y, p1.y);
      const bottom = Math.max(p0.y, p1.y);
      const nearEdge = (px: number, py: number) => px >= left - tol && px <= right + tol && py >= top - tol && py <= bottom + tol;
      if (!nearEdge(x, y)) return false;
      return (
        Math.abs(x - left) <= tol ||
        Math.abs(x - right) <= tol ||
        Math.abs(y - top) <= tol ||
        Math.abs(y - bottom) <= tol ||
        (x >= left && x <= right && y >= top && y <= bottom)
      );
    }
    if (d.kind === "fib") {
      if (distToSegment(x, y, p0.x, p0.y, p1.x, p1.y) <= tol) return true;
      const xLeft = Math.min(p0.x, p1.x) - tol;
      const xRight = Math.max(p0.x, p1.x) + tol;
      if (x < xLeft || x > xRight) return false;
      for (const level of FIB_LEVELS) {
        const py = series.priceToCoordinate(fibLevelPrice(d.points[0].price, d.points[1].price, level));
        if (py !== null && Math.abs(Number(py) - y) <= tol) return true;
      }
      return false;
    }
    return false;
  }, [pixelForPoint]);

  const findDrawingAt = useCallback((x: number, y: number): Drawing | null => {
    const list = drawingsRef.current;
    for (let i = list.length - 1; i >= 0; i--) {
      if (hitTestDrawing(list[i], x, y)) return list[i];
    }
    return null;
  }, [hitTestDrawing]);

  const paintDrawings = useCallback(() => {
    const canvas = drawingCanvasRef.current;
    const el = containerRef.current;
    const chart = chartRef.current;
    const series = candleRef.current;
    if (!canvas || !el || !chart || !series) return;
    const dpr = window.devicePixelRatio || 1;
    const width = el.clientWidth;
    const height = el.clientHeight;
    if (width <= 0 || height <= 0) return;
    const bw = Math.round(width * dpr);
    const bh = Math.round(height * dpr);
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!layersRef.current.drawings) return;
    const metrics = getStageMetrics();
    if (!metrics) return;
    const plotRight = metrics.plotRight;
    const plotBottom = metrics.plotBottom;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotRight, plotBottom);
    ctx.clip();

    const toPx = pixelForPoint;
    const dec = decimalsRef.current;
    const yOfPrice = (price: number): number | null => {
      const y = series.priceToCoordinate(price);
      return y === null ? null : Number(y);
    };

    const drawTag = (text: string, px: number, py: number, bg: string, align: "left" | "right" | "center" = "left") => {
      ctx.font = '600 10.5px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
      const tw = ctx.measureText(text).width;
      const w = tw + 12;
      const h = 18;
      let left = px;
      if (align === "right") left = px - w;
      else if (align === "center") left = px - w / 2;
      left = Math.max(2, Math.min(plotRight - w - 2, left));
      const top = Math.max(2, Math.min(plotBottom - h - 2, py));
      ctx.fillStyle = bg;
      roundRectPath(ctx, left, top, w, h, 4);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, left + 6, top + h / 2 + 0.5);
    };

    const strokeSeg = (x1: number, y1: number, x2: number, y2: number, color: string, lw: number, halo: boolean) => {
      if (halo) {
        ctx.save();
        ctx.globalAlpha = 0.2;
        ctx.strokeStyle = color;
        ctx.lineWidth = lw + 6;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.restore();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    };

    const extendRay = (x0: number, y0: number, x1: number, y1: number) => {
      const dx = x1 - x0;
      const dy = y1 - y0;
      if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return { x: x1, y: y1 };
      let t = Infinity;
      if (dx > 1e-6) t = Math.min(t, (plotRight - x0) / dx);
      else if (dx < -1e-6) t = Math.min(t, -x0 / dx);
      if (dy > 1e-6) t = Math.min(t, (plotBottom - y0) / dy);
      else if (dy < -1e-6) t = Math.min(t, -y0 / dy);
      if (!Number.isFinite(t) || t < 1) t = 1;
      return { x: x0 + dx * t, y: y0 + dy * t };
    };

    const drawOne = (d: Drawing, selected: boolean, preview: boolean) => {
      const color = d.color;
      const lw = d.lineWidth;
      const alpha = preview ? 0.72 : 1;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineJoin = "round";

      if (d.kind === "hline") {
        const y = yOfPrice(d.points[0].price);
        if (y === null) {
          ctx.restore();
          return;
        }
        strokeSeg(0, y, plotRight, y, color, lw, selected);
        if (selected) {
          const hx = Math.max(18, Math.min(plotRight - 18, plotRight * 0.5));
          ctx.fillStyle = "#fffdf8";
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(hx, y, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        if (!preview) drawTag(fmtPlainPriceDigits(d.points[0].price, dec), plotRight - 6, y - 22, color, "right");
        ctx.restore();
        return;
      }

      if (d.kind === "vline") {
        const p = toPx(d.points[0]);
        if (!p) {
          ctx.restore();
          return;
        }
        strokeSeg(p.x, 0, p.x, plotBottom, color, lw, selected);
        if (selected) {
          ctx.fillStyle = "#fffdf8";
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(p.x, plotBottom * 0.5, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        if (!preview) drawTag(fmtShort(d.points[0].ts), p.x + 5, plotBottom - 24, color, "left");
        ctx.restore();
        return;
      }

      if (d.kind === "text") {
        const p = toPx(d.points[0]);
        if (!p) {
          ctx.restore();
          return;
        }
        const label = d.text ?? "";
        ctx.font = TEXT_FONT;
        const tw = ctx.measureText(label).width;
        const boxW = tw + 12;
        const boxH = 22;
        ctx.fillStyle = preview ? "rgba(255,253,248,0.72)" : "rgba(255,253,248,0.94)";
        roundRectPath(ctx, p.x, p.y, boxW, boxH, 5);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = selected ? 2 : 1.2;
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(label, p.x + 6, p.y + boxH / 2 + 0.5);
        ctx.restore();
        return;
      }

      const mapped = d.points.map(toPx);
      if (mapped.length < 2 || mapped.some((p) => p === null)) {
        ctx.restore();
        return;
      }
      const p0 = mapped[0] as { x: number; y: number };
      const p1 = mapped[1] as { x: number; y: number };

      if (d.kind === "trendline") {
        strokeSeg(p0.x, p0.y, p1.x, p1.y, color, lw, selected);
      } else if (d.kind === "ray") {
        const end = extendRay(p0.x, p0.y, p1.x, p1.y);
        strokeSeg(p0.x, p0.y, end.x, end.y, color, lw, selected);
      } else if (d.kind === "channel") {
        const off = d.offset ?? 0;
        const y0 = yOfPrice(d.points[0].price + off);
        const y1 = yOfPrice(d.points[1].price + off);
        if (y0 === null || y1 === null) {
          ctx.restore();
          return;
        }
        const q0 = { x: p0.x, y: Number(y0) };
        const q1 = { x: p1.x, y: Number(y1) };
        ctx.fillStyle = color;
        ctx.globalAlpha = alpha * 0.08;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(q1.x, q1.y);
        ctx.lineTo(q0.x, q0.y);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = alpha;
        strokeSeg(p0.x, p0.y, p1.x, p1.y, color, lw, selected);
        strokeSeg(q0.x, q0.y, q1.x, q1.y, color, lw, selected);
      } else if (d.kind === "rect") {
        const left = Math.min(p0.x, p1.x);
        const right = Math.max(p0.x, p1.x);
        const top = Math.min(p0.y, p1.y);
        const bottom = Math.max(p0.y, p1.y);
        ctx.fillStyle = color;
        ctx.globalAlpha = alpha * 0.1;
        ctx.fillRect(left, top, right - left, bottom - top);
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        if (preview) ctx.setLineDash([5, 4]);
        ctx.strokeRect(left, top, right - left, bottom - top);
        ctx.setLineDash([]);
      } else if (d.kind === "fib") {
        const xLeft = Math.min(p0.x, p1.x);
        const xRight = Math.max(p0.x, p1.x);
        ctx.strokeStyle = color;
        ctx.globalAlpha = alpha * 0.35;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
        ctx.setLineDash([]);
        for (const level of FIB_LEVELS) {
          const price = fibLevelPrice(d.points[0].price, d.points[1].price, level);
          const y = yOfPrice(price);
          if (y === null) continue;
          const strong = level === 0 || level === 1;
          const mid = level === 0.382 || level === 0.5 || level === 0.618;
          ctx.globalAlpha = alpha * (strong ? 0.95 : mid ? 0.8 : 0.55);
          ctx.strokeStyle = color;
          ctx.lineWidth = strong || mid ? Math.max(1, lw - 0.6) : 1;
          ctx.beginPath();
          ctx.moveTo(xLeft, y);
          ctx.lineTo(xRight, y);
          ctx.stroke();
          ctx.globalAlpha = alpha;
          if (!preview) {
            const lvlText = strong ? String(level) : level.toFixed(3).replace(/0+$/, "");
            const label = `${lvlText} (${fmtPlainPriceDigits(price, dec)})`;
            ctx.font = '600 10px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
            const tw = ctx.measureText(label).width;
            const tx = xRight + 6 + tw <= plotRight ? xRight + 6 : Math.max(2, xRight - tw - 6);
            ctx.fillStyle = color;
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillText(label, tx, y - 1);
          }
        }
      }
      ctx.restore();
    };

    const activeDrag = dragDrawingRef.current;
    const list = activeDrag
      ? drawingsRef.current.map((d) => (d.id === activeDrag.current.id ? activeDrag.current : d))
      : drawingsRef.current;
    for (const d of list) {
      drawOne(d, d.id === selectedDrawingIdRef.current, false);
    }
    const selectedDrawing = list.find((d) => d.id === selectedDrawingIdRef.current);
    if (selectedDrawing) {
      for (const h of handlesForDrawingPx(selectedDrawing)) {
        ctx.save();
        ctx.fillStyle = "#fffdf8";
        ctx.strokeStyle = selectedDrawing.color;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(h.x, h.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    const draft = draftRef.current;
    if (draft) {
      const color = drawingColorRef.current;
      const lw = drawingLineWidthRef.current;
      for (const p of draft.points) {
        const px = toPx(p);
        if (!px) continue;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(px.x, px.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      const hover = draft.hover;
      if (draft.kind === "channel") {
        if (hover && draft.points.length === 1) {
          drawOne({ id: "__draft", kind: "trendline", points: [draft.points[0], hover], color, lineWidth: lw }, false, true);
        } else if (hover && draft.points.length === 2) {
          const [p0, p1] = draft.points;
          const i0 = logicalForPointTs(p0.ts) ?? 0;
          const i1 = logicalForPointTs(p1.ts) ?? 0;
          const iH = logicalForPointTs(hover.ts) ?? i1;
          const offset = computeChannelOffset(p0.price, p1.price, i0, i1, hover.price, iH);
          drawOne({ id: "__draft", kind: "channel", points: [p0, p1], offset, color, lineWidth: lw }, false, true);
        }
      } else if (hover && draft.points.length === 1) {
        drawOne({ id: "__draft", kind: draft.kind, points: [draft.points[0], hover], color, lineWidth: lw }, false, true);
      }
    }

    ctx.restore();
  }, [getStageMetrics, handlesForDrawingPx, pixelForPoint, logicalForPointTs]);

  const schedulePaint = useCallback(() => {
    if (paintRafRef.current !== null) return;
    paintRafRef.current = window.requestAnimationFrame((now) => {
      paintRafRef.current = null;
      if (lastPaintFrameTsRef.current === now) return;
      lastPaintFrameTsRef.current = now;
      paintDrawings();
    });
  }, [paintDrawings]);

  const finishDrawing = useCallback((d: Drawing) => {
    onDrawingsChangeRef.current([...drawingsRef.current, d]);
    selectedDrawingIdRef.current = d.id;
    setSelectedDrawingId(d.id);
    draftRef.current = null;
    onToolFinishRef.current();
    schedulePaint();
  }, [schedulePaint]);

  const applyDragToDrawing = useCallback((
    orig: Drawing,
    mode: "move" | "handle",
    handle: { kind: "point" | "offset"; index?: number } | null,
    deltaLogical: number,
    priceDeltaRaw: number
  ): Drawing => {
    const dec = decimalsRef.current;
    const bs = barsRef.current;
    const next: Drawing = { ...orig, points: orig.points.map((p) => ({ ...p })) };
    const priceDelta = roundToDecimals(priceDeltaRaw, dec);
    const shiftPoint = (p: DrawingPoint, targetPrice: number): DrawingPoint => {
      if (!bs.length) return { ts: p.ts, price: roundToDecimals(targetPrice, dec) };
      const moved = shiftDrawingPoint(
        { ts: p.ts, price: targetPrice },
        idxByTsRef.current,
        bs.length,
        barTimeSec(bs[0].ts),
        barTimeSec(bs[bs.length - 1].ts),
        intervalSecRef.current,
        deltaLogical,
        barTimeSec,
        (i) => bs[i].ts
      );
      return { ts: moved.ts, price: roundToDecimals(targetPrice, dec) };
    };
    if (mode === "handle" && handle?.kind === "offset") {
      next.offset = roundToDecimals((orig.offset ?? 0) + priceDelta, dec);
      return next;
    }
    if (mode === "handle" && handle?.index !== undefined && orig.points[handle.index]) {
      const idx = handle.index;
      next.points[idx] = shiftPoint(orig.points[idx], orig.points[idx].price + priceDelta);
      return next;
    }
    next.points = orig.points.map((p) => shiftPoint(p, p.price + priceDelta));
    return next;
  }, []);

  const cancelTextDraft = useCallback(() => {
    const td = textDraftRef.current;
    if (!td) return;
    textDraftRef.current = null;
    setTextDraft(null);
    if (!td.id) {
      selectedDrawingIdRef.current = null;
      setSelectedDrawingId(null);
      onToolFinishRef.current();
    }
    draftRef.current = null;
    schedulePaint();
  }, [schedulePaint]);

  const commitTextDraft = useCallback(() => {
    const td = textDraftRef.current;
    if (!td) return;
    textDraftRef.current = null;
    const value = td.value.trim();
    setTextDraft(null);
    if (td.id) {
      const existing = drawingsRef.current.find((d) => d.id === td.id);
      if (existing && value) {
        onDrawingsChangeRef.current(
          drawingsRef.current.map((d) => (d.id === td.id ? { ...d, text: value } : d))
        );
        selectedDrawingIdRef.current = td.id;
        setSelectedDrawingId(td.id);
      } else {
        selectedDrawingIdRef.current = null;
        setSelectedDrawingId(null);
      }
      draftRef.current = null;
      schedulePaint();
      return;
    }
    if (!value) {
      selectedDrawingIdRef.current = null;
      setSelectedDrawingId(null);
      draftRef.current = null;
      onToolFinishRef.current();
      schedulePaint();
      return;
    }
    finishDrawing({
      id: createDrawingId(),
      kind: "text",
      points: [td.point],
      color: drawingColorRef.current,
      lineWidth: drawingLineWidthRef.current,
      text: value,
      createdAt: Date.now(),
    });
  }, [finishDrawing, schedulePaint]);

  const openTextEditorForDrawing = useCallback((d: Drawing) => {
    if (d.kind !== "text" || !d.points[0]) return;
    const metrics = getStageMetrics();
    const p = pixelForPoint(d.points[0]);
    const plotRight = metrics?.plotRight ?? 800;
    const plotBottom = metrics?.plotBottom ?? 480;
    const ax = p ? p.x : plotRight / 2;
    const ay = p ? p.y : plotBottom / 2;
    draftRef.current = null;
    setTextDraft({
      id: d.id,
      point: { ...d.points[0] },
      x: Math.max(2, Math.min(ax, Math.max(2, plotRight - 230))),
      y: Math.max(2, Math.min(ay, Math.max(2, plotBottom - 40))),
      value: d.text ?? "",
    });
    schedulePaint();
  }, [getStageMetrics, pixelForPoint, schedulePaint]);

  const handleOverlayPointerDown = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    if (e.pointerType === "touch") {
      activeTouchesRef.current.add(e.pointerId);
      if (activeTouchesRef.current.size > 1 || !e.isPrimary) return;
    }
    if (textDraftRef.current) return;
    const tool = activeToolRef.current;
    if (tool === "cursor" || !layersRef.current.drawings) return;
    const metrics = getStageMetrics();
    const el = containerRef.current;
    if (!metrics || !el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x > metrics.plotRight + 1 || y > metrics.plotBottom + 1) return;
    const at = drawingPointAt(e.clientX, e.clientY);
    if (!at) return;
    e.preventDefault();
    e.stopPropagation();
    const kind = tool as DrawingKind;
    const color = drawingColorRef.current;
    const lineWidth = drawingLineWidthRef.current;
    if (kind === "text") {
      draftRef.current = null;
      setSelectedDrawingId(null);
      setTextDraft({
        point: at.point,
        x: Math.max(2, Math.min(at.x, metrics.plotRight - 170)),
        y: Math.max(2, Math.min(at.y, metrics.plotBottom - 34)),
        value: "",
      });
      schedulePaint();
      return;
    }
    if (kind === "hline" || kind === "vline") {
      finishDrawing({ id: createDrawingId(), kind, points: [at.point], color, lineWidth, createdAt: Date.now() });
      return;
    }
    const current = draftRef.current;
    const pts = current && current.kind === kind ? current.points : [];
    const need = requiredClicks(kind);
    if (pts.length + 1 < need) {
      draftRef.current = { kind, points: [...pts, at.point], hover: at.point };
      setSelectedDrawingId(null);
      schedulePaint();
      return;
    }
    if (kind === "channel") {
      const [p0, p1] = pts;
      const i0 = logicalForPointTs(p0.ts) ?? 0;
      const i1 = logicalForPointTs(p1.ts) ?? 0;
      const iC = logicalForPointTs(at.point.ts) ?? i1;
      const offset = roundToDecimals(computeChannelOffset(p0.price, p1.price, i0, i1, at.point.price, iC), decimalsRef.current);
      finishDrawing({ id: createDrawingId(), kind, points: [p0, p1], offset, color, lineWidth, createdAt: Date.now() });
      return;
    }
    finishDrawing({ id: createDrawingId(), kind, points: [pts[0], at.point], color, lineWidth, createdAt: Date.now() });
  }, [drawingPointAt, finishDrawing, getStageMetrics, logicalForPointTs, schedulePaint]);

  useEffect(() => {
    const removeTouch = (ev: PointerEvent) => {
      activeTouchesRef.current.delete(ev.pointerId);
    };
    const clearTouches = () => activeTouchesRef.current.clear();
    window.addEventListener("pointerup", removeTouch);
    window.addEventListener("pointercancel", removeTouch);
    window.addEventListener("blur", clearTouches);
    return () => {
      window.removeEventListener("pointerup", removeTouch);
      window.removeEventListener("pointercancel", removeTouch);
      window.removeEventListener("blur", clearTouches);
    };
  }, []);

  const handleOverlayPointerMove = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    const draft = draftRef.current;
    if (!draft) return;
    const at = drawingPointAt(e.clientX, e.clientY);
    if (!at) return;
    draftRef.current = { ...draft, hover: at.point };
    schedulePaint();
  }, [drawingPointAt, schedulePaint]);


  const updateOverlayNow = useCallback(() => {
    const chart = chartRef.current;
    const series = candleRef.current;
    const el = containerRef.current;
    if (!chart || !series || !el) return;
    const width = el.clientWidth;
    const height = el.clientHeight;
    const ts = chart.timeScale();
    const range = ts.getVisibleLogicalRange();
    const nextDense = Boolean(range && range.to - range.from > 240);
    setDenseView((prev) => (prev === nextDense ? prev : nextDense));
    const bs = barsRef.current;
    const lv = layersRef.current;
    const visibleFrom = Math.max(0, Math.floor(range?.from ?? bs.length - 120) - 1);
    const visibleTo = Math.min(bs.length, Math.ceil(range?.to ?? bs.length) + 1);
    const seps: OverlayState["separators"] = [];
    const seen = new Set<string>();
    if (lv.sessions) {
      for (let i = visibleFrom; i < visibleTo; i++) {
        const b = bs[i];
        if (seen.has(b.session_date)) continue;
        seen.add(b.session_date);
        const plotTime = timeMapRef.current.toPlot(barTimeSec(b.ts));
        if (plotTime === null) continue;
        const rawX = ts.timeToCoordinate(plotTime);
        if (rawX !== null) {
          const x = Number(rawX);
          if (x >= -10 && x <= width + 10) {
            seps.push({ x, label: sessionLabel(b.session_date), key: b.session_date });
          }
        }
      }
    }

    const metrics = getStageMetrics();
    const plotRight = metrics?.plotRight ?? width;
    const plotBottom = metrics?.plotBottom ?? height;
    const bands: SessionBandView[] = [];
    if (lv.sessionBands) {
      const tsApi = chart.timeScale();
      // Only a small context around the viewport is needed for visible overlays.
      const bandFrom = Math.max(0, visibleFrom - 400);
      const visibleBars = bs.slice(bandFrom, visibleTo);
      for (const localSeg of buildSessionBands(visibleBars, { intervalMinutes: barIntervalMinutes, barEnd: stampIsBarEnd })) {
        const seg = { ...localSeg, startIdx: localSeg.startIdx + bandFrom, endIdx: localSeg.endIdx + bandFrom };
        // lightweight-charts only accepts integer logical indexes, so compute
        // the half-bar padding from a neighbouring bar instead of using x ± 0.5.
        const rawL = tsApi.logicalToCoordinate(seg.startIdx as unknown as Logical);
        const rawR = tsApi.logicalToCoordinate(seg.endIdx as unknown as Logical);
        if (rawL === null || rawR === null) continue;
        let spacing = 6;
        const nIdx = seg.endIdx + 1 < bs.length ? seg.endIdx + 1 : seg.endIdx - 1;
        const rawN = nIdx >= 0 && nIdx !== seg.endIdx ? tsApi.logicalToCoordinate(nIdx as unknown as Logical) : null;
        if (rawN !== null) {
          const s = Math.abs(Number(rawN) - Number(rawR));
          if (Number.isFinite(s) && s > 0) spacing = s;
        }
        const left = Math.max(0, Math.min(plotRight, Number(rawL) - spacing / 2));
        const right = Math.max(0, Math.min(plotRight, Number(rawR) + spacing / 2));
        if (right - left < 1.5) continue;
        bands.push({
          key: seg.key,
          tone: seg.tone,
          label: seg.label,
          timeRange: seg.timeRange,
          left,
          width: right - left,
        });
      }
    }

    // Picked K-line: outline the clicked candle column and pin a readable tag to it
    // so the user can tell exactly which bar will start the replay.
    let picked: OverlayState["picked"] = null;
    const pickedTs = pickedTsRef.current;
    if (pickedTs) {
      const idx = idxByTsRef.current.get(pickedTs);
      if (idx !== undefined) {
        const tsApi = chart.timeScale();
        const rawX = tsApi.logicalToCoordinate(idx as unknown as Logical);
        if (rawX !== null && Number.isFinite(Number(rawX))) {
          const center = Number(rawX);
          let spacing = 8;
          const nIdx = idx + 1 < bs.length ? idx + 1 : idx - 1;
          if (nIdx >= 0 && nIdx < bs.length) {
            const rawN = tsApi.logicalToCoordinate(nIdx as unknown as Logical);
            if (rawN !== null) {
              const s = Math.abs(Number(rawN) - center);
              if (Number.isFinite(s) && s > 0) spacing = s;
            }
          }
          if (center >= -spacing && center <= plotRight + spacing) {
            // Keep a usable column even when zoomed far out, but never wider than 28px.
            const half = Math.max(3, Math.min(spacing / 2, 14));
            const left = Math.max(0, center - half);
            const right = Math.min(plotRight, center + half);
            if (right - left >= 2) {
              const tagW = 120;
              const tagLeft = Math.max(4, Math.min(Math.max(4, plotRight - tagW - 4), center - tagW / 2));
              picked = { left, width: right - left, tagLeft, time: fmtShort(pickedTs) };
            }
          }
        }
      }
    }

    // Paper trading overlays: position bands, entry / stop / target / order tags.
    let tradeRisk: Band | null = null;
    let tradeReward: Band | null = null;
    const tradeLines: OverlayLine[] = [];
    const tr = tradingRef.current;
    const dragNow = dragRef.current;
    if (tr && tr.last_price !== null && lv.tradeLines) {
      const yOf = (price: number): number | null => {
        const raw = series.priceToCoordinate(price);
        return raw === null ? null : Number(raw);
      };
      const right = Math.max(0, width - 70);
      const pos = tr.position;
      if (pos) {
        const stopPrice = dragNow?.kind === "stop" ? dragNow.price : pos.stop;
        const targetPrice = dragNow?.kind === "target" ? dragNow.price : pos.target;
        const entryY = yOf(pos.avg_price);

        let bandLeft = 0;
        const entryPlot = timeMapRef.current.toPlot(barTimeSec(pos.opened_bar_ts));
        const rawEntryX = entryPlot === null ? null : ts.timeToCoordinate(entryPlot);
        if (rawEntryX !== null) {
          bandLeft = Math.max(0, Math.min(width - 6, Number(rawEntryX)));
        }

        if (entryY !== null) {
          const stopY = stopPrice !== null ? yOf(stopPrice) : null;
          const targetY = targetPrice !== null ? yOf(targetPrice) : null;
          if (stopY !== null) {
            tradeRisk = {
              left: bandLeft,
              width: Math.max(0, right - bandLeft),
              top: Math.min(entryY, stopY),
              height: Math.max(0, Math.abs(entryY - stopY)),
            };
          }
          if (targetY !== null) {
            tradeReward = {
              left: bandLeft,
              width: Math.max(0, right - bandLeft),
              top: Math.min(entryY, targetY),
              height: Math.max(0, Math.abs(entryY - targetY)),
            };
          }
          tradeLines.push({
            key: "pos-entry",
            kind: "entry",
            y: entryY,
            top: 0,
            price: pos.avg_price,
            label: `${pos.side === "buy" ? "多" : "空"} ${fmtQty(pos.qty)} @ ${fmtPlainPriceDigits(pos.avg_price, decimals)}`,
            sub: `${tradeMoneySigned(pos.unrealized_pnl, tr?.account.currency)} ${signedPct(pos.unrealized_pct)}`,
            tone: pos.side === "buy" ? "long" : "short",
            draggable: false,
          });
        }
        const mult = tr.multiplier ?? 1;
        if (stopPrice !== null) {
          const y = yOf(stopPrice);
          if (y !== null) {
            // Use engine risk_amount (with contract multiplier) so the tag matches actual SL loss;
            // while dragging preview live with the same multiplier.
            const riskValue = dragNow?.kind === "stop"
              ? Math.abs(pos.avg_price - stopPrice) * pos.qty * mult
              : (pos.risk_amount ?? Math.abs(pos.avg_price - stopPrice) * pos.qty * mult);
            tradeLines.push({
              key: "pos-stop",
              kind: "stop",
              y,
              top: 0,
              price: stopPrice,
              label: `止损 ${fmtPlainPriceDigits(stopPrice, decimals)}`,
              sub: `风险 ${tradeMoney(riskValue, tr?.account.currency)}`,
              tone: "sl",
              draggable: true,
            });
          }
        }
        if (targetPrice !== null) {
          const y = yOf(targetPrice);
          if (y !== null) {
            const rewardValue = dragNow?.kind === "target"
              ? Math.abs(targetPrice - pos.avg_price) * pos.qty * mult
              : (pos.reward_amount ?? Math.abs(targetPrice - pos.avg_price) * pos.qty * mult);
            tradeLines.push({
              key: "pos-target",
              kind: "target",
              y,
              top: 0,
              price: targetPrice,
              label: `止盈 ${fmtPlainPriceDigits(targetPrice, decimals)}`,
              sub: `目标 ${tradeMoney(rewardValue, tr?.account.currency)}`,
              tone: "tp",
              draggable: true,
            });
          }
        }
      }
      for (const o of tr.orders) {
        const preview = dragNow?.kind === "order" && dragNow.orderId === o.id;
        const price = preview ? dragNow.price : o.price;
        const y = yOf(price);
        if (y === null) continue;
        tradeLines.push({
          key: `order-${o.id}`,
          kind: "order",
          y,
          top: 0,
          price,
          label: `${o.side === "buy" ? "买" : "卖"}${o.kind === "limit" ? "限价" : "止损"} ${fmtQty(o.qty)}`,
          sub: fmtPlainPriceDigits(price, decimals),
          tone: "order",
          draggable: true,
          orderId: o.id,
        });
      }
    }

    // Stack tags from top to bottom so nearby lines do not overlap.
    tradeLines.sort((a, b) => a.y - b.y);
    let lastTop = -Infinity;
    for (const line of tradeLines) {
      let t = Math.max(2, Math.min(height - 26, line.y - 12));
      if (t < lastTop + 26) t = lastTop + 26;
      t = Math.min(t, Math.max(2, height - 26));
      line.top = t;
      lastTop = t;
    }

    const next: OverlayState = { separators: seps, sessionBands: bands, picked, plotBottom, tradeRisk, tradeReward, tradeLines, width, height };
    setOverlay((prev) => (overlayEquals(prev, next) ? prev : next));
  }, [getStageMetrics, decimals, barIntervalMinutes, stampIsBarEnd]);

  const scheduleOverlay = useCallback(() => {
    if (overlayRafRef.current !== null) return;
    overlayRafRef.current = window.requestAnimationFrame((now) => {
      overlayRafRef.current = null;
      updateOverlayNow();
      if (lastPaintFrameTsRef.current !== now) {
        lastPaintFrameTsRef.current = now;
        paintDrawings();
      }
    });
  }, [updateOverlayNow, paintDrawings]);

  // Drag stop / target / pending-order lines directly on the chart.
  useEffect(() => {
    if (!dragActive) return;
    const onMove = (ev: PointerEvent) => {
      const chart = chartRef.current;
      const series = candleRef.current;
      const el = containerRef.current;
      if (!chart || !series || !el) return;
      const cur = dragRef.current;
      if (!cur) return;
      const rect = el.getBoundingClientRect();
      const y = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
      const raw = series.coordinateToPrice(y);
      if (raw === null) return;
      const tick = 1 / 10 ** decimalsRef.current;
      const price = Math.max(tick, roundToDecimals(Number(raw), decimalsRef.current));
      const next: LineDrag = {
        ...cur,
        price,
        y,
        moved: cur.moved || Math.abs(price - cur.startPrice) >= tick * 0.5,
      };
      dragRef.current = next;
      setDrag(next);
      scheduleOverlay();
    };
    const onUp = () => {
      const cur = dragRef.current;
      const minDelta = (0.5 / 10 ** decimalsRef.current);
      dragRef.current = null;
      setDrag(null);
      if (cur && cur.moved && Math.abs(cur.price - cur.startPrice) >= minDelta) {
        if (cur.kind === "stop") onUpdateBracketRef.current({ stop: cur.price });
        else if (cur.kind === "target") onUpdateBracketRef.current({ target: cur.price });
        else if (cur.kind === "order" && cur.orderId) onModifyOrderRef.current(cur.orderId, cur.price);
      }
      scheduleOverlay();
    };
    const onCancel = () => {
      dragRef.current = null;
      setDrag(null);
      scheduleOverlay();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [dragActive, scheduleOverlay]);

  const startLineDrag = useCallback((e: ReactPointerEvent<HTMLDivElement>, line: OverlayLine) => {
    if (!line.draggable) return;
    if (line.kind !== "stop" && line.kind !== "target" && line.kind !== "order") return;
    e.preventDefault();
    e.stopPropagation();
    const next: LineDrag = {
      key: line.key,
      kind: line.kind,
      orderId: line.orderId,
      price: line.price,
      y: line.y,
      startPrice: line.price,
      moved: false,
    };
    dragRef.current = next;
    setDrag(next);
  }, []);

  // Drawing layer: repaint on dataset / state changes, cancel drafts on tool change,
  // handle cursor-mode selection dragging via capture listeners, and keys.
  useEffect(() => {
    schedulePaint();
  }, [drawings, activeTool, layers.drawings, selectedDrawingId, textDraft, bars, timeMap, compactSession, decimals, schedulePaint]);

  useEffect(() => {
    draftRef.current = null;
    dragDrawingRef.current = null;
    if (textDraftRef.current) {
      textDraftRef.current = null;
      setTextDraft(null);
    }
    if (containerRef.current) containerRef.current.style.cursor = "";
    schedulePaint();
  }, [activeTool, schedulePaint]);

  useEffect(() => {
    if (!layers.drawings) {
      draftRef.current = null;
      dragDrawingRef.current = null;
      if (selectedDrawingIdRef.current) {
        selectedDrawingIdRef.current = null;
        setSelectedDrawingId(null);
      }
      if (textDraftRef.current) {
        textDraftRef.current = null;
        setTextDraft(null);
      }
    }
    schedulePaint();
  }, [layers.drawings, schedulePaint]);

  useEffect(() => {
    if (selectedDrawingId && !drawings.some((d) => d.id === selectedDrawingId)) {
      selectedDrawingIdRef.current = null;
      setSelectedDrawingId(null);
    }
  }, [drawings, selectedDrawingId]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const hitAt = (clientX: number, clientY: number): { drawing: Drawing; handle: { kind: "point" | "offset"; index?: number } | null } | null => {
      const chart = chartRef.current;
      const series = candleRef.current;
      if (!chart || !series || !layersRef.current.drawings) return null;
      const rect = el.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const metrics = getStageMetrics();
      if (metrics && (x < 0 || y < 0 || x > metrics.plotRight + 1 || y > metrics.plotBottom + 1)) return null;
      const selId = selectedDrawingIdRef.current;
      if (selId) {
        const sel = drawingsRef.current.find((d) => d.id === selId);
        if (sel) {
          for (const h of handlesForDrawingPx(sel)) {
            if (Math.hypot(h.x - x, h.y - y) <= 8) {
              return { drawing: sel, handle: { kind: h.kind, index: h.index } };
            }
          }
        }
      }
      const found = findDrawingAt(x, y);
      if (found) return { drawing: found, handle: null };
      return null;
    };

    const onDown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      if (activeToolRef.current !== "cursor") return;
      if (!layersRef.current.drawings) return;
      if (textDraftRef.current) return;
      const hit = hitAt(ev.clientX, ev.clientY);
      if (!hit) {
        if (selectedDrawingIdRef.current) {
          selectedDrawingIdRef.current = null;
          setSelectedDrawingId(null);
          schedulePaint();
        }
        return;
      }
      const target = hit.drawing;
      if (ev.pointerType === "touch" && !hit.handle) {
        // On touch, dragging near a drawing line should pan the chart; handles
        // still drag drawings directly and tapping the line selects it.
        selectedDrawingIdRef.current = target.id;
        setSelectedDrawingId(target.id);
        schedulePaint();
        return;
      }
      const at = drawingPointAt(ev.clientX, ev.clientY);
      if (!at) return;
      const startLogical = logicalForPointTs(at.point.ts) ?? 0;
      ev.preventDefault();
      ev.stopPropagation();
      const orig: Drawing = { ...target, points: target.points.map((p) => ({ ...p })) };
      dragDrawingRef.current = {
        id: target.id,
        mode: hit.handle ? "handle" : "move",
        handle: hit.handle,
        startPoint: at.point,
        startLogical,
        orig,
        current: orig,
      };
      selectedDrawingIdRef.current = target.id;
      setSelectedDrawingId(target.id);
      schedulePaint();
    };
    el.addEventListener("pointerdown", onDown, true);

    const onMove = (ev: PointerEvent) => {
      const dragNow = dragDrawingRef.current;
      if (dragNow) {
        const at = drawingPointAt(ev.clientX, ev.clientY);
        if (!at) return;
        const curLogical = logicalForPointTs(at.point.ts) ?? dragNow.startLogical;
        const next = applyDragToDrawing(
          dragNow.orig,
          dragNow.mode,
          dragNow.handle,
          curLogical - dragNow.startLogical,
          at.point.price - dragNow.startPoint.price
        );
        dragDrawingRef.current = { ...dragNow, current: next };
        schedulePaint();
        return;
      }
      if (activeToolRef.current !== "cursor" || !layersRef.current.drawings || textDraftRef.current) {
        el.style.cursor = "";
        return;
      }
      el.style.cursor = hitAt(ev.clientX, ev.clientY) ? "pointer" : "";
    };
    const onUp = () => {
      const dragNow = dragDrawingRef.current;
      if (!dragNow) return;
      dragDrawingRef.current = null;
      if (JSON.stringify(dragNow.current) !== JSON.stringify(dragNow.orig)) {
        onDrawingsChangeRef.current(drawingsRef.current.map((d) => (d.id === dragNow.id ? dragNow.current : d)));
      }
      schedulePaint();
    };
    const onCancel = () => {
      if (dragDrawingRef.current) {
        dragDrawingRef.current = null;
        schedulePaint();
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      el.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [applyDragToDrawing, drawingPointAt, findDrawingAt, getStageMetrics, handlesForDrawingPx, logicalForPointTs, schedulePaint]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented) return;
      const target = ev.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) return;
        if (target.closest?.('[role="dialog"]')) return;
      }
      if (ev.key === "Escape") {
        if (textDraftRef.current) {
          ev.preventDefault();
          ev.stopPropagation();
          cancelTextDraft();
          return;
        }
        if (activeToolRef.current !== "cursor") {
          ev.preventDefault();
          ev.stopPropagation();
          draftRef.current = null;
          onToolFinishRef.current();
          schedulePaint();
          return;
        }
        if (selectedDrawingIdRef.current) {
          ev.preventDefault();
          ev.stopPropagation();
          selectedDrawingIdRef.current = null;
          setSelectedDrawingId(null);
          schedulePaint();
        }
        return;
      }
      if (ev.key === "Delete" || ev.key === "Backspace") {
        const selId = selectedDrawingIdRef.current;
        if (!selId || activeToolRef.current !== "cursor" || textDraftRef.current) return;
        const exists = drawingsRef.current.some((d) => d.id === selId);
        if (!exists) return;
        ev.preventDefault();
        ev.stopPropagation();
        selectedDrawingIdRef.current = null;
        setSelectedDrawingId(null);
        onDrawingsChangeRef.current(drawingsRef.current.filter((d) => d.id !== selId));
        schedulePaint();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cancelTextDraft, schedulePaint]);

  const isOverPriceAxis = useCallback((clientX: number, clientY: number): boolean => {
    const el = containerRef.current;
    const chart = chartRef.current;
    if (!el || !chart) return false;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let axisW = 0;
    let timeH = 0;
    try {
      axisW = chart.priceScale("right").width();
      timeH = chart.timeScale().height();
    } catch {
      return false;
    }
    if (axisW <= 0) return false;
    return x >= el.clientWidth - axisW - 1 && y <= el.clientHeight - timeH;
  }, []);

  const applyPriceAxisZoom = useCallback((ev: WheelEvent) => {
    const chart = chartRef.current;
    if (!chart) return;
    const scale = chart.priceScale("right");
    const opts = scale.options();
    const next = nextPriceMargins(opts.scaleMargins, ev.deltaY < 0 ? "in" : "out");
    scale.applyOptions({ autoScale: true, scaleMargins: next });
    scheduleOverlay();
  }, [scheduleOverlay]);

  const resetPriceMargins = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.priceScale("right").applyOptions({
      autoScale: true,
      scaleMargins: { ...DEFAULT_PRICE_MARGINS },
    });
    scheduleOverlay();
  }, [scheduleOverlay]);

  const applyTimeZoom = useCallback((deltaY: number, clientX: number) => {
    const chart = chartRef.current;
    const el = containerRef.current;
    if (!chart || !el || !deltaY) return;
    const tsApi = chart.timeScale();
    const range = tsApi.getVisibleLogicalRange();
    if (!range) return;
    const span = range.to - range.from;
    if (!(span > 0)) return;
    const factor = deltaY < 0 ? 0.9 : 1.1;
    const nextSpan = Math.max(5, Math.min(20000, span * factor));
    const rect = el.getBoundingClientRect();
    let plotW = el.clientWidth;
    try {
      plotW = Math.max(40, el.clientWidth - chart.priceScale("right").width());
    } catch {
      // keep container width fallback
    }
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / plotW));
    const anchorLogical = range.from + span * ratio;
    tsApi.setVisibleLogicalRange({
      from: anchorLogical - nextSpan * ratio,
      to: anchorLogical + nextSpan * (1 - ratio),
    });
  }, []);

  // Create chart once on mount.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createChart(el, {
      width: el.clientWidth || 800,
      height: el.clientHeight || 480,
      layout: {
        background: { type: ColorType.Solid, color: C.bg },
        textColor: C.text,
        fontFamily:
          'Inter, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: C.grid, style: LineStyle.Solid },
        horzLines: { color: C.grid, style: LineStyle.Solid },
      },
      rightPriceScale: {
        borderColor: C.border,
        scaleMargins: { ...DEFAULT_PRICE_MARGINS },
      },
      leftPriceScale: { visible: false },
      timeScale: {
        borderColor: C.border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4,
        barSpacing: 7,
        minBarSpacing: 2,
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) => {
          const ms = timeMapRef.current.toReal(Number(time)) * 1000;
          if (tickMarkType === TickMarkType.Year) return fmtYear(ms);
          if (tickMarkType === TickMarkType.Month) return fmtMonth(ms);
          if (tickMarkType === TickMarkType.DayOfMonth) return fmtMonthDay(ms);
          return fmtClock(ms);
        },
      },
      localization: {
        timeFormatter: (time: Time) => fmtDateTime(new Date(timeMapRef.current.toReal(Number(time)) * 1000)),
        priceFormatter: (price: number) => fmtPlainPriceDigits(price, decimalsRef.current),
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "#C4B9A5", width: 1, style: LineStyle.Dashed, labelBackgroundColor: C.ink },
        horzLine: { color: "#C4B9A5", width: 1, style: LineStyle.Dashed, labelBackgroundColor: C.ink },
      },
      // vertTouchDrag must stay on so the right price axis can be dragged
      // vertically with touch (lightweight-charts otherwise treats that gesture
      // as page scroll and ignores it).
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: { time: true, price: true },
        axisDoubleClickReset: { time: true, price: true },
      },
    });
    chartRef.current = chart;

    const candle = chart.addCandlestickSeries({
      upColor: C.bull,
      downColor: C.bear,
      borderUpColor: C.bull,
      borderDownColor: C.bear,
      wickUpColor: C.bull,
      wickDownColor: C.bear,
      priceFormat: { type: "price", precision: decimalsRef.current, minMove: 1 / 10 ** decimalsRef.current },
    });
    candleRef.current = candle;

    const ema = chart.addLineSeries({
      color: C.ema,
      lineWidth: 1 as LineWidth,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    emaRef.current = ema;

    const handleClick = (param: MouseEventParams) => {
      if (param.time === undefined || !param.point) return;
      const bar = timeMapRef.current.barByPlot.get(Number(param.time));
      if (!bar) return;
      onBarClickRef.current(bar);
    };
    chart.subscribeClick(handleClick);

    const clearHover = () => {
      if (hoverBarRef.current !== null) {
        hoverBarRef.current = null;
        setHover(null);
      }
    };
    const handleCrosshair = (param: MouseEventParams) => {
      if (param.time === undefined || !param.point || param.point.x < 0 || param.point.y < 0) {
        clearHover();
        return;
      }
      const bar = timeMapRef.current.barByPlot.get(Number(param.time));
      if (!bar) {
        clearHover();
        return;
      }
      hoverPosRef.current = { x: param.point.x, y: param.point.y };
      positionTooltipDom();
      if (hoverBarRef.current?.ts !== bar.ts) {
        hoverBarRef.current = bar;
        setHover({ bar });
      }
    };
    chart.subscribeCrosshairMove(handleCrosshair);

    const onRange = () => scheduleOverlay();
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);

    // Wheel over the right price axis zooms the price scale vertically (like
    // TradingView) instead of zooming the time axis. Drag on the axis and
    // double-click / double-tap to reset keep working as usual.
    const onPriceAxisWheel = (ev: WheelEvent) => {
      if (!ev.deltaY || !isOverPriceAxis(ev.clientX, ev.clientY)) return;
      ev.preventDefault();
      ev.stopPropagation();
      applyPriceAxisZoom(ev);
    };
    const onPriceAxisDoubleClick = (ev: MouseEvent) => {
      if (!isOverPriceAxis(ev.clientX, ev.clientY)) return;
      ev.preventDefault();
      ev.stopPropagation();
      // Restore the default padding (also undoes wheel zoom margins), then let
      // auto-scale fit the visible bars again.
      resetPriceMargins();
    };
    el.addEventListener("wheel", onPriceAxisWheel, { passive: false, capture: true });
    el.addEventListener("dblclick", onPriceAxisDoubleClick, true);

    const ro = new ResizeObserver(() => {
      if (!containerRef.current) return;
      const w = containerRef.current.clientWidth;
      const h = containerRef.current.clientHeight;
      if (w > 0 && h > 0) {
        chart.applyOptions({ width: w, height: h });
        if (performance.now() < fitAllUntilRef.current) {
          chart.timeScale().fitContent();
        }
        scheduleOverlay();
      }
    });
    ro.observe(el);

    scheduleOverlay();

    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", onPriceAxisWheel, { capture: true });
      el.removeEventListener("dblclick", onPriceAxisDoubleClick, true);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      chart.unsubscribeClick(handleClick);
      chart.unsubscribeCrosshairMove(handleCrosshair);
      if (overlayRafRef.current !== null) {
        window.cancelAnimationFrame(overlayRafRef.current);
        overlayRafRef.current = null;
      }
      if (paintRafRef.current !== null) {
        window.cancelAnimationFrame(paintRafRef.current);
        paintRafRef.current = null;
      }
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      emaRef.current = null;
      tradePriceLinesRef.current = [];
    };
  }, [scheduleOverlay, isOverPriceAxis, applyPriceAxisZoom, resetPriceMargins, positionTooltipDom]);

  // Keep candle precision in sync when switching instruments of different tick sizes.
  useEffect(() => {
    candleRef.current?.applyOptions({
      priceFormat: { type: "price", precision: decimals, minMove: 1 / 10 ** decimals },
    });
  }, [decimals]);

  // Overlay canvas sits above the chart while a tool is active: forward wheel
  // zoom, price-axis wheel/double-click reset, and text-note double-click edit.
  useEffect(() => {
    const canvas = drawingCanvasRef.current;
    const el = containerRef.current;
    if (!canvas || !el) return;
    const onWheel = (ev: WheelEvent) => {
      if (activeToolRef.current === "cursor") return;
      if (isOverPriceAxis(ev.clientX, ev.clientY)) {
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.deltaY) applyPriceAxisZoom(ev);
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      applyTimeZoom(ev.deltaY, ev.clientX);
    };
    const onDblClick = (ev: MouseEvent) => {
      if (isOverPriceAxis(ev.clientX, ev.clientY)) {
        ev.preventDefault();
        ev.stopPropagation();
        resetPriceMargins();
        return;
      }
      if (activeToolRef.current !== "cursor" || !layersRef.current.drawings || textDraftRef.current) return;
      const metrics = getStageMetrics();
      const rect = el.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const y = ev.clientY - rect.top;
      if (metrics && (x < 0 || y < 0 || x > metrics.plotRight || y > metrics.plotBottom)) return;
      const found = findDrawingAt(x, y);
      if (found && found.kind === "text") {
        ev.preventDefault();
        ev.stopPropagation();
        openTextEditorForDrawing(found);
      }
    };
    const host = el.parentElement ?? el;
    canvas.addEventListener("wheel", onWheel, { passive: false });
    host.addEventListener("dblclick", onDblClick, true);
    return () => {
      canvas.removeEventListener("wheel", onWheel);
      host.removeEventListener("dblclick", onDblClick, true);
    };
  }, [isOverPriceAxis, applyPriceAxisZoom, applyTimeZoom, resetPriceMargins, getStageMetrics, findDrawingAt, openTextEditorForDrawing]);
  const datasetKey = useMemo(
    () => `${bars.length}|${bars[0]?.ts ?? ""}|${bars[bars.length - 1]?.ts ?? ""}|${bars[0]?.session_date ?? ""}`,
    [bars]
  );

  useEffect(() => {
    const chart = chartRef.current;
    const candle = candleRef.current;
    const ema = emaRef.current;
    if (!chart || !candle || !ema) return;

    const prevMeta = prevBarsMetaRef.current;
    const firstTs = bars[0]?.ts ?? "";
    const isReplayStep = replayActive && prevMeta !== null && prevMeta.replay
      && prevMeta.firstTs === firstTs && Math.abs(bars.length - prevMeta.len) === 1;
    const canAppend = isReplayStep && bars.length === prevMeta.len + 1;

    if (canAppend) {
      const i = bars.length - 1;
      const b = bars[i];
      const time = timeMap.toPlot(barTimeSec(b.ts));
      if (time !== null) {
        candle.update({ time, open: b.open, high: b.high, low: b.low, close: b.close });
        if (layersEmaRef.current) {
          if (compactSession && i > 0) {
            const prevReal = barTimeSec(bars[i - 1].ts);
            const prevPlot = timeMap.toPlot(prevReal);
            if (prevPlot !== null && time - prevPlot > 1) ema.update({ time: (prevPlot + 1) as UTCTimestamp });
          }
          if (b.ema20 !== null && b.ema20 !== undefined) ema.update({ time, value: b.ema20 });
          emaDirtyRef.current = false;
        } else {
          emaDirtyRef.current = true;
        }
      }
    } else {
      candle.setData(
        bars.flatMap((b) => {
          const time = timeMap.toPlot(barTimeSec(b.ts));
          return time === null
            ? []
            : [{ time, open: b.open, high: b.high, low: b.low, close: b.close }];
        })
      );
      if (layersEmaRef.current) {
        ema.setData(emaSeriesData(bars, timeMap, compactSession, intervalSecRef.current));
        emaDirtyRef.current = false;
      } else {
        emaDirtyRef.current = true;
      }
    }

    prevBarsMetaRef.current = { len: bars.length, firstTs, replay: replayActive };

    if (datasetKeyRef.current !== datasetKey) {
      datasetKeyRef.current = datasetKey;
      // A forward replay step uses series.update(); seeking/backtracking uses setData().
      if (isReplayStep) {
        if (bars.length > prevMeta.len) {
          const ts = chart.timeScale();
          const range = ts.getVisibleLogicalRange();
          if (range) {
            const rightPad = Math.max(2, Math.min(range.to - (bars.length - 2), 40));
            replayRightPadRef.current = rightPad;
            const neededTo = bars.length - 1 + rightPad;
            if (neededTo > range.to) {
              const shift = neededTo - range.to;
              ts.setVisibleLogicalRange({ from: range.from + shift, to: range.to + shift });
            }
          }
        }
      } else if (replayActive) {
        const to = bars.length - 1 + replayRightPadRef.current;
        const from = to - 112;
        chart.timeScale().setVisibleLogicalRange({ from, to });
      } else {
        const from = Math.max(0, bars.length - 112);
        chart.timeScale().setVisibleLogicalRange({ from, to: bars.length + 3 });
        chart.priceScale("right").applyOptions({
          autoScale: true,
          scaleMargins: { ...DEFAULT_PRICE_MARGINS },
        });
      }
    }
    scheduleOverlay();
  }, [bars, datasetKey, timeMap, replayActive, compactSession, scheduleOverlay]);

  // EMA visibility: sync data on when re-enabled after being hidden.
  useEffect(() => {
    const ema = emaRef.current;
    if (!ema) return;
    ema.applyOptions({ visible: layers.ema });
    if (layers.ema && emaDirtyRef.current) {
      ema.setData(emaSeriesData(barsRef.current, timeMapRef.current, compactSessionRef.current, intervalSecRef.current));
      emaDirtyRef.current = false;
    }
  }, [layers.ema]);

  // Drop a stale hover tooltip if backstep / seek removes its bar from the dataset.
  useEffect(() => {
    const h = hoverBarRef.current;
    if (!h) return;
    if (!bars.some((b) => b.ts === h.ts)) {
      hoverBarRef.current = null;
      setHover(null);
    }
  }, [bars]);

  // View requests (recent / all).
  useEffect(() => {
    if (!viewRequest) return;
    const chart = chartRef.current;
    if (!chart || bars.length === 0) return;
    if (viewRequest.mode === "all") {
      const fit = () => {
        const c = chartRef.current;
        if (!c) return;
        c.timeScale().fitContent();
        scheduleOverlay();
      };
      fitAllUntilRef.current = performance.now() + 1200;
      fit();
      // After a maximize/layout change the container size may settle a few
      // frames later; fit again so all K-lines truly span the full window.
      const raf = requestAnimationFrame(fit);
      const t1 = window.setTimeout(fit, 120);
      const t2 = window.setTimeout(fit, 360);
      return () => {
        cancelAnimationFrame(raf);
        window.clearTimeout(t1);
        window.clearTimeout(t2);
      };
    } else {
      const from = Math.max(0, bars.length - 112);
      chart.timeScale().setVisibleLogicalRange({ from, to: bars.length + 3 });
    }
    scheduleOverlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewRequest?.token]);

  // Paper trade fill markers: entries as arrows, exits as P&L circles.
  const applyMarkers = useCallback(() => {
    const candle = candleRef.current;
    if (!candle) return;
    const markers: SeriesMarker<Time>[] = [];
    const lv = layers;

    if (trading && lv.tradeMarks) {
      for (const f of trading.fills) {
        const plot = timeMap.toPlot(barTimeSec(f.bar_ts));
        if (plot === null) continue;
        if (f.action === "entry") {
          markers.push({
            time: plot,
            position: f.side === "buy" ? "belowBar" : "aboveBar",
            shape: f.side === "buy" ? "arrowUp" : "arrowDown",
            color: f.side === "buy" ? C.bull : C.bear,
            text: denseView ? "" : `${f.side === "buy" ? "买" : "卖"} ${fmtQty(f.qty)} @ ${fmtPlainPriceDigits(f.price, priceDecimals)}`,
            size: 1.05,
          });
        } else {
          const pnl = f.pnl ?? 0;
          const label =
            (f.reason as string) === "liquidation"
              ? "强平"
              : f.reason === "sl"
                ? "止损"
                : f.reason === "tp"
                  ? "止盈"
                  : f.reason === "reverse"
                    ? "反手"
                    : f.reason === "order"
                      ? "挂单"
                      : "平仓";
          markers.push({
            time: plot,
            position: f.side === "sell" ? "aboveBar" : "belowBar",
            shape: "circle",
            color: pnl > 0 ? C.bull : pnl < 0 ? C.bear : C.text,
            text: denseView ? "" : `${label} @ ${fmtPlainPriceDigits(f.price, priceDecimals)} (${tradeMoneySigned(pnl, trading.account.currency)})`,
            size: 0.95,
          });
        }
      }
    }

    markers.sort((a, b) => Number(a.time) - Number(b.time));
    candle.setMarkers(markers);
    scheduleOverlay();
  }, [trading, layers, denseView, timeMap, scheduleOverlay, priceDecimals]);

  useEffect(() => {
    applyMarkers();
  }, [applyMarkers]);

  // Paper trading price lines: position entry / stop / target and working orders.
  const draggingKind = drag?.kind ?? null;
  const draggingOrderId = drag?.orderId ?? null;
  useEffect(() => {
    const candle = candleRef.current;
    if (!candle) return;
    for (const line of tradePriceLinesRef.current) {
      try {
        candle.removePriceLine(line);
      } catch {
        // ignore
      }
    }
    tradePriceLinesRef.current = [];
    if (trading && layers.tradeLines) {
      const add = (price: number, color: string, style: LineStyle, width: LineWidth, title: string) => {
        const line = candle.createPriceLine({
          price,
          color,
          lineWidth: width,
          lineStyle: style,
          axisLabelVisible: true,
          title,
        });
        tradePriceLinesRef.current.push(line);
      };
      const pos = trading.position;
      if (pos) {
        add(pos.avg_price, pos.side === "buy" ? C.bull : C.bear, LineStyle.Solid, 2, pos.side === "buy" ? "多均价" : "空均价");
        if (pos.stop !== null && draggingKind !== "stop") {
          add(pos.stop, C.tradeSl, LineStyle.Dashed, 1, "止损");
        }
        if (pos.target !== null && draggingKind !== "target") {
          add(pos.target, C.tradeTp, LineStyle.Dashed, 1, "止盈");
        }
      }
      for (const o of trading.orders) {
        if (draggingKind === "order" && draggingOrderId === o.id) continue;
        add(
          o.price,
          C.tradeOrder,
          o.kind === "limit" ? LineStyle.Dashed : LineStyle.Dotted,
          1,
          `${o.side === "buy" ? "买" : "卖"}${o.kind === "limit" ? "限价" : "止损"}`
        );
      }
    }
    scheduleOverlay();
  }, [trading, layers.tradeLines, draggingKind, draggingOrderId, scheduleOverlay]);

  useEffect(() => {
    if (!layers.tradeLines && dragRef.current) {
      dragRef.current = null;
      setDrag(null);
    }
    scheduleOverlay();
  }, [trading, layers, scheduleOverlay]);

  // Repaint the picked-bar highlight whenever the clicked K-line changes.
  useEffect(() => {
    scheduleOverlay();
  }, [pickedBarTs, scheduleOverlay]);

  const hoverStyle = hover
    ? {
        left: Math.max(8, Math.min(hoverPosRef.current.x + 16, (containerRef.current?.clientWidth ?? 800) - 214)),
        top: Math.max(8, Math.min(hoverPosRef.current.y - 12, (containerRef.current?.clientHeight ?? 480) - 104)),
      }
    : undefined;

  return (
    <div className="chart-stage">
      <div className="chart-canvas" ref={containerRef} />
      <canvas
        ref={drawingCanvasRef}
        className={`drawing-canvas ${layers.drawings && activeTool !== "cursor" ? "drawing" : ""}`}
        aria-label="手动画线图层"
        onPointerDown={handleOverlayPointerDown}
        onPointerMove={handleOverlayPointerMove}
      />
      {textDraft && (
        <div className="drawing-text-wrap" style={{ left: `${textDraft.x}px`, top: `${textDraft.y}px` }}>
          <input
            className="drawing-text-input"
            type="text"
            autoFocus
            maxLength={80}
            value={textDraft.value}
            placeholder="输入文字，Enter 确认"
            aria-label="文字标注内容"
            onChange={(e) => setTextDraft((prev) => (prev ? { ...prev, value: e.target.value } : prev))}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                commitTextDraft();
              } else if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                cancelTextDraft();
              }
            }}
            onBlur={() => commitTextDraft()}
          />
          <span className="drawing-text-tip">Enter 确认 · Esc 取消</span>
        </div>
      )}
      <div className="chart-overlay">
        {overlay.sessionBands.map((b) => (
          <div
            className={`session-band tone-${b.tone}`}
            key={`band-${b.key}`}
            style={{ left: `${b.left}px`, width: `${b.width}px`, height: `${overlay.plotBottom}px` }}
          >
            {b.width >= 44 && (
              <span className="session-band-tag">
                {b.label}
                {b.width >= 112 && <i>{b.timeRange}</i>}
              </span>
            )}
          </div>
        ))}
        {overlay.separators.map((s) => (
          <div className="session-sep" key={s.key} style={{ left: `${s.x}px` }}>
            <span>{s.label}</span>
          </div>
        ))}
        {overlay.picked && (
          <>
            <div
              className="picked-bar"
              style={{
                left: `${overlay.picked.left}px`,
                width: `${overlay.picked.width}px`,
                height: `${overlay.plotBottom}px`,
              }}
            />
            <div className="picked-bar-tag" style={{ left: `${overlay.picked.tagLeft}px` }}>
              <b>已选 K 线</b>
              <i>{overlay.picked.time}</i>
            </div>
          </>
        )}
        {overlay.tradeReward && (
          <div
            className="band band-reward trade-band"
            style={{
              left: `${overlay.tradeReward.left}px`,
              top: `${overlay.tradeReward.top}px`,
              width: `${overlay.tradeReward.width}px`,
              height: `${overlay.tradeReward.height}px`,
            }}
          />
        )}
        {overlay.tradeRisk && (
          <div
            className="band band-risk trade-band"
            style={{
              left: `${overlay.tradeRisk.left}px`,
              top: `${overlay.tradeRisk.top}px`,
              width: `${overlay.tradeRisk.width}px`,
              height: `${overlay.tradeRisk.height}px`,
            }}
          />
        )}
        {drag && (
          <div
            className="trade-line-guide"
            style={{
              top: `${drag.y}px`,
              background: drag.kind === "stop" ? C.tradeSl : drag.kind === "target" ? C.tradeTp : C.tradeOrder,
            }}
          />
        )}
        {overlay.tradeLines.map((line) => (
          <div
            key={line.key}
            className={`trade-line-tag tone-${line.tone} ${line.draggable ? "draggable" : ""} ${
              drag?.key === line.key ? "dragging" : ""
            }`}
            style={{ top: `${line.top}px` }}
            onPointerDown={line.draggable ? (e) => startLineDrag(e, line) : undefined}
            title={line.draggable ? "按住拖动可调整价格，松开生效" : undefined}
          >
            <span className="tl-label">{line.label}</span>
            {line.sub && <span className="tl-sub">{line.sub}</span>}
            {line.kind === "order" && line.orderId && (
              <button
                type="button"
                className="tl-cancel"
                aria-label="取消挂单"
                title="取消挂单"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onCancelOrder(line.orderId as string);
                }}
              >
                ×
              </button>
            )}
          </div>
        ))}
      </div>
      {hover && activeTool === "cursor" && (
        <div ref={tooltipRefCallback} className="chart-tooltip" style={hoverStyle}>
          <div className="tt-head">
            <span>{fmtDateTime(hover.bar.ts)}</span>
            <span className="tt-session">
              {sessionLabel(hover.bar.session_date)} · {goldSessionCN(hover.bar.gold_session)}
            </span>
          </div>
          <div className="tt-grid">
            <span>开</span><b>{fmtPriceDigits(hover.bar.open, decimals)}</b>
            <span>高</span><b className="up">{fmtPriceDigits(hover.bar.high, decimals)}</b>
            <span>低</span><b className="down">{fmtPriceDigits(hover.bar.low, decimals)}</b>
            <span>收</span><b>{fmtPriceDigits(hover.bar.close, decimals)}</b>
          </div>
          <div className="tt-foot">
            {hover.bar.ema20 !== null ? `EMA20 ${fmtPlainPriceDigits(hover.bar.ema20, decimals)}` : "未完成 / 预热"}
            {hover.bar.bar_type_zh ? ` · ${hover.bar.bar_type_zh}` : ""}
          </div>
          <div className="tt-replay">
            {replayActive ? "回放中：点击 K 线仅作选择，需先退出回放才能重新选择起点" : "可从底部「从这根回放」开始"}
          </div>
        </div>
      )}
      <div className="chart-hint">
        <span className="hint-dot" />
        {activeTool !== "cursor"
          ? "画线中：在图表上点击放置锚点（趋势线/射线/矩形/斐波那契 2 点，平行通道 3 点，文字单击后输入），Esc 取消；完成后回光标模式，可拖动控制点修改、Delete 删除选中画线"
          : replayActive
            ? "回放中：点击 K 线仅选择信号 K 线（需先退出回放才能重新选择回放起点，避免误触）；底部 BUY/SELL 市价开仓，拖动图中止损 / 止盈 / 挂单线改价；空格播放/暂停，Esc 退出"
            : (hintIdle ?? "点击 K 线查看 OHLC 并可从该根开始回放；上方画线工具可手动画线（选中后可拖动控制点、双击文字修改，Delete 删除）")}
        {compactSession ? " · 时段连续视图（已压缩非所选时段空白，刻度为真实北京时间）" : ""}
      </div>
    </div>
  );
}
