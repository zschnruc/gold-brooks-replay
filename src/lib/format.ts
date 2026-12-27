const TZ = "Asia/Shanghai";

const partsFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const weekdayFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: TZ,
  weekday: "short",
});

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const NAIVE_BAR_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;
const TZ_SUFFIX_RE = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;

/** Parse bar timestamps: naive "YYYY-MM-DD HH:MM[:SS]" strings are Beijing (UTC+8) wall time. */
export function parseBarTimeMs(ts: string): number {
  const s = String(ts ?? "").trim();
  if (!s) return NaN;
  if (TZ_SUFFIX_RE.test(s)) return Date.parse(s);
  const m = NAIVE_BAR_TIME_RE.exec(s);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const h = Number(m[4]);
    const mi = Number(m[5]);
    const sec = m[6] ? Number(m[6]) : 0;
    if (h > 23 || mi > 59 || sec > 59) return NaN;
    const ms = Date.UTC(y, mo - 1, d, h, mi, sec);
    const check = new Date(ms);
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return NaN;
    return ms - BEIJING_OFFSET_MS;
  }
  return Date.parse(s);
}

function toDate(ts: string | number | Date): Date {
  if (ts instanceof Date) return ts;
  if (typeof ts === "string") return new Date(parseBarTimeMs(ts));
  return new Date(ts);
}

function parts(ts: string | number | Date) {
  const d = toDate(ts);
  if (!Number.isFinite(d.getTime())) return { y: "", mo: "", d: "", h: "", mi: "" };
  const arr = partsFormatter.formatToParts(d);
  const get = (type: string) => arr.find((p) => p.type === type)?.value ?? "";
  return { y: get("year"), mo: get("month"), d: get("day"), h: get("hour"), mi: get("minute") };
}

export function fmtShort(ts: string | number | Date | null | undefined): string {
  if (!ts) return "—";
  const p = parts(ts);
  if (!p.mo) return "—";
  return `${p.mo}-${p.d} ${p.h}:${p.mi}`;
}

export function fmtDateTime(ts: string | number | Date | null | undefined): string {
  if (!ts) return "—";
  const p = parts(ts);
  if (!p.y) return "—";
  return `${p.y}-${p.mo}-${p.d} ${p.h}:${p.mi}`;
}

export function fmtClock(ts: string | number | Date): string {
  const p = parts(ts);
  return `${p.h}:${p.mi}`;
}

export function fmtDate(ts: string | number | Date): string {
  const p = parts(ts);
  return `${p.y}-${p.mo}-${p.d}`;
}

export function fmtMonthDay(ts: string | number | Date): string {
  const p = parts(ts);
  return `${p.mo}/${p.d}`;
}

export function fmtYear(ts: string | number | Date): string {
  return parts(ts).y;
}

export function fmtMonth(ts: string | number | Date): string {
  const p = parts(ts);
  return p.mo ? `${Number(p.mo)}月` : "—";
}

export function weekdayCN(ts: string | number | Date): string {
  return weekdayFormatter.format(toDate(ts));
}

export function goldSessionCN(session: string | null | undefined): string {
  if (session === "asian") return "亚盘";
  if (session === "european") return "欧盘";
  if (session === "us") return "美盘";
  if (session === "day") return "日盘";
  if (session === "night") return "夜盘";
  return "盘间休市";
}

export function sessionLabel(sessionDate: string): string {
  // sessionDate is YYYY-MM-DD; show as 12/21 周一 without timezone surprises.
  const [y, m, d] = sessionDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1, 4, 0, 0));
  return `${String(m).padStart(2, "0")}/${String(d).padStart(2, "0")} ${weekdayCN(dt)}`;
}

export function fmtPrice(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtPriceDigits(n: number | null | undefined, digits: number): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtPlainPriceDigits(n: number | null | undefined, digits: number): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return Number(n).toFixed(digits);
}

export function fmtPercent(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return `${(n * 100).toFixed(digits)}%`;
}

export function barTimeSec(ts: string): number {
  return Math.floor(parseBarTimeMs(ts) / 1000);
}

export function fmtQty(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (Number.isInteger(n)) return n.toLocaleString("en-US");
  return String(Math.round(n * 10000) / 10000);
}

export type MoneyCurrency = "USD" | "CNY" | "HKD";

const CURRENCY_SIGN: Record<MoneyCurrency, string> = { USD: "$", CNY: "¥", HKD: "HK$" };

export function fmtMoney(n: number | null | undefined, currency: MoneyCurrency = "USD", digits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const sign = n < 0 ? "-" : "";
  return `${sign}${CURRENCY_SIGN[currency]}${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function signedMoney(n: number | null | undefined, currency: MoneyCurrency = "USD"): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `${n >= 0 ? "+" : "-"}${CURRENCY_SIGN[currency]}${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function signedPct(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `${n >= 0 ? "+" : "-"}${Math.abs(n).toFixed(digits)}%`;
}
