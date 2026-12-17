import { raw } from "hono/html";
import type { EventType, Settings } from "../db";
import { asset, HostBlock, Layout } from "./layout";

export interface BookingConfig {
  mode: "book" | "reschedule";
  event: string;
  durationMin: number;
  hostName: string;
  hostTz: string;
  maxDaysAhead: number;
  locationKnown: boolean;
  token?: string;
  current?: { startMs: number; guestTz: string; email: string };
}

// JSON inside a <script type="application/json"> block: escape < so a value can't close the tag.
function safeJson(v: unknown): string {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

const Sk = (props: { class: string }) => <span class={`sk ${props.class}`} aria-hidden="true"></span>;

// The first frame, drawn by the server before book.js runs. It has the same boxes at the same
// sizes as the loaded page (book.js draws the same skeleton while it fetches a month), so the
// card doesn't grow or jump when the times arrive.
function CalendarSkeleton() {
  const chevron = (d: string) => (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
  return (
    <div class="cal" aria-hidden="true">
      <div class="cal-head">
        <p class="h3">
          <Sk class="sk-dk sk-month" />
        </p>
        <div class="cal-nav">
          <button type="button" class="icon-btn" disabled tabindex={-1}>
            {chevron("M10 3 5 8l5 5")}
          </button>
          <button type="button" class="icon-btn" disabled tabindex={-1}>
            {chevron("m6 3 5 5-5 5")}
          </button>
        </div>
      </div>
      <div class="cal-grid wait">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((w) => (
          <div class="cal-wd">{w}</div>
        ))}
        {Array.from({ length: 42 }, () => (
          <span class="day sk-day"></span>
        ))}
      </div>
      <p class="cal-note">Shaded days have open times.</p>
    </div>
  );
}

function TimesSkeleton(props: { resched: boolean; hostName: string }) {
  return (
    <div class="step">
      <div class="state">
        {props.resched ? (
          <>
            <h2 class="h2">Pick a new time</h2>
            <p class="muted">
              <Sk class="sk-line" />
            </p>
            <p class="h3">
              <Sk class="sk-h3" />
            </p>
          </>
        ) : (
          <p class="h2">
            <Sk class="sk-h2" />
          </p>
        )}
        <div class="tz-row">
          <span>Times shown in</span>
          <Sk class="sk-tz" />
        </div>
      </div>
      <p class="sr-only" role="status">
        Loading open times
      </p>
      <noscript>
        <p class="box">This page needs JavaScript to show open times. Reply to the email you got from {props.hostName} to book another way.</p>
      </noscript>
      <div class="slots" aria-hidden="true">
        {[3, 6].map((n) => (
          <div class="slot-group">
            <div class="slot-group-head">
              <Sk class="sk-gh" />
              <Sk class="sk-gh sk-gh-r" />
            </div>
            <div class="slot-grid">
              {Array.from({ length: n }, () => (
                <Sk class="sk-slot" />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div class="bar">
        <div class="bar-time">
          <span>Your time</span>
          <span>Pick a time</span>
        </div>
        <button type="button" class="btn btn-brass" disabled>
          {props.resched ? "Move my call" : "Continue"}
        </button>
      </div>
    </div>
  );
}

export function BookingPage(props: { settings: Settings; event: EventType; config: BookingConfig }) {
  const { settings, event, config } = props;
  const resched = config.mode === "reschedule";
  return (
    <Layout title={`${resched ? "Pick a new time: " : ""}${event.title} with ${settings.host_name}`} scripts={[asset("/assets/book.js")]}>
      <main class="page">
        <div class="wrap">
          <div class="card" id="hb-card">
            <section class="pane pane-dk" id="hb-left">
              <HostBlock settings={settings} event={event} />
              <div id="hb-left-step">
                <CalendarSkeleton />
              </div>
            </section>
            <section class="pane pane-lt" id="hb-right" aria-live="polite">
              <TimesSkeleton resched={resched} hostName={settings.host_name} />
            </section>
          </div>
          <p class="foot">Booking by HoldBay</p>
        </div>
      </main>
      <script type="application/json" id="hb-config">
        {raw(safeJson(config))}
      </script>
    </Layout>
  );
}
