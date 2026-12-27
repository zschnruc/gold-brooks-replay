/**
 * Publish GitHub Pages via the standard GitHub Actions workflow (`deploy-pages.yml`).
 *
 *   npm run deploy      # build -> archive gh-pages branch -> dispatch workflow -> poll run
 *
 * Pages keeps `build_type: "workflow"`, so pushing `gh-pages` only archives a copy
 * of the standalone HTML; the live site is updated by the `Deploy GitHub Pages`
 * workflow run on `main` triggered via workflow_dispatch. Commit and push `main`
 * before running `npm run deploy` so the workflow builds your latest HTML.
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
const WORKFLOW_FILE = "deploy-pages.yml";
const DEPLOY_BRANCH = "gh-pages";

function git(args, cwd = rootDir, envExtra) {
  const env = { ...process.env, ...envExtra };
  for (const key of Object.keys(env)) {
    if (key === "GIT_TRACE" || key.startsWith("GIT_TRACE_") || key === "GIT_CURL_VERBOSE") delete env[key];
  }
  if (envExtra?.GIT_CONFIG_VALUE_0) {
    env.GIT_TRACE = "0";
    env.GIT_TERMINAL_PROMPT = "0";
  }
  return execFileSync("git", args, {
    cwd,
    env,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function resolveRepo() {
  const url = git(["remote", "get-url", "origin"]);
  const m = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/.exec(url);
  if (!m) throw new Error(`cannot parse GitHub owner/repo from origin: ${url}`);
  return { owner: m[1], repo: m[2] };
}

function resolveToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  return execFileSync("gh", ["auth", "token"], { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

const redact = (text, token) => String(text).split(token).join("***");

async function api(token, method, url, body) {
  const res = await fetch(`https://api.github.com${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "gold-brooks-replay-deploy",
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
    const created = await api(token, "POST", base, { build_type: "workflow" });
    if (created.ok) return "enabled with build_type=workflow";
    if (created.status === 409 || created.status === 422) {
      const retry = await api(token, "GET", base);
      if (retry.ok && retry.json?.build_type === "workflow") return "already enabled (workflow build)";
      return `Pages create returned ${created.status}; left existing Pages source unchanged`;
    }
    throw new Error(`enable Pages failed (${created.status}): ${redact(created.text, token)}`);
  }
  if (!current.ok) throw new Error(`read Pages config failed (${current.status}): ${redact(current.text, token)}`);
  if (current.json?.build_type === "workflow") return "already workflow build";

  const updated = await api(token, "PUT", base, { build_type: "workflow" });
  if (updated.ok) return "switched build_type to workflow";
  if (updated.status === 409 || updated.status === 422) {
    const retry = await api(token, "GET", base);
    if (retry.ok && retry.json?.build_type === "workflow") return "already workflow build";
    return `Pages build_type update returned ${updated.status}; left Pages source unchanged (workflow still publishes via Actions)`;
  }
  throw new Error(`update Pages config failed (${updated.status}): ${redact(updated.text, token)}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function dispatchWorkflow(token, owner, repo) {
  const res = await api(
    token,
    "POST",
    `/repos/${owner}/${repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`,
    { ref: "main" },
  );
  if (res.status !== 204) {
    throw new Error(`workflow_dispatch failed (${res.status}): ${redact(res.text, token)}`);
  }
}

async function waitForWorkflowRun(token, owner, repo, dispatchedAtMs, timeoutMs = 6 * 60 * 1000) {
  const deadline = Date.now() + timeoutMs;
  const createdAfter = new Date(dispatchedAtMs - 10_000).toISOString();
  let runId = null;
  let lastNote = "";

  while (Date.now() < deadline) {
    try {
      if (!runId) {
        const list = await api(
          token,
          "GET",
          `/repos/${owner}/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?event=workflow_dispatch&per_page=10`,
        );
        if (list.ok) {
          const candidates = (list.json?.workflow_runs ?? []).filter(
            (r) => r.head_branch === "main" && Date.parse(r.created_at) >= Date.parse(createdAfter),
          );
          candidates.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
          if (candidates[0]) {
            runId = candidates[0].id;
            console.log(`tracking workflow run ${runId}: ${candidates[0].html_url}`);
          }
        }
      } else {
        const res = await api(token, "GET", `/repos/${owner}/${repo}/actions/runs/${runId}`);
        if (res.ok) {
          const run = res.json;
          const note = `${run.status}${run.conclusion ? ` (${run.conclusion})` : ""}`;
          if (note !== lastNote) {
            console.log(`workflow run ${runId}: ${note}`);
            lastNote = note;
          }
          if (run.status === "completed") {
            return { ok: run.conclusion === "success", run };
          }
        }
      }
    } catch (e) {
      console.log(`polling workflow run: transient error (${e instanceof Error ? e.message : String(e)}), retrying...`);
    }
    await sleep(5000);
  }
  return { ok: false, run: null };
}

async function warnIfMainNotSynced(token, owner, repo) {
  const localHead = git(["rev-parse", "HEAD"]);
  const remoteMain = await api(token, "GET", `/repos/${owner}/${repo}/commits/main`);
  const remoteSha = remoteMain.ok ? remoteMain.json?.sha : null;
  const dirty = git(["status", "--porcelain", "--", "gold-brooks-replay.html"]);
  if (dirty || (remoteSha && remoteSha !== localHead)) {
    console.log(
      "note: Pages deploys from `main` on GitHub, not from your local working tree. " +
        "If local changes to main or gold-brooks-replay.html are unpushed, push main first and re-run `npm run deploy`.",
    );
  }
}

async function main() {
  if (!fs.existsSync(sourceFile)) {
    throw new Error("gold-brooks-replay.html not found — run `npm run build` first");
  }
  const { owner, repo } = resolveRepo();
  const token = resolveToken();
  const branch = DEPLOY_BRANCH;
  const authorName = git(["config", "user.name"]) || owner;
  const authorEmail = git(["config", "user.email"]) || `${owner}@users.noreply.github.com`;

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "gbr-pages-"));
  try {
    const html = fs.readFileSync(sourceFile);
    fs.writeFileSync(path.join(workDir, "index.html"), html);
    fs.writeFileSync(path.join(workDir, ".nojekyll"), "");

    git(["init", "-q", "-b", branch], workDir);
    git(["add", "index.html", ".nojekyll"], workDir);
    git(["-c", `user.name=${authorName}`, "-c", `user.email=${authorEmail}`, "commit", "-q", "-m", `archive: gold-brooks-replay single-file HTML (${(html.length / 1024).toFixed(0)} KB)`], workDir);

    const cleanRemote = `https://github.com/${owner}/${repo}.git`;
    try {
      git(["push", "-q", "--force", cleanRemote, `${branch}:${branch}`], workDir, {
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "http.extraHeader",
        GIT_CONFIG_VALUE_0: `Authorization: bearer ${token}`,
      });
    } catch (e) {
      const detail = redact(`${e.stdout || ""}${e.stderr || ""}${e.message || ""}`, token);
      throw new Error(`git push ${branch} failed: ${detail.trim()}`);
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
  console.log(`archived ${path.basename(sourceFile)} -> ${branch} (${owner}/${repo})`);

  const pagesState = await ensurePages(token, owner, repo);
  console.log(`GitHub Pages source: ${pagesState}`);

  await warnIfMainNotSynced(token, owner, repo);
  const dispatchedAt = Date.now();
  await dispatchWorkflow(token, owner, repo);
  console.log(`dispatched workflow ${WORKFLOW_FILE} on main; waiting for deployment...`);

  const { ok, run } = await waitForWorkflowRun(token, owner, repo, dispatchedAt);
  const siteUrl = `https://${owner.toLowerCase()}.github.io/${repo}/`;
  if (!ok) {
    if (run) throw new Error(`workflow run failed (${run.conclusion}): ${run.html_url}`);
    throw new Error(`timed out waiting for ${WORKFLOW_FILE} run to complete; check GitHub Actions tab`);
  }
  console.log(`deployed via workflow run: ${run.html_url}`);
  console.log(`live: ${siteUrl}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
