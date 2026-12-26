import test from "node:test";
import assert from "node:assert/strict";
import { buildSessionBands, SESSION_BAND_META } from "../src/lib/sessionBands.ts";
import { CHART_LAYER_KEYS, DEFAULT_CHART_LAYERS } from "../src/lib/chartLayers.ts";
import { rowsToBars, type TvKlineRow } from "../src/standalone/tvData.ts";

const NOW_MS = Date.UTC(2026, 11, 26, 11, 0, 0); // 2026-12-26 19:00 Beijing

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** "YYYY-MM-DD HH:MM" (Beijing wall clock) + minutes -> same format. */
function addMinutes(key: string, minutes: number): string {
  const [d, t] = key.split(" ");
  const [y, mo, day] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, day, h, mi) + minutes * 60000);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())} ${pad2(dt.getUTCHours())}:${pad2(dt.getUTCMinutes())}`;
}

/** Inclusive list of 5-minute bar stamps from `start` to `end`. */
function every5m(start: string, end: string, skip: (key: string) => boolean = () => false): string[] {
  const out: string[] = [];
  for (let k = start; k <= end; k = addMinutes(k, 5)) {
    if (!skip(k)) out.push(k);
  }
  return out;
}

function rowsFor(keys: string[]): TvKlineRow[] {
  return keys.map((time, i) => ({
    time,
    open: 100 + i * 0.1,
    high: 101 + i * 0.1,
    low: 99 + i * 0.1,
    close: 100.5 + i * 0.1,
    volume: 1000 + i,
  }));
}

test("futures day band bridges morning break and lunch break into 日盘 09:00–15:00", () => {
  const keys = every5m(
    "2026-12-25 09:05",
    "2026-12-25 15:00",
    // 10:15–10:30 morning break, 11:30–13:30 lunch break (bars stamped at bar END)
    (k) => k > "2026-12-25 10:15" && k < "2026-12-25 10:35" || k > "2026-12-25 11:30" && k < "2026-12-25 13:35"
  );
  assert.ok(keys.includes("2026-12-25 09:05"));
  assert.ok(!keys.includes("2026-12-25 10:20"));
  assert.ok(!keys.includes("2026-12-25 12:00"));
  assert.ok(keys.includes("2026-12-25 15:00"));

  const bands = buildSessionBands(rowsToBars(rowsFor(keys), { athensGold: false, nowMs: NOW_MS }));
  assert.equal(bands.length, 1);
  assert.equal(bands[0].tone, "day");
  assert.equal(bands[0].label, "日盘");
  assert.equal(bands[0].timeRange, "09:00–15:00");
  assert.equal(bands[0].startIdx, 0);
  assert.equal(bands[0].endIdx, keys.length - 1);
});

test("futures night band crosses midnight as one 夜盘 21:00–02:30 band, then day starts a new 日盘 band", () => {
  const keys = [
    ...every5m("2026-12-24 21:05", "2026-12-25 02:30"),
    ...every5m("2026-12-25 09:05", "2026-12-25 09:30"),
  ];
  const bands = buildSessionBands(rowsToBars(rowsFor(keys), { athensGold: false, nowMs: NOW_MS }));
  assert.equal(bands.length, 2);
  assert.equal(bands[0].tone, "night");
  assert.equal(bands[0].label, "夜盘");
  assert.equal(bands[0].timeRange, "21:00–02:30");
  assert.equal(bands[0].startIdx, 0);
  assert.equal(keys[bands[0].endIdx], "2026-12-25 02:30");
  assert.equal(bands[1].tone, "day");
  assert.equal(bands[1].timeRange, "09:00–09:30");
  assert.equal(keys[bands[1].startIdx], "2026-12-25 09:05");
});

test("futures day bands split across overnight/holiday gaps (no night session) and null bars split nothing else", () => {
  const keys = [
    "2026-12-24 14:55",
    "2026-12-24 15:00",
    "2026-12-25 14:55",
    "2026-12-25 15:00",
  ];
  const bands = buildSessionBands(rowsToBars(rowsFor(keys), { athensGold: false, nowMs: NOW_MS }));
  assert.equal(bands.length, 2);
  assert.deepEqual(
    bands.map((b) => [b.tone, b.timeRange, b.startIdx, b.endIdx]),
    [
      ["day", "14:50–15:00", 0, 1],
      ["day", "14:50–15:00", 2, 3],
    ]
  );
});

test("gold bands: 亚盘 09:00–15:00, 欧盘 15:00–22:30, 美盘 22:30–05:00 with winter 05:00–06:00 break", () => {
  // 2026-12-25 is winter (US standard time): asian < 15:00, european < 22:30, us until 06:00.
  const keys = every5m("2026-12-25 09:00", "2026-12-26 05:00");
  const bars = rowsToBars(rowsFor(keys), { athensGold: true, nowMs: NOW_MS });
  const bands = buildSessionBands(bars);
  assert.deepEqual(
    bands.map((b) => [b.tone, b.label, b.timeRange]),
    [
      ["asian", "亚盘", "09:00–15:00"],
      ["european", "欧盘", "15:00–22:30"],
      ["us", "美盘", "22:30–05:00"],
    ]
  );
  assert.equal(bars[bands[0].startIdx].ts, "2026-12-25 09:00");
  assert.equal(bars[bands[0].endIdx].ts, "2026-12-25 14:55");
  assert.equal(bars[bands[1].startIdx].ts, "2026-12-25 15:00");
  assert.equal(bars[bands[1].endIdx].ts, "2026-12-25 22:25");
  assert.equal(bars[bands[2].startIdx].ts, "2026-12-25 22:30");
  assert.equal(bars[bands[2].endIdx].ts, "2026-12-26 04:55");
});

test("gold bands follow US DST: 欧盘 15:00–21:30, 美盘 21:30–04:00 in summer", () => {
  // 2026-07-01 is US daylight saving time.
  const keys = every5m("2026-07-01 09:00", "2026-07-02 04:55");
  const bands = buildSessionBands(rowsToBars(rowsFor(keys), { athensGold: true, nowMs: NOW_MS }));
  assert.deepEqual(
    bands.map((b) => [b.tone, b.timeRange]),
    [
      ["asian", "09:00–15:00"],
      ["european", "15:00–21:30"],
      ["us", "21:30–04:00"],
    ]
  );
});

test("null-session gold bars (盘间休市) produce no band and break adjacency; band keys are unique", () => {
  // 05:00–08:55 are between US close and Asian open in winter -> goldSessionFor returns null.
  const keys = [
    "2026-12-25 04:50",
    "2026-12-25 04:55",
    "2026-12-25 05:00",
    "2026-12-25 08:55",
    "2026-12-25 09:00",
    "2026-12-25 09:05",
  ];
  const bars = rowsToBars(rowsFor(keys), { athensGold: true, nowMs: NOW_MS });
  assert.deepEqual(bars.map((b) => b.gold_session), ["us", "us", null, null, "asian", "asian"]);
  const bands = buildSessionBands(bars);
  assert.deepEqual(
    bands.map((b) => [b.tone, b.timeRange, b.startIdx, b.endIdx]),
    [
      ["us", "04:50–05:00", 0, 1],
      ["asian", "09:00–09:10", 4, 5],
    ]
  );
  assert.equal(new Set(bands.map((b) => b.key)).size, bands.length);
});

test("session band metadata and chart layer defaults", () => {
  assert.deepEqual(Object.keys(SESSION_BAND_META).sort(), ["asian", "day", "european", "night", "us"]);
  assert.equal(SESSION_BAND_META.day.label, "日盘");
  assert.equal(SESSION_BAND_META.night.label, "夜盘");
  assert.equal(SESSION_BAND_META.asian.label, "亚盘");
  assert.equal(SESSION_BAND_META.european.label, "欧盘");
  assert.equal(SESSION_BAND_META.us.label, "美盘");
  assert.ok(CHART_LAYER_KEYS.includes("sessionBands"));
  assert.equal(DEFAULT_CHART_LAYERS.sessionBands, true);
  assert.equal(buildSessionBands([]).length, 0);
});
