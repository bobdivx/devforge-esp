#!/usr/bin/env node
/**
 * Test unitaire : import catalogue dans SQLite en mémoire
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { randomUUID } from "node:crypto";

const CATALOG_JSON = join(process.cwd(), "data/esphome-catalog.json");

async function testImport() {
  if (!existsSync(CATALOG_JSON)) {
    throw new Error(`Fichier introuvable : ${CATALOG_JSON}`);
  }
  
  console.log("🧪 Test import catalogue ESPHome");
  console.log("━".repeat(60));
  
  // SQLite en mémoire
  const db = createClient({ url: ":memory:" });
  
  // Créer tables
  await db.executeMultiple(`
    CREATE TABLE esphome_devices (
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
    
    CREATE TABLE esphome_components (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      bus TEXT,
      doc_url TEXT,
      icon TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  
  const catalogData = JSON.parse(readFileSync(CATALOG_JSON, "utf-8"));
  const { devices, components } = catalogData;
  
  console.log(`📦 ${devices.length} devices, ${components.length} components`);
  
  const now = new Date().toISOString();
  const slugs = new Set();
  
  // Valider slugs uniques
  for (const device of devices) {
    if (!device.slug || device.slug === "" || device.slug === "undefined") {
      throw new Error(`Slug vide pour device: ${device.name}`);
    }
    if (slugs.has(device.slug)) {
      throw new Error(`Slug dupliqué: ${device.slug}`);
    }
    slugs.add(device.slug);
  }
  
  console.log(`✅ ${slugs.size} slugs uniques validés`);
  
  // Import devices
  for (const device of devices) {
    await db.execute({
      sql: `INSERT INTO esphome_devices 
        (id, slug, name, brand, device_type, chip, image_url, yaml_content, source_url, description, license, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [randomUUID(), device.slug, device.name, device.brand, device.device_type,
             device.chip, device.image_url, device.yaml_content, device.source_url,
             device.description, device.license, now, now],
    });
  }
  
  // Import components
  for (const comp of components) {
    const docUrl = `https://esphome.io/components/${comp.category}/${comp.slug}.html`;
    const icon = comp.category === "sensor" ? "📊" : comp.category === "display" ? "📺" : comp.category === "light" ? "💡" : "🔧";
    
    await db.execute({
      sql: `INSERT INTO esphome_components 
        (id, slug, name, category, bus, doc_url, icon, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [randomUUID(), comp.slug, comp.name, comp.category, comp.bus, docUrl, icon, now, now],
    });
  }
  
  // Vérifier counts
  const countResult = await db.execute("SELECT COUNT(*) as count FROM esphome_devices");
  const actualDevices = Number(countResult.rows[0]?.count || 0);
  
  const compResult = await db.execute("SELECT COUNT(*) as count FROM esphome_components");
  const actualComponents = Number(compResult.rows[0]?.count || 0);
  
  const brandsResult = await db.execute("SELECT COUNT(DISTINCT brand) as count FROM esphome_devices");
  const actualBrands = Number(brandsResult.rows[0]?.count || 0);
  
  console.log(`\n📊 Résultat :`);
  console.log(`   • Devices: ${actualDevices}/${devices.length}`);
  console.log(`   • Components: ${actualComponents}/${components.length}`);
  console.log(`   • Brands: ${actualBrands}`);
  
  if (actualDevices !== devices.length) {
    throw new Error(`❌ Devices count mismatch: ${actualDevices} vs ${devices.length}`);
  }
  
  if (actualComponents !== components.length) {
    throw new Error(`❌ Components count mismatch: ${actualComponents} vs ${components.length}`);
  }
  
  console.log(`\n✅ Test réussi !`);
  console.log("━".repeat(60));
}

testImport().catch(err => {
  console.error("❌ Test échoué:", err.message);
  process.exit(1);
});
