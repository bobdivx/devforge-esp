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
  
  // Import devices par lots de 50
  console.log("📥 Import appareils...");
  for (let i = 0; i < devices.length; i += 50) {
    const batch = devices.slice(i, i + 50);
    
    for (const device of batch) {
      try {
        const existing = await connection.execute({
          sql: "SELECT id FROM esphome_devices WHERE slug = ?",
          args: [device.slug],
        });
        
        if (existing.rows.length > 0) {
          await connection.execute({
            sql: `
              UPDATE esphome_devices 
              SET name = ?, brand = ?, device_type = ?, chip = ?, image_url = ?, 
                  yaml_content = ?, source_url = ?, description = ?, updated_at = ?
              WHERE slug = ?
            `,
            args: [
              device.name,
              device.brand,
              device.device_type,
              device.chip,
              device.image_url,
              device.yaml_content,
              device.source_url,
              device.description,
              now,
              device.slug,
            ],
          });
        } else {
          await connection.execute({
            sql: `
              INSERT INTO esphome_devices 
              (id, slug, name, brand, device_type, chip, image_url, yaml_content, source_url, description, license, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        importedDevices++;
      } catch (error) {
        console.error(`  ❌ ${device.slug}:`, error.message);
      }
    }
    
    if ((i + 50) % 100 === 0) {
      console.log(`  ⏳ ${importedDevices}/${devices.length}...`);
    }
  }
  
  // Import components
  console.log("📥 Import composants...");
  for (const comp of components) {
    try {
      const docUrl = `https://esphome.io/components/${comp.category}/${comp.slug}.html`;
      const icon = comp.category === "sensor" ? "📊" : comp.category === "display" ? "📺" : comp.category === "light" ? "💡" : "🔧";
      
      const existing = await connection.execute({
        sql: "SELECT id FROM esphome_components WHERE slug = ?",
        args: [comp.slug],
      });
      
      if (existing.rows.length > 0) {
        await connection.execute({
          sql: `
            UPDATE esphome_components 
            SET name = ?, category = ?, bus = ?, doc_url = ?, icon = ?, updated_at = ?
            WHERE slug = ?
          `,
          args: [comp.name, comp.category, comp.bus, docUrl, icon, now, comp.slug],
        });
      } else {
        await connection.execute({
          sql: `
            INSERT INTO esphome_components 
            (id, slug, name, category, bus, doc_url, icon, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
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
