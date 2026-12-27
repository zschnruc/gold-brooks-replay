import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fmtDateTime } from "../src/lib/format.ts";

test("bar time formatter keeps the full year across years", () => {
  assert.equal(fmtDateTime("2025-12-31 23:55"), "2025-12-31 23:55");
  assert.equal(fmtDateTime("2026-01-01 09:00"), "2026-01-01 09:00");
});

test("K-line hover tooltip and crosshair time label both include the year", () => {
  const source = readFileSync(new URL("../src/components/ChartPanel.tsx", import.meta.url), "utf8");
  assert.match(source, /<span>\{fmtDateTime\(hover\.bar\.ts\)\}<\/span>/);
  assert.match(source, /timeFormatter: \(time: Time\) => fmtDateTime\(new Date\(timeMapRef\.current\.toReal\(Number\(time\)\) \* 1000\)\)/);
});
