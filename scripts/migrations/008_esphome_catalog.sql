-- Catalogue ESPHome : appareils et composants
-- Tables pour importer github.com/esphome/esphome-devices et esphome.io/components

-- Table des appareils ESPHome (esphome-devices)
CREATE TABLE IF NOT EXISTS esphome_devices (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  brand TEXT NOT NULL,
  device_type TEXT NOT NULL DEFAULT 'other',
  chip TEXT NOT NULL DEFAULT 'esp32',
  image_url TEXT,
  yaml_content TEXT,
  source_url TEXT,
  description TEXT,
  license TEXT DEFAULT 'GPL-3.0',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS esphome_devices_brand ON esphome_devices (brand);
CREATE INDEX IF NOT EXISTS esphome_devices_chip ON esphome_devices (chip);
CREATE INDEX IF NOT EXISTS esphome_devices_type ON esphome_devices (device_type);

-- Table des composants ESPHome (documentation officielle)
CREATE TABLE IF NOT EXISTS esphome_components (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  platform TEXT,
  bus TEXT,
  description TEXT,
  yaml_example TEXT,
  doc_url TEXT,
  icon TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS esphome_components_category ON esphome_components (category);
CREATE INDEX IF NOT EXISTS esphome_components_bus ON esphome_components (bus);

-- Table de liaison : composants utilisés par un appareil
CREATE TABLE IF NOT EXISTS esphome_device_components (
  device_id TEXT NOT NULL,
  component_id TEXT NOT NULL,
  PRIMARY KEY (device_id, component_id),
  FOREIGN KEY (device_id) REFERENCES esphome_devices (id) ON DELETE CASCADE,
  FOREIGN KEY (component_id) REFERENCES esphome_components (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS esphome_device_components_device ON esphome_device_components (device_id);
CREATE INDEX IF NOT EXISTS esphome_device_components_component ON esphome_device_components (component_id);

-- Table des jobs de compilation ESPHome
CREATE TABLE IF NOT EXISTS esphome_compile_jobs (
  id TEXT PRIMARY KEY,
  device_id TEXT,
  user_id TEXT,
  yaml_content TEXT NOT NULL,
  chip TEXT NOT NULL DEFAULT 'esp32',
  status TEXT NOT NULL DEFAULT 'pending',
  progress INTEGER NOT NULL DEFAULT 0,
  logs TEXT,
  error TEXT,
  bin_path TEXT,
  bin_size INTEGER,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS esphome_compile_jobs_status ON esphome_compile_jobs (status);
CREATE INDEX IF NOT EXISTS esphome_compile_jobs_device ON esphome_compile_jobs (device_id);
CREATE INDEX IF NOT EXISTS esphome_compile_jobs_user ON esphome_compile_jobs (user_id);
