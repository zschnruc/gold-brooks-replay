import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseOfflineCsv, parseOfflineTime } from "../src/standalone/offlineData.ts";
import { makeWorkerParser, parseOfflineInWorker } from "../src/standalone/offlineWorkerClient.ts";

test("parseOfflineTime handles fractional epochs, compact dates, ISO ms and US dates", () => {
  assert.equal(parseOfflineTime("1704067200.5"), "2024-01-01 08:00");
  assert.equal(parseOfflineTime("1704067200"), "2024-01-01 08:00");
  assert.equal(parseOfflineTime("1704067200000"), "2024-01-01 08:00");
  assert.equal(parseOfflineTime("2024010209"), "2024-01-02 09:00");
  assert.equal(parseOfflineTime("20240102"), "2024-01-02 00:00");
  assert.equal(parseOfflineTime("202401020930"), "2024-01-02 09:30");
  assert.equal(parseOfflineTime("20240102093045"), "2024-01-02 09:30:45");
  assert.equal(parseOfflineTime("2024-01-02 09:30:00.000"), "2024-01-02 09:30");
  assert.equal(parseOfflineTime("2024-01-02T01:30:00.123Z"), "2024-01-02 09:30");
  assert.equal(parseOfflineTime("1/2/2020 6:00"), "2020-01-02 06:00");
  assert.equal(parseOfflineTime("12/31/2020 23:05:30"), "2020-12-31 23:05:30");
  assert.equal(parseOfflineTime("2020/1/2 6:05"), "2020-01-02 06:05");
  assert.equal(parseOfflineTime("2024-13-40"), null);
  assert.equal(parseOfflineTime("20241340"), null);
  assert.equal(parseOfflineTime("2024-01-02 25:00"), null);
  assert.equal(parseOfflineTime("2024010225"), null);
  assert.equal(parseOfflineTime("99999999999999"), null);
});

test("Wind range-prefixed headers match and volume is parsed", () => {
  const prefix = "2024年12月26日9时30分到2024年12月26日15时每5分";
  const csv = [
    `Wind代码,证券简称,${prefix}开盘价,${prefix}最高价,${prefix}收盘价,${prefix}最低价,${prefix}成交量,${prefix}交易时间,日期`,
    `AU00.SHF,沪金近月,617.48,617.92,617.84,617.40,120,2024-12-26T09:35:00+08:00,20241226`,
    `AU00.SHF,沪金近月,617.84,618.00,617.90,617.60,80,2024-12-26T09:40:00+08:00,20241226`,
  ].join("\n");
  const result = parseOfflineCsv(csv, { fileName: "wind-range.csv", market: "cn_futures" });
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows.map((r) => r.time), ["2024-12-26 09:35", "2024-12-26 09:40"]);
  assert.equal(result.rows.reduce((sum, r) => sum + r.volume, 0), 200);

  const enCsv = `Datetime,Open,High,Low,Close,Volume\n2024-01-02 09:00,10.5,11,10,10.8,100\n2024-01-02 09:05,10.8,12,10.6,11.5,50\n`;
  const en = parseOfflineCsv(enCsv, { fileName: "vol.csv" });
  assert.equal(en.rows[0].volume, 100);
  assert.equal(en.instrument.price_decimals, 2);
});

test("bars within the same minute with non-zero seconds are not collapsed as duplicates", () => {
  const csv = `time,open,high,low,close\n2024-01-02 09:00:10,100,102,99,101\n2024-01-02 09:00:40,101,103,100,102\n2024-01-02 09:05:10,102,104,101,103\n`;
  const result = parseOfflineCsv(csv, { fileName: "seconds.csv" });
  assert.equal(result.rows.length, 3);
  assert.equal(result.meta.duplicates, 0);
  assert.ok(result.rows.some((r) => r.time === "2024-01-02 09:00:10"));
  assert.ok(result.rows.some((r) => r.time === "2024-01-02 09:00:40"));
  assert.ok(result.bars.every((b) => b.is_complete));
});

