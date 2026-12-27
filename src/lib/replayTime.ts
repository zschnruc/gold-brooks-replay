import type { Bar } from "../types";
import { parseBarTimeMs } from "./format.ts";

const INPUT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const beijingInputFormatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Format an ISO instant for a datetime-local input in Beijing wall time. */
export function toReplayInputValue(ts: string): string {
  const parts = Object.fromEntries(
    beijingInputFormatter.formatToParts(new Date(parseBarTimeMs(ts))).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export type ReplayTimeLookup =
  | { status: "ok"; index: number; exact: boolean }
  | { status: "invalid" }
  | { status: "empty" }
  | { status: "before" }
  | { status: "after" };

/** Locate the first actual bar at or after a Beijing datetime-local value. */
export function findReplayTime(bars: readonly Bar[], value: string): ReplayTimeLookup {
  if (!value) return { status: "empty" };
  const match = INPUT_PATTERN.exec(value);
  if (!match) return { status: "invalid" };
  const targetMs = new Date(`${value}:00+08:00`).getTime();
  if (!Number.isFinite(targetMs) || toReplayInputValue(new Date(targetMs).toISOString()) !== value) {
    return { status: "invalid" };
  }
  if (!bars.length || targetMs < parseBarTimeMs(bars[0].ts)) return { status: "before" };
  if (targetMs > parseBarTimeMs(bars[bars.length - 1].ts)) return { status: "after" };

  let low = 0;
  let high = bars.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (parseBarTimeMs(bars[mid].ts) < targetMs) low = mid + 1;
    else high = mid;
  }
  return { status: "ok", index: low, exact: parseBarTimeMs(bars[low].ts) === targetMs };
}
