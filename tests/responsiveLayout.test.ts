import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const css = read("../src/styles.css");
const app = read("../src/standalone/StandaloneApp.tsx");
const html = read("../index.html");

function blockAfter(source: string, marker: string): string {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `expected to find ${marker}`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`unbalanced block for ${marker}`);
}

test("page shell is fluid on phones: viewport meta, no fixed desktop min-width, 100dvh", () => {
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1\.0, viewport-fit=cover"/);
  const shell = blockAfter(css, ".app-shell {");
  assert.doesNotMatch(shell, /min-width:\s*1120px/);
  assert.match(shell, /height:\s*100dvh/);
});

test("chart stage flexes so replay bar + trade dock always stay inside the window", () => {
  const stage = blockAfter(css, ".chart-stage {");
  assert.match(stage, /flex:\s*1 1 0/);
  assert.match(stage, /min-height:\s*0/);
  const maxBlock = blockAfter(css, ".app-shell.chart-maximized .topbar,");
  assert.match(maxBlock, /display:\s*none/);
  // Maximize only hides page chrome and the legend footer — never replay/dock.
  const maxRules = css.slice(css.indexOf(".app-shell.chart-maximized"), css.indexOf(".chart-card {", css.indexOf(".app-shell.chart-maximized")));
  assert.doesNotMatch(maxRules, /\.replay-bar/);
  assert.doesNotMatch(maxRules, /\.tv-dock/);
});

test("phone layout pins replay + ticket: ticket two-row grid, toast above ticket, footer hidden", () => {
  const phone = css.slice(css.indexOf("@media (max-width: 760px)"));
  assert.match(phone, /grid-template-areas:\s*\n?\s*"info info info info expand"\s*\n?\s*"qty bracket pending sell buy"/);
  assert.match(phone, /\.app-footer\s*\{[^}]*display:\s*none/s);
  assert.match(phone, /\.toast\s*\{[^}]*bottom:\s*calc\(132px \+ env\(safe-area-inset-bottom\)\)/s);
  assert.match(phone, /\.chart-footer-right\s*\{[^}]*display:\s*none/s);
});

test("short viewports compact chrome and hide non-essential rows", () => {
  assert.match(css, /@media \(max-height: 760px\)/);
  assert.match(css, /@media \(max-height: 560px\)/);
  const short = css.slice(css.indexOf("@media (max-height: 560px)"));
  assert.match(short, /\.app-footer,\s*\n?\s*\.chart-footer\s*\{[^}]*display:\s*none/s);
});

test("drawing toolbar and status hint share one row", () => {
  assert.match(app, /<div className="chart-tools">/);
  const tools = app.slice(app.indexOf('<div className="chart-tools">'), app.indexOf("<ChartPanel", app.indexOf('<div className="chart-tools">')));
  assert.match(tools, /className="filter-bar"/);
  assert.match(tools, /<DrawingToolbar/);
});

test("replay step buttons are enlarged and exit is separated from them on phones", () => {
  const btn = blockAfter(css, ".replay-btn {");
  assert.match(btn, /width:\s*34px/);
  assert.match(btn, /height:\s*34px/);
  const play = blockAfter(css, ".replay-btn.replay-play {");
  assert.match(play, /width:\s*36px/);
  assert.match(play, /height:\s*36px/);
  const phone = css.slice(css.indexOf("@media (max-width: 760px)"));
  assert.match(phone, /\.replay-btn\s*\{[^}]*width:\s*40px[^}]*height:\s*40px/s);
  assert.match(phone, /\.replay-btn\.replay-play\s*\{[^}]*width:\s*44px[^}]*height:\s*44px/s);
  // Exit sits alone at the far right of row 1; scrubber/readout/speed own row 2.
  assert.match(phone, /grid-template-areas:\s*\n?\s*"tag transport \. exit"\s*\n?\s*"readout scrub scrub speed"/);
  assert.match(phone, /\.replay-transport\s*\{[^}]*gap:\s*7px/s);
});
