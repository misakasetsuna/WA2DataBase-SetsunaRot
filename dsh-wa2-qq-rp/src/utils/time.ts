const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const WEEKDAYS_ZH = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export interface BeijingDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
  weekdayZh: string;
  periodZh: string;
}

export function getBeijingParts(ms: number): BeijingDateParts {
  const d = new Date(ms + BEIJING_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const second = d.getUTCSeconds();
  const weekday = d.getUTCDay();

  let periodZh = "深夜";
  if (hour >= 5 && hour < 8) periodZh = "清晨";
  else if (hour >= 8 && hour < 11) periodZh = "上午";
  else if (hour >= 11 && hour < 13) periodZh = "中午";
  else if (hour >= 13 && hour < 18) periodZh = "下午";
  else if (hour >= 18 && hour < 23) periodZh = "晚上";

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday,
    weekdayZh: WEEKDAYS_ZH[weekday],
    periodZh,
  };
}

/**
 * 极短北京时间标注，如 `[12-13 14:20]`
 */
export function formatBeijingShort(ms: number): string {
  const p = getBeijingParts(ms);
  return `[${pad2(p.month)}-${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.minute)}]`;
}

/**
 * 精确北京时间（到秒），严格按 Asia/Shanghai (UTC+8) 换算，格式 `MM-DD HH:mm:ss`，例如 `12-14 19:08:12`。
 */
export function formatBeijingTimestamp(input: number | string | Date): string {
  let ms: number;
  if (typeof input === "number") {
    ms = input;
  } else if (input instanceof Date) {
    ms = input.getTime();
  } else {
    const trimmed = input.trim();
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
      ? `${trimmed.replace(" ", "T")}Z`
      : trimmed;
    ms = Date.parse(normalized);
  }
  if (!Number.isFinite(ms)) return "";
  const p = getBeijingParts(ms);
  return `${pad2(p.month)}-${pad2(p.day)} ${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
}

/**
 * 完整北京时间描述，如 `2026-12-13 星期日 14:20（下午）`
 */
export function formatBeijingFull(ms: number): string {
  const p = getBeijingParts(ms);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${p.weekdayZh} ${pad2(p.hour)}:${pad2(p.minute)}（${p.periodZh}）`;
}

/**
 * 逻辑日切分：北京时间 04:00 -> 次日 04:00 归属同一逻辑日 YYYY-MM-DD。
 */
export function getLogicDate(ms: number): string {
  const shifted = new Date(ms + BEIJING_OFFSET_MS - 4 * 60 * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/**
 * 格式化时间间隔，如 `3 小时 15 分钟` 或 `12 分钟`。
 */
export function formatGapDuration(gapMs: number): string {
  if (gapMs <= 0) return "刚刚";
  const totalMinutes = Math.floor(gapMs / 60_000);
  if (totalMinutes < 1) return "不到 1 分钟";
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const mins = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} 天`);
  if (hours > 0) parts.push(`${hours} 小时`);
  if (mins > 0) parts.push(`${mins} 分钟`);
  return parts.join(" ");
}
