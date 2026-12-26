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

test("transport bar only keeps step-back / play / step-forward buttons", () => {
  const transport = bar.slice(bar.indexOf('<div className="replay-transport"'), bar.indexOf('<label className="replay-speed"'));
  assert.equal((transport.match(/<button/g) || []).length, 3);
  assert.doesNotMatch(transport, /SkipBackIcon|SkipForwardIcon/);
  assert.doesNotMatch(transport, /回到第一根|跳到最后一根/);
  assert.match(transport, /title="上一根（←）"/);
  assert.match(transport, /className="replay-btn replay-play"/);
  assert.match(transport, /title="下一根（→）"/);
  // Still reachable by dragging the scrubber.
  assert.match(bar, /type="range"/);
});
