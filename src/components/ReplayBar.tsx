import { useEffect, useState, type FormEvent } from "react";
import { PauseIcon, PlayIcon, StepBackIcon, StepForwardIcon } from "./Icons";
import { fmtClock, fmtPercent, fmtPrice, fmtShort } from "../lib/format";
import { toReplayInputValue } from "../lib/replayTime";
import type { Bar } from "../types";

const SPEEDS = [0.5, 1, 2, 4, 8];

interface Props {
  active: boolean;
  playing: boolean;
  index: number;
  total: number;
  speed: number;
  currentBar: Bar | null;
  prevBar: Bar | null;
  clickedBar: Bar | null;
  firstBar: Bar | null;
  lastBar: Bar | null;
  onStart: () => void;
  onStartRandom: () => void;
  onStartAt: (value: string) => string | null;
  onStartFromBar: () => void;
  onExit: () => void;
  onTogglePlay: () => void;
  onStep: (delta: number) => void;
  onSeek: (index: number) => void;
  onSpeed: (speed: number) => void;
}

export default function ReplayBar({
  active,
  playing,
  index,
  total,
  speed,
  currentBar,
  prevBar,
  clickedBar,
  firstBar,
  lastBar,
  onStart,
  onStartRandom,
  onStartAt,
  onStartFromBar,
  onExit,
  onTogglePlay,
  onStep,
  onSeek,
  onSpeed,
}: Props) {
  const [targetTime, setTargetTime] = useState("");
  const [timeError, setTimeError] = useState("");

  useEffect(() => {
    if (active || !firstBar) return;
    setTargetTime(toReplayInputValue(firstBar.ts));
    setTimeError("");
  }, [active, firstBar?.ts]);

  if (!active) {
    const submitTime = (event: FormEvent) => {
      event.preventDefault();
      const error = onStartAt(targetTime);
      setTimeError(error ?? "");
    };
    return (
      <div className="replay-bar replay-idle">
        <button type="button" className="replay-start" onClick={onStart} disabled={total === 0} title="从第一根 K 线开始逐根回放">
          <PlayIcon size={13} /> 逐根回放
        </button>
        <button
          type="button"
          className="replay-start replay-random"
          onClick={onStartRandom}
          disabled={total < 2}
          title="随机选择一根有后续行情的 K 线，从该根暂停回放"
          aria-label="随机选择 K 线回放"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
          </svg>
          随机回放
        </button>
        <form className="replay-time-form" onSubmit={submitTime}>
          <label>
            <span className="sr-only">回放开始时间（北京时间）</span>
            <input
              type="datetime-local"
              value={targetTime}
              min={firstBar ? toReplayInputValue(firstBar.ts) : undefined}
              max={lastBar ? toReplayInputValue(lastBar.ts) : undefined}
              step={60}
              disabled={total === 0}
              onChange={(event) => { setTargetTime(event.target.value); setTimeError(""); }}
              aria-label="回放开始时间（北京时间）"
              aria-describedby={timeError ? "replay-time-error" : undefined}
              required
            />
          </label>
          <button type="submit" className="replay-start replay-time-submit" disabled={total === 0} title="从该时间之后的第一根实际 K 线暂停回放（北京时间）">
            指定时间回放
          </button>
        </form>
        {timeError && <span className="replay-time-error" id="replay-time-error" role="alert">{timeError}</span>}
        {clickedBar && (
          <button
            type="button"
            className="replay-start replay-from-bar"
            onClick={onStartFromBar}
            title="保留此前所有 K 线，从点击选中的这根开始逐根回放"
          >
            <PlayIcon size={12} /> 从 {fmtShort(clickedBar.ts)} 回放
          </button>
        )}
        <span className="replay-idle-hint">
          指定时间使用北京时间，休市时段自动定位到下一根实际 K 线；也可点击图表选起点。进入回放后默认暂停，点 ▶ 播放或按 → 手动逐根推进 · ← / → 单步，空格播放/暂停
        </span>
      </div>
    );
  }

  const atEnd = total > 0 && index >= total - 1;
  const pct = total > 1 ? (index / (total - 1)) * 100 : 100;
  const delta = currentBar && prevBar ? currentBar.close - prevBar.close : null;
  const pctChange = delta !== null && prevBar && prevBar.close > 0 ? delta / prevBar.close : null;
  const up = (delta ?? 0) >= 0;

  return (
    <div className="replay-bar replay-active">
      <span className="replay-tag" title="回放中不能切换起点：请先点击「退出」，再点击任意 K 线重新开始（避免误触）">
        <i /> 回放中
      </span>
      <div className="replay-transport" role="group" aria-label="回放控制">
        <button type="button" className="replay-btn replay-step" onClick={() => onStep(-1)} disabled={index <= 0} title="上一根（←）" aria-label="上一根">
          <StepBackIcon size={17} />
        </button>
        <button
          type="button"
          className="replay-btn replay-play"
          onClick={onTogglePlay}
          title={playing ? "暂停（空格）" : atEnd ? "从头重播（空格）" : "播放（空格）"}
        >
          {playing ? <PauseIcon size={17} /> : <PlayIcon size={17} />}
        </button>
        <button type="button" className="replay-btn replay-step" onClick={() => onStep(1)} disabled={atEnd} title="下一根（→）" aria-label="下一根">
          <StepForwardIcon size={17} />
        </button>
      </div>

      <label className="replay-speed" title="回放速度（每根间隔 = 600ms / 速度）">
        <span>速度</span>
        <select value={speed} onChange={(e) => onSpeed(Number(e.target.value))}>
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
      </label>

      <div className="replay-scrub">
        <input
          type="range"
          min={0}
          max={Math.max(0, total - 1)}
          value={index}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="回放进度"
          style={{ background: `linear-gradient(to right, var(--gold) ${pct}%, var(--surface-3) ${pct}%)` }}
        />
      </div>

      <div className="replay-readout">
        <span className="replay-pos">
          <b>{total ? index + 1 : 0}</b> / {total}
        </span>
        {currentBar && (
          <span className="replay-bar-info">
            <b>{fmtShort(currentBar.ts)}</b> {fmtClock(currentBar.ts)}
            <span> · 收 </span>
            <b className={up ? "up" : "down"}>{fmtPrice(currentBar.close)}</b>
            {delta !== null && pctChange !== null && (
              <span className={`replay-delta ${up ? "up" : "down"}`}>
                {delta >= 0 ? "+" : ""}
                {delta.toFixed(2)} ({fmtPercent(pctChange, 2)})
              </span>
            )}
          </span>
        )}
      </div>

      <button type="button" className="replay-exit" onClick={onExit} title="退出回放，恢复全部 K 线（Esc）" aria-label="退出回放">
        退出
      </button>
    </div>
  );
}
