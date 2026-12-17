import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import type { EventType, Settings } from "../db";
import { ASSET_V } from "../asset-version";

export const asset = (path: string) => `${path}?v=${ASSET_V}`;

export function Layout(props: { title: string; children: Child; scripts?: string[]; robots?: string }) {
  return (
    <>
      {raw("<!doctype html>")}
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        {/* viewport-fit=cover lets Chrome on Android draw the page under the gesture bar, so the
            strip at the bottom shows the page's own color instead of a bar the browser paints. */}
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        {/* The browser's own bar on a phone takes the graphite of the top pane. */}
        <meta name="theme-color" content="#1A1D1F" />
        <meta name="color-scheme" content="light" />
        <meta name="robots" content={props.robots ?? "noindex"} />
        <title>{props.title}</title>
        <link rel="preload" href="/assets/fonts/host-grotesk-latin.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="stylesheet" href={asset("/assets/app.css")} />
        {(props.scripts ?? []).map((s) => (
          <script src={s} defer></script>
        ))}
      </head>
      <body>{props.children}</body>
    </html>
    </>
  );
}

/** The HoldBay "Brackets" mark: brass guards bracing a light block, drawn for a graphite background.
 *  To brand the page for another host, replace this drawing. */
export function HoldBayMark() {
  return (
    <svg class="mark" width="40" height="40" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M6 11 11 6H23V12H12V23H6Z" fill="#D4AF6A" />
      <path d="M42 37 37 42H25V36H36V25H42Z" fill="#D4AF6A" />
      <path d="M19.5 16.5H31.5V28.5L28.5 31.5H16.5V19.5Z" fill="#E8E9E6" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" stroke-width="1.5" />
      <path d="M9 5v4l3 2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </svg>
  );
}

function CameraIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <rect x="1.5" y="4.5" width="10" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.5" />
      <path d="m11.5 8 5-3v8l-5-3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
    </svg>
  );
}

export function locationLabel(ev: EventType): string {
  if (ev.location_url) return `${ev.location_text || "Video call"}, link in your invite`;
  return ev.location_text ? `${ev.location_text}, the host sends the link` : "Video call, the host sends the link";
}

/** The dark left pane's top: who you're booking and what it is. */
export function HostBlock(props: { settings: Settings; event: EventType }) {
  const { settings, event } = props;
  return (
    <div class="host">
      <div class="host-row">
        <HoldBayMark />
        <span class="muted-dk">{settings.host_name}</span>
      </div>
      <h1 class="h1">
        {event.title} with {settings.host_name}
      </h1>
      <div class="meta extra">
        <div class="meta-row">
          <ClockIcon />
          <span>{event.duration_min} minutes</span>
        </div>
        <div class="meta-row">
          <CameraIcon />
          <span>{locationLabel(event)}</span>
        </div>
      </div>
      {event.description ? <p class="muted-dk extra desc">{event.description}</p> : null}
    </div>
  );
}

/** The graphite strip on top of the small pages (link not found, cancel), so they read as the same product. */
export function BrandBand(props: { name?: string }) {
  return (
    <div class="band">
      <HoldBayMark />
      {props.name ? <span class="muted-dk">{props.name}</span> : null}
    </div>
  );
}
