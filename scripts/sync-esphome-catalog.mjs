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
  let firstError = null;
  
  for (let i = 0; i < devices.length; i += 50) {
    const batch = devices.slice(i, Math.min(i + 50, devices.length));
    
    for (const device of batch) {
      try {
        const result = await connection.execute({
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
        
        // Vérifier que la ligne a bien été écrite
        if (result.rowsAffected && result.rowsAffected > 0) {
          importedDevices++;
        }
      } catch (error) {
        console.error(`  ❌ ${device.slug}:`, error.message);
        if (!firstError) {
          firstError = error;
        }
      }
    }
    
    if ((i + 50) % 100 === 0 || i + 50 >= devices.length) {
      console.log(`  ⏳ ${importedDevices}/${devices.length}...`);
    }
  }
  
  // Vérifier le compte réel en DB
  const countResult = await connection.execute("SELECT COUNT(*) as count FROM esphome_devices");
  const actualCount = Number(countResult.rows[0]?.count || 0);
  console.log(`📊 Vérification : ${actualCount} appareils en DB`);
  
  if (firstError) {
    throw new Error(`Erreurs lors de l'import : ${firstError.message}`);
  }
  
  if (actualCount === 0 && devices.length > 0) {
    throw new Error("Aucun appareil n'a été importé malgré 0 erreur. Problème de persistence.");
  }
  
  // Import components
  console.log("📥 Import composants...");
  let firstCompError = null;
  
  for (const comp of components) {
    try {
      const docUrl = `https://esphome.io/components/${comp.category}/${comp.slug}.html`;
      const icon = comp.category === "sensor" ? "📊" : comp.category === "display" ? "📺" : comp.category === "light" ? "💡" : "🔧";
      
      const result = await connection.execute({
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
      
      if (result.rowsAffected && result.rowsAffected > 0) {
        importedComponents++;
      }
    } catch (error) {
      console.error(`  ❌ Composant ${comp.slug}:`, error.message);
      if (!firstCompError) {
        firstCompError = error;
      }
    }
  }
  
  // Vérifier le compte réel
  const compCountResult = await connection.execute("SELECT COUNT(*) as count FROM esphome_components");
  const actualCompCount = Number(compCountResult.rows[0]?.count || 0);
  console.log(`📊 Vérification : ${actualCompCount} composants en DB`);
  
  if (firstCompError) {
    throw new Error(`Erreurs lors de l'import composants : ${firstCompError.message}`);
  }
  
  console.log(`✅ Import terminé : ${actualCount} appareils, ${actualCompCount} composants en DB`);
  return { devices: actualCount, components: actualCompCount };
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
