import { raw } from "hono/html";
import type { Booking, EventType, Settings, WeeklyHours } from "../db";
import type { ReviewSettings, ReviewStats } from "../reviews";
import { REVIEW_DELAYS_MIN, REVIEW_LOOKBACK_MS } from "../reviews";
import { localParts, minutesToHHMM } from "../time";
import { asset, HoldBayMark, Layout } from "./layout";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// The week as a host reads it: Monday first.
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DURATIONS = [15, 30, 45, 60, 90];

// JSON inside a <script type="application/json"> block: escape < so a value can't close the tag.
function safeJson(v: unknown): string {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

/** "9:00 AM" for a minute of the day; 1440 (end of day) reads as midnight. */
function clock(min: number): string {
  if (min === 1440) return "12:00 AM";
  const h = Math.floor(min / 60);
  const m = min % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function fmt(tz: string, opts: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, ...opts });
}

/** "9:30 to 10:00 AM", or "11:30 AM to 12:00 PM" when the two halves differ. */
function range(startMs: number, endMs: number, tz: string): string {
  const t = fmt(tz, { hour: "numeric", minute: "2-digit" });
  let a = t.format(startMs);
  const b = t.format(endMs);
  if (a.slice(-2) === b.slice(-2)) a = a.slice(0, -3);
  return `${a} to ${b}`;
}

function dayIndex(ms: number, tz: string): number {
  const p = localParts(ms, tz);
  return Math.floor(Date.UTC(p.year, p.month - 1, p.day) / 86_400_000);
}

function relativeDay(ms: number, nowMs: number, tz: string): string {
  const n = dayIndex(ms, tz) - dayIndex(nowMs, tz);
  if (n <= 0) return ms <= nowMs ? "Happening now" : "Today";
  if (n === 1) return "Tomorrow";
  return `In ${n} days`;
}

/** The guest's own clock for the call, when they booked from another time zone. */
function guestTime(b: Booking, tz: string): string | null {
  if (!b.guest_tz || b.guest_tz === tz) return null;
  try {
    const mine = range(b.start_ms, b.end_ms, tz);
    const theirs = range(b.start_ms, b.end_ms, b.guest_tz);
    const city = (b.guest_tz.split("/").pop() || b.guest_tz).replace(/_/g, " ");
    if (theirs === mine) return null;
    const sameDay = dayIndex(b.start_ms, b.guest_tz) === dayIndex(b.start_ms, tz);
    const day = sameDay ? "" : `${fmt(b.guest_tz, { weekday: "short" }).format(b.start_ms)}, `;
    return `${day}${theirs} in ${city}`;
  } catch {
    return null;
  }
}

function zoneAbbr(tz: string, ms: number): string {
  return fmt(tz, { timeZoneName: "short" }).formatToParts(ms).find((p) => p.type === "timeZoneName")?.value ?? tz;
}

