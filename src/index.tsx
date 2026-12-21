import { Hono, type Context } from "hono";
import { verifyAdmin } from "./access";
import { blocksFor, openSlots } from "./availability";
import { getBlockedDays, getEvent, getEventById, getSettings, getWeeklyHours, type Booking, type Env, type EventType, type Settings } from "./db";
import { sendGuestMail, sendHostMail, type MailKind } from "./email";
import { hhmmToMinutes, isValidTimeZone, MIN, DAY } from "./time";
import { hashToken, isTokenShape, newId, tokenFor } from "./tokens";
import { AdminPage } from "./views/admin";
import { BookingPage, type BookingConfig } from "./views/booking";
import { CancelConfirmPage, ManagePage, MessagePage, OptOutPage } from "./views/manage";
import { getReviewSettings, REVIEW_DELAYS_MIN, REVIEW_URL_RE, reviewStats, runReviewRequests, verifySig } from "./reviews";

type App = { Bindings: Env; Variables: { admin: string } };
const app = new Hono<App>();

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join("; ");

// Chrome leaves Origin off some same-origin requests, so fall back to
// Sec-Fetch-Site, then to Referer for browsers that send neither.
function sameSite(req: Request): boolean {
  const self = new URL(req.url).origin;
  const origin = req.headers.get("Origin");
  if (origin) return origin === self;
  const site = req.headers.get("Sec-Fetch-Site");
  if (site) return site === "same-origin";
  const ref = req.headers.get("Referer");
  if (!ref) return false;
  try {
    return new URL(ref).origin === self;
  } catch {
    return false;
  }
}

app.use("*", async (c, next) => {
  // Every state-changing request must come from this site's own pages.
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    if (!sameSite(c.req.raw)) return c.json({ error: "bad_origin" }, 403);
  }
  await next();
  c.header("Content-Security-Policy", CSP);
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "same-origin");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (c.req.url.startsWith("https://")) c.header("Strict-Transport-Security", "max-age=31536000");
});

// ---------- helpers ----------

const MAX_UPCOMING_PER_EMAIL = 3;
const EMAIL_RE = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[A-Za-z]{2,}$/;

function clean(s: unknown, max: number): string {
  return typeof s === "string" ? s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max) : "";
}

// Names, addresses and time zones end up in email headers and calendar
// lines, so they must stay on one line.
function cleanLine(s: unknown, max: number): string {
  return clean(s, max * 2).replace(/\s+/g, " ").trim().slice(0, max);
}

// Manage links carry a token in the path; keep it out of logs.
function logPath(url: string): string {
  return new URL(url).pathname.replace(/^\/manage\/[^/]+/, "/manage/[token]").replace(/^\/(r|u)\/[^/]+\/[^/]+/, "/$1/[id]/[sig]");
}

// PUBLIC_URL wins. Without it, requests fall back to their own origin, and
// cron reminders go out without a manage link rather than with a wrong one.
function publicBase(env: Env, reqUrl?: string): string | undefined {
  const set = (env.PUBLIC_URL ?? "").trim().replace(/\/+$/, "");
  if (set) return set;
  return reqUrl ? new URL(reqUrl).origin : undefined;
}

async function manageUrl(env: Env, bookingId: string, reqUrl?: string): Promise<string | undefined> {
  const base = publicBase(env, reqUrl);
  return base ? `${base}/manage/${await tokenFor(env.TOKEN_SECRET, bookingId)}` : undefined;
}

function mailLater(c: Context<App>, label: string, p: Promise<unknown>) {
  c.executionCtx.waitUntil(
    p.catch((e: unknown) => {
      console.error(JSON.stringify({ msg: "email_failed", label, error: String(e) }));
    }),
  );
}

async function sendBoth(c: Context<App>, kind: "booked" | "rescheduled" | "cancelled", settings: Settings, event: EventType, booking: Booking, notifyHost: boolean) {
  const now = Date.now();
  const url = kind === "cancelled" ? undefined : await manageUrl(c.env, booking.id, c.req.url);
  const ctx = { env: c.env, settings, event, booking, manageUrl: url, nowMs: now };
  mailLater(c, `guest_${kind}`, sendGuestMail(kind, ctx));
  if (notifyHost) mailLater(c, `host_${kind}`, sendHostMail(kind, ctx));
}

