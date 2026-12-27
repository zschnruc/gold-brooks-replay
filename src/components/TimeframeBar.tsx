import { TIMEFRAMES, type TimeframeMinutes } from "../standalone/timeframes.ts";

interface Props {
  value: TimeframeMinutes;
  sourceMinutes?: number;
  disabled?: boolean;
  onChange: (minutes: TimeframeMinutes) => void;
}

export default function TimeframeBar({ value, sourceMinutes = 5, disabled = false, onChange }: Props) {
  const hasNativeButton = TIMEFRAMES.some((tf) => tf.minutes === sourceMinutes);
  const nativeLabel = sourceMinutes >= 1440 && sourceMinutes % 1440 === 0 ? `${sourceMinutes / 1440}D` : `${sourceMinutes}M`;
  const sourceLabel = sourceMinutes >= 1440 && sourceMinutes % 1440 === 0 ? "日线" : `${sourceMinutes} 分钟`;
  const unavailableReason = (minutes: number) =>
    minutes < sourceMinutes
      ? `该品种原生最小周期为${sourceLabel}，不能还原更细周期`
      : minutes < 1440 && minutes % sourceMinutes !== 0
        ? `${minutes} 分钟不是源周期 ${sourceMinutes} 分钟的整数倍，无法完整聚合`
        : null;

  return (
    <div className="timeframe-bar" role="group" aria-label="K 线周期">
      <span className="timeframe-label">周期</span>
      {!hasNativeButton && (
        <button
          type="button"
          className={`timeframe-button${value === sourceMinutes ? " active" : ""}`}
          aria-pressed={value === sourceMinutes}
          disabled={disabled}
          title={`原生${sourceLabel}周期`}
          onClick={() => onChange(sourceMinutes)}
        >
          {nativeLabel}
        </button>
      )}
      {TIMEFRAMES.map((tf) => {
        const reason = unavailableReason(tf.minutes);
        const unavailable = reason !== null;
        return (
          <button
            key={tf.minutes}
            type="button"
            className={`timeframe-button${value === tf.minutes ? " active" : ""}`}
            aria-pressed={value === tf.minutes}
            disabled={disabled || unavailable}
            title={reason ?? `切换到${tf.name}`}
            onClick={() => onChange(tf.minutes)}
          >
            {tf.label}
          </button>
        );
      })}
    </div>
  );
}
