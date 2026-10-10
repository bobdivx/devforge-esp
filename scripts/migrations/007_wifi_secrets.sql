-- Wi-Fi secrets par défaut (Admin → Réglages)
-- Mot de passe chiffré AES-256-GCM au repos
-- Ordre de priorité pour basculement automatique
CREATE TABLE IF NOT EXISTS wifi_secrets (
  id TEXT PRIMARY KEY,
  ssid TEXT NOT NULL,
  password_encrypted TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER)),
  updated_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER))
);

CREATE INDEX IF NOT EXISTS idx_wifi_secrets_priority ON wifi_secrets(priority DESC);
