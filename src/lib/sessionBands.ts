/**
 * Intraday session bands for chart annotations ("时段色带").
 *
 *   CN futures : day (日盘) / night (夜盘)
 *   Spot gold  : asian (亚盘) / european (欧盘) / us (美盘)
 *
 * Bars already carry `gold_session` (classified from Beijing wall-clock
 * windows in tvData.ts). Here consecutive bars of the same session are
 * grouped into continuous bands so the chart can shade each session and
 * print one label with its clock range:
 *
 *   - gaps up to SESSION_BRIDGE_GAP_MIN stay inside one band, which covers
 *     the CN futures morning break (10:15–10:30) and lunch break
 *     (11:30–13:30); gold bars are a continuous 5-minute stream;
 *   - a different session, a bar with no session, or a longer gap starts a
 *     new band (e.g. Friday day session -> Monday day session, or a
 *     contract without a night session).
 *
 * Clock labels: TradingVue stamps CN futures bars at bar END (09:05 is the
 * 09:00–09:05 bar, 15:00 closes the day, 21:05 opens the night, 02:30 is
 * the last night bar) and spot gold bars at bar START (09:00 opens the
 * Asian session, 21:30/22:30 opens the US session). The session name tells
 * which market a band belongs to, so the displayed range is expanded to the
 * real session bounds: futures 09:00–15:00 / 21:00–02:30, gold
 * 09:00–15:00 / 15:00–21:30 / 21:30–05:00.
 */
import type { Bar, GoldSession } from "../types";

export type SessionTone = "day" | "night" | "asian" | "european" | "us";

export const SESSION_BAND_META: Record<SessionTone, { label: string; hint: string }> = {
  day: { label: "日盘", hint: "国内期货日盘 09:00–15:00（含 10:15–10:30 小节休、11:30–13:30 午休）" },
  night: { label: "夜盘", hint: "国内期货夜盘 21:00 起至次日凌晨（各品种收盘时间不同，如 23:00 / 01:00 / 02:30）" },
  asian: { label: "亚盘", hint: "现货黄金亚盘 09:00–15:00（北京时间）" },
  european: { label: "欧盘", hint: "现货黄金欧盘 15:00 起（夏令时至 21:30，冬令时至 22:30，北京时间）" },
  us: { label: "美盘", hint: "现货黄金美盘：夏令时 21:30–04:00，冬令时 22:30–05:00（北京时间）" },
};

/** Max gap (minutes) kept inside one band: bridges futures 10:15–10:30 and 11:30–13:30 breaks. */
export const SESSION_BRIDGE_GAP_MIN = 150;
/** TradingVue 5-minute bar width. */
export const SESSION_BAR_MIN = 5;

export interface SessionBand {
  /** Stable id for React keys: `${tone}-${startIdx}-${endIdx}`. */
  key: string;
  tone: SessionTone;
  /** Short name: 日盘 / 夜盘 / 亚盘 / 欧盘 / 美盘. */
  label: string;
  /** Beijing wall-clock range, e.g. "09:00–15:00" or "21:00–02:30". */
  timeRange: string;
  /** Index of the first bar (inclusive) of this band in the input array. */
  startIdx: number;
  /** Index of the last bar (inclusive) of this band in the input array. */
  endIdx: number;
}

function isTone(session: GoldSession | undefined): session is SessionTone {
  return session === "day" || session === "night" || session === "asian" || session === "european" || session === "us";
}

function isFuturesTone(tone: SessionTone): boolean {
  return tone === "day" || tone === "night";
}

/** "YYYY-MM-DD HH:MM" Beijing wall time -> unix milliseconds. */
function beijingKeyMs(ts: string): number {
  const [datePart, timePart] = ts.split(" ");
  if (!datePart || !timePart) return NaN;
  const [y, mo, d] = datePart.split("-").map(Number);
  const [h, mi] = timePart.split(":").map(Number);
  return Date.UTC(y, mo - 1, d, h, mi) - 8 * 3600 * 1000;
}

function hmToMin(hm: string): number {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}

function fmtHm(totalMin: number): string {
  const m = ((totalMin % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export interface SessionBandOptions {
  intervalMinutes?: number;
  /** True when bar.ts is the bar close stamp; false when it is the bar open stamp. */
  barEnd?: boolean;
  marketMode?: string;
}

/**
 * Group bars into continuous intraday session bands.
 * Bars with a null `gold_session` (盘间休市) are skipped and break the band.
 * Without opts, legacy inference applies (futures day/night treated as bar-end, gold bar-start, 5m width).
 */
export function buildSessionBands(bars: Bar[], opts?: SessionBandOptions): SessionBand[] {
  const out: SessionBand[] = [];
  const intervalMinutes = opts?.intervalMinutes && opts.intervalMinutes > 0 ? opts.intervalMinutes : SESSION_BAR_MIN;
  // Cover morning (15m) and lunch (120m) breaks inside a session-day without bridging overnight gaps.
  const bridgeMs = Math.max(SESSION_BRIDGE_GAP_MIN, intervalMinutes + 150) * 60 * 1000;
  let current: { tone: SessionTone; startIdx: number; endIdx: number } | null = null;

  const flush = () => {
    if (!current) return;
    const { tone, startIdx, endIdx } = current;
    const firstTs = bars[startIdx].ts;
    const lastTs = bars[endIdx].ts;
    const futures = isFuturesTone(tone);
    const barEnd = opts?.barEnd !== undefined ? opts.barEnd : futures;
    const firstMin = hmToMin(firstTs.slice(11, 16));
    const lastBarEndMin = hmToMin(lastTs.slice(11, 16)) + (barEnd ? 0 : intervalMinutes);
    const startMin = barEnd ? firstMin - intervalMinutes : firstMin;
    out.push({
      key: `${tone}-${startIdx}-${endIdx}`,
      tone,
      label: SESSION_BAND_META[tone].label,
      timeRange: `${fmtHm(startMin)}–${fmtHm(lastBarEndMin)}`,
      startIdx,
      endIdx,
    });
    current = null;
  };

  for (let i = 0; i < bars.length; i++) {
    const tone = bars[i].gold_session;
    if (!isTone(tone)) {
      flush();
      continue;
    }
    if (current && current.tone === tone) {
      const prevMs = beijingKeyMs(bars[current.endIdx].ts);
      const nextMs = beijingKeyMs(bars[i].ts);
      const gap = nextMs - prevMs;
      if (Number.isFinite(gap) && gap >= 0 && gap <= bridgeMs) {
        current.endIdx = i;
        continue;
      }
    }
    flush();
    current = { tone, startIdx: i, endIdx: i };
  }
  flush();
  return out;
}