async function bookingByToken(env: Env, token: string): Promise<Booking | null> {
  if (!isTokenShape(token)) return null;
  return env.DB.prepare("SELECT * FROM bookings WHERE token_hash = ?").bind(await hashToken(token)).first<Booking>();
}

function isUniqueError(e: unknown): boolean {
  return /UNIQUE constraint failed: slot_locks/i.test(String(e));
}

async function rateLimited(c: Context<App>, what: string): Promise<boolean> {
  if (!c.env.BOOK_LIMITER) return false;
  const ip = c.req.header("CF-Connecting-IP") ?? "local";
  const { success } = await c.env.BOOK_LIMITER.limit({ key: `${what}:${ip}` });
  return !success;
}

// ---------- public pages ----------

app.get("/", async (c) => {
  const ev = await c.env.DB.prepare("SELECT slug FROM event_types WHERE active = 1 ORDER BY id LIMIT 1").first<{ slug: string }>();
  if (!ev) return c.html(<MessagePage title="Nothing to book yet" body="This booking page isn't set up yet." />, 404);
  return c.redirect(`/${ev.slug}`, 302);
});

app.get("/healthz", (c) => c.text("ok"));

// ---------- JSON API used by /assets/book.js ----------

app.get("/api/slots", async (c) => {
  const slug = clean(c.req.query("event"), 64);
  const from = Number(c.req.query("from"));
  const to = Number(c.req.query("to"));
  if (!slug || !Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 45 * DAY) {
    return c.json({ error: "bad_range" }, 400);
  }
  const [settings, event] = await Promise.all([getSettings(c.env.DB), getEvent(c.env.DB, slug)]);
  if (!event) return c.json({ error: "no_event" }, 404);

  let ignore: string | undefined;
  let current: number | undefined;
  const token = c.req.query("token");
  if (token) {
    const b = await bookingByToken(c.env, token);
    if (b && b.status === "confirmed") {
      ignore = b.id; // its own time doesn't block a nearby new time
      current = b.start_ms; // but moving to the same time isn't a move
    }
  }
  const slots = (await openSlots(c.env.DB, settings, event, from, to, Date.now(), ignore)).filter((t) => t !== current);
  c.header("Cache-Control", "no-store");
  return c.json({ slots });
});

app.post("/api/bookings", async (c) => {
  if (await rateLimited(c, "book")) return c.json({ error: "slow_down" }, 429);
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: "bad_json" }, 400);
  // Hidden field real people never fill in.
  if (clean(body.website, 200)) return c.json({ error: "rejected" }, 400);

  const slug = clean(body.event, 64);
  const name = cleanLine(body.name, 100);
  const email = cleanLine(body.email, 254).toLowerCase();
  const note = clean(body.note, 1000);
  const tz = clean(body.tz, 64);
  const start = Number(body.startMs);
  const fields: Record<string, string> = {};
  if (!name) fields.name = "missing";
  if (!EMAIL_RE.test(email)) fields.email = "invalid";
  if (!isValidTimeZone(tz)) fields.tz = "invalid";
  if (!Number.isSafeInteger(start)) fields.startMs = "invalid";
  if (Object.keys(fields).length) return c.json({ error: "invalid", fields }, 400);

  const [settings, event] = await Promise.all([getSettings(c.env.DB), getEvent(c.env.DB, slug)]);
  if (!event) return c.json({ error: "no_event" }, 404);

  const now = Date.now();
  // One address can't hold more than a few upcoming calls. This caps how much
  // mail a stranger can aim at someone else's inbox, and how many slots one
  // person can tie up.
  const held = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE guest_email = ? AND status = 'confirmed' AND end_ms > ?")
    .bind(email, now)
    .first<{ n: number }>();
  if ((held?.n ?? 0) >= MAX_UPCOMING_PER_EMAIL) return c.json({ error: "too_many" }, 429);

  const ok = await openSlots(c.env.DB, settings, event, start, start + 1, now);
  if (ok[0] !== start) return c.json({ error: "taken" }, 409);

  const id = newId();
  const token = await tokenFor(c.env.TOKEN_SECRET, id);
  const end = start + event.duration_min * MIN;
  const booking: Booking = {
    id,
    event_id: event.id,
    start_ms: start,
    end_ms: end,
    guest_name: name,
    guest_email: email,
    guest_note: note,
    guest_tz: tz,
    status: "confirmed",
    token_hash: await hashToken(token),
    ics_sequence: 0,
    created_ms: now,
    cancelled_ms: null,
    remind_24h_ms: null,
    remind_1h_ms: null,
  };
  const db = c.env.DB;
  try {
    await db.batch([
      db
        .prepare(
          "INSERT INTO bookings (id, event_id, start_ms, end_ms, guest_name, guest_email, guest_note, guest_tz, token_hash, created_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id, event.id, start, end, name, email, note, tz, booking.token_hash, now),
      ...blocksFor(start, event.duration_min).map((b) => db.prepare("INSERT INTO slot_locks (block_ms, booking_id) VALUES (?, ?)").bind(b, id)),
    ]);
  } catch (e) {
    if (isUniqueError(e)) return c.json({ error: "taken" }, 409);
    console.error(JSON.stringify({ msg: "book_failed", error: String(e) }));
    return c.json({ error: "save_failed" }, 500);
  }

  console.log(JSON.stringify({ msg: "booked", id, start }));
  await sendBoth(c, "booked", settings, event, booking, true);
  return c.json({ ok: true, startMs: start, endMs: end, email }, 201);
});

