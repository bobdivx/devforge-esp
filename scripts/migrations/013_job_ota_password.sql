-- Stocker mot de passe OTA généré pour chaque job
ALTER TABLE esphome_compile_jobs ADD COLUMN ota_password_encrypted TEXT;
ALTER TABLE esphome_compile_jobs ADD COLUMN api_key_encrypted TEXT;
