import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { CloseIcon, DatabaseIcon, DownloadIcon } from "./Icons";
import { decodeOfflineFile, OFFLINE_SAMPLE_CSV, type OfflineImportResult, type OfflineMarket } from "../standalone/offlineData.ts";
import { parseOfflineInWorker } from "../standalone/offlineWorkerClient.ts";

interface Props {
  onImport: (result: OfflineImportResult) => void;
}

export default function OfflineImport({ onImport }: Props) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [symbol, setSymbol] = useState("");
  const [market, setMarket] = useState<OfflineMarket>("xauusd");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    window.setTimeout(() => fileRef.current?.focus(), 0);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, busy]);

  const chooseFile = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0] ?? null;
    setFile(picked);
    setError(null);
    if (picked && !symbol) setSymbol(picked.name.replace(/\.[^.]+$/, "").slice(0, 32));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!file) {
      setError("请先选择 CSV 文件");
      return;
    }
    setBusy(true);
    setError(null);
    // Let the loading state paint before parsing a multi-year file on the main thread.
    await new Promise<void>((resolve) => window.setTimeout(resolve, 30));
    try {
      const text = await decodeOfflineFile(file);
      const result = await parseOfflineInWorker(text, { fileName: file.name, symbol, market });
      onImport(result);
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const downloadSample = () => {
    const url = URL.createObjectURL(new Blob(["\uFEFF", OFFLINE_SAMPLE_CSV], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "brooks-replay-sample.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <button type="button" className="btn btn-ghost offline-import-button" onClick={() => setOpen(true)} title="导入本地 CSV，无需联网即可回放多年历史">
        <DatabaseIcon size={15} /> 导入数据
      </button>
      {open && createPortal(
        <div className="offline-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setOpen(false); }}>
          <div className="offline-modal" role="dialog" aria-modal="true" aria-labelledby="offline-import-title" ref={dialogRef}>
            <div className="offline-modal-head">
              <div>
                <h2 id="offline-import-title">导入本地 K 线</h2>
                <p>多年数据在本机解析，不会上传到任何服务器</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setOpen(false)} disabled={busy} aria-label="关闭导入窗口"><CloseIcon size={16} /></button>
            </div>
            <form onSubmit={submit}>
              <label className={`offline-file-picker${file ? " has-file" : ""}`}>
                <DatabaseIcon size={24} />
                <span><b>{file ? file.name : "选择 CSV / TXT 文件"}</b><small>{file ? `${(file.size / 1024 / 1024).toFixed(2)} MB · 点击可重新选择` : "支持 UTF-8 / GBK，最大 100 MB、500,000 根有效 K 线"}</small></span>
                <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" onChange={chooseFile} disabled={busy} />
              </label>
              <div className="offline-form-grid">
                <label>品种代码<input type="text" value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="例如 XAUUSD" maxLength={32} disabled={busy} /></label>
                <label>市场 / 时段<select value={market} onChange={(e) => setMarket(e.target.value as OfflineMarket)} disabled={busy}><option value="xauusd">黄金 / 贵金属（亚欧美盘）</option><option value="cn_futures">国内期货（日盘 / 夜盘）</option><option value="a_share">A 股（日盘）</option></select></label>
              </div>
              <div className="offline-format-note">
                <b>必需列：time、open、high、low、close</b>
                <span>也支持 date + time 分列、中文 OHLC 表头、逗号 / Tab / 分号分隔。时间周期自动识别，重复时间保留最后一行，异常行自动剔除。</span>
              </div>
              {error && <div className="offline-import-error" role="alert">{error}</div>}
              <div className="offline-modal-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={downloadSample} disabled={busy}><DownloadIcon size={14} /> 下载示例</button>
                <button type="submit" className="btn btn-primary" disabled={busy || !file}>{busy ? "正在解析…" : "导入并进入回放"}</button>
              </div>
            </form>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
