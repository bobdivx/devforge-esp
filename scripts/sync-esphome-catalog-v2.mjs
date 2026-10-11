#!/usr/bin/env node
/**
 * Import catalogue ESPHome avec yield entre lots
 * N'utilise PAS `await import()` dynamique qui peut causer des timeouts
 */

import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { ensureTurso, db } from "./turso-store.mjs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { setImportState } from "./esphome-catalog-state.mjs";

const CATALOG_JSON = join(process.cwd(), "data/esphome-catalog.json");
const BATCH_SIZE = 50;

export async function syncCatalogWithYield() {
  await ensureTurso();
  const connection = db();
  
  if (!existsSync(CATALOG_JSON)) {
    throw new Error(`Fichier catalogue introuvable : ${CATALOG_JSON}`);
  }
  
  setImportState({
    status: "importing",
    progress: 0,
    total: 0,
    devicesImported: 0,
    componentsImported: 0,
    error: null,
    startedAt: new Date().toISOString(),
    completedAt: null,
  });
  
  console.log("📥 Chargement catalogue ESPHome...");
  const catalogData = JSON.parse(readFileSync(CATALOG_JSON, "utf-8"));
  const { devices, components } = catalogData;
  
  console.log(`📦 ${devices.length} devices, ${components.length} components`);
  
  setImportState({ total: devices.length + components.length });
  
  // Nettoyer devices obsolètes : créer table temporaire puis supprimer absents
  const validSlugs = new Set(devices.map(d => d.slug));
  const existingResult = await connection.execute("SELECT slug FROM esphome_devices");
  const toDelete = existingResult.rows.filter(row => !validSlugs.has(String(row.slug)));
  
  for (const row of toDelete) {
    await connection.execute({
      sql: "DELETE FROM esphome_devices WHERE slug = ?",
      args: [String(row.slug)],
    });
  }
  
  if (toDelete.length > 0) {
    console.log(`🧹 ${toDelete.length} devices obsolètes supprimés`);
  }
  
  const now = new Date().toISOString();
  let devicesImported = 0;
  let componentsImported = 0;
  
  // Import devices par lots avec yield
  for (let i = 0; i < devices.length; i += BATCH_SIZE) {
    const batch = devices.slice(i, Math.min(i + BATCH_SIZE, devices.length));
    
    for (const device of batch) {
      try {
        await connection.execute({
          sql: `
            INSERT INTO esphome_devices 
            (id, slug, name, brand, device_type, chip, image_url, yaml_content, source_url, description, license, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET
              name = excluded.name, brand = excluded.brand, device_type = excluded.device_type,
              chip = excluded.chip, image_url = excluded.image_url, yaml_content = excluded.yaml_content,
              source_url = excluded.source_url, description = excluded.description, updated_at = excluded.updated_at
          `,
          args: [randomUUID(), device.slug, device.name, device.brand, device.device_type,
                 device.chip, device.image_url, device.yaml_content, device.source_url,
                 device.description, device.license, now, now],
        });
        devicesImported++;
      } catch (error) {
        console.error(`❌ Device ${device.slug}:`, error.message);
      }
    }
    
    const progress = Math.round((devicesImported / (devices.length + components.length)) * 100);
    setImportState({ progress, devicesImported });
    
    if (i % 200 === 0) {
      console.log(`  ⏳ ${devicesImported}/${devices.length} devices...`);
    }
    
    // Yield boucle d'événements
    await setImmediate();
  }
  
  // Import components
  for (const comp of components) {
    try {
      const docUrl = `https://esphome.io/components/${comp.category}/${comp.slug}.html`;
      const icon = comp.category === "sensor" ? "📊" : comp.category === "display" ? "📺" : comp.category === "light" ? "💡" : "🔧";
      
      await connection.execute({
        sql: `
          INSERT INTO esphome_components 
          (id, slug, name, category, bus, doc_url, icon, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(slug) DO UPDATE SET
            name = excluded.name, category = excluded.category, bus = excluded.bus,
            doc_url = excluded.doc_url, icon = excluded.icon, updated_at = excluded.updated_at
        `,
        args: [randomUUID(), comp.slug, comp.name, comp.category, comp.bus, docUrl, icon, now, now],
      });
      componentsImported++;
    } catch (error) {
      console.error(`❌ Component ${comp.slug}:`, error.message);
    }
    
    if (componentsImported % 5 === 0) {
      await setImmediate();
    }
  }
  
  // Vérifier compte final
  const countResult = await connection.execute("SELECT COUNT(*) as count FROM esphome_devices");
  const actualCount = Number(countResult.rows[0]?.count || 0);
  
  const compCountResult = await connection.execute("SELECT COUNT(*) as count FROM esphome_components");
  const actualCompCount = Number(compCountResult.rows[0]?.count || 0);
  
  setImportState({
    status: "completed",
    progress: 100,
    devicesImported: actualCount,
    componentsImported: actualCompCount,
    completedAt: new Date().toISOString(),
  });
  
  console.log(`✅ ${actualCount} devices, ${actualCompCount} components en DB`);
  return { devices: actualCount, components: actualCompCount };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  syncCatalogWithYield().catch(err => {
    console.error("❌ Erreur:", err);
    process.exit(1);
  });
}
