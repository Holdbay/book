import { addDays, isoDay, localParts, zonedToUtc, MIN, DAY } from "./time";
import { getBlockedDays, getWeeklyHours, type EventType, type Settings } from "./db";

export const BLOCK_MIN = 15;
const BLOCK = BLOCK_MIN * MIN;

/** The 15-minute blocks a booking from start to start+duration occupies. */
export function blocksFor(startMs: number, durationMin: number): number[] {
  const out: number[] = [];
  for (let t = startMs; t < startMs + durationMin * MIN; t += BLOCK) out.push(t);
  return out;
}

/**
 * Open start times (UTC ms) for an event between fromMs and toMs.
 * ignoreBookingId lets a guest reschedule into a time that overlaps their own booking.
 */
export async function openSlots(
  db: D1Database,
  settings: Settings,
  event: EventType,
  fromMs: number,
  toMs: number,
  nowMs: number,
  ignoreBookingId?: string,
): Promise<number[]> {
  const earliest = Math.max(fromMs, nowMs + settings.min_notice_min * MIN);
  const latest = Math.min(toMs, nowMs + settings.max_days_ahead * DAY);
  if (earliest >= latest) return [];

  const [hours, blocked, locks] = await Promise.all([
    getWeeklyHours(db),
    getBlockedDays(db),
    db
      .prepare("SELECT block_ms, booking_id FROM slot_locks WHERE block_ms >= ? AND block_ms < ?")
      .bind(earliest - DAY, latest + DAY)
      .all<{ block_ms: number; booking_id: string }>(),
  ]);
  const byDay = new Map(hours.map((h) => [h.weekday, h]));
  const blockedSet = new Set(blocked);
  const taken = new Set(locks.results.filter((l) => l.booking_id !== ignoreBookingId).map((l) => l.block_ms));

  const tz = settings.host_tz;
  const first = localParts(earliest - DAY, tz);
  const out: number[] = [];
  for (let i = 0; i < 400; i++) {
    const d = addDays(first.year, first.month, first.day, i);
    const dayStart = zonedToUtc(d.year, d.month, d.day, 0, tz);
    if (dayStart !== null && dayStart > latest) break;
    if (blockedSet.has(isoDay(d))) continue;
    const h = byDay.get(d.weekday);
    if (!h) continue;
    for (let m = h.start_min; m + event.duration_min <= h.end_min; m += settings.slot_step_min) {
      const start = zonedToUtc(d.year, d.month, d.day, m, tz);
      if (start === null || start < earliest || start > latest) continue;
      if (blocksFor(start, event.duration_min).some((b) => taken.has(b))) continue;
      out.push(start);
    }
  }
  return out;
}
