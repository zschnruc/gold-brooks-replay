import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { randomReplayIndex } from "../src/lib/replayRandom.ts";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const app = read("../src/standalone/StandaloneApp.tsx");
const bar = read("../src/components/ReplayBar.tsx");

test("random replay handles empty and single-bar datasets", () => {
  assert.equal(randomReplayIndex(0), null);
  assert.equal(randomReplayIndex(-1), null);
  assert.equal(randomReplayIndex(1), 0);
});

test("random replay covers every valid start but never picks the final bar", () => {
  assert.equal(randomReplayIndex(5, () => 0), 0);
  assert.equal(randomReplayIndex(5, () => 0.25), 1);
  assert.equal(randomReplayIndex(5, () => 0.5), 2);
  assert.equal(randomReplayIndex(5, () => 0.999999), 3);
  assert.equal(randomReplayIndex(5, () => 1), 3);
  for (let i = 0; i < 100; i++) {
    const index = randomReplayIndex(320)!;
    assert.ok(index >= 0 && index < 319);
  }
});

test("random replay tolerates invalid random sources", () => {
  assert.equal(randomReplayIndex(5, () => Number.NaN), 0);
  assert.equal(randomReplayIndex(5, () => -1), 0);
  assert.equal(randomReplayIndex(5.9, () => 0.99), 3);
});

test("random replay UI starts paused at the picked bar", () => {
  const start = app.indexOf("const startRandomReplay = useCallback(");
  const end = app.indexOf("\n  );", start);
  const body = app.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(body, /randomReplayIndex\(bars\.length\)/);
  assert.match(body, /setReplayIndex\(idx\)/);
  assert.match(body, /setReplayPlaying\(false\)/);
  assert.doesNotMatch(body, /setReplayPlaying\(true\)/);
  assert.match(body, /setReplayActive\(true\)/);
  assert.match(body, /setClickedBar\(picked\)/);
  assert.match(app, /onStartRandom=\{startRandomReplay\}/);
});

test("random replay button is available only when future bars exist", () => {
  assert.match(bar, /aria-label="随机选择 K 线回放"/);
  assert.match(bar, /onClick=\{onStartRandom\}/);
  assert.match(bar, /disabled=\{total < 2\}/);
  assert.match(bar, /随机回放/);
});