app.post("/api/bookings/reschedule", async (c) => {
  if (await rateLimited(c, "book")) return c.json({ error: "slow_down" }, 429);
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: "bad_json" }, 400);
  const token = clean(body.token, 64);
  const tz = clean(body.tz, 64);
  const start = Number(body.startMs);
  if (!Number.isSafeInteger(start) || !isValidTimeZone(tz)) return c.json({ error: "invalid" }, 400);

  const booking = await bookingByToken(c.env, token);
  if (!booking || booking.status !== "confirmed") return c.json({ error: "not_found" }, 404);
  const [settings, event] = await Promise.all([getSettings(c.env.DB), getEventById(c.env.DB, booking.event_id)]);
  if (!event) return c.json({ error: "no_event" }, 404);

  const now = Date.now();
  if (start === booking.start_ms) return c.json({ error: "same_time" }, 409);
  const ok = await openSlots(c.env.DB, settings, event, start, start + 1, now, booking.id);
  if (ok[0] !== start) return c.json({ error: "taken" }, 409);

  const end = start + event.duration_min * MIN;
  const db = c.env.DB;
  try {
    await db.batch([
      db.prepare("DELETE FROM slot_locks WHERE booking_id = ?").bind(booking.id),
      ...blocksFor(start, event.duration_min).map((b) => db.prepare("INSERT INTO slot_locks (block_ms, booking_id) VALUES (?, ?)").bind(b, booking.id)),
      db
        .prepare(
          "UPDATE bookings SET start_ms = ?, end_ms = ?, guest_tz = ?, ics_sequence = ics_sequence + 1, remind_24h_ms = NULL, remind_1h_ms = NULL WHERE id = ? AND status = 'confirmed'",
        )
        .bind(start, end, tz, booking.id),
    ]);
  } catch (e) {
    if (isUniqueError(e)) return c.json({ error: "taken" }, 409);
    console.error(JSON.stringify({ msg: "reschedule_failed", error: String(e) }));
    return c.json({ error: "save_failed" }, 500);
  }
  const updated: Booking = { ...booking, start_ms: start, end_ms: end, guest_tz: tz, ics_sequence: booking.ics_sequence + 1, remind_24h_ms: null, remind_1h_ms: null };
  console.log(JSON.stringify({ msg: "rescheduled", id: booking.id, start }));
  await sendBoth(c, "rescheduled", settings, event, updated, true);
  return c.json({ ok: true, startMs: start, endMs: end, email: booking.guest_email }, 200);
});

// ---------- guest manage links ----------

app.get("/manage/:token", async (c) => {
  const token = c.req.param("token");
  const booking = await bookingByToken(c.env, token);
  if (!booking) return c.html(<MessagePage title="Link not found" body="This link doesn't match a booking. Check that you copied the whole link from your email." />, 404);
  const [settings, event] = await Promise.all([getSettings(c.env.DB), getEventById(c.env.DB, booking.event_id)]);
  if (!event) return c.notFound();
  const notice = c.req.query("done") === "cancelled" ? "Cancelled. We emailed you a confirmation." : undefined;
  return c.html(<ManagePage settings={settings} event={event} booking={booking} token={token} notice={notice} />);
});

