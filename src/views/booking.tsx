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
              <div id="hb-left-step"></div>
            </section>
            <section class="pane pane-lt" id="hb-right" aria-live="polite">
              <div class="state">
                <h2 class="h2">{resched ? "Pick a new time" : "Loading open times"}</h2>
                <p class="muted">Loading open times...</p>
                <noscript>
                  <p>This page needs JavaScript to show open times. Reply to the email you got from {settings.host_name} to book another way.</p>
                </noscript>
              </div>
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