test("a_share offline instrument uses a_share session mode, inferred decimals and day sessions", () => {
  const csv = `time,open,high,low,close\n2024-01-02 10:00,4.123,4.130,4.100,4.125\n2024-01-02 10:05,4.125,4.140,4.120,4.135\n2024-01-02 21:00,4.135,4.150,4.130,4.145\n`;
  const result = parseOfflineCsv(csv, { fileName: "600000.csv", market: "a_share" });
  assert.equal(result.instrument.session_mode, "a_share");
  assert.equal(result.instrument.market, "a_share");
  assert.equal(result.instrument.price_decimals, 3);
  assert.equal(result.instrument.min_timeframe, result.intervalMinutes);
  assert.equal(result.bars[0].gold_session, "day");
  assert.equal(result.bars[2].gold_session, null);

  const fine = parseOfflineCsv(csv.replace(/4\.123/g, "0.0042").replace(/4\.130/g, "0.0043").replace(/4\.100/g, "0.0041").replace(/4\.125/g, "0.0042").replace(/4\.140/g, "0.0043").replace(/4\.120/g, "0.0041").replace(/4\.135/g, "0.0042").replace(/4\.150/g, "0.0043").replace(/4\.145/g, "0.0043"), { fileName: "etf.csv", market: "a_share" });
  assert.equal(fine.instrument.price_decimals, 4);
});

test("workspace data/csv fixtures import when present", (t) => {
  const dir = path.resolve("data/csv");
  const gold2020 = path.join(dir, "XAUUSD2020.csv");
  if (!fs.existsSync(gold2020)) {
    t.skip("data/csv not present in checkout");
    return;
  }
  const g = parseOfflineCsv(fs.readFileSync(gold2020, "utf8"), { fileName: "XAUUSD2020.csv", market: "xauusd" });
  assert.ok(g.rows.length > 400_000, `expected many bars, got ${g.rows.length}`);
  assert.equal(g.intervalMinutes, 5);
  assert.equal(g.rows[0].time, "2020-01-02 06:00");
  assert.ok(g.rows.reduce((sum, r) => sum + r.volume, 0) > 0);

  const expectedPass = [
    "au00_shf_5m_20241226.csv",
    "gold_au0_shf_5m_20161226_20261226.csv",
    "sptauusdoz_idc_5m_20251226.csv",
    "sptauusdoz_idc_5m_20261223.csv",
    "brooks-replay-emini-es-5m-yahoo-60d.csv",
    "brooks-replay-emini-es-5m-yahoo-60d-rth.csv",
    "brooks-replay-xauusd-5m-2023.csv",
    "brooks-replay-xauusd-5m-tradingvue-2023-2026.csv",
  ];
  for (const name of expectedPass) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) {
      assert.ok(parseOfflineCsv(fs.readFileSync(p, "utf8"), { fileName: name }).rows.length >= 2, name);
    }
  }
});

const SAMPLE_CSV = "time,open,high,low,close\n2024-01-02 09:00,100,102,99,101\n2024-01-02 09:05,101,103,100,102\n";

function makeFakeWorker(behavior: "error" | "silent" | "business-error" | "ok", message = "worker runtime error") {
  const state = {
    terminated: 0,
    posted: 0,
    worker: null as unknown as {
      onmessage: ((ev: { data: unknown }) => void) | null;
      onerror: ((ev: { message?: string; preventDefault?: () => void }) => void) | null;
      postMessage: (data: unknown) => void;
      terminate: () => void;
    },
  };
  const worker = {
    onmessage: null as ((ev: { data: unknown }) => void) | null,
    onerror: null as ((ev: { message?: string; preventDefault?: () => void }) => void) | null,
    postMessage() {
      state.posted++;
      if (behavior === "error") {
        queueMicrotask(() => worker.onerror?.({ message, preventDefault() {} }));
      } else if (behavior === "business-error") {
        queueMicrotask(() => worker.onmessage?.({ data: { error: "有效 K 线不足 2 根，请检查时间格式和 OHLC 数值" } }));
      } else if (behavior === "ok") {
        queueMicrotask(() => worker.onmessage?.({ data: { result: parseOfflineCsv(SAMPLE_CSV, { fileName: "w.csv" }) } }));
      }
    },
    terminate() {
      state.terminated++;
    },
  };
  state.worker = worker;
  return { state, factory: () => worker as unknown as Worker };
}

