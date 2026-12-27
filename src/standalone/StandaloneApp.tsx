import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ChartPanel from "../components/ChartPanel";
import ReplayBar from "../components/ReplayBar";
import TradeDock, { initialDockExpanded } from "../components/TradeDock";
import InstrumentMenu from "../components/InstrumentMenu";
import OfflineImport from "../components/OfflineImport";
import TimeframeBar from "../components/TimeframeBar";
import LayersMenu from "../components/LayersMenu";
import DrawingToolbar from "../components/DrawingToolbar";
import { AlertIcon, ChartIcon, CloseIcon, InfoIcon, RefreshIcon } from "../components/Icons";
import {
  DEFAULT_DRAWING_COLOR,
  DEFAULT_DRAWING_LINE_WIDTH,
  loadDrawings,
  saveDrawings,
  type Drawing,
  type DrawingTool,
} from "../lib/chartDrawings";
import { loadChartLayers, saveChartLayers, type ChartLayers } from "../lib/chartLayers";
import { randomReplayIndex } from "../lib/replayRandom";
import { findReplayTime, toReplayInputValue } from "../lib/replayTime";
import { fmtPercent, fmtPlainPriceDigits, fmtPriceDigits, fmtShort, goldSessionCN } from "../lib/format";
import {
  createTradingEvaluator,
  loadTradeCommands,
  makeCommandId,
  saveTradeCommands,
  validateEntryBracket,
  validatePendingPrice,
  validatePositionBracket,
  type PendingKind,
  type Side,
  type TradeCommand,
} from "../lib/replayTrading";
import { paperSpecFor } from "../lib/paperSpec";
import {
  normalizeOpenQty,
  offlineDatasetKey,
  onlineTimeframeFor,
  roundToPriceDecimals,
  truncateCommandsAfterIndex,
} from "../lib/commandHistory";
import type { Bar, InstrumentInfo } from "../types";
import {
  marketBarLimit,
  STANDALONE_INSTRUMENTS,
  dataEndpoint,
  dataSourceLabel,
  fetchInstrumentBars,
  initialSymbol,
  resolveInstrument,
  saveStoredSymbol,
  type MarketDataResult,
} from "./marketData";
import { aggregateRows, stateKeyFor, timeframeFor, type TimeframeMinutes } from "./timeframes";
import type { OfflineImportResult } from "./offlineData";
import { rowsToBars } from "./tvData";

type Toast = { type: "success" | "error" | "info"; message: string } | null;

function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e || "操作失败");
}

function storageKeyForTradeOrDrawing(storageSymbol: string, tfMinutes: number): string {
  return stateKeyFor(storageSymbol, tfMinutes);
}

function loadTradeState(key: string): { key: string; list: TradeCommand[] } {
  return { key, list: loadTradeCommands(key) };
}

function loadDrawState(key: string): { key: string; list: Drawing[] } {
  return { key, list: loadDrawings(key) };
}

