import type { Bar } from "../types";

export { paperSpecFor } from "./paperSpec.ts";
export type { PaperSpec } from "./paperSpec.ts";

/**
 * TradingView-style replay paper trading engine (deterministic).
 *
 * - Netting account (one position per symbol), like TradingView paper trading.
 * - Market orders fill at the close of the current replay bar.
 * - Limit / stop orders are working from the next bar; stop-loss / take-profit
 *   brackets work intrabar.
 * - Intrabar path follows TradingView's OHLC assumption: an up bar (close >= open)
 *   is assumed to visit low first then high; a down bar visits high first then
 *   low. This decides which of SL / TP triggers first inside the same candle and
 *   also the fill order of pending orders.
 * - Every action is stored as a command anchored to a replay bar timestamp, so
 *   the whole account (position, orders, fills, history, stats) is recomputed
 *   deterministically for any replay cursor — scrubbing backwards/forwards never
 *   desyncs state.
 */

export type Side = "buy" | "sell";
export type OrderKind = "market" | "limit" | "stop";
export type PendingKind = "limit" | "stop";
export type FillReason =
  | "market"
  | "limit"
  | "stop"
  | "close"
  | "manual"
  | "order"
  | "reverse"
  | "sl"
  | "tp"
  | "liquidation";
export type CloseReason = "manual" | "sl" | "tp" | "order" | "reverse" | "liquidation";

export const PAPER_INITIAL_BALANCE = 100000;
export const PAPER_LEVERAGE = 100;
export const QTY_PRESETS = [1, 10, 50, 100];
export const QTY_UNIT = "盎司";

/** Maintenance margin ratio: positions are force-closed below 50% of initial margin. */
export const MAINTENANCE_MARGIN_RATIO = 0.5;

/** Account currency: international instruments (spot gold) trade in USD,
 *  domestic Chinese futures in CNY. Display-only; the engine math is identical. */
export type PaperCurrency = "USD" | "CNY" | "HKD";

export function paperCurrencyFor(market: string | undefined | null): PaperCurrency {
  if (market === "hk_stock" || market === "hk_index") return "HKD";
  if (["cn_futures", "a_share", "cn_index", "cn_etf"].includes(market || "")) return "CNY";
  return "USD";
}

export function qtyUnitFor(market: string | undefined | null): string {
  if (market === "cn_futures") return "手";
  if (["a_share", "cn_etf", "hk_stock", "us_stock"].includes(market || "")) return "股";
  if (["cn_index", "hk_index", "global_index"].includes(market || "")) return "点";
  return QTY_UNIT;
}

export interface TradingSpec {
  currency: PaperCurrency;
  qtyUnit: string;
  multiplier: number;
  leverage: number;
  lotSize: number;
  shortable: boolean;
  tPlus: number;
  priceDecimals: number;
}

export interface TradingOptions {
  currency?: PaperCurrency;
  spec?: TradingSpec;
  multiplier?: number;
  leverage?: number;
  lotSize?: number;
  shortable?: boolean;
  tPlus?: number;
  priceDecimals?: number;
}

export type TradingEvaluator = ((cursorIndex: number) => TradingResult) & {
  updateCommands?: (next: TradeCommand[]) => void;
};

const EPS = 1e-9;
const MARGIN_EPS = 1e-6;

export interface TradeCommand {
  id: string;
  created_at: string;
  /** Replay bar at which the user performed this action. */
  bar_ts: string;
  type: "place" | "close" | "bracket" | "cancel" | "modify" | "reset_stats";
  /** place */
  side?: Side;
  kind?: OrderKind;
  qty?: number;
  price?: number;
  stop?: number | null;
  target?: number | null;
  note?: string;
  /** close / bracket / cancel / modify */
  order_id?: string;
}

export interface TradeFill {
  id: string;
  bar_ts: string;
  index: number;
  /** Execution side: buy = buy order, sell = sell order. */
  side: Side;
  action: "entry" | "exit";
  reason: FillReason;
  price: number;
  qty: number;
  /** Realized P&L for exits (USD); null for entries. */
  pnl: number | null;
  /** Side of the position this fill belongs to (entry: opened side, exit: closed side). */
  position_side: Side;
  order_id?: string;
  /** Monotonic position instance id; distinguishes positions opened on the same bar. */
  posId?: number;
}

export interface ClosedTrade {
  id: string;
  position_side: Side;
  qty: number;
  entry_avg: number;
  exit_price: number;
  entry_bar_ts: string;
  entry_index: number;
  exit_bar_ts: string;
  exit_index: number;
  reason: CloseReason;
  pnl: number;
  /** Price move % (P&L / notional). */
  pnl_pct: number;
  /** P&L divided by risk to the stop that was active at exit; null if no stop. */
  r_multiple: number | null;
  bars_held: number;
  session: string;
}

export interface OpenPositionView {
  side: Side;
  qty: number;
  avg_price: number;
  last_price: number;
  stop: number | null;
  target: number | null;
  unrealized_pnl: number;
  unrealized_pct: number;
  margin: number;
  risk_amount: number | null;
  reward_amount: number | null;
  rr: number | null;
  opened_bar_ts: string;
  bars_held: number;
  session: string;
}

export interface WorkingOrderView {
  id: string;
  side: Side;
  kind: PendingKind;
  qty: number;
  price: number;
  stop: number | null;
  target: number | null;
  created_bar_ts: string;
  distance: number;
  distance_pct: number;
}

export interface PaperAccount {
  initial_balance: number;
  leverage: number;
  currency: string;
  balance: number;
  equity: number;
  realized_pnl: number;
  unrealized_pnl: number;
  margin_used: number;
  free_margin: number;
  margin_level: number | null;
  total_return_pct: number;
  max_drawdown: number;
  max_drawdown_pct: number;
}

export interface SideStat {
  trades: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  net_pnl: number;
  total_r: number;
  rCount: number;
  avg_r: number | null;
}

export interface TradingStats {
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  win_rate: number | null;
  net_pnl: number;
  gross_profit: number;
  gross_loss: number;
  profit_factor: number | null;
  avg_win: number | null;
  avg_loss: number | null;
  payoff_ratio: number | null;
  expectancy: number | null;
  largest_win: number | null;
  largest_loss: number | null;
  max_drawdown: number;
  max_drawdown_pct: number;
  total_volume: number;
  total_r: number;
  avg_r: number | null;
  by_side: Record<Side, SideStat>;
  by_session: Record<string, SideStat>;
}

export interface EquityPoint {
  bar_ts: string;
  value: number;
}

