/**
 * Publish the built single-file HTML to GitHub Pages (gh-pages branch).
 *
 *   npm run deploy      # build -> push gh-pages -> make sure Pages is enabled
 *
 * Layout on gh-pages is just `index.html` (a copy of gold-brooks-replay.html)
 * plus an empty `.nojekyll`, so the site URL serves the exact same portable
 * file that is committed to main.
 *
 * Auth: `GITHUB_TOKEN` env var, otherwise `gh auth token` (needs `repo` scope).
 * The repo is read from `git remote get-url origin` (ghproxy mirrors ok).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, "..");
const sourceFile = path.join(rootDir, "gold-brooks-replay.html");

function git(args, cwd = rootDir) {
  return execFileSync("git", args, { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function resolveRepo() {
  const url = git(["remote", "get-url", "origin"]);
  const m = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/.exec(url);
  if (!m) throw new Error(`cannot parse GitHub owner/repo from origin: ${url}`);
  return { owner: m[1], repo: m[2] };
}

function resolveToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  return execFileSync("gh", ["auth", "token"], { encoding: "utf-8" }).trim();
}

const redact = (text, token) => String(text).split(token).join("***");

async function api(token, method, url, body) {
  const res = await fetch(`https://api.github.com${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON error body */
  }
  return { ok: res.ok, status: res.status, json, text };
}

async function ensurePages(token, owner, repo) {
  const base = `/repos/${owner}/${repo}/pages`;
  const current = await api(token, "GET", base);
  if (current.status === 404) {
    const created = await api(token, "POST", base, { source: { branch: "gh-pages", path: "/" } });
    if (!created.ok && created.status !== 409) {
      throw new Error(`enable Pages failed (${created.status}): ${redact(created.text, token)}`);
    }
    return "enabled";
  }
  if (!current.ok) throw new Error(`read Pages config failed (${current.status}): ${redact(current.text, token)}`);
  const src = current.json?.source;
  if (src?.branch === "gh-pages" && src?.path === "/") return "already enabled";
  const updated = await api(token, "PUT", base, { source: { branch: "gh-pages", path: "/" } });
  if (!updated.ok) throw new Error(`update Pages config failed (${updated.status}): ${redact(updated.text, token)}`);
  return "switched source to gh-pages";
}

async function waitForLive(url, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { method: "HEAD", cache: "no-store" });
      if (res.ok) return true;
    } catch {
      /* still propagating */
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}

async function main() {
  if (!fs.existsSync(sourceFile)) {
    throw new Error("gold-brooks-replay.html not found — run `npm run build` first");
  }
  const { owner, repo } = resolveRepo();
  const token = resolveToken();
  const branch = "gh-pages";
  const authorName = git(["config", "user.name"]) || owner;
  const authorEmail = git(["config", "user.email"]) || `${owner}@users.noreply.github.com`;

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "gbr-pages-"));
  try {
    const html = fs.readFileSync(sourceFile);
    fs.writeFileSync(path.join(workDir, "index.html"), html);
    fs.writeFileSync(path.join(workDir, ".nojekyll"), "");

    git(["init", "-q", "-b", branch], workDir);
    git(["add", "index.html", ".nojekyll"], workDir);
    git(["-c", `user.name=${authorName}`, "-c", `user.email=${authorEmail}`, "commit", "-q", "-m", `deploy: gold-brooks-replay single-file HTML (${(html.length / 1024).toFixed(0)} KB)`], workDir);

    const remote = `https://x-access-token:${token}@github.com/${owner}/${repo}.git`;
    try {
      git(["push", "-q", "--force", remote, `${branch}:${branch}`], workDir);
    } catch (e) {
      const detail = redact(`${e.stdout || ""}${e.stderr || ""}${e.message || ""}`, token);
      throw new Error(`git push ${branch} failed: ${detail.trim()}`);
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  const state = await ensurePages(token, owner, repo);
  const siteUrl = `https://${owner.toLowerCase()}.github.io/${repo}/`;
  console.log(`pushed ${path.basename(sourceFile)} -> ${branch} (${owner}/${repo})`);
  console.log(`GitHub Pages: ${state}`);
  const live = await waitForLive(siteUrl);
  console.log(live ? `live: ${siteUrl}` : `published: ${siteUrl} (build still propagating, usually < 1 min)`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
