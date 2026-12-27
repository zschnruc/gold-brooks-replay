import { parseOfflineCsv, type OfflineImportOptions, type OfflineImportResult } from "./offlineData.ts";

export interface OfflineWorkerParseOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  createWorker?: () => Worker | Promise<Worker>;
}

export interface WorkerParserDeps {
  createWorker: () => Worker | Promise<Worker>;
  parseOnMain?: (text: string, options: OfflineImportOptions) => OfflineImportResult;
  defaultTimeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 120_000;

export function makeAbortError(): Error {
  if (typeof DOMException !== "undefined") return new DOMException("已取消导入", "AbortError");
  const err = new Error("已取消导入");
  err.name = "AbortError";
  return err;
}

async function defaultCreateWorker(): Promise<Worker> {
  const mod = await import("./offlineParser.worker?worker&inline");
  return new mod.default();
}

export function makeWorkerParser(deps: WorkerParserDeps) {
  const defaultTimeoutMs = deps.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  return function run(text: string, options: OfflineImportOptions, opts: OfflineWorkerParseOptions = {}): Promise<OfflineImportResult> {
    const signal = opts.signal;
    const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;
    const createWorker = opts.createWorker ?? deps.createWorker;
    const parseOnMain = deps.parseOnMain ?? ((t: string, o: OfflineImportOptions) => parseOfflineCsv(t, o));

    const parseOnMainGuarded = (): Promise<OfflineImportResult> =>
      Promise.resolve().then(() => {
        if (signal?.aborted) throw makeAbortError();
        const result = parseOnMain(text, options);
        if (signal?.aborted) throw makeAbortError();
        return result;
      });

    if (signal?.aborted) return Promise.reject(makeAbortError());

    let created: Worker | Promise<Worker>;
    try {
      created = createWorker();
    } catch {
      return parseOnMainGuarded();
    }

    if (created && typeof (created as Promise<Worker>).then === "function") {
      return Promise.resolve(created).then(
        (w) => runWithWorker(w, text, options, { timeoutMs, signal }, parseOnMainGuarded, parseOnMain),
        () => parseOnMainGuarded(),
      );
    }

    return runWithWorker(created as Worker, text, options, { timeoutMs, signal }, parseOnMainGuarded, parseOnMain);
  };
}

function runWithWorker(
  worker: Worker,
  text: string,
  options: OfflineImportOptions,
  opts: { timeoutMs: number; signal?: AbortSignal },
  fallbackMain: () => Promise<OfflineImportResult>,
  parseMain: (text: string, options: OfflineImportOptions) => OfflineImportResult,
): Promise<OfflineImportResult> {
  const { timeoutMs, signal } = opts;
  return new Promise<OfflineImportResult>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      try {
        worker.terminate();
      } catch {
        // ignore
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(makeAbortError());
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });

    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`离线数据后台解析超时（超过 ${Math.round(timeoutMs / 1000)} 秒），请尝试拆分 CSV 后重试`));
    }, timeoutMs);

    worker.onmessage = (event: MessageEvent<{ result?: OfflineImportResult; error?: string } | null>) => {
      if (settled) return;
      settled = true;
      cleanup();
      const data = event.data;
      if (data && data.result) {
        resolve(data.result);
      } else {
        reject(new Error(data?.error || "离线数据解析失败"));
      }
    };

    worker.onerror = (event: ErrorEvent) => {
      if (settled) return;
      settled = true;
      if (typeof event.preventDefault === "function") event.preventDefault();
      cleanup();
      fallbackMain().then(resolve, reject);
    };

    try {
      worker.postMessage({ text, options });
    } catch {
      if (settled) return;
      settled = true;
      cleanup();
      Promise.resolve()
        .then(() => {
          if (signal?.aborted) throw makeAbortError();
          return parseMain(text, options);
        })
        .then(resolve, reject);
    }
  });
}

/** Parse large CSV files away from the UI thread; falls back to main thread when workers are unavailable. */
export function parseOfflineInWorker(
  text: string,
  options: OfflineImportOptions,
  opts?: OfflineWorkerParseOptions,
): Promise<OfflineImportResult> {
  return defaultParser(text, options, opts);
}

const defaultParser = makeWorkerParser({
  createWorker: defaultCreateWorker,
  defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
});