app.get("/manage/:token/reschedule", async (c) => {
  const token = c.req.param("token");
  const booking = await bookingByToken(c.env, token);
  if (!booking || booking.status !== "confirmed" || booking.start_ms < Date.now()) return c.redirect(`/manage/${token}`, 302);
  const [settings, event] = await Promise.all([getSettings(c.env.DB), getEventById(c.env.DB, booking.event_id)]);
  if (!event) return c.notFound();
  const config: BookingConfig = {
    mode: "reschedule",
    event: event.slug,
    durationMin: event.duration_min,
    hostName: settings.host_name,
    hostTz: settings.host_tz,
    maxDaysAhead: settings.max_days_ahead,
    locationKnown: !!event.location_url,
    token,
    current: { startMs: booking.start_ms, guestTz: booking.guest_tz, email: booking.guest_email },
  };
  return c.html(<BookingPage settings={settings} event={event} config={config} />);
});

app.post("/manage/:token/cancel", async (c) => {
  const token = c.req.param("token");
  const booking = await bookingByToken(c.env, token);
  if (!booking) return c.html(<MessagePage title="Link not found" body="This link doesn't match a booking." />, 404);
  const [settings, event] = await Promise.all([getSettings(c.env.DB), getEventById(c.env.DB, booking.event_id)]);
  if (!event) return c.notFound();
  if (booking.status !== "confirmed") return c.redirect(`/manage/${token}`, 303);
  const form = await c.req.parseBody();
  if (form.confirm !== "yes") return c.html(<CancelConfirmPage settings={settings} event={event} booking={booking} token={token} />);

  await cancelBooking(c, booking, settings, event, true);
  return c.redirect(`/manage/${token}?done=cancelled`, 303);
});

async function cancelBooking(c: Context<App>, booking: Booking, settings: Settings, event: EventType, notifyHost: boolean) {
  const now = Date.now();
  const db = c.env.DB;
  const [, res] = await db.batch([
    db.prepare("DELETE FROM slot_locks WHERE booking_id = ?").bind(booking.id),
    db.prepare("UPDATE bookings SET status = 'cancelled', cancelled_ms = ?, ics_sequence = ics_sequence + 1 WHERE id = ? AND status = 'confirmed'").bind(now, booking.id),
  ]);
  if (!res.meta.changes) return;
  console.log(JSON.stringify({ msg: "cancelled", id: booking.id }));
  await sendBoth(c, "cancelled", settings, event, { ...booking, status: "cancelled", ics_sequence: booking.ics_sequence + 1 }, notifyHost);
}

// ---------- host admin (behind Cloudflare Access) ----------

const admin = new Hono<App>();

admin.use("*", async (c, next) => {
  const who = await verifyAdmin(c.req.raw, c.env);
  if (!who) return c.html(<MessagePage title="Not signed in" body="The admin page needs a Cloudflare Access sign-in." />, 403);
  c.set("admin", who.email);
  c.header("Cache-Control", "no-store");
  await next();
});

