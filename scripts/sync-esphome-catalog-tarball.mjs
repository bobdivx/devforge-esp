#!/usr/bin/env node
/**
 * Synchronisation du catalogue ESPHome via tarball GitHub
 * 
 * Télécharge l'archive tar.gz complète du dépôt esphome-devices
 * au lieu de faire des centaines d'appels API (évite rate limits).
 * 
 * Token GITHUB_TOKEN optionnel pour augmenter la limite (60 → 5000 req/h).
 */

import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { ensureTurso, db } from "./turso-store.mjs";

const execAsync = promisify(exec);

const TARBALL_URL = "https://github.com/esphome/devices.esphome.io/archive/refs/heads/main.tar.gz";
const WORK_DIR = "/tmp/esphome-devices-sync";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || "";

async function downloadAndExtract() {
  console.log("📥 Téléchargement du tarball ESPHome Devices...");
  
  await rm(WORK_DIR, { recursive: true, force: true });
  await mkdir(WORK_DIR, { recursive: true });
  
  const headers = {
    "User-Agent": "DevForge-ESP/1.0",
  };
  
  if (GITHUB_TOKEN) {
    headers["Authorization"] = `Bearer ${GITHUB_TOKEN}`;
    console.log("🔑 Token GitHub détecté");
  }
  
  const response = await fetch(TARBALL_URL, { headers });
  
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${TARBALL_URL}`);
  }
  
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    console.log(`✅ Tarball téléchargé (${(Number(contentLength) / 1024 / 1024).toFixed(1)} MB)`);
  }
  
  // Sauvegarder le tarball
  const tarballPath = join(WORK_DIR, "main.tar.gz");
  const fileStream = createWriteStream(tarballPath);
  await pipeline(response.body, fileStream);
  
  console.log("📦 Extraction...");
  
  // Extraire avec tar natif
  await execAsync(`tar -xzf main.tar.gz`, { cwd: WORK_DIR });
  
  console.log("✅ Extraction terminée");
  
  // Le tarball extrait dans un sous-dossier devices.esphome.io-main/
  return join(WORK_DIR, "devices.esphome.io-main");
}

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function parseFrontmatter(content) {
  const lines = content.split("\n");
  const meta = {};
  let inFrontmatter = false;
  let yamlBlocks = [];
  let inYaml = false;
  let currentYaml = [];
  
  for (const line of lines) {
    if (line.trim() === "---") {
      if (!inFrontmatter) {
        inFrontmatter = true;
      } else {
        inFrontmatter = false;
      }
      continue;
    }
    
    if (inFrontmatter) {
      const match = line.match(/^(\w+):\s*(.*)$/);
      if (match) {
        let value = match[2];
        if (value.startsWith('"') && value.endsWith('"')) {
          value = value.slice(1, -1);
        }
        meta[match[1]] = value;
      }
    }
    
    // Extraire blocs YAML
    if (line.trim().startsWith("```yaml") || line.trim().startsWith("```yml")) {
      inYaml = true;
      currentYaml = [];
      continue;
    }
    if (inYaml && line.trim() === "```") {
      inYaml = false;
      yamlBlocks.push(currentYaml.join("\n"));
      continue;
    }
    if (inYaml) {
      currentYaml.push(line);
    }
  }
  
  // Prendre le plus gros bloc YAML
  const yamlContent = yamlBlocks.length > 0
    ? yamlBlocks.reduce((a, b) => a.length > b.length ? a : b)
    : null;
  
  return { meta, yamlContent };
}

