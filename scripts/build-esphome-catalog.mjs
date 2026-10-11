#!/usr/bin/env node
/**
 * Build catalogue ESPHome local (exécuté en CI ou dev)
 * 
 * Clone esphome/devices.esphome.io (sparse checkout src/docs/devices)
 * et produit data/esphome-catalog.json avec tous les appareils.
 */

import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { writeFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const REPO_URL = "https://github.com/esphome/devices.esphome.io.git";
const WORK_DIR = "./.esphome-devices-build";
const OUTPUT_FILE = "data/esphome-catalog.json";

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
  const yamlBlocks = [];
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
        if (value.startsWith("'") && value.endsWith("'")) {
          value = value.slice(1, -1);
        }
        meta[match[1]] = value;
      }
    }
    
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
  
  const yamlContent = yamlBlocks.length > 0
    ? yamlBlocks.reduce((a, b) => a.length > b.length ? a : b)
    : null;
  
  // Extraire composants utilisés du YAML
  const components = new Set();
  if (yamlContent) {
    const lines = yamlContent.split("\n");
    for (const line of lines) {
      const match = line.match(/^([a-z_][a-z0-9_]*):/);
      if (match && !["esphome", "wifi", "logger", "ota", "api", "web_server", "esp32", "esp8266"].includes(match[1])) {
        components.add(match[1]);
      }
    }
  }
  
  return { meta, yamlContent, components: Array.from(components) };
}

function walkDevices(dir, devices = []) {
  if (!existsSync(dir)) return devices;
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      devices = walkDevices(fullPath, devices);
    } else if (entry.endsWith(".md") && entry !== "README.md") {
      // Inclure index.md (chaque device a son dossier/index.md)
      devices.push(fullPath);
    }
  }
  return devices;
}

async function main() {
  console.log("🚀 Build catalogue ESPHome");
  console.log("━".repeat(60));
  
  // Cloner si nécessaire
  if (!existsSync(WORK_DIR)) {
    console.log("📥 Clone complet (extraction rapide en local)...");
    execSync(`git clone --depth 1 ${REPO_URL} ${WORK_DIR}`, { stdio: "inherit" });
  } else {
    console.log("📥 Utilisation du clone existant...");
  }
  
  const devicesDir = join(WORK_DIR, "src/docs/devices");
  const deviceFiles = walkDevices(devicesDir);
  
  console.log(`📦 ${deviceFiles.length} fiches trouvées`);
  
  const devices = [];
  let errors = 0;
  
  for (const filePath of deviceFiles) {
    try {
      const content = readFileSync(filePath, "utf-8");
      const { meta, yamlContent, components } = parseFrontmatter(content);
      
      // Extraire slug depuis le chemin: devices/sonoff-basic/index.md → sonoff-basic
      const parts = filePath.split("/");
      const devicesIndex = parts.indexOf("devices");
      const slug = devicesIndex >= 0 && parts.length > devicesIndex + 1
        ? parts[devicesIndex + 1]
        : parts[parts.length - 1].replace(".md", "");
      
      const name = meta.title || slug;
      // Extraire marque depuis le nom (premier mot avant espace/tiret)
      let brand = meta.brand || meta.manufacturer;
      if (!brand && name) {
        const firstWord = name.split(/[\s-]/)[0];
        brand = firstWord.length > 2 ? firstWord : "Unknown";
      }
      brand = brand || "Unknown";
      const chip = (meta.board || "").toLowerCase().includes("esp8266") ? "esp8266" : "esp32";
      const deviceType = meta.type || "other";
      const imageUrl = meta.image || null;
      const sourceUrl = `https://github.com/esphome/devices.esphome.io/blob/main/src/docs/devices/${slug}/index.md`;
      
      if (!name) continue;
      
      devices.push({
        slug,
        name,
        brand,
        device_type: deviceType,
        chip,
        image_url: imageUrl,
        yaml_content: yamlContent,
        source_url: sourceUrl,
        description: meta.description || "",
        license: "GPL-3.0",
        components,
      });
    } catch (error) {
      errors++;
    }
  }
  
  console.log(`✅ ${devices.length} appareils extraits (${errors} erreurs)`);
  
  // Composants populaires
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
  
  const catalog = { devices, components, version: new Date().toISOString().split("T")[0] };
  
  // Sauvegarder
  await mkdir("data", { recursive: true });
  const json = JSON.stringify(catalog, null, 2);
  
  if (json.length > 5 * 1024 * 1024) {
    console.log("📦 Fichier > 5 Mo, compression gzip...");
    const compressed = gzipSync(json);
    await writeFile(OUTPUT_FILE + ".gz", compressed);
    console.log(`✅ Sauvegardé : ${OUTPUT_FILE}.gz (${(compressed.length / 1024 / 1024).toFixed(1)} Mo)`);
  } else {
    await writeFile(OUTPUT_FILE, json);
    console.log(`✅ Sauvegardé : ${OUTPUT_FILE} (${(json.length / 1024 / 1024).toFixed(1)} Mo)`);
  }
  
  // Garder le clone pour CI (sera dans .gitignore)
  
  console.log("━".repeat(60));
  console.log(`📊 Résumé :`);
  console.log(`   • ${devices.length} appareils`);
  console.log(`   • ${components.length} composants`);
  console.log(`   • ${new Set(devices.map(d => d.brand)).size} marques`);
  console.log("━".repeat(60));
}

main().catch((err) => {
  console.error("❌ Erreur fatale:", err);
  process.exit(1);
});
