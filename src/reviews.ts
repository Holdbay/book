// Review requests: after a booking ends, the guest gets one email with a
// summary of the visit and a link to the host's Google review page.
//
// Rules this follows on purpose:
// - Every guest is asked the same way. No star rating first, no filtering out
//   unhappy guests, no discount or gift. Google's Maps content policy bans
//   selectively asking happy customers and offering incentives.
// - One email per booking, never a second reminder. The visit summary comes
//   first; the review link is secondary. Every email has a stop link.
// - Old bookings are never swept up: only bookings that ended in the last
//   two days are eligible when the cron runs.

import type { Booking, Env, EventType, Settings } from "./db";
import { getEventById, getSettings } from "./db";
import { esc, from, html, skipped } from "./email";
import { formatWhen, MIN, DAY } from "./time";

export interface ReviewSettings {
  enabled: boolean;
  url: string;
  delayMin: number;
  line: string;
}

export const REVIEW_DELAYS_MIN = [60, 120, 240, 1440];
export const REVIEW_URL_RE = /^https:\/\/[^\s"<>]+$/;
export const REVIEW_LOOKBACK_MS = 2 * DAY;

export async function getReviewSettings(db: D1Database): Promise<ReviewSettings> {
  const { results } = await db
    .prepare("SELECT key, value FROM settings WHERE key IN ('review_enabled', 'review_url', 'review_delay_min', 'review_line')")
    .all<{ key: string; value: string }>();
  const m = new Map(results.map((r) => [r.key, r.value]));
  const delay = Number(m.get("review_delay_min") ?? 120);
  return {
    enabled: m.get("review_enabled") === "1",
    url: m.get("review_url") ?? "",
    delayMin: REVIEW_DELAYS_MIN.includes(delay) ? delay : 120,
    line: m.get("review_line") ?? "",
  };
}

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Signed links: /r/<bookingId>/<sig> and /u/<bookingId>/<sig>. The purpose is
// part of what's signed, so a review link can't be reused as a manage link.
export async function signFor(secret: string, purpose: "review" | "optout", bookingId: string): Promise<string> {
  if (!secret || secret.length < 32) throw new Error("TOKEN_SECRET must be set (32+ chars)");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${purpose}:${bookingId}`));
  return b64url(new Uint8Array(sig));
}

export async function verifySig(secret: string, purpose: "review" | "optout", bookingId: string, sig: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/.test(bookingId) || !/^[A-Za-z0-9_-]{43}$/.test(sig)) return false;
  const want = await signFor(secret, purpose, bookingId);
  // Same length by construction; compare every character.
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

export async function reviewLinks(env: Env, base: string, bookingId: string) {
  return {
    click: `${base}/r/${bookingId}/${await signFor(env.TOKEN_SECRET, "review", bookingId)}`,
    optout: `${base}/u/${bookingId}/${await signFor(env.TOKEN_SECRET, "optout", bookingId)}`,
  };
}

export async function sendReviewMail(
  env: Env,
  settings: Settings,
  event: EventType,
  booking: Booking,
  review: ReviewSettings,
  links: { click: string; optout: string },
  nowMs: number,
): Promise<boolean> {
  const ctx = { env, settings, event, booking, nowMs };
  if (skipped("review_request", "guest", ctx)) return false;
  const title = `${event.title} with ${settings.host_name}`;
  const when = formatWhen(booking.start_ms, booking.guest_tz, event.duration_min);
  const lead = "Thanks for your time.";
  const rows: [string, string][] = [
    ["What", esc(title)],
    ["When", esc(when)],
  ];
  const footer =
    `${esc(review.line)}<br><a href="${esc(links.click)}" style="color:#7A5C24;font-weight:600">Leave a review</a>` +
    `<br><br><span style="font-size:12px">Don't want these emails? <a href="${esc(links.optout)}" style="color:#4D565C">Stop review emails</a>.</span>`;
  const text = [
    lead,
    "",
    `What: ${title}`,
    `When: ${when}`,
    "",
    review.line,
    `Leave a review: ${links.click}`,
    "",
    `Stop review emails: ${links.optout}`,
  ].join("\n");
  await env.EMAIL.send({
    to: booking.guest_email,
    from: from(env),
    ...(env.HOST_EMAIL ? { replyTo: env.HOST_EMAIL } : {}),
    subject: `Thanks: ${title}`,
    html: html(lead, rows, footer),
    text,
  });
  return true;
}

// Run by the cron trigger. Claims rows first (sets review_sent_ms), so two
// overlapping runs can't both email the same guest.
export async function runReviewRequests(env: Env, now: number, base: string | undefined): Promise<number> {
  const db = env.DB;
  const review = await getReviewSettings(db);
  if (!review.enabled || !REVIEW_URL_RE.test(review.url)) return 0;
  if (!base) {
    // Without PUBLIC_URL the links in the email would be wrong, so send nothing.
    console.log(JSON.stringify({ msg: "reviews_skipped", reason: "no_public_url" }));
    return 0;
  }
  const due = now - review.delayMin * MIN;
  const { results } = await db
    .prepare(
      `UPDATE bookings SET review_sent_ms = ?
       WHERE status = 'confirmed' AND no_show = 0 AND review_sent_ms IS NULL
         AND end_ms <= ? AND end_ms > ?
         AND lower(guest_email) NOT IN (SELECT email FROM review_optouts)
       RETURNING *`,
    )
    .bind(now, due, due - REVIEW_LOOKBACK_MS)
    .all<Booking>();
  if (results.length === 0) return 0;
  const settings = await getSettings(db);
  const events = new Map<number, EventType>();
  let sent = 0;
  for (const b of results) {
    let ev = events.get(b.event_id);
    if (!ev) {
      ev = (await getEventById(db, b.event_id)) ?? undefined;
      if (!ev) continue;
      events.set(b.event_id, ev);
    }
    try {
      if (await sendReviewMail(env, settings, ev, b, review, await reviewLinks(env, base, b.id), now)) sent++;
    } catch (e) {
      console.error(JSON.stringify({ msg: "review_failed", id: b.id, error: String(e) }));
    }
  }
  console.log(JSON.stringify({ msg: "reviews_run", claimed: results.length, sent }));
  return sent;
}

export interface ReviewStats {
  sent: number;
  clicked: number;
  optedOut: number;
}

export async function reviewStats(db: D1Database, sinceMs: number): Promise<ReviewStats> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM bookings WHERE review_sent_ms >= ?1) AS sent,
         (SELECT COUNT(*) FROM bookings WHERE review_sent_ms >= ?1 AND review_clicked_ms IS NOT NULL) AS clicked,
         (SELECT COUNT(*) FROM review_optouts WHERE created_ms >= ?1) AS optedOut`,
    )
    .bind(sinceMs)
    .first<ReviewStats>();
  return row ?? { sent: 0, clicked: 0, optedOut: 0 };
}
