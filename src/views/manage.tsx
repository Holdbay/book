import type { Booking, EventType, Settings } from "../db";
import { formatWhen } from "../time";
import { BrandBand, HostBlock, Layout, locationLabel } from "./layout";

export function MessagePage(props: { title: string; body: string; link?: { href: string; label: string } }) {
  return (
    <Layout title={props.title}>
      <main class="page">
        <div class="wrap narrow">
          <div class="card card-col">
          <BrandBand />
          <div class="panel">
            <h1 class="h2">{props.title}</h1>
            <p class="muted">{props.body}</p>
            {props.link ? (
              <a class="btn btn-line" href={props.link.href}>
                {props.link.label}
              </a>
            ) : null}
          </div>
          </div>
        </div>
      </main>
    </Layout>
  );
}

export function ManagePage(props: { settings: Settings; event: EventType; booking: Booking; token: string; notice?: string }) {
  const { settings, event, booking, token } = props;
  const cancelled = booking.status === "cancelled";
  const past = booking.start_ms < Date.now();
  return (
    <Layout title={`Your booking with ${settings.host_name}`}>
      <main class="page">
        <div class="wrap">
          <div class="card">
            <section class="pane pane-dk compact">
              <HostBlock settings={settings} event={event} />
            </section>
            <section class="pane pane-lt">
              {props.notice ? (
                <div class="banner" role="status">
                  {props.notice}
                </div>
              ) : null}
              <h2 class="h2">{cancelled ? "This booking is cancelled" : past ? "This call has passed" : "Your booking"}</h2>
              <dl class="facts">
                <dt>When</dt>
                <dd>{formatWhen(booking.start_ms, booking.guest_tz, event.duration_min)}</dd>
                <dt>Where</dt>
                <dd>{locationLabel(event)}</dd>
                <dt>Name</dt>
                <dd>{booking.guest_name}</dd>
                <dt>Email</dt>
                <dd class="wrap-any">{booking.guest_email}</dd>
              </dl>
              {cancelled || past ? (
                <a class="btn btn-line" href={`/${event.slug}`}>
                  Book a new time
                </a>
              ) : (
                <div class="actions">
                  <a class="btn btn-brass" href={`/manage/${token}/reschedule`}>
                    Pick a new time
                  </a>
                  <form method="post" action={`/manage/${token}/cancel`}>
                    <button class="btn btn-line" type="submit">
                      Cancel this call
                    </button>
                  </form>
                </div>
              )}
            </section>
          </div>
        </div>
      </main>
    </Layout>
  );
}

export function CancelConfirmPage(props: { settings: Settings; event: EventType; booking: Booking; token: string }) {
  const { settings, event, booking, token } = props;
  return (
    <Layout title="Cancel this call?">
      <main class="page">
        <div class="wrap narrow">
          <div class="card card-col">
          <BrandBand name={settings.host_name} />
          <div class="panel">
            <h1 class="h2">Cancel this call?</h1>
            <p class="muted">
              {event.title} with {settings.host_name}, {formatWhen(booking.start_ms, booking.guest_tz, event.duration_min)}. {settings.host_name} gets an email
              that you cancelled.
            </p>
            <div class="actions">
              <form method="post" action={`/manage/${token}/cancel`}>
                <input type="hidden" name="confirm" value="yes" />
                <button class="btn btn-danger" type="submit">
                  Yes, cancel it
                </button>
              </form>
              <a class="btn btn-line" href={`/manage/${token}`}>
                Keep my booking
              </a>
            </div>
          </div>
          </div>
        </div>
      </main>
    </Layout>
  );
}

export function OptOutPage(props: { settings: Settings; action: string }) {
  return (
    <Layout title="Stop review emails?">
      <main class="page">
        <div class="wrap narrow">
          <div class="card card-col">
          <BrandBand name={props.settings.host_name} />
          <div class="panel">
            <h1 class="h2">Stop review emails?</h1>
            <p class="muted">You won't get review requests from {props.settings.host_name} again. Booking confirmations and reminders still come.</p>
            <div class="actions">
              <form method="post" action={props.action}>
                <button class="btn btn-brass" type="submit">
                  Stop review emails
                </button>
              </form>
            </div>
          </div>
          </div>
          <p class="foot">Booking by HoldBay</p>
        </div>
      </main>
    </Layout>
  );
}
