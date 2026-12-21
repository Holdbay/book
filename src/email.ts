import type { Booking, Env, EventType, Settings } from "./db";
import { buildIcs, toBase64 } from "./ics";
import { formatWhen, isoDay, localParts } from "./time";

export type MailKind = "booked" | "rescheduled" | "cancelled" | "reminder_24h" | "reminder_1h";

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function locationLine(ev: EventType): string {
  if (ev.location_url) return `${ev.location_text || "Video call"}: ${ev.location_url}`;
  return ev.location_text || "Video call. The host will send the link.";
}

export interface Ctx {
  env: Env;
  settings: Settings;
  event: EventType;
  booking: Booking;
  manageUrl?: string;
  nowMs: number;
}

function guestCopy(kind: MailKind, c: Ctx) {
  const when = formatWhen(c.booking.start_ms, c.booking.guest_tz, c.event.duration_min);
  const title = `${c.event.title} with ${c.settings.host_name}`;
  // The 24h reminder can land on the same calendar day as the call, so say which.
  const sameDay = isoDay(localParts(c.booking.start_ms, c.booking.guest_tz)) === isoDay(localParts(c.nowMs, c.booking.guest_tz));
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: c.booking.guest_tz, hour: "numeric", minute: "2-digit" }).format(c.booking.start_ms);
  const subject = {
    booked: `Booked: ${title}`,
    rescheduled: `New time: ${title}`,
    cancelled: `Cancelled: ${title}`,
    reminder_24h: `${sameDay ? "Today" : "Tomorrow"} at ${clock}: ${title}`,
    reminder_1h: `Starting at ${clock}: ${title}`,
  }[kind];
  const lead = {
    booked: "You're booked.",
    rescheduled: "Your call has a new time.",
    cancelled: "Your call is cancelled. Nothing else to do.",
    reminder_24h: sameDay ? `A reminder that your call is today at ${clock}.` : `A reminder that your call is tomorrow at ${clock}.`,
    reminder_1h: `Your call starts soon, at ${clock}.`,
  }[kind];
  return { subject, lead, when, title };
}

export function html(lead: string, rows: [string, string][], footer: string): string {
  const r = rows
    .map(([k, v]) => `<tr><td style="padding:6px 16px 6px 0;color:#4D565C;vertical-align:top">${esc(k)}</td><td style="padding:6px 0;font-weight:600">${v}</td></tr>`)
    .join("");
  return `<!doctype html><html><body style="margin:0;background:#E3E4E0;font-family:'Host Grotesk',Helvetica,Arial,sans-serif;color:#16191B">
<div style="max-width:560px;margin:0 auto;padding:32px 16px">
<div style="background:#FFFFFF;border-radius:16px;padding:28px">
<p style="margin:0 0 18px;font-size:20px;font-weight:600">${esc(lead)}</p>
<table style="border-collapse:collapse;font-size:15px">${r}</table>
<p style="margin:22px 0 0;font-size:14px;color:#4D565C">${footer}</p>
</div>
<p style="margin:14px 0 0;font-size:12px;color:#4D565C">Booking by HoldBay</p>
</div></body></html>`;
}

export function from(env: Env) {
  return { email: env.MAIL_FROM, name: env.MAIL_FROM_NAME };
}

function ics(c: Ctx, method: "REQUEST" | "CANCEL", attendee: { email: string; name: string }) {
  return buildIcs({
    uid: `${c.booking.id}@holdbay`,
    sequence: c.booking.ics_sequence,
    method,
    startMs: c.booking.start_ms,
    endMs: c.booking.end_ms,
    summary: `${c.event.title} with ${c.settings.host_name}`,
    description: [locationLine(c.event), c.manageUrl ? `Reschedule or cancel: ${c.manageUrl}` : ""].filter(Boolean).join("\n"),
    location: c.event.location_url || c.event.location_text,
    organizerEmail: c.env.MAIL_FROM,
    organizerName: c.settings.host_name,
    attendeeEmail: attendee.email,
    attendeeName: attendee.name,
    nowMs: c.nowMs,
  });
}

