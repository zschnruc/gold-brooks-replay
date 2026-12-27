import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { CloseIcon, DatabaseIcon, DownloadIcon } from "./Icons";
import { decodeOfflineFile, OFFLINE_SAMPLE_CSV, type OfflineImportResult, type OfflineMarket } from "../standalone/offlineData.ts";
import { parseOfflineInWorker } from "../standalone/offlineWorkerClient.ts";

interface Props {
  onImport: (result: OfflineImportResult) => void;
  onOpenChange?: (open: boolean) => void;
}

function guessOfflineMarket(symbolText: string, fileName: string): OfflineMarket {
  const base = (fileName || "").replace(/\.[^.]+$/, "").trim();
  const sym = (symbolText || "").trim();
  for (const candidate of [sym, base]) {
    if (candidate && (/^(sh|sz|bj)?\d{6}$/i.test(candidate) || /(?:^|[^a-z])(?:sh|sz|bj)\d{6}/i.test(candidate))) return "a_share";
  }
  for (const candidate of [sym, base]) {
    if (candidate && /^[a-z]{1,2}(?:\d{3,4}0?|0)$/i.test(candidate)) return "cn_futures";
  }
  return "xauusd";
}

export default function OfflineImport({ onImport, onOpenChange }: Props) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [symbol, setSymbol] = useState("");
  const [market, setMarket] = useState<OfflineMarket>("xauusd");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const marketTouchedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const closeModal = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    onOpenChangeRef.current?.(true);
    return () => {
      onOpenChangeRef.current?.(false);
    };
  }, [open]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const activeAtOpen = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => {
      fileRef.current?.focus();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeModal();
        return;
      }
      e.stopImmediatePropagation();
      if (e.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const items = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.tabIndex >= 0);
      if (items.length === 0) return;
      const active = document.activeElement as HTMLElement | null;
      const idx = active ? items.indexOf(active) : -1;
      if (e.shiftKey) {
        if (idx <= 0) {
          e.preventDefault();
          items[items.length - 1].focus();
        }
      } else if (idx === -1 || idx === items.length - 1) {
        e.preventDefault();
        items[0].focus();
      }
    };

    const fallbackTrigger = triggerRef.current;
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown, true);
      const target = activeAtOpen && activeAtOpen !== document.body && activeAtOpen !== document.documentElement ? activeAtOpen : fallbackTrigger;
      target?.focus();
    };
  }, [open]);

  const chooseFile = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0] ?? null;
    setFile(picked);
    setError(null);
    const base = picked ? picked.name.replace(/\.[^.]+$/, "").slice(0, 32) : "";
    const nextSymbol = symbol || base;
    if (picked && !symbol) setSymbol(base);
    if (!marketTouchedRef.current) setMarket(guessOfflineMarket(nextSymbol, picked?.name ?? ""));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!file) {
      setError("请先选择 CSV 文件");
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;
    setBusy(true);
    setError(null);
    await new Promise<void>((resolve) => window.setTimeout(resolve, 30));
    if (signal.aborted) return;
    try {
      const text = await decodeOfflineFile(file);
      if (signal.aborted) return;
      const result = await parseOfflineInWorker(text, { fileName: file.name, symbol, market }, { signal });
      if (signal.aborted) return;
      onImport(result);
      setOpen(false);
    } catch (e) {
      if (signal.aborted || (e as { name?: string } | null)?.name === "AbortError") return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (!signal.aborted) setBusy(false);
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
      <button ref={triggerRef} type="button" className="btn btn-ghost offline-import-button" onClick={() => setOpen(true)} title="导入本地 CSV，无需联网即可回放多年历史">
        <DatabaseIcon size={15} /> 导入数据
      </button>
      {open && createPortal(
        <div className="offline-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) closeModal(); }}>
          <div className="offline-modal" role="dialog" aria-modal="true" aria-labelledby="offline-import-title" ref={dialogRef}>
            <div className="offline-modal-head">
              <div>
                <h2 id="offline-import-title">导入本地 K 线</h2>
                <p>多年数据在本机解析，不会上传到任何服务器</p>
              </div>
              <button type="button" className="icon-btn" onClick={closeModal} aria-label="关闭导入窗口"><CloseIcon size={16} /></button>
            </div>
            <form onSubmit={submit}>
              <label className={`offline-file-picker${file ? " has-file" : ""}`}>
                <DatabaseIcon size={24} />
                <span><b>{file ? file.name : "选择 CSV / TXT 文件"}</b><small>{file ? `${(file.size / 1024 / 1024).toFixed(2)} MB · 点击可重新选择` : "支持 UTF-8 / GBK / UTF-16，最大 100 MB、500,000 根有效 K 线"}</small></span>
                <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" onChange={chooseFile} disabled={busy} />
              </label>
              <div className="offline-form-grid">
                <label>品种代码<input type="text" value={symbol} onChange={(e) => { const value = e.target.value; setSymbol(value); if (!marketTouchedRef.current) setMarket(guessOfflineMarket(value, file?.name ?? "")); }} placeholder="例如 XAUUSD" maxLength={32} disabled={busy} /></label>
                <label>市场 / 时段<select value={market} onChange={(e) => { marketTouchedRef.current = true; setMarket(e.target.value as OfflineMarket); }} disabled={busy}><option value="xauusd">黄金 / 贵金属（亚欧美盘）</option><option value="cn_futures">国内期货（日盘 / 夜盘）</option><option value="a_share">A 股（日盘）</option></select></label>
              </div>
              <div className="offline-format-note">
                <b>必需列：time、open、high、low、close</b>
                <span>也支持 date + time 分列、中文 OHLC 表头、逗号 / Tab / 分号分隔。时间周期自动识别，重复时间保留最后一行，异常行自动剔除。解析中可随时按 Esc 或点关闭取消。</span>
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
