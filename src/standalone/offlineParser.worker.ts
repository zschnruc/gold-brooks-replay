import { parseOfflineCsv, type OfflineImportOptions } from "./offlineData.ts";

interface ParseRequest {
  text: string;
  options: OfflineImportOptions;
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<ParseRequest>) => void) | null;
  postMessage: (value: unknown) => void;
};

workerScope.onmessage = (event) => {
  try {
    workerScope.postMessage({ result: parseOfflineCsv(event.data.text, event.data.options) });
  } catch (error) {
    workerScope.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