// Addresses under the reserved .invalid TLD (RFC 2606) can never receive mail.
// Load tests book with them, so the app counts the email it would send and
// skips the send. Real guests can't be affected: their mail would bounce anyway.
export function isTestAddress(email: string): boolean {
  return email.toLowerCase().endsWith(".invalid");
}

// No sender configured means no email at all: bookings still work.
export function skipped(kind: string, to: "guest" | "host", c: Ctx): boolean {
  const reason = !c.env.MAIL_FROM ? "no_sender" : isTestAddress(c.booking.guest_email) ? "test_address" : "";
  if (!reason) return false;
  console.log(JSON.stringify({ msg: "email_skipped", kind, to, reason }));
  return true;
}

export async function sendGuestMail(kind: MailKind, c: Ctx): Promise<void> {
  if (skipped(kind, "guest", c)) return;
  const g = guestCopy(kind, c);
  const loc = c.event.location_url
    ? `<a href="${esc(c.event.location_url)}" style="color:#7A5C24">${esc(c.event.location_text || "Join the call")}</a>`
    : esc(locationLine(c.event));
  const rows: [string, string][] = [
    ["What", esc(g.title)],
    ["When", esc(g.when)],
    ["Where", loc],
  ];
  const footer =
    kind === "cancelled" || !c.manageUrl
      ? "If this wasn't you, reply to this email."
      : `Need to move it? <a href="${esc(c.manageUrl)}" style="color:#7A5C24">Reschedule or cancel</a>.`;
  const text = [g.lead, "", `What: ${g.title}`, `When: ${g.when}`, `Where: ${locationLine(c.event)}`, "", c.manageUrl && kind !== "cancelled" ? `Reschedule or cancel: ${c.manageUrl}` : ""].join("\n");
  const attach = kind === "booked" || kind === "rescheduled" || kind === "cancelled";
  await c.env.EMAIL.send({
    to: c.booking.guest_email,
    from: from(c.env),
    ...(c.env.HOST_EMAIL ? { replyTo: c.env.HOST_EMAIL } : {}),
    subject: g.subject,
    html: html(g.lead, rows, footer),
    text,
    attachments: attach
      ? [
          {
            content: toBase64(ics(c, kind === "cancelled" ? "CANCEL" : "REQUEST", { email: c.booking.guest_email, name: c.booking.guest_name })),
            filename: "invite.ics",
            type: "text/calendar",
            disposition: "attachment",
          },
        ]
      : undefined,
  });
}

export async function sendHostMail(kind: "booked" | "rescheduled" | "cancelled", c: Ctx): Promise<void> {
  if (!c.env.HOST_EMAIL) return;
  if (skipped(kind, "host", c)) return;
  const when = formatWhen(c.booking.start_ms, c.settings.host_tz, c.event.duration_min);
  const verb = { booked: "New booking", rescheduled: "Booking moved", cancelled: "Booking cancelled" }[kind];
  const rows: [string, string][] = [
    ["Who", `${esc(c.booking.guest_name)} (${esc(c.booking.guest_email)})`],
    ["What", esc(c.event.title)],
    ["When", esc(when)],
  ];
  if (c.booking.guest_note) rows.push(["Note", esc(c.booking.guest_note)]);
  await c.env.EMAIL.send({
    to: c.env.HOST_EMAIL,
    from: from(c.env),
    replyTo: c.booking.guest_email,
    subject: `${verb}: ${c.booking.guest_name}, ${when}`,
    html: html(`${verb}.`, rows, "Manage bookings in your admin page."),
    text: `${verb}.\n\nWho: ${c.booking.guest_name} (${c.booking.guest_email})\nWhat: ${c.event.title}\nWhen: ${when}${c.booking.guest_note ? `\nNote: ${c.booking.guest_note}` : ""}`,
    attachments: [
      {
        content: toBase64(ics(c, kind === "cancelled" ? "CANCEL" : "REQUEST", { email: c.env.HOST_EMAIL, name: c.settings.host_name })),
        filename: "invite.ics",
        type: "text/calendar",
        disposition: "attachment",
      },
    ],
  });
}
