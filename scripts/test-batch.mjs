#!/usr/bin/env node
import { ensureTurso, db } from "./turso-store.mjs";
import { randomUUID } from "node:crypto";

await ensureTurso();
const connection = db();

const statements = [
  {
    sql: `INSERT INTO esphome_devices 
      (id, slug, name, brand, device_type, chip, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
    args: [randomUUID(), "test-batch-1", "Device Batch 1", "Test", "relay", "esp32", new Date().toISOString(), new Date().toISOString()],
  },
  {
    sql: `INSERT INTO esphome_devices 
      (id, slug, name, brand, device_type, chip, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(slug) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`,
    args: [randomUUID(), "test-batch-2", "Device Batch 2", "Test", "sensor", "esp8266", new Date().toISOString(), new Date().toISOString()],
  },
];

console.log("🧪 Test batch()...");
await connection.batch(statements, "write");
console.log("✅ Batch OK");

const result = await connection.execute("SELECT slug, name FROM esphome_devices WHERE slug LIKE 'test-batch-%'");
console.log(`📊 ${result.rows.length} devices test-batch insérés`);
for (const row of result.rows) {
  console.log(`  - ${row.slug}: ${row.name}`);
}