admin.get("/", async (c) => {
  const db = c.env.DB;
  const [settings, event, hours, blocked, upcoming] = await Promise.all([
    getSettings(db),
    db.prepare("SELECT * FROM event_types ORDER BY id LIMIT 1").first<EventType>(),
    getWeeklyHours(db),
    getBlockedDays(db),
    db.prepare("SELECT * FROM bookings WHERE status = 'confirmed' AND end_ms > ? ORDER BY start_ms LIMIT 200").bind(Date.now()).all<Booking>(),
  ]);
  const now = Date.now();
  const [review, stats, finished] = await Promise.all([
    getReviewSettings(db),
    reviewStats(db, now - 30 * DAY),
    db.prepare("SELECT * FROM bookings WHERE status = 'confirmed' AND end_ms <= ? AND end_ms > ? ORDER BY end_ms DESC LIMIT 50").bind(now, now - 7 * DAY).all<Booking>(),
  ]);
  const optedOut = await db
    .prepare("SELECT email FROM review_optouts WHERE email IN (SELECT lower(guest_email) FROM bookings WHERE status = 'confirmed' AND end_ms <= ? AND end_ms > ?)")
    .bind(now, now - 7 * DAY)
    .all<{ email: string }>();
  if (!event) return c.text("No event type", 500);
  const msg = c.req.query("msg");
  const notices: Record<string, { kind: "ok" | "error"; text: string }> = {
    saved: { kind: "ok", text: "Saved." },
    hours_saved: { kind: "ok", text: "Weekly hours saved." },
    off_added: { kind: "ok", text: "Day off added." },
    off_removed: { kind: "ok", text: "Day off removed." },
    page_saved: { kind: "ok", text: "Booking page saved." },
    reviews_saved: { kind: "ok", text: "Review requests saved." },
    no_show: { kind: "ok", text: "Marked as a no-show. No review email goes out." },
    showed_up: { kind: "ok", text: "No-show undone. The review email goes out as usual." },
    cancelled: { kind: "ok", text: "Call cancelled. The guest got an email." },
    bad_hours: { kind: "error", text: "Each day needs a start before its end, on a 15-minute mark. Nothing was saved." },
    bad_day: { kind: "error", text: "Pick a date first." },
    bad_event: { kind: "error", text: "Check the fields: the title can't be empty, and the meeting link has to start with https://. Nothing was saved." },
    bad_review: { kind: "error", text: "To turn review emails on, paste a review link that starts with https://. Nothing was saved." },
  };
  return c.html(
    <AdminPage
      settings={settings}
      event={event}
      hours={hours}
      blocked={blocked}
      upcoming={upcoming.results}
      who={c.get("admin")}
      notice={msg ? notices[msg] : undefined}
      publicUrl={publicBase(c.env, c.req.url) ?? ""}
      review={review}
      reviewStats={stats}
      finished={finished.results}
      optedOut={optedOut.results.map((r) => r.email)}
      reviewsCanSend={!!(c.env.PUBLIC_URL ?? "").trim() && !!c.env.MAIL_FROM}
    />,
  );
});

admin.post("/hours", async (c) => {
  const form = await c.req.parseBody();
  const rows: { weekday: number; start: number; end: number }[] = [];
  for (let d = 0; d < 7; d++) {
    const s = String(form[`start_${d}`] ?? "");
    const e = String(form[`end_${d}`] ?? "");
    if (!s && !e) continue;
    const sm = hhmmToMinutes(s);
    const em = hhmmToMinutes(e);
    if (sm === null || em === null || sm >= em || sm % 15 || em % 15) return c.redirect("/admin?msg=bad_hours#hours", 303);
    rows.push({ weekday: d, start: sm, end: em });
  }
  const db = c.env.DB;
  await db.batch([
    db.prepare("DELETE FROM weekly_hours"),
    ...rows.map((r) => db.prepare("INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES (?, ?, ?)").bind(r.weekday, r.start, r.end)),
  ]);
  return c.redirect("/admin?msg=hours_saved#hours", 303);
});

