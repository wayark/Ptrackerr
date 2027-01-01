-- Arrival day announced by the carrier (YYYY-MM-DD), when Ship24 gives one.
ALTER TABLE tracking_numbers ADD COLUMN estimated_delivery TEXT;
