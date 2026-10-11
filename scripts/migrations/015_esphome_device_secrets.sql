-- Secrets ESPHome par device (OTA password, API key)
-- Générés une seule fois, réutilisés à chaque compilation
CREATE TABLE IF NOT EXISTS esphome_device_secrets (
  device_id TEXT PRIMARY KEY,
  ota_password_encrypted TEXT NOT NULL,
  api_key_encrypted TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
);
