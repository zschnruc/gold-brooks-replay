import OfflineParserWorker from "./offlineParser.worker?worker&inline";
import { parseOfflineCsv, type OfflineImportOptions, type OfflineImportResult } from "./offlineData";

/** Parse large CSV files away from the UI thread; inline workers also work in the single HTML build. */
export function parseOfflineInWorker(text: string, options: OfflineImportOptions): Promise<OfflineImportResult> {
  let worker: Worker;
  try {
    worker = new OfflineParserWorker();
  } catch {
    // Older browsers may disallow blob workers under file://; preserve import support there.
    return Promise.resolve().then(() => parseOfflineCsv(text, options));
  }
  return new Promise((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<{ result?: OfflineImportResult; error?: string }>) => {
      worker.terminate();
      if (event.data.result) resolve(event.data.result);
      else reject(new Error(event.data.error || "离线数据解析失败"));
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "后台解析失败，请检查 CSV 文件"));
    };
    worker.postMessage({ text, options });
  });
}
