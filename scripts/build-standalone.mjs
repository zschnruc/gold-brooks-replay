/**
 * Build the single-file HTML (replay + paper trading + drawing).
 *
 *   1. vite build -> dist-standalone
 *   2. inline the JS chunk + CSS into the HTML
 *   3. write ./gold-brooks-replay.html (one portable file)
 */
import { build } from "vite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, "..");
const outDir = path.join(rootDir, "dist-standalone");
const finalFile = path.join(rootDir, "gold-brooks-replay.html");

await build({ configFile: path.join(rootDir, "vite.config.ts"), logLevel: "warn" });

let html = fs.readFileSync(path.join(outDir, "index.html"), "utf-8");
const resolveAsset = (ref) => {
  const clean = ref.replace(/^\.\//, "").replace(/^\//, "");
  return path.join(outDir, clean);
};

const inlined = [];
html = html.replace(/<link\b[^>]*rel="stylesheet"[^>]*>/g, (tag) => {
  const href = /href="([^"]+)"/.exec(tag)?.[1];
  if (!href) return tag;
  const css = fs.readFileSync(resolveAsset(href), "utf-8").replace(/<\/style/gi, "<\\/style");
  inlined.push({ type: "css", bytes: Buffer.byteLength(css) });
  return `<style>\n${css}\n</style>`;
});

// modulepreload hints are meaningless once everything is inlined
html = html.replace(/<link\b[^>]*rel="modulepreload"[^>]*>\s*/g, "");

html = html.replace(/<script\b[^>]*src="([^"]+)"[^>]*>\s*<\/script>/g, (_tag, src) => {
  const js = fs.readFileSync(resolveAsset(src), "utf-8").replace(/<\/script/gi, "<\\/script");
  inlined.push({ type: "js", bytes: Buffer.byteLength(js) });
  return `<script type="module">\n${js}\n</script>`;
});

if (!inlined.some((x) => x.type === "js")) {
  throw new Error("standalone build: no JS bundle was inlined (unexpected Vite output)");
}
if (/\b(?:src|href)="\.?\/?assets\//.test(html)) {
  throw new Error("standalone build: leftover external asset reference in HTML");
}

fs.writeFileSync(finalFile, html, "utf-8");
const kb = (fs.statSync(finalFile).size / 1024).toFixed(0);
console.log(
  `single-file HTML -> ${finalFile} (${kb} KB; inlined: ${inlined.map((x) => `${x.type} ${(x.bytes / 1024).toFixed(0)}KB`).join(", ")})`
);
