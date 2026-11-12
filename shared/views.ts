import type { Indicator } from "./status";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ------------------------------------------------------------------ time

export interface ActivityTimes {
  statusEnteredAt: number | null;
  lastPromptAt: number | null;
  createdAt: number | null;
}

/**
 * The later of the last prompt and the last status change. A workspace with neither falls back
 * to its creation time. `statusEnteredAt` also moves when a workspace is read.
 */
export function lastActivity(times: ActivityTimes): number | null {
  const { statusEnteredAt: status, lastPromptAt: prompt } = times;
  if (status === null && prompt === null) return times.createdAt;
  return Math.max(status ?? -Infinity, prompt ?? -Infinity);
}

/** Local midnight of the day `offset` calendar days from `now`'s day. DST-safe. */
export function localDayStart(now: number, offset = 0): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  if (offset !== 0) {
    date.setDate(date.getDate() + offset);
    date.setHours(0, 0, 0, 0);
  }
  return date.getTime();
}

/** Running, or active at or after local midnight. */
export function isToday(
  workspace: ActivityTimes & { indicator: Indicator },
  midnight: number,
): boolean {
  if (workspace.indicator === "running") return true;
  const at = lastActivity(workspace);
  return at !== null && at >= midnight;
}

/** "now", "5m", "3h", "2d", then the local date ("Nov 3"). */
export function relativeTime(at: number, now: number): string {
  const elapsed = now - at;
  if (elapsed < MINUTE) return "now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}m`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)}h`;
  if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)}d`;
  const date = new Date(at);
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

/** Delay until the next whole minute, so a ticking clock flips labels on time. */
export function msToNextMinute(now: number): number {
  return MINUTE - (now % MINUTE);
}
