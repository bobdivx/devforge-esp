#!/usr/bin/env node
/**
 * Import catalogue ESPHome depuis data/esphome-catalog.json
 * 
 * Appel manuel ou via POST /api/esphome/catalog/sync
 */

import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { ensureTurso, db } from "./turso-store.mjs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { setImportState } from "./esphome-catalog-state.mjs";

const CATALOG_JSON = join(process.cwd(), "data/esphome-catalog.json");
const BATCH_SIZE = 50;

async function syncCatalogFromJSON() {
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
  
  console.log("📥 Chargement du catalogue...");
  const raw = readFileSync(CATALOG_JSON, "utf-8");
  console.log(`📄 Fichier : ${CATALOG_JSON} (${(raw.length / 1024 / 1024).toFixed(2)} MB)`);
  const catalogData = JSON.parse(raw);
  const { devices, components, version } = catalogData;
  
  console.log(`📦 ${devices.length} appareils, ${components.length} composants (version ${version})`);
  
  setImportState({ total: devices.length + components.length });
  
  const now = new Date().toISOString();
  let importedDevices = 0;
  let importedComponents = 0;
  
  // Import devices par lots de 50
  console.log("📥 Import appareils...");
  for (let i = 0; i < devices.length; i += 50) {
    const batch = devices.slice(i, Math.min(i + 50, devices.length));
    
    for (const device of batch) {
      try {
        await connection.execute({
          sql: `
            INSERT INTO esphome_devices 
            (id, slug, name, brand, device_type, chip, image_url, yaml_content, source_url, description, license, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET
              name = excluded.name,
              brand = excluded.brand,
              device_type = excluded.device_type,
              chip = excluded.chip,
              image_url = excluded.image_url,
              yaml_content = excluded.yaml_content,
              source_url = excluded.source_url,
              description = excluded.description,
              updated_at = excluded.updated_at
          `,
          args: [
            randomUUID(),
            device.slug,
            device.name,
            device.brand,
            device.device_type,
            device.chip,
            device.image_url,
            device.yaml_content,
            device.source_url,
            device.description,
            device.license,
            now,
            now,
          ],
        });
        importedDevices++;
      } catch (error) {
        console.error(`  ❌ ${device.slug}:`, error.message);
      }
    }
    
    if ((i + BATCH_SIZE) % 100 === 0 || i + BATCH_SIZE >= devices.length) {
      console.log(`  ⏳ ${importedDevices}/${devices.length}...`);
      setImportState({
        progress: Math.round((importedDevices / (devices.length + components.length)) * 100),
        devicesImported: importedDevices,
      });
    }
    
    // Yield à la boucle d'événements entre chaque lot
    await setImmediate();
  }
  
  // Import components
  console.log("📥 Import composants...");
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
            name = excluded.name,
            category = excluded.category,
            bus = excluded.bus,
            doc_url = excluded.doc_url,
            icon = excluded.icon,
            updated_at = excluded.updated_at
        `,
        args: [
          randomUUID(),
          comp.slug,
          comp.name,
          comp.category,
          comp.bus,
          docUrl,
          icon,
          now,
          now,
        ],
      });
      importedComponents++;
    } catch (error) {
      console.error(`  ❌ Composant ${comp.slug}:`, error.message);
    }
  }
  
  console.log(`✅ Import terminé : ${importedDevices} appareils, ${importedComponents} composants`);
  return { devices: importedDevices, components: importedComponents };
}

// Exécution CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  syncCatalogFromJSON()
    .catch((err) => {
      console.error("❌ Erreur fatale:", err);
      process.exit(1);
    });
}

export { syncCatalogFromJSON as syncCatalog };
