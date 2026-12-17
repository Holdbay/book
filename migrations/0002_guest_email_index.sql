-- Speeds up the "upcoming calls per address" check on new bookings.
CREATE INDEX IF NOT EXISTS bookings_guest_email ON bookings(guest_email) WHERE status = 'confirmed';