admin.post("/blocked", async (c) => {
  const day = String((await c.req.parseBody()).day ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return c.redirect("/admin?msg=bad_day#days-off", 303);
  await c.env.DB.prepare("INSERT OR IGNORE INTO blocked_days (day) VALUES (?)").bind(day).run();
  return c.redirect("/admin?msg=off_added#days-off", 303);
});

admin.post("/blocked/remove", async (c) => {
  const day = String((await c.req.parseBody()).day ?? "");
  await c.env.DB.prepare("DELETE FROM blocked_days WHERE day = ?").bind(day).run();
  return c.redirect("/admin?msg=off_removed#days-off", 303);
});

admin.post("/event", async (c) => {
  const f = await c.req.parseBody();
  const hostName = cleanLine(f.host_name, 80);
  const title = cleanLine(f.title, 80);
  const description = clean(f.description, 500);
  const duration = Number(f.duration_min);
  const tz = clean(f.host_tz, 64);
  const locText = cleanLine(f.location_text, 80);
  const locUrl = clean(f.location_url, 300);
  const noticeH = Number(f.min_notice_h);
  const ahead = Number(f.max_days_ahead);
  const okUrl = !locUrl || /^https:\/\/[^\s"<>]+$/.test(locUrl);
  if (
    !hostName ||
    !title ||
    ![15, 30, 45, 60, 90].includes(duration) ||
    !isValidTimeZone(tz) ||
    !okUrl ||
    !Number.isInteger(noticeH) ||
    noticeH < 0 ||
    noticeH > 336 ||
    !Number.isInteger(ahead) ||
    ahead < 1 ||
    ahead > 365
  ) {
    return c.redirect("/admin?msg=bad_event#page", 303);
  }
  const db = c.env.DB;
  const ev = await db.prepare("SELECT id FROM event_types ORDER BY id LIMIT 1").first<{ id: number }>();
  if (!ev) return c.text("No event type", 500);
  const set = (k: string, v: string) => db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, v);
  await db.batch([
    db
      .prepare("UPDATE event_types SET title = ?, description = ?, duration_min = ?, location_text = ?, location_url = ? WHERE id = ?")
      .bind(title, description, duration, locText, locUrl, ev.id),
    set("host_name", hostName),
    set("host_tz", tz),
    set("min_notice_min", String(noticeH * 60)),
    set("max_days_ahead", String(ahead)),
  ]);
  return c.redirect("/admin?msg=page_saved#page", 303);
});

admin.post("/reviews", async (c) => {
  const f = await c.req.parseBody();
  const enabled = f.enabled === "1";
  const url = clean(f.review_url, 500);
  const delay = Number(f.delay_min);
  const line = cleanLine(f.review_line, 300);
  if ((enabled && !REVIEW_URL_RE.test(url)) || (url && !REVIEW_URL_RE.test(url)) || !REVIEW_DELAYS_MIN.includes(delay) || !line) {
    return c.redirect("/admin?msg=bad_review#reviews", 303);
  }
  const db = c.env.DB;
  const set = (k: string, v: string) => db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, v);
  await db.batch([set("review_enabled", enabled ? "1" : "0"), set("review_url", url), set("review_delay_min", String(delay)), set("review_line", line)]);
  return c.redirect("/admin?msg=reviews_saved#reviews", 303);
});

// A no-show gets no review email. Only before the email went out.
admin.post("/bookings/:id/no-show", async (c) => {
  const noShow = (await c.req.parseBody()).no_show === "1" ? 1 : 0;
  await c.env.DB.prepare("UPDATE bookings SET no_show = ? WHERE id = ? AND review_sent_ms IS NULL").bind(noShow, c.req.param("id")).run();
  return c.redirect(`/admin?msg=${noShow ? "no_show" : "showed_up"}#reviews`, 303);
});

admin.post("/bookings/:id/cancel", async (c) => {
  const db = c.env.DB;
  const booking = await db.prepare("SELECT * FROM bookings WHERE id = ?").bind(c.req.param("id")).first<Booking>();
  if (!booking) return c.redirect("/admin#bookings", 303);
  const [settings, event] = await Promise.all([getSettings(db), getEventById(db, booking.event_id)]);
  if (event) await cancelBooking(c, booking, settings, event, false);
  return c.redirect("/admin?msg=cancelled", 303);
});

app.route("/admin", admin);

// ---------- review links from the after-visit email ----------

// Counts the first click, then sends the guest to the host's review page.
app.get("/r/:id/:sig", async (c) => {
  const id = c.req.param("id");
  if (!(await verifySig(c.env.TOKEN_SECRET, "review", id, c.req.param("sig")))) {
    return c.html(<MessagePage title="Link not valid" body="This review link doesn't work. It may have been copied incompletely." />, 404);
  }
  const review = await getReviewSettings(c.env.DB);
  await c.env.DB.prepare("UPDATE bookings SET review_clicked_ms = COALESCE(review_clicked_ms, ?) WHERE id = ?").bind(Date.now(), id).run();
  if (!REVIEW_URL_RE.test(review.url)) {
    return c.html(<MessagePage title="Thanks" body="The review page isn't set up yet. Thanks for wanting to leave one." />, 200);
  }
  c.header("Cache-Control", "no-store");
  return c.redirect(review.url, 302);
});

// Opening the stop link only shows a button, so mail scanners that follow
// links can't opt guests out by themselves.
app.get("/u/:id/:sig", async (c) => {
  const id = c.req.param("id");
  const sig = c.req.param("sig");
  if (!(await verifySig(c.env.TOKEN_SECRET, "optout", id, sig))) {
    return c.html(<MessagePage title="Link not valid" body="This link doesn't work. It may have been copied incompletely." />, 404);
  }
  const settings = await getSettings(c.env.DB);
  return c.html(<OptOutPage settings={settings} action={`/u/${id}/${sig}`} />);
});

