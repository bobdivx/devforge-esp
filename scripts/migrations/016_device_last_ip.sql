-- Dernière IP vue pour pré-remplir OTA
ALTER TABLE devices ADD COLUMN last_ip TEXT;
ALTER TABLE devices ADD COLUMN last_seen_at TEXT;
