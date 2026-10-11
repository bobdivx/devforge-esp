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

const CATALOG_JSON = join(process.cwd(), "data/esphome-catalog.json");

async function syncCatalogFromJSON() {
  await ensureTurso();
  const connection = db();
  
  if (!existsSync(CATALOG_JSON)) {
    throw new Error(`Fichier catalogue introuvable : ${CATALOG_JSON}`);
  }
  
  console.log("📥 Chargement du catalogue...");
  const raw = readFileSync(CATALOG_JSON, "utf-8");
  console.log(`📄 Fichier : ${CATALOG_JSON} (${(raw.length / 1024 / 1024).toFixed(2)} MB)`);
  const catalogData = JSON.parse(raw);
  const { devices, components, version } = catalogData;
  
  console.log(`📦 ${devices.length} appareils, ${components.length} composants (version ${version})`);
  
  const now = new Date().toISOString();
  let importedDevices = 0;
  let importedComponents = 0;
  
  // Import devices par lots de 100 (transactions batch)
  console.log("📥 Import appareils...");
  for (let i = 0; i < devices.length; i += 100) {
    const batch = devices.slice(i, Math.min(i + 100, devices.length));
    const statements = [];
    
    for (const device of batch) {
      statements.push({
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
    }
    
    try {
      await connection.batch(statements, "write");
      importedDevices += batch.length;
      if ((i + 100) % 200 === 0 || i + 100 >= devices.length) {
        console.log(`  ⏳ ${importedDevices}/${devices.length}...`);
      }
    } catch (error) {
      console.error(`  ❌ Batch ${i}-${i + batch.length}:`, error.message);
    }
  }
  
  // Import components (batch transaction)
  console.log("📥 Import composants...");
  const componentStatements = [];
  for (const comp of components) {
    const docUrl = `https://esphome.io/components/${comp.category}/${comp.slug}.html`;
    const icon = comp.category === "sensor" ? "📊" : comp.category === "display" ? "📺" : comp.category === "light" ? "💡" : "🔧";
    
    componentStatements.push({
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
  }
  
  try {
    await connection.batch(componentStatements, "write");
    importedComponents = components.length;
  } catch (error) {
    console.error(`  ❌ Batch composants:`, error.message);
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