app.post("/u/:id/:sig", async (c) => {
  const id = c.req.param("id");
  if (!(await verifySig(c.env.TOKEN_SECRET, "optout", id, c.req.param("sig")))) {
    return c.html(<MessagePage title="Link not valid" body="This link doesn't work. It may have been copied incompletely." />, 404);
  }
  const b = await c.env.DB.prepare("SELECT guest_email FROM bookings WHERE id = ?").bind(id).first<{ guest_email: string }>();
  if (b) {
    await c.env.DB.prepare("INSERT OR IGNORE INTO review_optouts (email, created_ms) VALUES (?, ?)").bind(b.guest_email.toLowerCase(), Date.now()).run();
  }
  return c.html(<MessagePage title="Done" body="You won't get review emails from us again. Booking emails still come as usual." />);
});

// ---------- the booking page itself (last, so it doesn't shadow other routes) ----------

app.get("/:slug{[a-z0-9-]{1,64}}", async (c) => {
  const [settings, event] = await Promise.all([getSettings(c.env.DB), getEvent(c.env.DB, c.req.param("slug"))]);
  if (!event) return c.html(<MessagePage title="Page not found" body="There's no booking page at this address." />, 404);
  const config: BookingConfig = {
    mode: "book",
    event: event.slug,
    durationMin: event.duration_min,
    hostName: settings.host_name,
    hostTz: settings.host_tz,
    maxDaysAhead: settings.max_days_ahead,
    locationKnown: !!event.location_url,
  };
  return c.html(<BookingPage settings={settings} event={event} config={config} />);
});

app.notFound((c) => c.html(<MessagePage title="Page not found" body="There's nothing at this address." />, 404));
app.onError((err, c) => {
  console.error(JSON.stringify({ msg: "unhandled", error: String(err), path: logPath(c.req.url) }));
  return c.html(<MessagePage title="Something broke on our side" body="Try again in a minute. Your booking, if you made one, is safe." />, 500);
});

// ---------- reminders, run by the cron trigger ----------

async function runReminders(env: Env, now: number) {
  const db = env.DB;
  const settings = await getSettings(db);
  const events = new Map<number, EventType>();
  let sent = 0;
  const jobs: { kind: MailKind; col: "remind_24h_ms" | "remind_1h_ms"; window: number; minLead: number }[] = [
    // Only remind if the booking was made well before the call; otherwise the confirmation is fresh enough.
    { kind: "reminder_24h", col: "remind_24h_ms", window: 24 * 60 * MIN, minLead: 20 * 60 * MIN },
    { kind: "reminder_1h", col: "remind_1h_ms", window: 60 * MIN, minLead: 2 * 60 * MIN },
  ];
  for (const j of jobs) {
    // Claim rows first, so a slow run and the next one can't both send the same reminder.
    const { results } = await db
      .prepare(`UPDATE bookings SET ${j.col} = ? WHERE status = 'confirmed' AND ${j.col} IS NULL AND start_ms > ? AND start_ms <= ? RETURNING *`)
      .bind(now, now + (j.kind === "reminder_24h" ? 60 * MIN : 0), now + j.window)
      .all<Booking>();
    for (const b of results) {
      if (b.start_ms - b.created_ms < j.minLead) continue;
      let ev = events.get(b.event_id);
      if (!ev) {
        ev = (await getEventById(db, b.event_id)) ?? undefined;
        if (!ev) continue;
        events.set(b.event_id, ev);
      }
      try {
        await sendGuestMail(j.kind, { env, settings, event: ev, booking: b, manageUrl: await manageUrl(env, b.id), nowMs: now });
        sent++;
      } catch (e) {
        console.error(JSON.stringify({ msg: "reminder_failed", id: b.id, kind: j.kind, error: String(e) }));
      }
    }
  }
  console.log(JSON.stringify({ msg: "reminders_run", sent }));
}

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const now = Date.now();
    ctx.waitUntil(runReminders(env, now));
    ctx.waitUntil(
      runReviewRequests(env, now, publicBase(env)).catch((e: unknown) => {
        console.error(JSON.stringify({ msg: "reviews_failed", error: String(e) }));
      }),
    );
  },
} satisfies ExportedHandler<Env>;
