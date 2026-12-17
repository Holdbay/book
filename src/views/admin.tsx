import type { Booking, EventType, Settings, WeeklyHours } from "../db";
import { formatWhen, minutesToHHMM } from "../time";
import { Layout } from "./layout";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function AdminPage(props: {
  settings: Settings;
  event: EventType;
  hours: WeeklyHours[];
  blocked: string[];
  upcoming: Booking[];
  who: string;
  notice?: { kind: "ok" | "error"; text: string };
  publicUrl: string;
}) {
  const { settings, event, hours, blocked, upcoming } = props;
  const byDay = new Map(hours.map((h) => [h.weekday, h]));
  const zones = Intl.supportedValuesOf("timeZone");
  return (
    <Layout title="Bookings admin">
      <main class="page">
        <div class="wrap admin">
          <header class="admin-head">
            <div>
              <h1 class="h2">Bookings</h1>
              <p class="muted">
                Signed in as {props.who}. Your booking page:{" "}
                <a href={`/${event.slug}`}>
                  {props.publicUrl}/{event.slug}
                </a>
              </p>
            </div>
          </header>

          {props.notice ? (
            <div class={props.notice.kind === "ok" ? "banner" : "banner banner-err"} role={props.notice.kind === "ok" ? "status" : "alert"}>
              {props.notice.text}
            </div>
          ) : null}

          <section class="panel">
            <h2 class="h3">Coming up</h2>
            {upcoming.length === 0 ? (
              <p class="muted">No bookings yet. They show up here as soon as someone books.</p>
            ) : (
              <div class="table-scroll">
                <table class="tbl">
                  <thead>
                    <tr>
                      <th scope="col">When ({settings.host_tz})</th>
                      <th scope="col">Guest</th>
                      <th scope="col">Note</th>
                      <th scope="col">
                        <span class="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {upcoming.map((b) => (
                      <tr>
                        <td>{formatWhen(b.start_ms, settings.host_tz, Math.round((b.end_ms - b.start_ms) / 60000))}</td>
                        <td>
                          <strong>{b.guest_name}</strong>
                          <br />
                          <span class="wrap-any">{b.guest_email}</span>
                        </td>
                        <td>{b.guest_note || <span class="muted">None</span>}</td>
                        <td>
                          <form method="post" action={`/admin/bookings/${b.id}/cancel`}>
                            <button class="btn btn-line btn-sm" type="submit" aria-label={`Cancel the call with ${b.guest_name}`}>
                              Cancel
                            </button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div class="admin-grid">
            <section class="panel">
              <h2 class="h3">Weekly hours</h2>
              <p class="muted">In {settings.host_tz}. Leave both empty for a day off. Times snap to 15 minutes.</p>
              <form method="post" action="/admin/hours" class="form">
                {DAYS.map((name, i) => {
                  const h = byDay.get(i);
                  return (
                    <fieldset class="hours-row">
                      <legend>{name}</legend>
                      <label>
                        <span class="sr-only">{name} from</span>
                        <input type="time" step="900" name={`start_${i}`} value={h ? minutesToHHMM(h.start_min) : ""} />
                      </label>
                      <span class="muted">to</span>
                      <label>
                        <span class="sr-only">{name} until</span>
                        <input type="time" step="900" name={`end_${i}`} value={h ? minutesToHHMM(h.end_min) : ""} />
                      </label>
                    </fieldset>
                  );
                })}
                <button class="btn btn-brass" type="submit">
                  Save hours
                </button>
              </form>
            </section>

            <section class="panel">
              <h2 class="h3">Days off</h2>
              <form method="post" action="/admin/blocked" class="form inline-form">
                <label class="field">
                  <span>Date</span>
                  <input type="date" name="day" required />
                </label>
                <button class="btn btn-brass" type="submit">
                  Add day off
                </button>
              </form>
              {blocked.length === 0 ? (
                <p class="muted">No days off set.</p>
              ) : (
                <ul class="plain-list">
                  {blocked.map((d) => (
                    <li>
                      <span>{d}</span>
                      <form method="post" action="/admin/blocked/remove">
                        <input type="hidden" name="day" value={d} />
                        <button class="btn btn-line btn-sm" type="submit" aria-label={`Remove day off ${d}`}>
                          Remove
                        </button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section class="panel">
            <h2 class="h3">Booking page</h2>
            <form method="post" action="/admin/event" class="form two-col">
              <label class="field">
                <span>Your name or business</span>
                <input name="host_name" value={settings.host_name} required maxlength={80} />
              </label>
              <label class="field">
                <span>Call title</span>
                <input name="title" value={event.title} required maxlength={80} />
              </label>
              <label class="field span-2">
                <span>Description</span>
                <textarea name="description" rows={2} maxlength={500}>
                  {event.description}
                </textarea>
              </label>
              <label class="field">
                <span>Length</span>
                <select name="duration_min">
                  {[15, 30, 45, 60, 90].map((m) => (
                    <option value={String(m)} selected={m === event.duration_min}>
                      {m} minutes
                    </option>
                  ))}
                </select>
              </label>
              <label class="field">
                <span>Your time zone</span>
                <select name="host_tz">
                  {zones.map((z) => (
                    <option value={z} selected={z === settings.host_tz}>
                      {z}
                    </option>
                  ))}
                </select>
              </label>
              <label class="field">
                <span>Where (shown to guests)</span>
                <input name="location_text" value={event.location_text} maxlength={80} />
              </label>
              <label class="field">
                <span>Meeting link (sent in the invite)</span>
                <input name="location_url" type="url" value={event.location_url} maxlength={300} placeholder="https://" />
              </label>
              <label class="field">
                <span>Shortest notice, in hours</span>
                <input name="min_notice_h" type="number" min={0} max={336} value={String(Math.round(settings.min_notice_min / 60))} />
              </label>
              <label class="field">
                <span>How far ahead, in days</span>
                <input name="max_days_ahead" type="number" min={1} max={365} value={String(settings.max_days_ahead)} />
              </label>
              <div class="span-2">
                <button class="btn btn-brass" type="submit">
                  Save booking page
                </button>
              </div>
            </form>
          </section>
        </div>
      </main>
    </Layout>
  );
}