async function syncDevices(repoPath) {
  console.log("📥 Import des appareils...");
  
  const devicesPath = join(repoPath, "src/docs/devices");
  const files = await readdir(devicesPath);
  const mdFiles = files.filter(f => f.endsWith(".md") && f !== "index.md");
  
  console.log(`✅ Trouvé ${mdFiles.length} fiches`);
  
  await ensureTurso();
  const connection = db();
  const now = new Date().toISOString();
  let imported = 0;
  let errors = 0;
  
  for (const file of mdFiles) {
    try {
      const filePath = join(devicesPath, file);
      const content = await readFile(filePath, "utf-8");
      const { meta, yamlContent } = parseFrontmatter(content);
      
      const slug = file.replace(".md", "");
      const name = meta.title || slug;
      const brand = meta.brand || meta.manufacturer || "Unknown";
      const chip = (meta.board || "").toLowerCase().includes("esp8266") ? "esp8266" : "esp32";
      const device_type = meta.type || "other";
      const image_url = meta.image || null;
      const source_url = `https://github.com/esphome/esphome-devices/blob/main/src/docs/devices/${file}`;
      const description = meta.description || "";
      
      if (!name) {
        console.warn(`⚠️  Fichier ignoré (pas de titre): ${file}`);
        continue;
      }
      
      await connection.execute({
        sql: `
          INSERT OR REPLACE INTO esphome_devices 
          (id, slug, name, brand, device_type, chip, image_url, yaml_content, source_url, description, license, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        args: [
          randomUUID(),
          slug,
          name,
          brand,
          device_type,
          chip,
          image_url,
          yamlContent,
          source_url,
          description,
          "GPL-3.0",
          now,
          now,
        ],
      });
      
      imported++;
      if (imported % 100 === 0) {
        console.log(`   ... ${imported} appareils`);
      }
    } catch (error) {
      errors++;
      console.error(`❌ Erreur ${file}:`, error.message);
    }
  }
  
  console.log(`✅ ${imported} appareils importés (${errors} erreurs)`);
  return imported;
}

async function syncComponents() {
  console.log("📥 Import des composants populaires...");
  
  await ensureTurso();
  const connection = db();
  const now = new Date().toISOString();
  
  // Liste de composants populaires à indexer
  const components = [
    { slug: "bme280", name: "BME280", category: "sensor", bus: "i2c" },
    { slug: "bme680", name: "BME680", category: "sensor", bus: "i2c" },
    { slug: "scd30", name: "SCD30", category: "sensor", bus: "i2c" },
    { slug: "scd40", name: "SCD40", category: "sensor", bus: "i2c" },
    { slug: "dallas", name: "Dallas DS18B20", category: "sensor", bus: "1-wire" },
    { slug: "dht", name: "DHT11/DHT22", category: "sensor", bus: "gpio" },
    { slug: "ld2410", name: "HLK-LD2410", category: "sensor", bus: "uart" },
    { slug: "ld2420", name: "HLK-LD2420", category: "sensor", bus: "uart" },
    { slug: "ld2450", name: "HLK-LD2450", category: "sensor", bus: "uart" },
    { slug: "ssd1306_i2c", name: "SSD1306 OLED I2C", category: "display", bus: "i2c" },
    { slug: "neopixelbus", name: "NeoPixel WS2812", category: "light", bus: "gpio" },
    { slug: "gpio", name: "GPIO Switch", category: "switch", bus: "gpio" },
  ];
  
  let imported = 0;
  
  for (const comp of components) {
    const docUrl = `https://esphome.io/components/${comp.category}/${comp.slug}.html`;
    const icon = comp.category === "sensor" ? "📊" : comp.category === "display" ? "📺" : comp.category === "light" ? "💡" : "🔧";
    
    await connection.execute({
      sql: `
        INSERT OR REPLACE INTO esphome_components 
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
    
    imported++;
  }
  
  console.log(`✅ ${imported} composants importés`);
  return imported;
}

async function main() {
  console.log("🚀 Synchronisation du catalogue ESPHome (tarball)");
  console.log("━".repeat(60));
  
  const startTime = Date.now();
  
  try {
    const repoPath = await downloadAndExtract();
    const devicesCount = await syncDevices(repoPath);
    const componentsCount = await syncComponents();
    
    // Nettoyer
    await rm(WORK_DIR, { recursive: true, force: true });
    
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    
    console.log("━".repeat(60));
    console.log(`✅ Synchronisation terminée en ${duration}s`);
    console.log(`   📱 ${devicesCount} appareils`);
    console.log(`   🔧 ${componentsCount} composants`);
    console.log("━".repeat(60));
    
    process.exit(0);
  } catch (error) {
    console.error("❌ Erreur fatale:", error);
    process.exit(1);
  }
}

// Exécution directe
if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}

export { syncDevices, syncComponents };
