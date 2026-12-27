/**
 * Chart overlay visibility ("显示" menu). Persisted in localStorage so the
 * user's chosen set of visible chart markings survives reloads.
 */
export interface ChartLayers {
  /** EMA20 line. */
  ema: boolean;
  /** Intraday session shading + labels: CN futures day/night; spot gold Asian/European/US. */
  sessionBands: boolean;
  /** Trading-day separator lines and date labels. */
  sessions: boolean;
  /** Paper-trading fill markers (entries/exits + P&L). */
  tradeMarks: boolean;
  /** Paper-trading price lines, draggable tags and risk/reward bands (position + working orders). */
  tradeLines: boolean;
  /** Hand-drawn trend lines, channels, rectangles, fibonacci retracements and text notes. */
  drawings: boolean;
}

export type ChartLayerKey = keyof ChartLayers;

export const CHART_LAYERS_KEY = "gold-pa-chart-layers-v1";

export const DEFAULT_CHART_LAYERS: ChartLayers = {
  ema: true,
  sessionBands: true,
  sessions: true,
  tradeMarks: true,
  tradeLines: true,
  drawings: true,
};

export interface ChartLayerMeta {
  key: ChartLayerKey;
  label: string;
  hint: string;
}

export interface ChartLayerGroup {
  title: string;
  items: ChartLayerMeta[];
}

export const CHART_LAYER_GROUPS: ChartLayerGroup[] = [
  {
    title: "指标",
    items: [{ key: "ema", label: "EMA20", hint: "20 周期指数移动均线" }],
  },
  {
    title: "时段",
    items: [
      {
        key: "sessionBands",
        label: "时段色带与时间标注",
        hint: "国内期货：日盘 / 夜盘；现货黄金：亚盘 / 欧盘 / 美盘（色带 + 名称 + 起止时间）",
      },
      { key: "sessions", label: "交易日分隔线", hint: "交易日竖向分隔与日期" },
    ],
  },
  {
    title: "手动画线",
    items: [{ key: "drawings", label: "手动画线", hint: "趋势线 / 射线 / 水平线 / 垂直线 / 平行通道 / 矩形 / 斐波那契 / 文字" }],
  },
  {
    title: "模拟交易",
    items: [
      { key: "tradeMarks", label: "模拟成交标记", hint: "买卖开平仓箭头与盈亏" },
      { key: "tradeLines", label: "持仓 / 挂单线与标签", hint: "均价、止损、止盈、挂单线与标签" },
    ],
  },
];

export const CHART_LAYER_KEYS = CHART_LAYER_GROUPS.flatMap((g) => g.items.map((i) => i.key));

export function loadChartLayers(): ChartLayers {
  try {
    const raw = window.localStorage.getItem(CHART_LAYERS_KEY);
    if (!raw) return { ...DEFAULT_CHART_LAYERS };
    const parsed = JSON.parse(raw) as Partial<Record<ChartLayerKey, unknown>> | null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_CHART_LAYERS };
    const next: ChartLayers = { ...DEFAULT_CHART_LAYERS };
    for (const key of CHART_LAYER_KEYS) {
      if (typeof parsed[key] === "boolean") next[key] = parsed[key] as boolean;
    }
    return next;
  } catch {
    return { ...DEFAULT_CHART_LAYERS };
  }
}

export function saveChartLayers(layers: ChartLayers): void {
  try {
    window.localStorage.setItem(CHART_LAYERS_KEY, JSON.stringify(layers));
  } catch {
    // ignore storage failures
  }
}
