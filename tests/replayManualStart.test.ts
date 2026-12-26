import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const app = read("../src/standalone/StandaloneApp.tsx");
const bar = read("../src/components/ReplayBar.tsx");

function callbackBody(source: string, name: string): string {
  const start = source.indexOf(`const ${name} = useCallback(`);
  assert.ok(start >= 0, `expected to find callback ${name}`);
  const end = source.indexOf("\n  );", start);
  assert.ok(end > start, `unbalanced callback ${name}`);
  return source.slice(start, end);
}

test("entering replay never auto-plays: both start buttons open paused", () => {
  for (const name of ["startReplay", "replayFromBar"]) {
    const body = callbackBody(app, name);
    assert.match(body, /setReplayPlaying\(false\)/, `${name} must open paused`);
    assert.doesNotMatch(body, /setReplayPlaying\(true\)/, `${name} must not auto-play`);
    assert.match(body, /setReplayActive\(true\)/);
  }
  // Only the explicit play toggle / effect path may start playback.
  const toggle = app.slice(app.indexOf("const toggleReplayPlay = useCallback("));
  assert.match(toggle.slice(0, toggle.indexOf("}, [")), /setReplayPlaying\(true\)/);
});

test("replay hints tell users playback is manual after entering replay", () => {
  assert.match(bar, /进入回放后默认暂停/);
  assert.match(bar, /点 ▶ 播放或按 → 手动逐根推进/);
  assert.match(app, /点击 K 线查看 OHLC 并选择回放起点/);
});
