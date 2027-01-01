CREATE TABLE parcels (
  id INTEGER PRIMARY KEY,
  origin TEXT NOT NULL CHECK (origin IN ('email', 'manual')),
  direction TEXT NOT NULL DEFAULT 'incoming' CHECK (direction IN ('incoming', 'outgoing')),
  label TEXT,
  merchant TEXT,
  order_number TEXT,
  status TEXT NOT NULL DEFAULT 'unknown',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
) STRICT;
CREATE INDEX parcels_order ON parcels (order_number);

CREATE TABLE tracking_numbers (
  number TEXT PRIMARY KEY,
  parcel_id INTEGER NOT NULL REFERENCES parcels (id) ON DELETE CASCADE,
  carrier TEXT
) STRICT;
CREATE INDEX tracking_numbers_parcel ON tracking_numbers (parcel_id);

CREATE TABLE tracking_events (
  id INTEGER PRIMARY KEY,
  parcel_id INTEGER NOT NULL REFERENCES parcels (id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  status TEXT,
  description TEXT NOT NULL,
  location TEXT,
  UNIQUE (parcel_id, source, occurred_at, description)
) STRICT;

CREATE TABLE required_actions (
  id INTEGER PRIMARY KEY,
  parcel_id INTEGER NOT NULL REFERENCES parcels (id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('pickup', 'customs', 'address')),
  deadline TEXT,
  place TEXT,
  code TEXT,
  amount TEXT,
  suspicious INTEGER NOT NULL DEFAULT 0,
  requested_at TEXT NOT NULL,
  done_at TEXT,
  UNIQUE (parcel_id, type)
) STRICT;

CREATE TABLE emails (
  message_id TEXT PRIMARY KEY,
  uid_validity TEXT NOT NULL,
  uid INTEGER NOT NULL,
  sender TEXT NOT NULL,
  subject TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('parcel', 'ignored', 'unrecognized', 'failed')),
  detail TEXT,
  parcel_id INTEGER REFERENCES parcels (id) ON DELETE SET NULL
) STRICT;
CREATE INDEX emails_uid ON emails (uid_validity, uid);