export interface TradingResult {
  account: PaperAccount;
  position: OpenPositionView | null;
  orders: WorkingOrderView[];
  fills: TradeFill[];
  history: ClosedTrade[];
  stats: TradingStats;
  equity_curve: EquityPoint[];
  last_price: number | null;
  last_bar_ts: string | null;
  cursor_index: number;
  last_rejection?: string | null;
  /** Contract multiplier applied to P&L, risk and reward amounts. */
  multiplier?: number;
}

/* ------------------------------------------------------------------ */
/* Numeric helpers                                                     */
/* ------------------------------------------------------------------ */

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function roundPrice(n: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round((n + Number.EPSILON) * factor) / factor;
}

export function roundQty(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

function sessionKey(bar: Bar): string {
  return bar.gold_session ?? "other";
}

function barSessionDate(bar: Bar): string {
  if (bar.session_date) return bar.session_date;
  const t = Date.parse(bar.ts);
  if (!Number.isFinite(t)) return bar.ts.slice(0, 10);
  return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ */
/* Internal simulation types                                           */
/* ------------------------------------------------------------------ */

interface WorkingOrderInternal {
  id: string;
  side: Side;
  kind: PendingKind;
  qty: number;
  price: number;
  stop: number | null;
  target: number | null;
  created_index: number;
  created_bar_ts: string;
}

interface InventoryLot {
  qty: number;
  sessionDate: string;
}

interface PositionInternal {
  posId: number;
  side: Side;
  qty: number;
  avg: number;
  stop: number | null;
  target: number | null;
  opened_index: number;
  opened_bar_ts: string;
  session: string;
  lots?: InventoryLot[];
}

interface Trigger {
  type: "order" | "sl" | "tp";
  order?: WorkingOrderInternal;
  side: Side;
  mode: PendingKind;
  price: number;
  priority: number;
}

interface FillSource {
  kind: "market" | "limit" | "stop" | "close" | "sl" | "tp" | "liquidation";
  stop?: number | null;
  target?: number | null;
  order_id?: string;
}

/** A stop-like trigger activates when price moves through the level in the
 *  direction of the order: buy stop on rise, sell stop on fall. Limit orders
 *  (including take-profit) activate on the opposite move. */
function triggersOnRise(t: Trigger): boolean {
  return (t.side === "buy") === (t.mode === "stop");
}

function triggerRank(t: Trigger): number {
  if (t.type === "sl") return 0;
  if (t.type === "tp") return 1;
  return 2 + t.priority * 0.000001;
}

function triggerKey(t: Trigger): string {
  if (t.type === "order" && t.order) return `o:${t.order.id}`;
  return `${t.type}:${t.price}`;
}

/* ------------------------------------------------------------------ */
/* Core evaluation                                                     */
/* ------------------------------------------------------------------ */

export function createTradingEvaluator(
  commands: TradeCommand[],
  bars: Bar[],
  opts?: TradingOptions
): TradingEvaluator {
  const spec = opts?.spec;
  const accountCurrency: PaperCurrency = opts?.currency ?? spec?.currency ?? "USD";
  const multiplierRaw = opts?.multiplier ?? spec?.multiplier ?? 1;
  const multiplier = Number.isFinite(multiplierRaw) && multiplierRaw > 0 ? multiplierRaw : 1;
  const leverageRaw = opts?.leverage ?? spec?.leverage ?? PAPER_LEVERAGE;
  const leverage = Number.isFinite(leverageRaw) && leverageRaw > 0 ? leverageRaw : PAPER_LEVERAGE;
  const lotSizeRaw = opts?.lotSize ?? spec?.lotSize ?? 0;
  const lotSize = Number.isFinite(lotSizeRaw) && lotSizeRaw > 0 ? lotSizeRaw : 0;
  const shortable = opts?.shortable ?? spec?.shortable ?? true;
  const tPlusRaw = opts?.tPlus ?? spec?.tPlus ?? 0;
  const tPlus = Number.isFinite(tPlusRaw) && tPlusRaw > 0 ? tPlusRaw : 0;
  const decimalsRaw = opts?.priceDecimals ?? spec?.priceDecimals ?? 2;
  const priceDecimals =
    Number.isFinite(decimalsRaw) && decimalsRaw >= 0 ? Math.min(10, Math.floor(decimalsRaw)) : 2;
  const rp = (n: number): number => roundPrice(n, priceDecimals);

  const n = bars.length;

  const indexByTs = new Map<string, number>();
  bars.forEach((b, i) => {
    if (!indexByTs.has(b.ts)) indexByTs.set(b.ts, i);
  });

  let commandList: TradeCommand[] = [];
  let commandSignatures: string[] = [];
  let commandsByIndex = new Map<number, TradeCommand[]>();

  const rebuildCommandMap = (cmds: TradeCommand[]) => {
    commandList = cmds.slice();
    commandSignatures = commandList.map((c) => JSON.stringify(c));
    const map = new Map<number, TradeCommand[]>();
    for (const cmd of commandList) {
      const idx = indexByTs.get(cmd.bar_ts);
      if (idx === undefined) continue;
      const list = map.get(idx);
      if (list) list.push(cmd);
      else map.set(idx, [cmd]);
    }
    commandsByIndex = map;
  };

  let balance = PAPER_INITIAL_BALANCE;
  let position: PositionInternal | null = null;
  let working: WorkingOrderInternal[] = [];
  let fills: TradeFill[] = [];
  let history: ClosedTrade[] = [];
  let nextIndex = 0;
  let processedEnd = -1;
  let nextPosId = 1;
  let lastRejection: string | null = null;
  let statsCache: TradingStats | null = null;
  let equityCurve: EquityPoint[] = [];
  let curveSnapshotCache: { source: EquityPoint[]; len: number; snapshot: EquityPoint[] } | null = null;

  const initialCurve = (): EquityPoint[] =>
    n > 0 ? [{ bar_ts: bars[0].ts, value: PAPER_INITIAL_BALANCE }] : [];

  const reset = () => {
    balance = PAPER_INITIAL_BALANCE;
    position = null;
    working = [];
    fills = [];
    history = [];
    nextIndex = 0;
    processedEnd = -1;
    nextPosId = 1;
    lastRejection = null;
    statsCache = null;
    equityCurve = initialCurve();
  };

  rebuildCommandMap(commands);
  reset();

  const readPosition = (): PositionInternal | null => position;
  const readWorking = (): WorkingOrderInternal[] => working;

  const marginFor = (avg: number, qty: number): number => round2((avg * qty * multiplier) / leverage);

  const unrealizedAt = (p: number): number => {
    if (!position) return 0;
    const dir = position.side === "buy" ? 1 : -1;
    return round2((p - position.avg) * dir * position.qty * multiplier);
  };

  const normalizeQtyStep = (qtyRaw: number): number => {
    if (!Number.isFinite(qtyRaw) || qtyRaw <= 0) return 0;
    if (lotSize <= 0) return roundQty(qtyRaw);
    return roundQty(Math.floor((qtyRaw + EPS) / lotSize) * lotSize);
  };

  const closableLongQty = (pos: PositionInternal, sd: string): number => {
    if (tPlus <= 0 || pos.side !== "buy" || !pos.lots) return pos.qty;
    let sum = 0;
    for (const lot of pos.lots) {
      if (lot.sessionDate < sd) sum += lot.qty;
    }
    return roundQty(sum);
  };

  const reduceLots = (pos: PositionInternal, qty: number): void => {
    if (!pos.lots) return;
    let remaining = qty;
    const nextLots: InventoryLot[] = [];
    for (const lot of pos.lots) {
      if (remaining <= EPS) {
        nextLots.push(lot);
        continue;
      }
      const take = Math.min(lot.qty, remaining);
      remaining = roundQty(remaining - take);
      const left = roundQty(lot.qty - take);
      if (left > EPS) nextLots.push({ qty: left, sessionDate: lot.sessionDate });
    }
    pos.lots = nextLots;
  };

  const collectTriggers = (): Trigger[] => {
    const list: Trigger[] = [];
    working.forEach((o, idx) => {
      list.push({
        type: "order",
        order: o,
        side: o.side,
        mode: o.kind,
        price: o.price,
        priority: idx,
      });
    });
    if (position) {
      const exitSide: Side = position.side === "buy" ? "sell" : "buy";
      if (position.stop !== null) {
        list.push({ type: "sl", side: exitSide, mode: "stop", price: position.stop, priority: 0 });
      }
      if (position.target !== null) {
        list.push({ type: "tp", side: exitSide, mode: "limit", price: position.target, priority: 0 });
      }
    }
    return list;
  };

  const pushFill = (
    data: Omit<TradeFill, "id" | "bar_ts" | "index">,
    bar: Bar,
    index: number
  ): void => {
    fills.push({ id: `f${fills.length + 1}`, bar_ts: bar.ts, index, ...data });
  };

  /** Valid legs relative to an actual fill price are kept; invalid legs dropped. */
  const validBracketLegs = (
    side: Side,
    price: number,
    stop: number | null | undefined,
    target: number | null | undefined
  ): { stop: number | null; target: number | null } => {
    let s = stop === undefined || stop === null ? null : rp(stop);
    let t = target === undefined || target === null ? null : rp(target);
    if (s !== null && (s <= 0 || (side === "buy" ? !(s < price) : !(s > price)))) s = null;
    if (t !== null && (t <= 0 || (side === "buy" ? !(t > price) : !(t < price)))) t = null;
    return { stop: s, target: t };
  };

  const openNewPosition = (
    side: Side,
    qty: number,
    price: number,
    bar: Bar,
    index: number,
    src: FillSource,
    reason: FillReason
  ): void => {
    const legs = validBracketLegs(side, price, src.stop, src.target);
    const sd = barSessionDate(bar);
    position = {
      posId: nextPosId++,
      side,
      qty,
      avg: price,
      stop: legs.stop,
      target: legs.target,
      opened_index: index,
      opened_bar_ts: bar.ts,
      session: sessionKey(bar),
      ...(tPlus > 0 ? { lots: [{ qty, sessionDate: sd }] } : {}),
    };
    pushFill(
      { side, action: "entry", reason, price, qty, pnl: null, position_side: side, order_id: src.order_id, posId: position.posId },
      bar,
      index
    );
  };

  /** Close `closedQty` of the current position at `price`; returns realized P&L. */
  const closeAgainstPosition = (
    closedQty: number,
    price: number,
    bar: Bar,
    index: number,
    reason: CloseReason
  ): number => {
    const pos = position!;
    const dir = pos.side === "buy" ? 1 : -1;
    const pnl = round2((price - pos.avg) * dir * closedQty * multiplier);
    balance = round2(balance + pnl);
    const riskPerUnit = pos.stop !== null ? Math.abs(pos.avg - pos.stop) : null;
    history.push({
      id: `c${history.length + 1}`,
      position_side: pos.side,
      qty: closedQty,
      entry_avg: pos.avg,
      exit_price: rp(price),
      entry_bar_ts: pos.opened_bar_ts,
      entry_index: pos.opened_index,
      exit_bar_ts: bar.ts,
      exit_index: index,
      reason,
      pnl,
      pnl_pct: round2((pnl / (pos.avg * closedQty * multiplier)) * 100),
      r_multiple:
        riskPerUnit !== null && riskPerUnit > EPS
          ? round2(pnl / (riskPerUnit * closedQty * multiplier))
          : null,
      bars_held: index - pos.opened_index,
      session: pos.session,
    });
    statsCache = null;
    equityCurve.push({ bar_ts: bar.ts, value: balance });
    reduceLots(pos, closedQty);
    pos.qty = roundQty(pos.qty - closedQty);
    if (pos.qty <= EPS) {
      pos.qty = 0;
      position = null;
    }
    return pnl;
  };

  const fill = (
    side: Side,
    qtyRaw: number,
    priceRaw: number,
    bar: Bar,
    index: number,
    src: FillSource,
    forceLiquidation = false
  ): void => {
    const qty = roundQty(qtyRaw);
    if (qty <= 0 || !Number.isFinite(qty)) {
      lastRejection = "委托数量无效";
      return;
    }
    const price = rp(priceRaw);
    if (!Number.isFinite(price) || price <= 0) {
      lastRejection = "成交价格无效";
      return;
    }
    const pos = position;
    const sd = barSessionDate(bar);

    if (!pos) {
      if (side === "sell" && !shortable) {
        lastRejection = "当前品种不支持做空";
        return;
      }
      const requiredMargin = marginFor(price, qty);
      if (requiredMargin > balance + MARGIN_EPS) {
        lastRejection = "保证金不足，无法开仓";
        return;
      }
      openNewPosition(side, qty, price, bar, index, src, src.kind === "liquidation" ? "market" : src.kind);
      return;
    }

    if (pos.side === side) {
      if (src.kind === "liquidation") return;
      const total = roundQty(pos.qty + qty);
      const newAvg = rp((pos.avg * pos.qty + price * qty) / total);
      const marginBefore = marginFor(pos.avg, pos.qty);
      const addMargin = Math.max(0, round2(marginFor(newAvg, total) - marginBefore));
      const freeMargin = round2(balance + unrealizedAt(price) - marginBefore);
      if (addMargin > freeMargin + MARGIN_EPS) {
        lastRejection = "保证金不足，无法开仓";
        return;
      }
      pos.avg = newAvg;
      pos.qty = total;
      if (pos.lots && side === "buy") {
        const lastLot = pos.lots[pos.lots.length - 1];
        if (lastLot && lastLot.sessionDate === sd) lastLot.qty = roundQty(lastLot.qty + qty);
        else pos.lots.push({ qty, sessionDate: sd });
      }
      if (src.stop !== undefined && src.stop !== null) {
        const s = rp(src.stop);
        if (s > 0 && (side === "buy" ? s < price : s > price)) pos.stop = s;
      }
      if (src.target !== undefined && src.target !== null) {
        const t = rp(src.target);
        if (t > 0 && (side === "buy" ? t > price : t < price)) pos.target = t;
      }
      pushFill({ side, action: "entry", reason: src.kind, price, qty, pnl: null, position_side: side, order_id: src.order_id, posId: pos.posId }, bar, index);
      return;
    }

    // Opposite side: net against the open position, possibly reversing.
    const closableCap =
      !forceLiquidation && tPlus > 0 && pos.side === "buy" ? closableLongQty(pos, sd) : pos.qty;
    if (closableCap <= EPS) {
      lastRejection = "T+1 限制：当日买入不可当日卖出";
      return;
    }

    const closeQty = roundQty(Math.min(qty, pos.qty, closableCap));
    let remainder = roundQty(qty - closeQty);
    if (remainder <= EPS) remainder = 0;
    if (remainder > 0 && side === "sell" && !shortable) remainder = 0;

    let reason: CloseReason;
    if (src.kind === "liquidation" || forceLiquidation) reason = "liquidation";
    else if (src.kind === "sl") reason = "sl";
    else if (src.kind === "tp") reason = "tp";
    else if (src.kind === "close") reason = "manual";
    else if (remainder > 0) reason = "reverse";
    else if (src.kind === "market") reason = "manual";
    else reason = "order";

    if (remainder > 0) {
      const dir = pos.side === "buy" ? 1 : -1;
      const remainingQty = roundQty(pos.qty - closeQty);
      const balanceAfterClose = round2(balance + round2((price - pos.avg) * dir * closeQty * multiplier));
      const equityAfterClose = round2(balanceAfterClose + round2((price - pos.avg) * dir * remainingQty * multiplier));
      const marginAfterClose = marginFor(pos.avg, remainingQty);
      const freeAfterClose = round2(equityAfterClose - marginAfterClose);
      const requiredRemainderMargin = marginFor(price, remainder);
      if (requiredRemainderMargin > freeAfterClose + MARGIN_EPS) {
        remainder = 0;
        lastRejection = "保证金不足，无法开仓";
      }
    }

    const closedSide = pos.side;
    const closedPosId = pos.posId;
    const realized = closeAgainstPosition(closeQty, price, bar, index, reason);
    pushFill(
      {
        side,
        action: "exit",
        reason: reason as FillReason,
        price,
        qty: closeQty,
        pnl: realized,
        position_side: closedSide,
        order_id: src.order_id,
        posId: closedPosId,
      },
      bar,
      index
    );

    if (remainder > 0) {
      openNewPosition(side, remainder, price, bar, index, src, src.kind === "liquidation" ? "market" : src.kind);
    }
  };

  const executeTrigger = (t: Trigger, price: number, bar: Bar, index: number): void => {
    if (t.type === "order" && t.order) {
      const order = t.order;
      if (!working.includes(order)) return;
      working = working.filter((o) => o !== order);
      fill(t.side, order.qty, price, bar, index, {
        kind: order.kind,
        stop: order.stop,
        target: order.target,
        order_id: order.id,
      });
      return;
    }
    if (t.type === "sl" || t.type === "tp") {
      if (!position) return;
      const level = t.type === "sl" ? position.stop : position.target;
      if (level === null || Math.abs(level - t.price) > 1e-6) return;
      const exitSide: Side = position.side === "buy" ? "sell" : "buy";
      fill(exitSide, position.qty, price, bar, index, { kind: t.type });
    }
  };

  const applyCommand = (cmd: TradeCommand, bar: Bar, index: number): void => {
    switch (cmd.type) {
      case "place": {
        const side = cmd.side;
        if (side !== "buy" && side !== "sell") {
          lastRejection = "委托方向无效";
          return;
        }
        const qty = normalizeQtyStep(cmd.qty ?? NaN);
        if (!Number.isFinite(cmd.qty) || (cmd.qty ?? 0) <= 0 || qty <= 0) {
          lastRejection = lotSize > 0 ? "委托数量低于最小交易单位" : "委托数量必须大于 0";
          return;
        }
        const kind = cmd.kind ?? "market";
        if (kind !== "market" && kind !== "limit" && kind !== "stop") {
          lastRejection = "委托类型无效";
          return;
        }
        if (cmd.stop !== undefined && cmd.stop !== null && (typeof cmd.stop !== "number" || !Number.isFinite(cmd.stop))) {
          lastRejection = "止损价必须是大于 0 的数字";
          return;
        }
        if (cmd.target !== undefined && cmd.target !== null && (typeof cmd.target !== "number" || !Number.isFinite(cmd.target))) {
          lastRejection = "止盈价必须是大于 0 的数字";
          return;
        }
        const stop = cmd.stop === undefined || cmd.stop === null ? null : rp(cmd.stop);
        const target = cmd.target === undefined || cmd.target === null ? null : rp(cmd.target);
        if (kind === "market") {
          const refPrice = rp(bar.close);
          const err = validateEntryBracket(side, refPrice, stop, target);
          if (err) {
            lastRejection = err;
            return;
          }
          fill(side, qty, bar.close, bar, index, { kind: "market", stop, target });
          return;
        }
        const price = rp(cmd.price ?? NaN);
        if (!Number.isFinite(price) || price <= 0) {
          lastRejection = "委托价必须是大于 0 的数字";
          return;
        }
        const err = validateEntryBracket(side, price, stop, target);
        if (err) {
          lastRejection = err;
          return;
        }
        working.push({
          id: cmd.id,
          side,
          kind,
          qty,
          price,
          stop,
          target,
          created_index: index,
          created_bar_ts: bar.ts,
        });
        return;
      }
      case "close": {
        if (!position) return;
        let requested = position.qty;
        if (cmd.qty !== undefined && cmd.qty !== null) {
          if (typeof cmd.qty !== "number" || !Number.isFinite(cmd.qty) || cmd.qty <= 0) {
            lastRejection = "平仓数量无效";
            return;
          }
          // Partial closes respect the lot step, while a request for the full position
          // closes any odd-lot remainder so positions never leave unclosable dust.
          requested = cmd.qty >= position.qty - EPS ? position.qty : normalizeQtyStep(cmd.qty);
        }
        const qty = roundQty(Math.min(position.qty, requested));
        if (qty <= 0) {
          lastRejection = "平仓数量无效";
          return;
        }
        const exitSide: Side = position.side === "buy" ? "sell" : "buy";
        fill(exitSide, qty, bar.close, bar, index, { kind: "close" });
        return;
      }
      case "bracket": {
        if (!position) return;
        const nextStop = cmd.stop !== undefined ? (cmd.stop === null ? null : rp(cmd.stop)) : position.stop;
        const nextTarget = cmd.target !== undefined ? (cmd.target === null ? null : rp(cmd.target)) : position.target;
        const err = validatePositionBracket(position.side, rp(bar.close), nextStop, nextTarget);
        if (err) {
          lastRejection = err;
          return;
        }
        position.stop = nextStop;
        position.target = nextTarget;
        return;
      }
      case "cancel": {
        working = working.filter((o) => o.id !== cmd.order_id);
        return;
      }
      case "modify": {
        const order = working.find((o) => o.id === cmd.order_id);
        if (order && typeof cmd.price === "number" && Number.isFinite(cmd.price) && rp(cmd.price) > 0) {
          order.price = rp(cmd.price);
        }
        return;
      }
      case "reset_stats": {
        // Zero-out statistics and realized P&L while keeping any open position
        // and working orders: a deterministic "new stats period" marker.
        // Entry fills of the still-open position instance stay as chart markers.
        const curPosId = position?.posId;
        const curSide = position?.side;
        const keptEntries = curPosId !== undefined && curSide
          ? fills.filter((f) => f.action === "entry" && f.position_side === curSide && f.posId === curPosId)
          : [];
        history = [];
        fills = keptEntries.map((f, i) => ({ ...f, id: `f${i + 1}` }));
        balance = PAPER_INITIAL_BALANCE;
        statsCache = null;
        equityCurve = [{ bar_ts: bar.ts, value: PAPER_INITIAL_BALANCE }];
        return;
      }
      default:
        return;
    }
  };

  /** Gap / open handling: anything already beyond its trigger fills at the open. */
  const processOpen = (bar: Bar, index: number): void => {
    const failed = new Set<string>();
    const maxIter = working.length * 4 + 1000;
    for (let iter = 0; iter < maxIter; iter++) {
      const hits = collectTriggers().filter(
        (t) =>
          !failed.has(triggerKey(t)) &&
          (triggersOnRise(t) ? bar.open >= t.price - EPS : bar.open <= t.price + EPS)
      );
      if (hits.length === 0) return;
      hits.sort((a, b) => triggerRank(a) - triggerRank(b));
      const chosen = hits[0];
      const beforeWorking = working.length;
      const beforePos = position;
      const beforeQty = position ? position.qty : 0;
      executeTrigger(chosen, bar.open, bar, index);
      const afterQty = position ? position.qty : 0;
      if (working.length === beforeWorking && position === beforePos && afterQty >= beforeQty - EPS) {
        failed.add(triggerKey(chosen));
      }
    }
  };

  /** Nearest trigger level crossed while price moves monotonically from -> to. */
  const pickMoveHit = (
    list: Trigger[],
    from: number,
    to: number,
    failed: Set<string>
  ): { trigger: Trigger; price: number } | null => {
    if (to > from + EPS) {
      let best = Infinity;
      let cands: Trigger[] = [];
      for (const t of list) {
        if (!triggersOnRise(t) || failed.has(triggerKey(t))) continue;
        if (t.price >= from - EPS && t.price <= to + EPS) {
          if (t.price < best - EPS) {
            best = t.price;
            cands = [t];
          } else if (Math.abs(t.price - best) <= EPS) {
            cands.push(t);
          }
        }
      }
      if (cands.length === 0) return null;
      cands.sort((a, b) => triggerRank(a) - triggerRank(b));
      return { trigger: cands[0], price: best };
    }
    if (to < from - EPS) {
      let best = -Infinity;
      let cands: Trigger[] = [];
      for (const t of list) {
        if (triggersOnRise(t) || failed.has(triggerKey(t))) continue;
        if (t.price <= from + EPS && t.price >= to - EPS) {
          if (t.price > best + EPS) {
            best = t.price;
            cands = [t];
          } else if (Math.abs(t.price - best) <= EPS) {
            cands.push(t);
          }
        }
      }
      if (cands.length === 0) return null;
      cands.sort((a, b) => triggerRank(a) - triggerRank(b));
      return { trigger: cands[0], price: best };
    }
    return null;
  };

  const processMove = (bar: Bar, index: number, fromRaw: number, to: number): void => {
    let from = fromRaw;
    const failed = new Set<string>();
    const maxIter = working.length * 4 + 1000;
    for (let iter = 0; iter < maxIter; iter++) {
      const hit = pickMoveHit(collectTriggers(), from, to, failed);
      if (!hit) return;
      const beforeWorking = working.length;
      const beforePos = position;
      const beforeQty = position ? position.qty : 0;
      executeTrigger(hit.trigger, hit.price, bar, index);
      const afterQty = position ? position.qty : 0;
      if (working.length === beforeWorking && position === beforePos && afterQty >= beforeQty - EPS) {
        failed.add(triggerKey(hit.trigger));
      }
      from = hit.price;
    }
  };

  const checkForcedLiquidation = (bar: Bar, index: number): void => {
    const pos = position;
    if (!pos) return;
    const margin = marginFor(pos.avg, pos.qty);
    if (margin <= 0) return;
    const equity = round2(balance + unrealizedAt(bar.close));
    if (equity / margin < MAINTENANCE_MARGIN_RATIO) {
      const exitSide: Side = pos.side === "buy" ? "sell" : "buy";
      fill(exitSide, pos.qty, bar.close, bar, index, { kind: "liquidation" }, true);
    }
  };

  const evaluate = (cursorIndex: number): TradingResult => {
    const end = n === 0 ? -1 : Math.max(0, Math.min(Math.floor(cursorIndex), n - 1));
    if (end < processedEnd) reset();
    for (let i = nextIndex; i <= end; i++) {
      const bar = bars[i];
      processOpen(bar, i);
      // Up bar: open -> low -> high -> close. Down bar: open -> high -> low -> close.
      const first = bar.close >= bar.open ? bar.low : bar.high;
      const second = bar.close >= bar.open ? bar.high : bar.low;
      let cursorPrice = bar.open;
      for (const point of [first, second, bar.close]) {
        processMove(bar, i, cursorPrice, point);
        cursorPrice = point;
      }
      const cmds = commandsByIndex.get(i);
      if (cmds) {
        for (const cmd of cmds) applyCommand(cmd, bar, i);
      }
      checkForcedLiquidation(bar, i);
    }
    nextIndex = end + 1;
    processedEnd = end;

    /* ---------------- Snapshot views ---------------- */

    const lastBar = end >= 0 ? bars[end] : null;
    const lastPrice = lastBar ? lastBar.close : null;

    let positionView: OpenPositionView | null = null;
    const pos = readPosition();
    if (pos && lastPrice !== null) {
      const dir = pos.side === "buy" ? 1 : -1;
      const upnl = round2((lastPrice - pos.avg) * dir * pos.qty * multiplier);
      const margin = marginFor(pos.avg, pos.qty);
      const riskAmount = pos.stop !== null ? round2(Math.abs(pos.avg - pos.stop) * pos.qty * multiplier) : null;
      const rewardAmount = pos.target !== null ? round2(Math.abs(pos.target - pos.avg) * pos.qty * multiplier) : null;
      positionView = {
        side: pos.side,
        qty: pos.qty,
        avg_price: pos.avg,
        last_price: lastPrice,
        stop: pos.stop,
        target: pos.target,
        unrealized_pnl: upnl,
        unrealized_pct: pos.avg > 0 ? round2(((lastPrice - pos.avg) / pos.avg) * 100 * dir) : 0,
        margin,
        risk_amount: riskAmount,
        reward_amount: rewardAmount,
        rr: riskAmount !== null && riskAmount > 0 && rewardAmount !== null ? round2(rewardAmount / riskAmount) : null,
        opened_bar_ts: pos.opened_bar_ts,
        bars_held: end - pos.opened_index,
        session: pos.session,
      };
    }

    const orders: WorkingOrderView[] = readWorking().map((o) => ({
      id: o.id,
      side: o.side,
      kind: o.kind,
      qty: o.qty,
      price: o.price,
      stop: o.stop,
      target: o.target,
      created_bar_ts: o.created_bar_ts,
      distance: lastPrice !== null ? rp(o.price - lastPrice) : 0,
      distance_pct: lastPrice ? round2(((o.price - lastPrice) / lastPrice) * 100) : 0,
    }));

    const realizedPnl = round2(balance - PAPER_INITIAL_BALANCE);
    const unrealizedRaw = positionView ? positionView.unrealized_pnl : 0;
    const equity = round2(balance + unrealizedRaw);
    const marginUsed = positionView ? positionView.margin : 0;
    const freeMargin = round2(equity - marginUsed);

    if (!statsCache) statsCache = computeStats(history);
    const stats = statsCache;

    const account: PaperAccount = {
      initial_balance: PAPER_INITIAL_BALANCE,
      leverage,
      currency: accountCurrency,
      balance,
      equity,
      realized_pnl: realizedPnl,
      unrealized_pnl: unrealizedRaw,
      margin_used: marginUsed,
      free_margin: freeMargin,
      margin_level: marginUsed > 0 ? round2((equity / marginUsed) * 100) : null,
      total_return_pct: round2(((equity - PAPER_INITIAL_BALANCE) / PAPER_INITIAL_BALANCE) * 100),
      max_drawdown: stats.max_drawdown,
      max_drawdown_pct: stats.max_drawdown_pct,
    };

    if (
      !curveSnapshotCache ||
      curveSnapshotCache.source !== equityCurve ||
      curveSnapshotCache.len !== equityCurve.length
    ) {
      curveSnapshotCache = {
        source: equityCurve,
        len: equityCurve.length,
        snapshot: equityCurve.map((p) => ({ ...p })),
      };
    }

    return {
      account,
      position: positionView,
      orders,
      fills: [...fills],
      history: [...history],
      stats,
      equity_curve: curveSnapshotCache.snapshot,
      last_price: lastPrice,
      last_bar_ts: lastBar ? lastBar.ts : null,
      cursor_index: end,
      last_rejection: lastRejection,
      multiplier,
    };
  };

  const evaluator: TradingEvaluator = Object.assign(evaluate, {
    updateCommands(next: TradeCommand[]): void {
      const nextSigs = next.map((c) => JSON.stringify(c));
      const unchanged =
        nextSigs.length === commandSignatures.length &&
        nextSigs.every((sig, i) => sig === commandSignatures[i]);
      if (unchanged) return;
      rebuildCommandMap(next);
      reset();
    },
  });

  return evaluator;
}

/** One-shot API retained for imports, exports and deterministic regression tests. */
export function evaluateTrading(
  commands: TradeCommand[],
  bars: Bar[],
  cursorIndex: number,
  opts?: TradingOptions
): TradingResult {
  return createTradingEvaluator(commands, bars, opts)(cursorIndex);
}

/* ------------------------------------------------------------------ */
/* Statistics                                                          */
/* ------------------------------------------------------------------ */

function emptySideStat(): SideStat {
  return { trades: 0, wins: 0, losses: 0, win_rate: null, net_pnl: 0, total_r: 0, rCount: 0, avg_r: null };
}

function accumulateSide(stat: SideStat, t: ClosedTrade): void {
  stat.trades += 1;
  if (t.pnl > 0) stat.wins += 1;
  else if (t.pnl < 0) stat.losses += 1;
  stat.net_pnl = round2(stat.net_pnl + t.pnl);
  if (t.r_multiple !== null) stat.rCount += 1;
  stat.total_r = round2(stat.total_r + (t.r_multiple ?? 0));
}

function finalizeSide(stat: SideStat): void {
  const decided = stat.wins + stat.losses;
  stat.win_rate = decided > 0 ? stat.wins / decided : null;
  stat.avg_r = stat.rCount > 0 ? round2(stat.total_r / stat.rCount) : null;
}

export function computeStats(history: ClosedTrade[]): TradingStats {
  let winsCount = 0;
  let lossesCount = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let netPnl = 0;
  let totalR = 0;
  let rCount = 0;
  let totalVolume = 0;
  let largestWin: number | null = null;
  let largestLoss: number | null = null;

  const bySide: Record<Side, SideStat> = { buy: emptySideStat(), sell: emptySideStat() };
  const bySession: Record<string, SideStat> = {};

  for (const t of history) {
    if (t.pnl > 0) {
      winsCount += 1;
      grossProfit += t.pnl;
      if (largestWin === null || t.pnl > largestWin) largestWin = t.pnl;
    } else if (t.pnl < 0) {
      lossesCount += 1;
      grossLoss += t.pnl;
      if (largestLoss === null || t.pnl < largestLoss) largestLoss = t.pnl;
    }
    netPnl += t.pnl;
    totalR += t.r_multiple ?? 0;
    if (t.r_multiple !== null) rCount += 1;
    totalVolume += t.qty;

    accumulateSide(bySide[t.position_side], t);
    if (!bySession[t.session]) bySession[t.session] = emptySideStat();
    accumulateSide(bySession[t.session], t);
  }

  finalizeSide(bySide.buy);
  finalizeSide(bySide.sell);
  Object.values(bySession).forEach(finalizeSide);

  grossProfit = round2(grossProfit);
  const grossLossAbs = round2(Math.abs(grossLoss));
  netPnl = round2(netPnl);
  totalR = round2(totalR);
  const breakeven = history.length - winsCount - lossesCount;
  const decided = winsCount + lossesCount;

  // Realized equity curve drawdown.
  let bal = PAPER_INITIAL_BALANCE;
  let peak = PAPER_INITIAL_BALANCE;
  let maxDd = 0;
  let maxDdPct = 0;
  for (const t of history) {
    bal = round2(bal + t.pnl);
    if (bal > peak) peak = bal;
    const dd = round2(peak - bal);
    if (dd > maxDd) maxDd = dd;
    if (peak > 0) {
      const ddPct = (dd / peak) * 100;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
    }
  }

  return {
    trades: history.length,
    wins: winsCount,
    losses: lossesCount,
    breakeven,
    win_rate: decided > 0 ? winsCount / decided : null,
    net_pnl: netPnl,
    gross_profit: grossProfit,
    gross_loss: grossLossAbs,
    profit_factor: grossLossAbs > 0 ? round2(grossProfit / grossLossAbs) : null,
    avg_win: winsCount > 0 ? round2(grossProfit / winsCount) : null,
    avg_loss: lossesCount > 0 ? round2(grossLossAbs / lossesCount) : null,
    payoff_ratio:
      winsCount > 0 && lossesCount > 0 && grossLossAbs > 0
        ? round2(grossProfit / winsCount / (grossLossAbs / lossesCount))
        : null,
    expectancy: history.length > 0 ? round2(netPnl / history.length) : null,
    largest_win: largestWin !== null ? round2(largestWin) : null,
    largest_loss: largestLoss !== null ? round2(largestLoss) : null,
    max_drawdown: round2(maxDd),
    max_drawdown_pct: round2(maxDdPct),
    total_volume: roundQty(totalVolume),
    total_r: totalR,
    avg_r: rCount > 0 ? round2(totalR / rCount) : null,
    by_side: bySide,
    by_session: bySession,
  };
}

/* ------------------------------------------------------------------ */
/* Suggestions & validation                                            */
/* ------------------------------------------------------------------ */

function atrOfBar(bar: Bar): number {
  const atr = bar.atr;
  if (typeof atr === "number" && atr > 0) return atr;
  return Math.max(bar.high - bar.low, 0.5);
}

/** Default bracket around a market entry: 0.8x ATR stop and `rr`x reward. */
export function suggestBracketPrices(
  side: Side,
  entry: number,
  bar: Bar | null,
  rr = 2,
  decimals = 2
): { stop: number; target: number } {
  const dist = Math.max(0.5, roundPrice((bar ? atrOfBar(bar) : 5) * 0.8, decimals));
  const dir = side === "buy" ? 1 : -1;
  return {
    stop: roundPrice(entry - dir * dist, decimals),
    target: roundPrice(entry + dir * dist * rr, decimals),
  };
}

/** Default price for a pending order: 0.5x ATR away from the current close. */
export function suggestPendingPrice(
  side: Side,
  kind: PendingKind,
  current: number,
  bar: Bar | null,
  decimals = 2
): number {
  const offset = Math.max(0.5, roundPrice((bar ? atrOfBar(bar) : 5) * 0.5, decimals));
  const buy = side === "buy";
  if (kind === "limit") return roundPrice(buy ? current - offset : current + offset, decimals);
  return roundPrice(buy ? current + offset : current - offset, decimals);
}

export function validateEntryBracket(side: Side, entry: number, stop: number | null, target: number | null): string | null {
  if (!Number.isFinite(entry) || entry <= 0) return "开仓价必须是大于 0 的数字";
  if (stop !== null) {
    if (!Number.isFinite(stop) || stop <= 0) return "止损价必须是大于 0 的数字";
    if (side === "buy" && !(stop < entry)) return "买入（做多）的止损价必须低于开仓价";
    if (side === "sell" && !(stop > entry)) return "卖出（做空）的止损价必须高于开仓价";
  }
  if (target !== null) {
    if (!Number.isFinite(target) || target <= 0) return "止盈价必须是大于 0 的数字";
    if (side === "buy" && !(target > entry)) return "买入（做多）的止盈价必须高于开仓价";
    if (side === "sell" && !(target < entry)) return "卖出（做空）的止盈价必须低于开仓价";
  }
  return null;
}

export function validatePendingPrice(
  side: Side,
  kind: PendingKind,
  price: number,
  current: number,
  _decimals = 2
): string | null {
  if (!Number.isFinite(price) || price <= 0) return "委托价必须是大于 0 的数字";
  if (kind === "limit") {
    if (side === "buy" && !(price < current)) return "买入限价必须低于当前价（想立即成交请直接用 BUY 市价买入）";
    if (side === "sell" && !(price > current)) return "卖出限价必须高于当前价（想立即成交请直接用 SELL 市价卖出）";
  } else {
    if (side === "buy" && !(price > current)) return "买入止损（突破买入）必须高于当前价";
    if (side === "sell" && !(price < current)) return "卖出止损（跌破卖出）必须低于当前价";
  }
  return null;
}

export function validatePositionBracket(
  positionSide: Side,
  current: number,
  stop: number | null,
  target: number | null
): string | null {
  if (!Number.isFinite(current) || current <= 0) return "当前价无效";
  if (stop !== null) {
    if (!Number.isFinite(stop) || stop <= 0) return "止损价必须是大于 0 的数字";
    if (positionSide === "buy" && !(stop < current)) return "多头持仓的止损价必须低于当前价";
    if (positionSide === "sell" && !(stop > current)) return "空头持仓的止损价必须高于当前价";
  }
  if (target !== null) {
    if (!Number.isFinite(target) || target <= 0) return "止盈价必须是大于 0 的数字";
    if (positionSide === "buy" && !(target > current)) return "多头持仓的止盈价必须高于当前价";
    if (positionSide === "sell" && !(target < current)) return "空头持仓的止盈价必须低于当前价";
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

const STORAGE_KEY = "gold-pa-replay-trading-v2";

/** Commands are scoped per instrument so switching symbols never leaks trades. */
export function tradeCommandsStorageKey(symbol: string): string {
  return `${STORAGE_KEY}:${(symbol || "XAUUSD").toUpperCase()}`;
}

function getStorage(): Storage | undefined {
  try {
    const g = globalThis as unknown as { window?: { localStorage?: Storage }; localStorage?: Storage };
    if (g.window && g.window.localStorage) return g.window.localStorage;
    return g.localStorage;
  } catch {
    return undefined;
  }
}

function isPositiveFiniteOrUndefined(v: unknown): boolean {
  return v === undefined || (typeof v === "number" && Number.isFinite(v) && v > 0);
}

function isBracketFieldValid(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === "number" && Number.isFinite(v) && v > 0);
}

function parseCommandList(raw: string | null): TradeCommand[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is TradeCommand => {
      if (!x || typeof x !== "object") return false;
      const c = x as Partial<TradeCommand>;
      if (typeof c.id !== "string" || typeof c.bar_ts !== "string" || typeof c.created_at !== "string") return false;
      if (
        c.type !== "place" &&
        c.type !== "close" &&
        c.type !== "bracket" &&
        c.type !== "cancel" &&
        c.type !== "modify" &&
        c.type !== "reset_stats"
      ) {
        return false;
      }
      if (!isPositiveFiniteOrUndefined(c.qty) || !isPositiveFiniteOrUndefined(c.price)) return false;
      if (!isBracketFieldValid(c.stop) || !isBracketFieldValid(c.target)) return false;
      if (c.type === "place") {
        if (c.side !== "buy" && c.side !== "sell") return false;
        if (typeof c.qty !== "number" || !Number.isFinite(c.qty) || c.qty <= 0) return false;
        if (c.kind !== undefined && c.kind !== "market" && c.kind !== "limit" && c.kind !== "stop") return false;
        if (c.kind !== undefined && c.kind !== "market" && (typeof c.price !== "number" || c.price <= 0)) return false;
      }
      return true;
    });
  } catch {
    return [];
  }
}

export function loadTradeCommands(symbol = "XAUUSD"): TradeCommand[] {
  try {
    const storage = getStorage();
    if (!storage) return [];
    const key = tradeCommandsStorageKey(symbol);
    const raw = storage.getItem(key);
    if (raw) return parseCommandList(raw);
    // One-time migration: the pre-v0.13.0 store was a single global list.
    const legacy = storage.getItem(STORAGE_KEY);
    if (legacy && symbol.toUpperCase() === "XAUUSD") {
      const commands = parseCommandList(legacy);
      storage.setItem(key, JSON.stringify(commands));
      storage.removeItem(STORAGE_KEY);
      return commands;
    }
    return [];
  } catch {
    return [];
  }
}

export function saveTradeCommands(commands: TradeCommand[], symbol = "XAUUSD"): boolean {
  try {
    const storage = getStorage();
    if (!storage) return false;
    storage.setItem(tradeCommandsStorageKey(symbol), JSON.stringify(commands));
    return true;
  } catch {
    // storage unavailable (private mode / quota) — keep in-memory state only
    return false;
  }
}

export function makeCommandId(): string {
  return `cmd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/* ------------------------------------------------------------------ */
/* Labels & export                                                     */
/* ------------------------------------------------------------------ */

export function sideCN(side: Side): string {
  return side === "buy" ? "买入" : "卖出";
}

export function positionSideCN(side: Side): string {
  return side === "buy" ? "多头" : "空头";
}

export function closeReasonCN(reason: CloseReason): string {
  switch (reason) {
    case "sl":
      return "止损";
    case "tp":
      return "止盈";
    case "reverse":
      return "反手";
    case "order":
      return "挂单成交";
    case "liquidation":
      return "强平";
    default:
      return "手动平仓";
  }
}

export function fillReasonCN(reason: FillReason): string {
  switch (reason) {
    case "market":
      return "市价成交";
    case "limit":
      return "限价成交";
    case "stop":
      return "止损委托成交";
    case "close":
    case "manual":
      return "手动平仓";
    case "sl":
      return "止损";
    case "tp":
      return "止盈";
    case "reverse":
      return "反手";
    case "order":
      return "挂单成交";
    case "liquidation":
      return "强平";
    default:
      return String(reason);
  }
}

export function orderKindCN(kind: PendingKind): string {
  return kind === "limit" ? "限价" : "止损";
}

export function tradesToCsv(
  history: ClosedTrade[],
  opts?: { currency?: string; qtyUnit?: string; priceDecimals?: number }
): string {
  const currency = opts?.currency ?? "USD";
  const qtyUnit = opts?.qtyUnit ?? "盎司";
  const priceDecimals = opts?.priceDecimals !== undefined && Number.isFinite(opts.priceDecimals)
    ? Math.max(0, Math.min(10, Math.floor(opts.priceDecimals)))
    : 2;
  const header = [
    "序号",
    "开仓时间(北京时间)",
    "平仓时间(北京时间)",
    "方向",
    `数量(${qtyUnit})`,
    "开仓均价",
    "平仓价",
    "平仓原因",
    "持有K线",
    `盈亏(${currency})`,
    "盈亏(%)",
    "R倍数",
    "时段",
  ];
  const rows = history.map((t, i) =>
    [
      String(i + 1),
      t.entry_bar_ts,
      t.exit_bar_ts,
      t.position_side === "buy" ? "多" : "空",
      String(t.qty),
      t.entry_avg.toFixed(priceDecimals),
      t.exit_price.toFixed(priceDecimals),
      closeReasonCN(t.reason),
      String(t.bars_held),
      t.pnl.toFixed(2),
      t.pnl_pct.toFixed(2),
      t.r_multiple !== null ? t.r_multiple.toFixed(2) : "",
      t.session,
    ]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(",")
  );
  return "\uFEFF" + [header.map((h) => `"${h}"`).join(","), ...rows].join("\r\n");
}