export default function StandaloneApp() {
  const [init] = useState(() => {
    const sym = initialSymbol();
    const tfm = resolveInstrument(sym)?.min_timeframe === 1440 ? 1440 : 5;
    const key = storageKeyForTradeOrDrawing(sym, tfm);
    return { symbol: sym, timeframe: tfm, trade: loadTradeState(key), drawing: loadDrawState(key) };
  });
  const [symbol, setSymbol] = useState<string>(init.symbol);
  const [offline, setOffline] = useState<OfflineImportResult | null>(null);
  const [offlineKey, setOfflineKey] = useState<string>("");
  const [timeframe, setTimeframe] = useState<TimeframeMinutes>(init.timeframe);
  const [importOpen, setImportOpen] = useState(false);
  const inst = useMemo<InstrumentInfo>(() => offline?.instrument ?? resolveInstrument(symbol) ?? STANDALONE_INSTRUMENTS[0], [offline, symbol]);
  const spec = useMemo(() => paperSpecFor(inst), [inst]);
  const tf = timeframeFor(timeframe);
  const tfLabel = tf.label;

  const storageSymbol = offline ? offlineKey : symbol;
  const stateKey = stateKeyFor(storageSymbol, timeframe);

  const [dataBars, setDataBars] = useState<Bar[]>([]);
  const bars = useMemo(() => {
    if (!offline || timeframe === offline.intervalMinutes) return dataBars;
    const rows = aggregateRows(offline.rows, timeframe, {
      barEnd: Boolean(offline.meta?.bar_end_time),
      sourceIntervalMinutes: offline.intervalMinutes,
      marketMode: offline.instrument.market,
      tradingDayAware: true,
    });
    return rowsToBars(rows, {
      athensGold: offline.instrument.market === "xauusd",
      nowMs: Date.UTC(2999, 0, 1),
      intervalMinutes: timeframe,
      barEnd: Boolean(offline.meta?.bar_end_time),
    });
  }, [offline, dataBars, timeframe]);
  const [meta, setMeta] = useState<MarketDataResult["meta"] | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [chartLayers, setChartLayers] = useState<ChartLayers>(loadChartLayers);
  const [viewRequest, setViewRequest] = useState<{ mode: "recent" | "all"; token: number } | null>(null);
  const [chartMaximized, setChartMaximized] = useState(false);
  const [replayActive, setReplayActive] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replaySpeed, setReplaySpeed] = useState(1);
  const [clickedBar, setClickedBar] = useState<Bar | null>(null);
  const [tradeState, setTradeState] = useState<{ key: string; list: TradeCommand[] }>(init.trade);
  const [tradeExpanded, setTradeExpanded] = useState<boolean>(initialDockExpanded);
  const [drawState, setDrawState] = useState<{ key: string; list: Drawing[] }>(init.drawing);
  const tradeCommands = tradeState.list;
  const drawings = drawState.list;
  const [activeTool, setActiveTool] = useState<DrawingTool>("cursor");
  const [drawingColor, setDrawingColor] = useState<string>(DEFAULT_DRAWING_COLOR);
  const [drawingLineWidth, setDrawingLineWidth] = useState<number>(DEFAULT_DRAWING_LINE_WIDTH);
  const [toast, setToast] = useState<Toast>(null);

  const toastTimer = useRef<number | null>(null);
  const requestSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const showToast = useCallback((t: Toast) => {
    setToast(t);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    if (t) toastTimer.current = window.setTimeout(() => setToast(null), t.type === "error" ? 6000 : 3400);
  }, []);
  const notify = useCallback(
    (type: "success" | "error" | "info", message: string) => showToast({ type, message }),
    [showToast]
  );

  /* ---------------- Data: direct provider pull / local CSV ---------------- */

  const fetchFor = useCallback(async (target: InstrumentInfo, selectedTf = timeframeFor(5)) => {
    const seq = ++requestSeq.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setFetching(true);
    setError(null);
    try {
      const res = await fetchInstrumentBars(target, selectedTf, controller.signal);
      if (requestSeq.current !== seq) return;
      setDataBars(res.bars);
      setMeta(res.meta);
      setLoading(false);
      setFetching(false);
    } catch (e) {
      if (requestSeq.current !== seq || controller.signal.aborted) return;
      setError(errText(e));
      // Keep previously loaded bars on refresh failure so the inline retry banner stays reachable.
      setDataBars((prev) => prev);
      setLoading(false);
      setFetching(false);
    }
  }, []);

  useEffect(() => {
    if (!offline) void fetchFor(inst, tf);
    return () => {
      abortRef.current?.abort();
    };
  }, [inst, fetchFor, offline, tf]);

  const handleFetch = useCallback(() => {
    if (fetching || offline || replayActive) return;
    setLoading(bars.length === 0);
    void fetchFor(inst, tf);
  }, [fetching, offline, replayActive, bars.length, fetchFor, inst, tf]);

  const handleOfflineImport = useCallback((result: OfflineImportResult) => {
    abortRef.current?.abort();
    requestSeq.current += 1;
    const nextTf = result.intervalMinutes;
    const key = offlineDatasetKey({
      symbol: result.instrument.symbol,
      market: result.instrument.market,
      intervalMinutes: result.intervalMinutes,
      rows: result.rows,
    });
    const tradeKey = stateKeyFor(key, nextTf);
    const drawKey = stateKeyFor(key, nextTf);
    setOfflineKey(key);
    setOffline(result);
    setTimeframe(nextTf);
    setSymbol(result.instrument.symbol);
    setTradeState(loadTradeState(tradeKey));
    setDrawState(loadDrawState(drawKey));
    setDataBars(result.bars);
    setMeta(result.meta);
    setLoading(false);
    setFetching(false);
    setError(null);
    setReplayActive(false);
    setReplayPlaying(false);
    setReplayIndex(0);
    setClickedBar(null);
    setActiveTool("cursor");
    setViewRequest({ mode: "recent", token: Date.now() });
    showToast({ type: "success", message: `已导入 ${result.bars.length.toLocaleString()} 根原始 K 线 · ${result.meta.skipped} 行异常 · ${result.meta.duplicates} 行重复` });
  }, [showToast]);

  const handleTimeframeChange = useCallback((next: TimeframeMinutes) => {
    if (next === timeframe || (offline && next < offline.intervalMinutes)) return;
    requestSeq.current += 1;
    const nextKey = stateKeyFor(storageSymbol, next);
    setTimeframe(next);
    setTradeState(loadTradeState(nextKey));
    setDrawState(loadDrawState(nextKey));
    setReplayActive(false);
    setReplayPlaying(false);
    setReplayIndex(0);
    setClickedBar(null);
    setActiveTool("cursor");
    setViewRequest({ mode: "recent", token: Date.now() });
    if (!offline) {
      setDataBars([]);
      setMeta(null);
      setLoading(true);
      setFetching(false);
      setError(null);
    }
  }, [timeframe, offline, storageSymbol]);

  /* ---------------- Persistence (state always carries its own storage key) ---------------- */

  useEffect(() => {
    if (tradeState.key !== stateKey) return;
    const ok = saveTradeCommands(tradeState.list, tradeState.key);
    if (!ok) {
      showToast({ type: "error", message: "交易记录保存失败：浏览器本地存储空间可能已满，请及时导出记录或清理旧数据" });
    }
  }, [tradeState, stateKey, showToast]);

  useEffect(() => {
    if (drawState.key !== stateKey) return;
    const ok = saveDrawings(drawState.key, drawState.list);
    if (!ok) {
      showToast({ type: "error", message: "画线保存失败：浏览器本地存储空间可能已满" });
    }
  }, [drawState, stateKey, showToast]);

  useEffect(() => {
    saveChartLayers(chartLayers);
  }, [chartLayers]);

  useEffect(() => {
    try {
      window.localStorage.setItem("gold-pa-dock-expanded", tradeExpanded ? "1" : "0");
    } catch {
      // ignore storage failures
    }
  }, [tradeExpanded]);

  const appendTradeCommand = useCallback(
    (cmd: Omit<TradeCommand, "id" | "created_at">) => {
      let atIndex = 0;
      for (let i = 0; i < bars.length; i++) {
        if (bars[i].ts === cmd.bar_ts) {
          atIndex = i;
          break;
        }
      }
      const base = truncateCommandsAfterIndex(tradeCommands, bars, atIndex).commands;
      const next: TradeCommand[] = [...base, { ...cmd, id: makeCommandId(), created_at: new Date().toISOString() }];
      setTradeState({ key: stateKey, list: next });
    },
    [bars, tradeCommands, stateKey]
  );

  const updateDrawings = useCallback((next: Drawing[]) => {
    setDrawState({ key: stateKey, list: next });
  }, [stateKey]);

  const finishDrawingTool = useCallback(() => setActiveTool("cursor"), []);

  const clearDrawings = useCallback(() => {
    if (!drawings.length) return;
    updateDrawings([]);
    showToast({ type: "info", message: `已清空 ${inst.symbol} 的手动画线` });
  }, [drawings.length, updateDrawings, showToast, inst.symbol]);

  const selectInstrument = useCallback(
    (raw: string) => {
      const target = resolveInstrument(raw);
      if (!target || (target.symbol === symbol && !offline)) return;
      saveStoredSymbol(target.symbol);
      requestSeq.current += 1;
      abortRef.current?.abort();
      const nextTimeframe = onlineTimeframeFor(timeframe, target.min_timeframe);
      const nextKey = stateKeyFor(target.symbol, nextTimeframe);
      setOffline(null);
      setOfflineKey("");
      setTimeframe(nextTimeframe);
      setSymbol(target.symbol);
      setTradeState(loadTradeState(nextKey));
      setDrawState(loadDrawState(nextKey));
      setDataBars([]);
      setMeta(null);
      setError(null);
      setLoading(true);
      setFetching(false);
      setReplayActive(false);
      setReplayPlaying(false);
      setReplayIndex(0);
      setClickedBar(null);
      setActiveTool("cursor");
      setChartMaximized(false);
    },
    [symbol, offline, timeframe]
  );

  /* ---------------- Chart window maximize ---------------- */

  const toggleChartMaximized = useCallback(() => {
    const next = !chartMaximized;
    setChartMaximized(next);
    window.setTimeout(() => setViewRequest({ mode: next ? "all" : "recent", token: Date.now() }), next ? 100 : 60);
  }, [chartMaximized]);

  useEffect(() => {
    if (!chartMaximized || importOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA" || el.isContentEditable || el.closest?.('[role="dialog"]'))) return;
      if (e.key === "Escape" && !replayActive) {
        setChartMaximized(false);
        window.setTimeout(() => setViewRequest({ mode: "recent", token: Date.now() }), 60);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [chartMaximized, replayActive, importOpen]);

  /* ---------------- Replay (bar-by-bar) ---------------- */

  const replayCursor = Math.min(replayIndex, Math.max(0, bars.length - 1));
  const replayBars = useMemo(
    () => (replayActive ? bars.slice(0, replayCursor + 1) : bars),
    [bars, replayActive, replayCursor]
  );

  const tradingCursor = replayActive ? replayCursor : Math.max(0, bars.length - 1);
  const tradeCurrency = spec.currency;
  const tradeQtyUnit = spec.qtyUnit;
  const tradingEvaluator = useMemo(
    () => createTradingEvaluator([], bars, { spec }),
    [bars, spec]
  );
  const trading = useMemo(() => {
    tradingEvaluator.updateCommands?.(tradeCommands);
    return tradingEvaluator(tradingCursor);
  }, [tradingEvaluator, tradeCommands, tradingCursor]);

  const lastRejectionRef = useRef<string | null>(null);
  useEffect(() => {
    const rej = trading.last_rejection ?? null;
    if (rej && rej !== lastRejectionRef.current) {
      lastRejectionRef.current = rej;
      showToast({ type: "error", message: rej });
    }
  }, [trading.last_rejection, showToast]);

  // Elapsed-time accumulator: advances floor(elapsed / stepMs) bars so render cost and
  // timer scheduling jitter do not systematically slow down nominal playback speed.
  const replayCursorRef = useRef(replayCursor);
  replayCursorRef.current = replayCursor;
  const playClockRef = useRef<{ elapsedMs: number; lastTick: number }>({ elapsedMs: 0, lastTick: 0 });
  useEffect(() => {
    if (!replayActive || !replayPlaying || bars.length === 0) return;
    const clock = playClockRef.current;
    clock.elapsedMs = 0;
    clock.lastTick = performance.now();
    let timer = 0;
    const intervalMs = Math.max(40, Math.round(600 / replaySpeed));
    const tick = () => {
      const now = performance.now();
      clock.elapsedMs += now - clock.lastTick;
      clock.lastTick = now;
      if (clock.elapsedMs >= intervalMs) {
        const steps = Math.floor(clock.elapsedMs / intervalMs);
        clock.elapsedMs -= steps * intervalMs;
        const next = Math.min(bars.length - 1, replayCursorRef.current + steps);
        replayCursorRef.current = next;
        setReplayIndex(next);
        if (next >= bars.length - 1) {
          setReplayPlaying(false);
          return;
        }
      }
      timer = window.setTimeout(tick, Math.max(16, Math.round(intervalMs - clock.elapsedMs)));
    };
    timer = window.setTimeout(tick, intervalMs);
    return () => window.clearTimeout(timer);
  }, [replayActive, replayPlaying, replaySpeed, bars.length]);

  /** Enter replay paused at the first bar — playback only starts on user action. */
  const startReplay = useCallback(() => {
    if (!bars.length) return;
    setReplayIndex(0);
    setReplayPlaying(false);
    setReplayActive(true);
    setClickedBar(null);
    setActiveTool("cursor");
  }, [bars.length]);

  /** Random historical start with at least one unseen future bar; always opens paused. */
  const startRandomReplay = useCallback(() => {
    const idx = randomReplayIndex(bars.length);
    if (idx === null) return;
    const picked = bars[idx];
    setReplayIndex(idx);
    setReplayPlaying(false);
    setReplayActive(true);
    setClickedBar(picked);
    setActiveTool("cursor");
    showToast({ type: "info", message: `已随机选择 ${fmtShort(picked.ts)}，后续还有 ${bars.length - idx - 1} 根 K 线` });
  }, [bars, showToast]);

  /** Start at the first actual bar at or after a requested Beijing wall time. */
  const startReplayAt = useCallback((value: string): string | null => {
    const found = findReplayTime(bars, value);
    const range = bars.length ? `${toReplayInputValue(bars[0].ts).replace("T", " ")} 至 ${toReplayInputValue(bars[bars.length - 1].ts).replace("T", " ")}` : "暂无数据";
    if (found.status === "empty") return "请选择回放日期和时间";
    if (found.status === "invalid") return "请输入有效的日期和时间";
    if (found.status === "before") return `所选时间早于数据范围（${range}）`;
    if (found.status === "after") return `所选时间晚于数据范围（${range}）`;
    const picked = bars[found.index];
    setReplayIndex(found.index);
    setReplayPlaying(false);
    setReplayActive(true);
    setClickedBar(picked);
    setActiveTool("cursor");
    showToast({
      type: "info",
      message: found.exact
        ? `已从 ${toReplayInputValue(picked.ts).replace("T", " ")} 开始回放`
        : `该时刻没有交易，已定位到下一根 ${toReplayInputValue(picked.ts).replace("T", " ")}`,
    });
    return null;
  }, [bars, showToast]);

  /** Click any candle to keep earlier bars and replay from there; while replay
   *  is active a click only selects the bar — exit first to re-pick a start (prevents mis-taps).
   *  Entering paused (no auto-play): press play or step manually. */
  const replayFromBar = useCallback(
    (bar: Bar) => {
      if (replayActive) return;
      const idx = bars.findIndex((b) => b.ts === bar.ts);
      if (idx < 0) return;
      setReplayIndex(idx);
      setReplayPlaying(false);
      setReplayActive(true);
      setClickedBar(bar);
      setActiveTool("cursor");
    },
    [bars, replayActive]
  );

  const handleBarClick = useCallback((bar: Bar) => {
    setClickedBar(bar);
  }, []);

  const startReplayFromClicked = useCallback(() => {
    if (clickedBar) replayFromBar(clickedBar);
  }, [clickedBar, replayFromBar]);

  const exitReplay = useCallback(() => {
    setReplayActive(false);
    setReplayPlaying(false);
    setReplayIndex(0);
  }, []);

  const pauseReplay = useCallback(() => setReplayPlaying(false), []);

  const defaultActionIndex = useMemo(() => {
    if (bars.length === 0) return 0;
    if (replayActive) return Math.min(replayCursor, bars.length - 1);
    if (clickedBar) {
      const found = bars.findIndex((b) => b.ts === clickedBar.ts);
      if (found >= 0) return found;
    }
    return bars.length - 1;
  }, [bars, replayActive, replayCursor, clickedBar]);
  const tradeCurrentBar = bars.length ? bars[defaultActionIndex] : null;

  const ensureTradingBar = useCallback((): { bar: Bar; entered: boolean; index: number } | null => {
    if (bars.length === 0) return null;
    const idx = defaultActionIndex;
    if (!replayActive) {
      setReplayIndex(idx);
      setReplayActive(true);
      setReplayPlaying(false);
    }
    return { bar: bars[idx], entered: !replayActive, index: idx };
  }, [bars, replayActive, defaultActionIndex]);

  /* ---------------- Paper trading commands ---------------- */

  const checkShortableQty = useCallback(
    (side: Side, qty: number): string | null => {
      if (!spec.shortable && side === "sell") {
        const closableLong = trading.position?.side === "buy" ? trading.position.qty : 0;
        if (qty > closableLong + 1e-9) {
          return `${inst.market === "a_share" || inst.market === "cn_etf" ? "A 股" : "该品种"}不可做空：卖出数量不能超过当前可平多仓 ${closableLong} ${tradeQtyUnit}`;
        }
      }
      return null;
    },
    [spec.shortable, trading.position, inst.market, tradeQtyUnit]
  );

  const checkMarginAffordable = useCallback(
    (side: Side, qty: number, price: number): string | null => {
      const pos = trading.position;
      // Only same-direction additions (or fresh opens) consume extra margin.
      if (pos && ((pos.side === "buy" && side === "sell") || (pos.side === "sell" && side === "buy"))) return null;
      const additional = (price * qty * spec.multiplier) / spec.leverage;
      const freeMargin = trading.account.free_margin;
      if (additional > freeMargin + 1e-6) {
        return `可用保证金不足：约需 ${additional.toFixed(2)}，当前可用 ${Math.max(0, freeMargin).toFixed(2)}`;
      }
      return null;
    },
    [trading.position, trading.account.free_margin, spec.multiplier, spec.leverage]
  );

  const placeMarketOrder = useCallback(
    (side: Side, qty: number) => {
      const q = normalizeOpenQty(qty, spec.lotSize);
      if (!(q > 0) || !Number.isFinite(q)) {
        showToast({
          type: "error",
          message: spec.lotSize > 0 ? `数量需至少 ${spec.lotSize} ${tradeQtyUnit}（按最小交易单位取整）` : "请输入有效的下单数量（大于 0）",
        });
        return;
      }
      const shortErr = checkShortableQty(side, q);
      if (shortErr) {
        showToast({ type: "error", message: shortErr });
        return;
      }
      const ctx = ensureTradingBar();
      if (!ctx) return;
      const price = roundToPriceDecimals(ctx.bar.close, spec.priceDecimals);
      const marginErr = checkMarginAffordable(side, q, price);
      if (marginErr) {
        showToast({ type: "error", message: marginErr });
        return;
      }
      setReplayPlaying(false);
      appendTradeCommand({ type: "place", side, kind: "market", qty: q, stop: null, target: null, bar_ts: ctx.bar.ts });
      showToast({
        type: "success",
        message: `${ctx.entered ? `已从 ${fmtShort(ctx.bar.ts)} 开始回放 · ` : ""}${side === "buy" ? "买入" : "卖出"} ${q} ${tradeQtyUnit} @ ${fmtPlainPriceDigits(price, spec.priceDecimals)}`,
      });
    },
    [spec.lotSize, spec.priceDecimals, ensureTradingBar, appendTradeCommand, showToast, tradeQtyUnit, checkShortableQty, checkMarginAffordable]
  );

  const placePendingOrder = useCallback(
    (input: { side: Side; kind: PendingKind; qty: number; price: number; stop: number | null; target: number | null }) => {
      if (!replayActive || bars.length === 0) {
        showToast({ type: "error", message: "挂单需要处于逐根回放中：请先点击「逐根回放」或点击图表任意 K 线选择起点" });
        return;
      }
      const bar = bars[Math.min(replayCursor, bars.length - 1)];
      const qty = normalizeOpenQty(input.qty, spec.lotSize);
      if (!(qty > 0)) {
        showToast({
          type: "error",
          message: spec.lotSize > 0 ? `数量需至少 ${spec.lotSize} ${tradeQtyUnit}（按最小交易单位取整）` : "请输入有效的下单数量（大于 0）",
        });
        return;
      }
      const shortErr = checkShortableQty(input.side, qty);
      if (shortErr) {
        showToast({ type: "error", message: shortErr });
        return;
      }
      const d = spec.priceDecimals;
      const price = roundToPriceDecimals(input.price, d);
      const stop = input.stop === null ? null : roundToPriceDecimals(input.stop, d);
      const target = input.target === null ? null : roundToPriceDecimals(input.target, d);
      const err =
        validatePendingPrice(input.side, input.kind, price, bar.close) ??
        validateEntryBracket(input.side, price, stop, target);
      if (err) {
        showToast({ type: "error", message: err });
        return;
      }
      setReplayPlaying(false);
      appendTradeCommand({
        type: "place",
        side: input.side,
        kind: input.kind,
        qty,
        price,
        stop,
        target,
        bar_ts: bar.ts,
      });
      showToast({
        type: "success",
        message: `已挂${input.side === "buy" ? "买入" : "卖出"}${input.kind === "limit" ? "限价" : "止损"}单 ${qty} ${tradeQtyUnit} @ ${fmtPlainPriceDigits(price, d)}`,
      });
    },
    [replayActive, bars, replayCursor, spec.lotSize, spec.priceDecimals, appendTradeCommand, showToast, tradeQtyUnit, checkShortableQty]
  );

  const closePosition = useCallback(
    (qty: number | null) => {
      const pos = trading.position;
      const ctx = ensureTradingBar();
      if (!pos || !ctx) return;
      const closeQty = qty === null ? pos.qty : Math.min(qty, pos.qty);
      if (!(closeQty > 0)) return;
      setReplayPlaying(false);
      appendTradeCommand({ type: "close", qty: closeQty, bar_ts: ctx.bar.ts });
      showToast({
        type: "success",
        message: `已按 ${fmtPlainPriceDigits(trading.last_price ?? pos.last_price, spec.priceDecimals)} 平仓 ${closeQty} ${tradeQtyUnit}`,
      });
    },
    [trading.position, trading.last_price, ensureTradingBar, appendTradeCommand, showToast, tradeQtyUnit, spec.priceDecimals]
  );

  /** One-click close: flatten the whole position at the current replay close. */
  const closeAllPosition = useCallback(() => {
    const pos = trading.position;
    const ctx = ensureTradingBar();
    if (!pos || !ctx) return;
    setReplayPlaying(false);
    appendTradeCommand({ type: "close", qty: pos.qty, bar_ts: ctx.bar.ts });
    showToast({
      type: "success",
      message: `一键平仓：已按 ${fmtPlainPriceDigits(trading.last_price ?? pos.last_price, spec.priceDecimals)} 平掉${pos.side === "buy" ? "多" : "空"}单 ${pos.qty} ${tradeQtyUnit}`,
    });
  }, [trading.position, trading.last_price, ensureTradingBar, appendTradeCommand, showToast, tradeQtyUnit, spec.priceDecimals]);

  const updateTradeBracket = useCallback(
    (patch: { stop?: number | null; target?: number | null }) => {
      const pos = trading.position;
      const ctx = ensureTradingBar();
      if (!pos || !ctx) return;
      const d = spec.priceDecimals;
      const current = trading.last_price ?? pos.last_price;
      const rawStop = patch.stop === undefined ? pos.stop : patch.stop;
      const rawTarget = patch.target === undefined ? pos.target : patch.target;
      const nextStop = rawStop === null ? null : roundToPriceDecimals(rawStop, d);
      const nextTarget = rawTarget === null ? null : roundToPriceDecimals(rawTarget, d);
      const err = validatePositionBracket(pos.side, current, nextStop, nextTarget);
      if (err) {
        showToast({ type: "error", message: err });
        return;
      }
      setReplayPlaying(false);
      const cmd: Omit<TradeCommand, "id" | "created_at"> = { type: "bracket", bar_ts: ctx.bar.ts };
      if (patch.stop !== undefined) cmd.stop = nextStop;
      if (patch.target !== undefined) cmd.target = nextTarget;
      appendTradeCommand(cmd);
      const parts: string[] = [];
      if (patch.stop !== undefined) parts.push(nextStop === null ? "止损已移除" : `止损 ${fmtPlainPriceDigits(nextStop, d)}`);
      if (patch.target !== undefined) parts.push(nextTarget === null ? "止盈已移除" : `止盈 ${fmtPlainPriceDigits(nextTarget, d)}`);
      showToast({ type: "success", message: parts.join(" · ") || "止损 / 止盈已更新" });
    },
    [trading.position, trading.last_price, ensureTradingBar, appendTradeCommand, showToast, spec.priceDecimals]
  );

  const cancelOrder = useCallback(
    (id: string) => {
      const ctx = ensureTradingBar();
      if (!ctx) return;
      setReplayPlaying(false);
      appendTradeCommand({ type: "cancel", order_id: id, bar_ts: ctx.bar.ts });
      showToast({ type: "info", message: "已取消挂单" });
    },
    [ensureTradingBar, appendTradeCommand, showToast]
  );

  const modifyOrder = useCallback(
    (id: string, price: number) => {
      const order = trading.orders.find((o) => o.id === id);
      const ctx = ensureTradingBar();
      const current = trading.last_price;
      if (!order || !ctx || current === null) return;
      const p = roundToPriceDecimals(price, spec.priceDecimals);
      if (!(p > 0)) {
        showToast({ type: "error", message: "委托价必须是大于 0 的数字" });
        return;
      }
      const err = validatePendingPrice(order.side, order.kind, p, current);
      if (err) {
        showToast({ type: "error", message: err });
        return;
      }
      setReplayPlaying(false);
      appendTradeCommand({ type: "modify", order_id: id, price: p, bar_ts: ctx.bar.ts });
      showToast({ type: "success", message: `挂单价已调整为 ${fmtPlainPriceDigits(p, spec.priceDecimals)}` });
    },
    [trading.orders, trading.last_price, ensureTradingBar, appendTradeCommand, showToast, spec.priceDecimals]
  );

  const resetAccount = useCallback(() => {
    setTradeState({ key: stateKey, list: [] });
    showToast({ type: "info", message: "模拟账户已重置：持仓、挂单与交易记录已清空" });
  }, [stateKey, showToast]);

  /** Zero out stats / closed-trade history / realized P&L, keeping any open position & pending orders. */
  const resetStats = useCallback(() => {
    const ctx = ensureTradingBar();
    if (!ctx) return;
    if (trading.history.length === 0 && trading.account.realized_pnl === 0) {
      showToast({ type: "info", message: "统计数据已为 0，无需清零" });
      return;
    }
    setReplayPlaying(false);
    appendTradeCommand({ type: "reset_stats", bar_ts: ctx.bar.ts });
    showToast({
      type: "info",
      message: trading.position
        ? "统计已清零：已平仓记录 / 盈亏 / 胜率归零，当前持仓与挂单保留"
        : "统计已清零：已平仓记录 / 盈亏 / 胜率全部归零",
    });
  }, [ensureTradingBar, trading.history.length, trading.account.realized_pnl, trading.position, appendTradeCommand, showToast]);

  const stepReplay = useCallback(
    (delta: number) => {
      setReplayPlaying(false);
      setReplayIndex((i) => Math.max(0, Math.min(bars.length - 1, i + delta)));
    },
    [bars.length]
  );

  const seekReplay = useCallback(
    (next: number) => {
      setReplayPlaying(false);
      setReplayIndex(Math.max(0, Math.min(bars.length - 1, next)));
    },
    [bars.length]
  );

  const toggleReplayPlay = useCallback(() => {
    if (replayPlaying) {
      setReplayPlaying(false);
      return;
    }
    if (replayCursor >= bars.length - 1) setReplayIndex(0);
    setReplayPlaying(true);
  }, [replayPlaying, replayCursor, bars.length]);

  useEffect(() => {
    if (!replayActive || importOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA" || el.isContentEditable || el.closest?.('[role="dialog"]'))) return;
      // Let drawing-tool Escape / Delete and active tool shortcuts take priority over replay exit.
      if (activeTool !== "cursor") return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        stepReplay(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepReplay(-1);
      } else if (e.code === "Space") {
        if (el && (el.tagName === "BUTTON" || el.tagName === "A")) return;
        e.preventDefault();
        toggleReplayPlay();
      } else if (e.key === "Escape") {
        e.preventDefault();
        exitReplay();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [replayActive, importOpen, activeTool, stepReplay, toggleReplayPlay, exitReplay]);

  /* ---------------- Derived display values ---------------- */

  const lastBar = replayBars.length ? replayBars[replayBars.length - 1] : null;
  const sessionAnchor = useMemo(() => {
    if (!lastBar) return null;
    for (let i = replayBars.length - 1; i >= 0; i--) {
      if (replayBars[i].session_date !== lastBar.session_date) break;
      if (i === 0 || replayBars[i - 1].session_date !== lastBar.session_date) return replayBars[i];
    }
    return replayBars[0] ?? null;
  }, [replayBars, lastBar]);
  const lastClose = lastBar?.close ?? 0;
  const dayOpen = sessionAnchor?.open ?? lastBar?.open ?? 0;
  const dayChange = lastClose - dayOpen;
  const dayPct = dayOpen > 0 ? dayChange / dayOpen : 0;
  const up = dayChange >= 0;
  const hasData = bars.length > 0 && lastBar !== null;

  return (
    <div className={`app-shell${chartMaximized ? " chart-maximized" : ""}`}>
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 40 40" width="36" height="36">
              <rect width="40" height="40" rx="11" fill="#1D1B18" />
              <path d="M11 24V15M11 10v3M11 26v4" stroke="#D3AE6C" strokeWidth="2" strokeLinecap="round" />
              <rect x="8" y="15" width="6" height="9" rx="1.5" fill="#D3AE6C" />
              <path d="M20 29V18M20 12v3M20 31v2" stroke="#D3AE6C" strokeWidth="2" strokeLinecap="round" />
              <rect x="17" y="18" width="6" height="11" rx="1.5" fill="#D3AE6C" />
              <path d="M29 22V11M29 7v2M29 24v4" stroke="#F4E7CD" strokeWidth="2" strokeLinecap="round" />
              <rect x="26" y="11" width="6" height="11" rx="1.5" fill="#F4E7CD" />
            </svg>
          </div>
          <div className="brand-text">
            <div className="brand-name">GOLD PA · 回放模拟</div>
            <div className="brand-sub">{tf.name}{offline ? " 本地数据" : ""} · 黄金 / 期货 / 股票 / ETF / 指数 · 回放 / 模拟交易 / 画线</div>
          </div>
        </div>

        <div className="topbar-center">
          <InstrumentMenu
            value={symbol}
            instruments={STANDALONE_INSTRUMENTS}
            activeInfo={inst}
            busy={loading || fetching}
            onSelect={selectInstrument}
            headSub={`${STANDALONE_INSTRUMENTS.length} 个快捷品种 · 股票 / ETF / 指数 / 期货`}
            footNote="TradingVue：黄金与中国期货；腾讯：A 股、ETF、指数、港股、美股。港美股及国际指数仅日线"
          />
          {hasData && meta ? (
            <>
              <div className="date-chip">
                <span className="date-dot" />
                <b>{lastBar!.session_date}</b>
                <span className="date-range">{offline ? `${bars[0].session_date} 起 · ` : "最近 "}{bars.length.toLocaleString()} 根 {tfLabel}</span>
              </div>
              <span className="top-bars">{dataSourceLabel(inst)} {meta.endpoint}</span>
            </>
          ) : (
            <span className="top-empty-hint">
              {loading ? `正在拉取${dataSourceLabel(inst)} ${tf.name} K 线…` : `等待数据 · ${symbol} · ${tfLabel}`}
            </span>
          )}
        </div>

        <div className="topbar-actions">
          <OfflineImport onImport={handleOfflineImport} onOpenChange={setImportOpen} />
          {!offline && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleFetch}
              disabled={fetching || loading || replayActive}
              title={replayActive ? "回放中不可刷新行情，请先退出回放再刷新" : `重新从${dataSourceLabel(inst)}拉取最新的 ${tf.name} K 线（约 ${marketBarLimit(inst)} 根）`}
            >
              <RefreshIcon size={15} className={fetching ? "spin" : ""} />
              {fetching ? "拉取中…" : "刷新 K 线"}
            </button>
          )}
        </div>
      </header>

      {(fetching || loading) && <div className="top-progress" />}

      <main className="workspace workspace-empty">
        <section className="chart-card">
          {error && bars.length > 0 && (
            <div className="data-banner error">
              <div className="data-banner-main">
                <AlertIcon size={16} />
                <span>{error}</span>
              </div>
              <div className="data-banner-actions">
                <button type="button" className="btn btn-sm btn-ghost" onClick={handleFetch} disabled={fetching}>
                  重试抓取
                </button>
              </div>
            </div>
          )}

          {loading && !bars.length ? (
            <div className="loading-state">
              <div className="loader" />
              <div>
                <b>正在从{dataSourceLabel(inst)}拉取 {symbol} {tf.name} K 线</b>
                <p>{inst.name} · {dataEndpoint(inst)} · 约 {marketBarLimit(inst)} 根</p>
              </div>
            </div>
          ) : !bars.length ? (
            <div className="loading-state error-state" style={{ marginTop: 40 }}>
              <InfoIcon size={26} />
              <div>
                <b>暂时没有 K 线数据</b>
                <p>
                  无法从{dataSourceLabel(inst)}获取 {symbol}（{dataEndpoint(inst)}）的 {tf.name} K 线。
                </p>
                {error && <p style={{ color: "var(--bull)" }}>{error}</p>}
                <button type="button" className="btn btn-primary btn-sm" onClick={handleFetch} disabled={fetching}>
                  {fetching ? "拉取中…" : "重新抓取"}
                </button>
              </div>
            </div>
          ) : (
            <>
              <TimeframeBar value={timeframe} sourceMinutes={offline?.intervalMinutes ?? inst.min_timeframe ?? 5} disabled={false} onChange={handleTimeframeChange} />
              <div className="chart-header">
                <div className="price-head">
                  <div className="price-title-row">
                    <h2 className="symbol-title">{inst.symbol}</h2>
                    <span className="tf-badge">{tfLabel}</span>
                    <span className="symbol-sub">
                      {inst.name}
                      {inst.market !== "xauusd" && inst.exchange ? ` · ${inst.exchange}` : ""}
                    </span>
                    {(offline || inst.market !== "xauusd") && (
                      <span className="futures-badge">{dataSourceLabel(inst)}</span>
                    )}
                    {lastBar?.gold_session && (
                      <span
                        className={`session-pill tone-${lastBar.gold_session}`}
                        title={`最新一根 K 线所处时段：${goldSessionCN(lastBar.gold_session)}`}
                      >
                        {goldSessionCN(lastBar.gold_session)}
                      </span>
                    )}
                  </div>
                  <div className="price-row">
                    <span className={`last-price ${up ? "up" : "down"}`}>{fmtPriceDigits(lastClose, spec.priceDecimals)}</span>
                    <span className={`day-change ${up ? "up" : "down"}`}>
                      {up ? "+" : ""}
                      {dayChange.toFixed(spec.priceDecimals)} ({fmtPercent(dayPct, 2)})
                    </span>
                  </div>
                  <div className="price-meta">
                    {dataSourceLabel(inst)} {dataEndpoint(inst)} · 最新 {fmtShort(lastBar!.ts)} ·{" "}
                    {bars.length.toLocaleString()} 根 {tfLabel}{!offline && bars.length >= marketBarLimit(inst) ? `（上限 ${marketBarLimit(inst)} 根）` : ""}
                    {meta?.skipped ? ` · 剔除异常 ${meta.skipped} 根` : ""}
                  </div>
                </div>
                <div className="chart-header-actions">
                  {!offline && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm refresh-inline-btn"
                      onClick={handleFetch}
                      disabled={fetching || replayActive}
                      title={replayActive ? "回放中不可刷新行情，请先退出回放再刷新" : `重新从${dataSourceLabel(inst)}拉取 ${tf.name} K 线`}
                    >
                      <RefreshIcon size={14} className={fetching ? "spin" : ""} />
                      {fetching ? "刷新中…" : "手动刷新"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setViewRequest({ mode: "recent", token: Date.now() })}
                    title="回到最近约 112 根 K 线"
                    aria-label="回到最近视图"
                  >
                    <ChartIcon size={16} />
                  </button>
                  <button
                    type="button"
                    className={`icon-btn${chartMaximized ? " active" : ""}`}
                    onClick={toggleChartMaximized}
                    title={
                      chartMaximized
                        ? "还原 K 线窗口（退出最大化，恢复最近约 112 根视图，Esc）"
                        : "最大化 K 线窗口：铺满整个页面并显示全部 K 线"
                    }
                    aria-label={chartMaximized ? "还原 K 线窗口" : "最大化 K 线窗口"}
                    aria-pressed={chartMaximized}
                  >
                    {chartMaximized ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              <div className="chart-tools">
                <div className="filter-bar">
                  <div className="filters-left">
                    <span className="muted-small">
                      逐根回放（点击 K 线选起点） · 模拟交易（初始 100,000 {tradeCurrency === "CNY" ? "元" : tradeCurrency === "HKD" ? "港元" : "美元"}，杠杆 1:{spec.leverage}
                      {spec.tPlus > 0 ? " · T+1" : ""}{!spec.shortable ? " · 不可做空" : ""}{spec.lotSize > 0 ? ` · 最小 ${spec.lotSize} ${tradeQtyUnit}` : ""}{spec.multiplier !== 1 ? ` · 合约乘数 ${spec.multiplier}` : ""}） · 手动画线按品种保存在本机
                    </span>
                  </div>
                  <div className="filters-right">
                    <LayersMenu value={chartLayers} onChange={setChartLayers} />
                  </div>
                </div>

                <DrawingToolbar
                  activeTool={activeTool}
                  onToolChange={setActiveTool}
                  color={drawingColor}
                  onColorChange={setDrawingColor}
                  lineWidth={drawingLineWidth}
                  onLineWidthChange={setDrawingLineWidth}
                  count={drawings.length}
                  onClear={clearDrawings}
                />
              </div>

              <ChartPanel
                bars={replayBars}
                trading={trading}
                onUpdateBracket={updateTradeBracket}
                onCancelOrder={cancelOrder}
                onModifyOrder={modifyOrder}
                layers={chartLayers}
                drawings={drawings}
                activeTool={activeTool}
                drawingColor={drawingColor}
                drawingLineWidth={drawingLineWidth}
                onDrawingsChange={updateDrawings}
                onToolFinish={finishDrawingTool}
                priceDecimals={spec.priceDecimals}
                barIntervalMinutes={timeframe}
                stampIsBarEnd={Boolean(meta?.bar_end_time)}
                replayActive={replayActive}
                viewRequest={viewRequest}
                onBarClick={handleBarClick}
                pickedBarTs={replayActive ? null : (clickedBar?.ts ?? null)}
                hintIdle="点击 K 线查看 OHLC 并选择回放起点；上方画线工具可手动画线（选中后可拖动控制点，Delete 删除）；底部模拟交易面板用 BUY / SELL 开仓、挂单、设置止损止盈"
              />

              <ReplayBar
                active={replayActive}
                playing={replayPlaying}
                index={replayCursor}
                total={bars.length}
                speed={replaySpeed}
                currentBar={replayBars[replayBars.length - 1] ?? null}
                prevBar={replayBars.length > 1 ? replayBars[replayBars.length - 2] : null}
                clickedBar={clickedBar}
                firstBar={bars[0] ?? null}
                lastBar={bars[bars.length - 1] ?? null}
                onStart={startReplay}
                onStartRandom={startRandomReplay}
                onStartAt={startReplayAt}
                onStartFromBar={startReplayFromClicked}
                onExit={exitReplay}
                onTogglePlay={toggleReplayPlay}
                onStep={stepReplay}
                onSeek={seekReplay}
                onSpeed={setReplaySpeed}
              />

              <TradeDock
                result={trading}
                currentBar={tradeCurrentBar}
                replayActive={replayActive}
                expanded={tradeExpanded}
                onExpandedChange={setTradeExpanded}
                onPauseReplay={pauseReplay}
                onPlaceMarket={placeMarketOrder}
                onPlacePending={placePendingOrder}
                onClosePosition={closePosition}
                onCloseAll={closeAllPosition}
                onUpdateBracket={updateTradeBracket}
                onCancelOrder={cancelOrder}
                onResetAccount={resetAccount}
                onResetStats={resetStats}
                notify={notify}
                currency={tradeCurrency}
                qtyUnit={tradeQtyUnit}
                spec={spec}
                onModifyOrder={modifyOrder}
              />

              <div className="chart-footer">
                <div className="chart-footer-left">
                  {chartLayers.ema && (
                    <span className="legend-item">
                      <i className="legend-line gold" /> EMA20
                    </span>
                  )}
                  {chartLayers.drawings && drawings.length > 0 && (
                    <span className="legend-item">
                      <i className="legend-line" style={{ background: "#2962FF" }} /> 手动画线 {drawings.length} 条
                    </span>
                  )}
                  {chartLayers.sessionBands &&
                    (inst.market === "xauusd" ? (
                      <>
                        <span className="legend-item">
                          <i className="legend-swatch tone-asian" /> 亚盘
                        </span>
                        <span className="legend-item">
                          <i className="legend-swatch tone-european" /> 欧盘
                        </span>
                        <span className="legend-item">
                          <i className="legend-swatch tone-us" /> 美盘
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="legend-item">
                          <i className="legend-swatch tone-day" /> {inst.market === "a_share" ? "A 股交易时段" : "日盘"}
                        </span>
                        {inst.market === "cn_futures" && (
                          <span className="legend-item">
                            <i className="legend-swatch tone-night" /> 夜盘
                          </span>
                        )}
                      </>
                    ))}
                  {chartLayers.sessions && (
                    <span className="legend-item">
                      <i className="legend-line sep" /> 交易日分隔
                    </span>
                  )}
                  {chartLayers.tradeMarks && trading.fills.length > 0 && (
                    <span className="legend-item">
                      <i className="legend-dot trade" /> 模拟成交
                    </span>
                  )}
                  {chartLayers.tradeLines && trading.position && (
                    <span className="legend-item">
                      <i className="legend-line trade" /> 持仓 / 挂单价位
                    </span>
                  )}
                </div>
                <div className="chart-footer-right">
                  {clickedBar ? (
                    <span className="clicked-bar-chip" title="点击 K 线可选择回放起点">
                      已选 K 线 <b>{fmtShort(clickedBar.ts)}</b> · 高 {fmtPriceDigits(clickedBar.high, spec.priceDecimals)} / 低 {fmtPriceDigits(clickedBar.low, spec.priceDecimals)}
                    </span>
                  ) : (
                    <span className="muted-small">点击 K 线可从该根开始回放</span>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      </main>

      <footer className="app-footer">
        <span className="footer-warning">仅供学习与复盘，不构成投资建议</span>
        <span className="footer-meta">
          {hasData && meta
            ? `${dataSourceLabel(inst)} ${meta.endpoint} · ${offline ? "导入于" : "拉取于"} ${fmtShort(new Date(meta.fetchedMs).toISOString())} · 模拟交易与画线保存在本机浏览器`
            : "在线行情 / 本地 CSV 多年数据 · 单文件离线可打开，在线数据需联网拉取"}
        </span>
        <span className="footer-right">Gold Brooks Replay · 单文件版 v1.0.0</span>
      </footer>

      {toast && (
        <div className={`toast ${toast.type}`} role="status">
          {toast.type === "success" ? (
            <span className="toast-icon">✓</span>
          ) : toast.type === "error" ? (
            <AlertIcon size={15} />
          ) : (
            <InfoIcon size={15} />
          )}
          <span>{toast.message}</span>
          <button type="button" className="toast-close" onClick={() => setToast(null)} aria-label="关闭">
            <CloseIcon size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
