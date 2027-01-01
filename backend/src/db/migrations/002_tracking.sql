ALTER TABLE tracking_numbers ADD COLUMN remote_id TEXT;
ALTER TABLE tracking_numbers ADD COLUMN checked_at TEXT;
ALTER TABLE tracking_numbers ADD COLUMN next_check_at TEXT;
ALTER TABLE tracking_numbers ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tracking_numbers ADD COLUMN problem TEXT;

-- Set for carrier events, which are replaced as a whole on each refresh.
ALTER TABLE tracking_events ADD COLUMN tracking_number TEXT;
ALTER TABLE tracking_events ADD COLUMN country TEXT;
CREATE INDEX tracking_events_number ON tracking_events (tracking_number);

-- Geocoding cache. Null coordinates record a place that could not be found.
CREATE TABLE places (
  name TEXT NOT NULL,
  country TEXT NOT NULL,
  lat REAL,
  lng REAL,
  PRIMARY KEY (name, country)
) STRICT;
