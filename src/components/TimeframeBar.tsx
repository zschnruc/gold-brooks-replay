import { TIMEFRAMES, type TimeframeMinutes } from "../standalone/timeframes.ts";

interface Props {
  value: TimeframeMinutes;
  sourceMinutes?: number;
  disabled?: boolean;
  onChange: (minutes: TimeframeMinutes) => void;
}

export default function TimeframeBar({ value, sourceMinutes = 5, disabled = false, onChange }: Props) {
  return (
    <div className="timeframe-bar" role="group" aria-label="K 线周期">
      <span className="timeframe-label">周期</span>
      {TIMEFRAMES.map((tf) => {
        const unavailable = tf.minutes < sourceMinutes;
        return (
          <button
            key={tf.minutes}
            type="button"
            className={`timeframe-button${value === tf.minutes ? " active" : ""}`}
            aria-pressed={value === tf.minutes}
            disabled={disabled || unavailable}
            title={unavailable ? `原始数据为 ${sourceMinutes >= 1440 ? "日线" : `${sourceMinutes} 分钟`}，不能还原更细周期` : `切换到${tf.name}`}
            onClick={() => onChange(tf.minutes)}
          >
            {tf.label}
          </button>
        );
      })}
    </div>
  );
}
