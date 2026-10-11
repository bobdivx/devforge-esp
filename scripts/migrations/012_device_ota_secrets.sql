-- Secrets OTA et API par device
ALTER TABLE devices ADD COLUMN ota_password_encrypted TEXT;
ALTER TABLE devices ADD COLUMN api_key_encrypted TEXT;