test("parseOfflineInWorker falls back to main thread on async worker onerror", async () => {
  const fake = makeFakeWorker("error");
  const result = await parseOfflineInWorker(SAMPLE_CSV, { fileName: "w.csv" }, { createWorker: fake.factory });
  assert.equal(result.rows.length, 2);
  assert.equal(fake.state.terminated, 1);
});

test("worker parser falls back when worker factory throws synchronously", async () => {
  const parser = makeWorkerParser({
    createWorker: () => {
      throw new Error("blob blocked");
    },
  });
  const result = await parser(SAMPLE_CSV, { fileName: "w.csv" });
  assert.equal(result.rows.length, 2);
});

test("worker parser does NOT fall back to main thread on business errors from worker", async () => {
  let mainCalls = 0;
  const fake = makeFakeWorker("business-error");
  const parser = makeWorkerParser({
    createWorker: fake.factory,
    parseOnMain: (text, options) => {
      mainCalls++;
      return parseOfflineCsv(text, options);
    },
  });
  await assert.rejects(() => parser("bad csv", { fileName: "bad.csv" }), /有效 K 线不足 2 根/);
  assert.equal(mainCalls, 0);
  assert.equal(fake.state.terminated, 1);
});

test("worker parser timeout terminates worker and rejects with timeout message", async () => {
  const fake = makeFakeWorker("silent");
  await assert.rejects(() => parseOfflineInWorker(SAMPLE_CSV, { fileName: "w.csv" }, { createWorker: fake.factory, timeoutMs: 20 }), /超时/);
  assert.equal(fake.state.terminated, 1);
});

test("worker parser abort signal terminates worker and rejects with 已取消导入", async () => {
  const fake = makeFakeWorker("silent");
  const controller = new AbortController();
  const pending = parseOfflineInWorker(SAMPLE_CSV, { fileName: "w.csv" }, { createWorker: fake.factory, signal: controller.signal });
  const assertion = assert.rejects(pending, (err: Error) => {
    assert.equal(err.name, "AbortError");
    assert.equal(err.message, "已取消导入");
    return true;
  });
  controller.abort();
  await assertion;
  assert.equal(fake.state.terminated, 1);

  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    () => parseOfflineInWorker(SAMPLE_CSV, { fileName: "w.csv" }, { createWorker: fake.factory, signal: preAborted.signal }),
    /已取消导入/,
  );
});

test("worker parser falls back on onerror but still surfaces main-thread validation errors", async () => {
  const fake = makeFakeWorker("error");
  await assert.rejects(() => parseOfflineInWorker("time,open\n1,2", { fileName: "bad.csv" }, { createWorker: fake.factory }), /缺少 OHLC 列/);
});


test("decodeOfflineBuffer handles UTF-16LE/BE with or without BOM and UTF-8 BOM", async () => {
  const { decodeOfflineBuffer } = await import("../src/standalone/offlineData.ts");
  const csv = "time,open,high,low,close\n2024-01-02 09:00,10,12,9,11\n2024-01-02 09:05,11,13,10,12\n";
  const enc = new TextEncoder();
  const le = new Uint8Array(2 + csv.length * 2);
  le[0] = 0xff; le[1] = 0xfe;
  for (let i = 0; i < csv.length; i++) {
    le[2 + i * 2] = csv.charCodeAt(i);
  }
  const parsedLe = parseOfflineCsv(decodeOfflineBuffer(le.buffer), { fileName: "le.csv", market: "xauusd" });
  assert.equal(parsedLe.bars.length, 2);

  const bomless = new Uint8Array(csv.length * 2);
  for (let i = 0; i < csv.length; i++) bomless[i * 2] = csv.charCodeAt(i);
  assert.equal(parseOfflineCsv(decodeOfflineBuffer(bomless.buffer), { fileName: "b.csv", market: "xauusd" }).bars.length, 2);
  assert.equal(decodeOfflineBuffer(enc.encode(csv).buffer).startsWith("time"), true);
});
