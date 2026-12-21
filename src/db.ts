export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  EMAIL: SendEmail;
  BOOK_LIMITER?: RateLimit;
  PUBLIC_URL: string;
  MAIL_FROM: string;
  MAIL_FROM_NAME: string;
  HOST_EMAIL: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  DEV_ADMIN?: string;
  TOKEN_SECRET: string;
}

export interface SendEmail {
  send(message: {
    to: string | string[];
    from: string | { email: string; name: string };
    subject: string;
    html?: string;
    text?: string;
    replyTo?: string;
    attachments?: { content: string; filename: string; type: string; disposition: "attachment" | "inline" }[];
  }): Promise<{ messageId: string }>;
}

export interface RateLimit {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

export interface Settings {
  host_name: string;
  host_tz: string;
  min_notice_min: number;
  max_days_ahead: number;
  slot_step_min: number;
}

export interface EventType {
  id: number;
  slug: string;
  title: string;
  description: string;
  duration_min: number;
  location_text: string;
  location_url: string;
  active: number;
}

export interface Booking {
  id: string;
  event_id: number;
  start_ms: number;
  end_ms: number;
  guest_name: string;
  guest_email: string;
  guest_note: string;
  guest_tz: string;
  status: "confirmed" | "cancelled";
  token_hash: string;
  ics_sequence: number;
  created_ms: number;
  cancelled_ms: number | null;
  remind_24h_ms: number | null;
  remind_1h_ms: number | null;
  review_sent_ms?: number | null;
  review_clicked_ms?: number | null;
  no_show?: number;
}

export interface WeeklyHours {
  weekday: number;
  start_min: number;
  end_min: number;
}

export async function getSettings(db: D1Database): Promise<Settings> {
  const { results } = await db.prepare("SELECT key, value FROM settings").all<{ key: string; value: string }>();
  const m = new Map(results.map((r) => [r.key, r.value]));
  return {
    host_name: m.get("host_name") ?? "HoldBay",
    host_tz: m.get("host_tz") ?? "UTC",
    min_notice_min: Number(m.get("min_notice_min") ?? 240),
    max_days_ahead: Number(m.get("max_days_ahead") ?? 60),
    slot_step_min: Number(m.get("slot_step_min") ?? 30),
  };
}

export function getEvent(db: D1Database, slug: string) {
  return db.prepare("SELECT * FROM event_types WHERE slug = ? AND active = 1").bind(slug).first<EventType>();
}

export function getEventById(db: D1Database, id: number) {
  return db.prepare("SELECT * FROM event_types WHERE id = ?").bind(id).first<EventType>();
}

export async function getWeeklyHours(db: D1Database): Promise<WeeklyHours[]> {
  const { results } = await db.prepare("SELECT weekday, start_min, end_min FROM weekly_hours ORDER BY weekday").all<WeeklyHours>();
  return results;
}

export async function getBlockedDays(db: D1Database): Promise<string[]> {
  const { results } = await db.prepare("SELECT day FROM blocked_days ORDER BY day").all<{ day: string }>();
  return results.map((r) => r.day);
}