function Icon(props: { d: string; size?: number }) {
  const s = props.size ?? 16;
  return (
    <svg width={s} height={s} viewBox="0 0 16 16" aria-hidden="true">
      <path d={props.d} fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

function CancelForm(props: { b: Booking; when: string; dark?: boolean }) {
  const { b } = props;
  return (
    <form
      method="post"
      action={`/admin/bookings/${b.id}/cancel`}
      data-confirm="cancel"
      data-guest={b.guest_name}
      data-when={props.when}
    >
      <button class={props.dark ? "btn-line-dk btn-cancel" : "btn btn-line btn-sm"} type="submit" aria-label={`Cancel the call with ${b.guest_name}`}>
        Cancel call
      </button>
    </form>
  );
}

function NextCall(props: { b?: Booking; tz: string; nowMs: number; bookingUrl: string }) {
  const { b, tz } = props;
  if (!b) {
    return (
      <section class="pane-dk next next-empty" aria-labelledby="next-title">
        <p class="next-kicker">Next call</p>
        <h2 class="next-day" id="next-title">
          No calls booked yet
        </h2>
        <p class="muted-dk">Your booking page is open. Share the link and new calls land here.</p>
        <p class="next-link wrap-any">{props.bookingUrl}</p>
        <div class="next-actions">
          <button class="btn btn-brass" type="button" data-copy={props.bookingUrl} hidden>
            Copy link
          </button>
          <a class="btn-line-dk" href={props.bookingUrl}>
            Open booking page
          </a>
        </div>
      </section>
    );
  }
  const day = fmt(tz, { weekday: "long", month: "long", day: "numeric" }).format(b.start_ms);
  const first = b.guest_name.split(/\s+/)[0] || b.guest_name;
  const theirs = guestTime(b, tz);
  return (
    <section class="pane-dk next" aria-labelledby="next-title">
      <div class="next-top">
        <p class="next-kicker">Next call</p>
        <p class="next-when">{relativeDay(b.start_ms, props.nowMs, tz)}</p>
      </div>
      <div class="next-slot">
        <h2 class="next-day" id="next-title">
          {day}
        </h2>
        <p class="next-time">{range(b.start_ms, b.end_ms, tz)}</p>
      </div>
      <div class="next-guest">
        <p class="next-name">{b.guest_name}</p>
        <a class="next-mail wrap-any" href={`mailto:${b.guest_email}`}>
          {b.guest_email}
        </a>
        {b.guest_note ? <p class="next-note">{b.guest_note}</p> : null}
      </div>
      <dl class="next-facts">
        {theirs ? (
          <div>
            <dt>{first}'s time</dt>
            <dd>{theirs}</dd>
          </div>
        ) : null}
        <div>
          <dt>Booked</dt>
          <dd>{fmt(tz, { month: "short", day: "numeric" }).format(b.created_ms)}</dd>
        </div>
      </dl>
      <div class="next-actions">
        <a class="btn btn-brass" href={`mailto:${b.guest_email}`}>
          Email {first}
        </a>
        <CancelForm b={b} when={`${day}, ${range(b.start_ms, b.end_ms, tz)}`} dark />
      </div>
    </section>
  );
}

function LaterList(props: { list: Booking[]; tz: string }) {
  const { list, tz } = props;
  const groups: { label: string; items: Booking[] }[] = [];
  const dayFmt = fmt(tz, { weekday: "short", month: "short", day: "numeric" });
  for (const b of list) {
    const label = dayFmt.format(b.start_ms);
    const g = groups[groups.length - 1];
    if (g && g.label === label) g.items.push(b);
    else groups.push({ label, items: [b] });
  }
  return (
    <section class="panel later" id="bookings" aria-labelledby="later-title">
      <div class="panel-head">
        <h2 class="h3" id="later-title">
          After that
        </h2>
        {list.length ? <span class="count">{list.length === 1 ? "1 call" : `${list.length} calls`}</span> : null}
      </div>
      {list.length === 0 ? (
        <p class="empty">Nothing else booked yet.</p>
      ) : (
        <div class="agenda">
          {groups.map((g) => (
            <div class="agenda-day">
              <h3 class="agenda-date">{g.label}</h3>
              <ul class="agenda-list">
                {g.items.map((b) => (
                  <li class="agenda-row">
                    <span class="agenda-time">{range(b.start_ms, b.end_ms, tz)}</span>
                    <div class="agenda-guest">
                      <span class="agenda-name">{b.guest_name}</span>
                      <a class="agenda-mail wrap-any" href={`mailto:${b.guest_email}`}>
                        {b.guest_email}
                      </a>
                      {b.guest_note ? <span class="agenda-note">{b.guest_note}</span> : null}
                    </div>
                    <CancelForm b={b} when={`${g.label}, ${range(b.start_ms, b.end_ms, tz)}`} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function HoursPanel(props: { hours: WeeklyHours[]; tz: string; nowMs: number }) {
  const byDay = new Map(props.hours.map((h) => [h.weekday, h]));
  return (
    <section class="panel hours" id="hours" aria-labelledby="hours-title">
      <div class="panel-head">
        <h2 class="h3" id="hours-title">
          Weekly hours
        </h2>
        <span class="count">
          {props.tz.split("/").pop()?.replace(/_/g, " ")} time ({zoneAbbr(props.tz, props.nowMs)})
        </span>
      </div>
      <form method="post" action="/admin/hours" class="hours-form" data-track novalidate>
        <ul class="week">
          {WEEK_ORDER.map((i) => {
            const h = byDay.get(i);
            const name = DAYS[i];
            const start = h ? h.start_min : 540;
            const end = h ? h.end_min : 1020;
            return (
              <li class={h ? "week-row" : "week-row off"} data-day={String(i)}>
                <label class="switch">
                  <input type="checkbox" role="switch" checked={!!h} data-switch aria-describedby={`closed-${i}`} />
                  <span class="switch-track" aria-hidden="true"></span>
                  <span class="week-name">{name}</span>
                </label>
                <div class="week-times">
                  <input type="hidden" name={`start_${i}`} value={h ? minutesToHHMM(h.start_min) : ""} data-keep={minutesToHHMM(start)} />
                  <input type="hidden" name={`end_${i}`} value={h ? minutesToHHMM(h.end_min) : ""} data-keep={minutesToHHMM(end)} />
                  <button type="button" class="time-btn" data-time="start" aria-haspopup="dialog" aria-label={`${name} opens at ${clock(start)}`}>
                    {clock(start)}
                  </button>
                  <span class="week-to" aria-hidden="true">
                    to
                  </span>
                  <button type="button" class="time-btn" data-time="end" aria-haspopup="dialog" aria-label={`${name} closes at ${clock(end)}`}>
                    {clock(end)}
                  </button>
                </div>
                <span class="week-closed" id={`closed-${i}`}>
                  {h ? "" : "Closed"}
                </span>
                <p class="week-err" role="alert" hidden>
                  The end has to come after the start.
                </p>
              </li>
            );
          })}
        </ul>
        <div class="save-row">
          <span class="dirty" aria-live="polite"></span>
          <button class="btn btn-brass" type="submit">
            Save hours
          </button>
        </div>
      </form>
    </section>
  );
}

function DaysOffPanel(props: { blocked: string[]; todayKey: string; openDays: number[] }) {
  const longFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const label = (k: string) => {
    const [y, m, d] = k.split("-").map(Number);
    return longFmt.format(Date.UTC(y, m - 1, d));
  };
  const upcoming = props.blocked.filter((d) => d >= props.todayKey);
  return (
    <section class="panel daysoff" id="days-off" aria-labelledby="off-title">
      <div class="panel-head">
        <h2 class="h3" id="off-title">
          Days off
        </h2>
        <span class="count">Guests can't book these days</span>
      </div>
      <div class="dcal" id="dcal" data-today={props.todayKey} data-open={props.openDays.join(",")}>
        {/* The first frame, same size as the calendar admin.js draws, so nothing moves when it arrives. */}
        <div class="dcal-head">
          <span class="sk sk-month" aria-hidden="true"></span>
          <span class="dcal-nav" aria-hidden="true">
            <span class="sk dcal-sk-btn"></span>
            <span class="sk dcal-sk-btn"></span>
          </span>
        </div>
        <div class="dcal-grid" aria-hidden="true">
          {Array.from({ length: 7 }, () => (
            <span class="dcal-wd">
              <span class="sk dcal-sk-wd"></span>
            </span>
          ))}
          {Array.from({ length: 42 }, () => (
            <span class="sk dcal-sk-day"></span>
          ))}
        </div>
      </div>
      <form method="post" action="/admin/blocked" class="dcal-act" id="dcal-act">
        <input type="hidden" name="day" value="" />
        <p class="dcal-hint">Pick a day on the calendar.</p>
      </form>
      <div class="off-list-wrap">
        <h3 class="off-list-title">Coming days off</h3>
        {upcoming.length === 0 ? (
          <p class="empty">None yet. Every open day can be booked.</p>
        ) : (
          <ul class="off-list">
            {upcoming.map((d) => (
              <li>
                <span>{label(d)}</span>
                <form method="post" action="/admin/blocked/remove">
                  <input type="hidden" name="day" value={d} />
                  <button class="btn btn-line btn-sm" type="submit" aria-label={`Remove the day off on ${label(d)}`}>
                    Remove
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </div>
      <script type="application/json" id="dcal-data">
        {raw(safeJson({ blocked: props.blocked }))}
      </script>
    </section>
  );
}

function PagePanel(props: { settings: Settings; event: EventType; zones: string[] }) {
  const { settings, event } = props;
  return (
    <section class="panel settings" id="page" aria-labelledby="page-title">
      <div class="panel-head">
        <h2 class="h3" id="page-title">
          Booking page
        </h2>
        <span class="count">What guests see before they book</span>
      </div>
      <form method="post" action="/admin/event" class="set-form" data-track>
        <div class="set-group">
          <label class="field">
            <span>Your name or business</span>
            <input name="host_name" value={settings.host_name} required maxlength={80} autocomplete="off" />
          </label>
          <label class="field">
            <span>Call title</span>
            <input name="title" value={event.title} required maxlength={80} autocomplete="off" />
          </label>
          <label class="field span-2">
            <span>Description</span>
            <textarea name="description" rows={3} maxlength={500}>
              {event.description}
            </textarea>
          </label>
        </div>
        <div class="set-group">
          <fieldset class="field span-2 seg-field">
            <legend>Length</legend>
            <div class="seg">
              {DURATIONS.map((m) => (
                <label class="seg-opt">
                  <input type="radio" name="duration_min" value={String(m)} checked={m === event.duration_min} />
                  <span>{m} min</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label class="field">
            <span>Your time zone</span>
            <span class="select-wrap">
              <select name="host_tz">
                {props.zones.map((z) => (
                  <option value={z} selected={z === settings.host_tz}>
                    {z.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
              <Icon d="m4 6 4 4 4-4" />
            </span>
          </label>
          <label class="field">
            <span>Where (shown to guests)</span>
            <input name="location_text" value={event.location_text} maxlength={80} placeholder="Video call" />
          </label>
          <label class="field span-2">
            <span>
              Meeting link <span class="opt">(sent in the invite, not shown on the page)</span>
            </span>
            <input name="location_url" type="url" inputmode="url" value={event.location_url} maxlength={300} placeholder="https://" />
          </label>
          <label class="field">
            <span>Shortest notice</span>
            <span class="unit">
              <input name="min_notice_h" type="number" inputmode="numeric" min={0} max={336} value={String(Math.round(settings.min_notice_min / 60))} />
              <span aria-hidden="true">hours</span>
            </span>
          </label>
          <label class="field">
            <span>Book up to</span>
            <span class="unit">
              <input name="max_days_ahead" type="number" inputmode="numeric" min={1} max={365} value={String(settings.max_days_ahead)} />
              <span aria-hidden="true">days ahead</span>
            </span>
          </label>
        </div>
        <div class="save-row">
          <span class="dirty" aria-live="polite"></span>
          <button class="btn btn-brass" type="submit">
            Save booking page
          </button>
        </div>
      </form>
    </section>
  );
}

export function AdminPage(props: {
  settings: Settings;
  event: EventType;
  hours: WeeklyHours[];
  blocked: string[];
  upcoming: Booking[];
  who: string;
  notice?: { kind: "ok" | "error"; text: string };
  publicUrl: string;
  review: ReviewSettings;
  reviewStats: ReviewStats;
  finished: Booking[];
  optedOut: string[];
  reviewsCanSend: boolean;
}) {
  const { settings, event, hours, blocked, upcoming } = props;
  const tz = settings.host_tz;
  const now = Date.now();
  const p = localParts(now, tz);
  const todayKey = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  const zones = Intl.supportedValuesOf("timeZone");
  const bookingUrl = `${props.publicUrl}/${event.slug}`;
  const [next, ...later] = upcoming;
  return (
    <Layout title="Bookings" scripts={[asset("/assets/admin.js")]}>
      <main class="page adm">
        <div class="adm-wrap">
          <header class="adm-head">
            <div class="adm-brand">
              <HoldBayMark />
              <div>
                <h1 class="adm-title">Bookings</h1>
                <p class="adm-who wrap-any">{props.who}</p>
              </div>
            </div>
            <a class="btn-line-dk adm-open" href={`/${event.slug}`}>
              <span>Booking page</span>
              <Icon d="M6 3h7v7M13 3 4 12" size={14} />
            </a>
          </header>

          <div class="adm-grid">
            <NextCall b={next} tz={tz} nowMs={now} bookingUrl={bookingUrl} />
            {next ? <LaterList list={later} tz={tz} /> : null}
            <HoursPanel hours={hours} tz={tz} nowMs={now} />
            <DaysOffPanel blocked={blocked} todayKey={todayKey} openDays={hours.map((h) => h.weekday)} />
            <PagePanel settings={settings} event={event} zones={zones} />
            <ReviewPanel review={props.review} stats={props.reviewStats} finished={props.finished} optedOut={props.optedOut} tz={tz} nowMs={now} canSend={props.reviewsCanSend} />
          </div>
        </div>

        {props.notice ? (
          <div class={props.notice.kind === "ok" ? "toast" : "toast toast-err"} role={props.notice.kind === "ok" ? "status" : "alert"} data-toast={props.notice.kind}>
            {props.notice.kind === "ok" ? <Icon d="m3.5 8.5 3 3 6-7" /> : <Icon d="M8 4.5v4.5M8 11.5v.01" />}
            <span>{props.notice.text}</span>
            <button type="button" class="toast-x" aria-label="Dismiss">
              <Icon d="m4 4 8 8M12 4l-8 8" size={14} />
            </button>
          </div>
        ) : null}
      </main>
    </Layout>
  );
}

function delayLabel(m: number): string {
  return m === 1440 ? "1 day" : `${m / 60} hr`;
}

function shortWhen(ms: number, tz: string): string {
  return fmt(tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);
}

type ReviewRowState = "opened" | "sent" | "no_show" | "opted_out" | "too_old" | "waiting" | "off";

function reviewState(b: Booking, review: ReviewSettings, optedOut: Set<string>, nowMs: number): ReviewRowState {
  if (b.review_clicked_ms) return "opened";
  if (b.review_sent_ms) return "sent";
  if (b.no_show) return "no_show";
  if (optedOut.has(b.guest_email.toLowerCase())) return "opted_out";
  if (b.end_ms < nowMs - review.delayMin * 60000 - REVIEW_LOOKBACK_MS) return "too_old";
  return review.enabled ? "waiting" : "off";
}

const STATE_TEXT: Record<ReviewRowState, string> = {
  opened: "Sent, link opened",
  sent: "Sent",
  no_show: "No-show, not sent",
  opted_out: "Asked to stop, not sent",
  too_old: "Too old, not sent",
  waiting: "Not sent yet",
  off: "Review emails are off",
};

// After a call ends, one email: the call summary, then the host's review link.
function ReviewPanel(props: { review: ReviewSettings; stats: ReviewStats; finished: Booking[]; optedOut: string[]; tz: string; nowMs: number; canSend: boolean }) {
  const { review, stats, finished, tz } = props;
  const optedOut = new Set(props.optedOut);
  return (
    <section class="panel settings" id="reviews" aria-labelledby="reviews-title">
      <div class="panel-head">
        <h2 class="h3" id="reviews-title">
          Review requests
        </h2>
        <span class="count">
          Last 30 days: {stats.sent} sent, {stats.clicked} opened, {stats.optedOut} stopped
        </span>
      </div>
      <p class="muted review-intro">
        When a call ends, the guest gets one email with a summary of the call and your review link. Every guest is asked the same way. Google doesn't
        allow asking only happy customers or offering anything in return.
      </p>
      {!props.canSend ? <p class="empty">No emails go out until PUBLIC_URL and MAIL_FROM are set.</p> : null}
      <form method="post" action="/admin/reviews" class="set-form" data-track>
        <div class="set-group">
          <label class="switch span-2">
            <input type="checkbox" role="switch" name="enabled" value="1" checked={review.enabled} />
            <span class="switch-track" aria-hidden="true"></span>
            <span class="week-name">Send review requests</span>
          </label>
          <label class="field span-2">
            <span>
              Your review link <span class="opt">(from Get more reviews in your Google Business Profile)</span>
            </span>
            <input name="review_url" type="url" inputmode="url" value={review.url} maxlength={500} placeholder="https://" />
          </label>
          <fieldset class="field span-2 seg-field">
            <legend>Send after the call ends</legend>
            <div class="seg">
              {REVIEW_DELAYS_MIN.map((m) => (
                <label class="seg-opt">
                  <input type="radio" name="delay_min" value={String(m)} checked={m === review.delayMin} />
                  <span>{delayLabel(m)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label class="field span-2">
            <span>Line above the link</span>
            <textarea name="review_line" rows={2} maxlength={300} required>
              {review.line}
            </textarea>
          </label>
        </div>
        <div class="save-row">
          <span class="dirty" aria-live="polite"></span>
          <button class="btn btn-brass" type="submit">
            Save review requests
          </button>
        </div>
      </form>
      {finished.length === 0 ? null : (
        <div class="agenda review-list">
          <h3 class="agenda-date">Calls that ended in the last 7 days</h3>
          <ul class="agenda-list">
            {finished.map((b) => {
              const st = reviewState(b, review, optedOut, props.nowMs);
              const canMark = st === "waiting" || st === "off" || st === "no_show";
              return (
                <li class="agenda-row">
                  <span class="agenda-time">{shortWhen(b.end_ms, tz)}</span>
                  <div class="agenda-guest">
                    <span class="agenda-name">{b.guest_name}</span>
                    <span class="agenda-note">{STATE_TEXT[st]}</span>
                  </div>
                  {canMark ? (
                    <form method="post" action={`/admin/bookings/${b.id}/no-show`}>
                      <input type="hidden" name="no_show" value={b.no_show ? "0" : "1"} />
                      <button class="btn btn-line btn-sm" type="submit" aria-label={`${b.no_show ? "Undo no-show for" : "Mark no-show for"} ${b.guest_name}`}>
                        {b.no_show ? "They came" : "No-show"}
                      </button>
                    </form>
                  ) : (
                    <span></span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
