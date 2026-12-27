import { useEffect, useMemo, useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "./Icons";
import { groupInstruments, isValidCustomSymbol, normalizeSymbolInput } from "../lib/instruments";
import type { InstrumentInfo } from "../types";

interface Props {
  value: string;
  instruments: InstrumentInfo[];
  activeInfo?: InstrumentInfo | null;
  busy?: boolean;
  onSelect: (symbol: string) => void;
  headSub?: string;
  footNote?: string;
}

function MarketIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 19V5" />
      <path d="M4 19h16" />
      <path d="M7 15l4-4 3 2 5-6" />
      <path d="M16 7h3v3" />
    </svg>
  );
}

function marketTag(market?: string): string | null {
  const labels: Record<string, string> = {
    cn_futures: "期货",
    a_share: "A 股",
    cn_index: "指数",
    cn_etf: "ETF",
    hk_stock: "港股",
    hk_index: "指数",
    us_stock: "美股",
    global_index: "指数",
  };
  return market ? labels[market] ?? null : null;
}

function customDescription(symbol: string): { title: string; detail: string } {
  if (/^HK\d{5}$/.test(symbol)) return { title: "自定义港股", detail: "港股（腾讯行情 · 仅日线）" };
  if (/^US[A-Z]{1,8}\.(?:OQ|N)$/.test(symbol)) return { title: "自定义美股", detail: "美股（腾讯行情 · 仅日线）" };
  if (/^(?:(?:SH|SZ|BJ)?\d{6})$/.test(symbol)) return { title: "自定义沪深北代码", detail: "股票 / ETF（腾讯行情）" };
  return { title: "自定义合约", detail: "自定义期货合约（自动匹配行情源）" };
}

export default function InstrumentMenu({ value, instruments, activeInfo, busy = false, onSelect, headSub, footNote }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (ev: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.clearTimeout(timer);
    };
  }, [open]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const current: InstrumentInfo | null = useMemo(() => {
    return activeInfo ?? instruments.find((i) => i.symbol === value) ?? null;
  }, [activeInfo, instruments, value]);

  const normalizedQuery = normalizeSymbolInput(query);
  const groups = useMemo(() => {
    if (!normalizedQuery) return groupInstruments(instruments);
    const q = query.trim().toLowerCase();
    const qUpper = normalizedQuery;
    const filtered = instruments.filter(
      (i) => i.symbol.includes(qUpper) || i.name.toLowerCase().includes(q) || i.exchange.includes(query.trim()) || i.market_label.includes(query.trim()),
    );
    return groupInstruments(filtered);
  }, [instruments, normalizedQuery, query]);

  const customCode = normalizedQuery && isValidCustomSymbol(normalizedQuery) && !instruments.some((i) => i.symbol === normalizedQuery) ? normalizedQuery : null;
  const custom = customCode ? customDescription(customCode) : null;
  const currentTag = marketTag(current?.market);

  const pick = (symbol: string) => {
    setOpen(false);
    onSelect(symbol);
  };

  return (
    <div className="instrument-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`instrument-trigger ${open ? "open" : ""} ${busy ? "busy" : ""}`}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-busy={busy}
        title="切换黄金、期货、股票、ETF 或指数"
      >
        <span className="instrument-trigger-icon"><MarketIcon /></span>
        <b>{value}</b>
        <span className="instrument-trigger-name">{current?.name ?? "选择品种"}</span>
        {currentTag && <span className="instrument-tag">{currentTag}</span>}
        {current?.min_timeframe === 1440 && <span className="instrument-tag">日线</span>}
        <ChevronDownIcon size={12} className={`range-chev ${open ? "open" : ""}`} />
      </button>
      {open && (
        <div className="instrument-pop" role="dialog" aria-label="选择行情品种">
          <div className="instrument-pop-head">
            <b>行情品种</b>
            <span>{headSub ?? "黄金 / 期货 / 股票 / ETF / 指数"}</span>
          </div>
          <div className="instrument-search-wrap">
            <input
              ref={inputRef}
              className="instrument-search"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && customCode) pick(customCode);
              }}
              placeholder="600519 / HK00700 / USIBM.N / RB2705"
              aria-label="搜索股票、ETF、指数或期货代码"
              spellCheck={false}
            />
          </div>
          <div className="instrument-list">
            {groups.length === 0 && !customCode && (
              <div className="instrument-empty">可输入 A 股代码、HK 五位代码、US 代码.OQ/.N 或期货合约</div>
            )}
            {groups.map((group) => (
              <div className="instrument-group" key={group.title}>
                <div className="instrument-group-title">{group.title}</div>
                {group.items.map((item) => {
                  const active = item.symbol === value;
                  const tag = marketTag(item.market);
                  return (
                    <button key={item.symbol} type="button" className={`instrument-item ${active ? "active" : ""}`} onClick={() => pick(item.symbol)} aria-pressed={active}>
                      <span className="instrument-item-code">{item.symbol}</span>
                      <span className="instrument-item-name">{item.name}{item.min_timeframe === 1440 ? " · 日线" : ""}</span>
                      {tag && <span className="instrument-item-meta">{item.exchange}</span>}
                      {active && <span className="instrument-item-check"><CheckIcon size={12} /></span>}
                    </button>
                  );
                })}
              </div>
            ))}
            {customCode && custom && (
              <div className="instrument-group">
                <div className="instrument-group-title">{custom.title}</div>
                <button type="button" className="instrument-item custom" onClick={() => pick(customCode)}>
                  <span className="instrument-item-code">{customCode}</span>
                  <span className="instrument-item-name">{custom.detail}</span>
                </button>
              </div>
            )}
          </div>
          <div className="instrument-pop-foot">
            <span>{footNote ?? "TradingVue：黄金与中国期货；腾讯：股票、ETF 与指数"}</span>
          </div>
        </div>
      )}
    </div>
  );
}
