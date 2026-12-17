-- Host settings, one row per key.
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE event_types (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  slug          TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  duration_min  INTEGER NOT NULL CHECK (duration_min % 15 = 0 AND duration_min BETWEEN 15 AND 240),
  location_text TEXT NOT NULL DEFAULT '',
  location_url  TEXT NOT NULL DEFAULT '',
  active        INTEGER NOT NULL DEFAULT 1
);

-- Weekly hours in the host's time zone. weekday: 0 = Sunday.
CREATE TABLE weekly_hours (
  weekday   INTEGER PRIMARY KEY CHECK (weekday BETWEEN 0 AND 6),
  start_min INTEGER NOT NULL,
  end_min   INTEGER NOT NULL,
  CHECK (start_min >= 0 AND end_min <= 1440 AND start_min < end_min)
);

-- Whole days off, as host-local dates (YYYY-MM-DD).
CREATE TABLE blocked_days (
  day TEXT PRIMARY KEY
);

CREATE TABLE bookings (
  id                 TEXT PRIMARY KEY,
  event_id           INTEGER NOT NULL REFERENCES event_types(id),
  start_ms           INTEGER NOT NULL,
  end_ms             INTEGER NOT NULL,
  guest_name         TEXT NOT NULL,
  guest_email        TEXT NOT NULL,
  guest_note         TEXT NOT NULL DEFAULT '',
  guest_tz           TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  token_hash         TEXT NOT NULL UNIQUE,
  ics_sequence       INTEGER NOT NULL DEFAULT 0,
  created_ms         INTEGER NOT NULL,
  cancelled_ms       INTEGER,
  remind_24h_ms      INTEGER,
  remind_1h_ms       INTEGER
);
CREATE INDEX bookings_start ON bookings(start_ms) WHERE status = 'confirmed';

-- One row per 15-minute block a confirmed booking occupies.
-- The primary key is what stops two people from booking the same time:
-- the second insert fails and the whole batch rolls back.
CREATE TABLE slot_locks (
  block_ms   INTEGER PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id)
);
CREATE INDEX slot_locks_booking ON slot_locks(booking_id);

INSERT INTO settings (key, value) VALUES
  ('host_name', 'HoldBay'),
  ('host_tz', 'America/New_York'),
  ('min_notice_min', '240'),
  ('max_days_ahead', '60'),
  ('slot_step_min', '30');

INSERT INTO event_types (slug, title, description, duration_min, location_text, location_url) VALUES
  ('intro', 'Intro call', 'A 30-minute video call to see if we can help.', 30, 'Video call', '');

INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES
  (1, 540, 1020), (2, 540, 1020), (3, 540, 1020), (4, 540, 1020);
