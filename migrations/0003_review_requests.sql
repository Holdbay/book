-- Review requests: one email after a finished booking, asking for a Google review.
ALTER TABLE bookings ADD COLUMN review_sent_ms INTEGER;
ALTER TABLE bookings ADD COLUMN review_clicked_ms INTEGER;
ALTER TABLE bookings ADD COLUMN no_show INTEGER NOT NULL DEFAULT 0;

-- Guests who asked for no more review emails, by lowercased address.
CREATE TABLE IF NOT EXISTS review_optouts (
  email      TEXT PRIMARY KEY,
  created_ms INTEGER NOT NULL
);

-- Off until the host pastes their review link and turns it on.
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('review_enabled', '0'),
  ('review_url', ''),
  ('review_delay_min', '120'),
  ('review_line', 'If you have a minute, a short Google review helps a small business like ours more than anything.');
