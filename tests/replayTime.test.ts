import test from "node:test";
import assert from "node:assert/strict";
import { findReplayTime, toReplayInputValue } from "../src/lib/replayTime.ts";
import type { Bar } from "../src/types.ts";

function bar(ts: string): Bar {
  return {
    ts,
    open: 1,
    high: 2,
    low: 0.5,
    close: 1.5,
    volume: 10,
    session_date: ts.slice(0, 10),
    is_complete: true,
    ema20: null,
    bar_type: null,
    bar_type_zh: null,
    market_cycle: null,
  };
}

const bars = [
  bar("2026-12-02T01:00:00.000Z"),
  bar("2026-12-02T01:05:00.000Z"),
  bar("2026-12-02T01:10:00.000Z"),
];

test("datetime-local values use Beijing wall time", () => {
  assert.equal(toReplayInputValue(bars[0].ts), "2026-12-02T09:00");
});

test("exact requested time starts at that bar", () => {
  assert.deepEqual(findReplayTime(bars, "2026-12-02T09:05"), { status: "ok", index: 1, exact: true });
});

test("a non-trading time selects the next actual bar", () => {
  assert.deepEqual(findReplayTime(bars, "2026-12-02T09:03"), { status: "ok", index: 1, exact: false });
});

test("times outside the available range are rejected", () => {
  assert.equal(findReplayTime(bars, "2026-12-02T08:59").status, "before");
  assert.equal(findReplayTime(bars, "2026-12-02T09:11").status, "after");
  assert.equal(findReplayTime([], "2026-12-02T09:00").status, "before");
});

test("empty and impossible dates are rejected", () => {
  assert.equal(findReplayTime(bars, "").status, "empty");
  assert.equal(findReplayTime(bars, "2026-02-30T09:00").status, "invalid");
  assert.equal(findReplayTime(bars, "not-a-date").status, "invalid");
});
