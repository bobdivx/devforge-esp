#!/usr/bin/env node
import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { ensureTurso, db } from "./turso-store.mjs";

const TARBALL_URL = "https://codeload.github.com/esphome/devices.esphome.io/tar.gz/refs/heads/main";
const WORK_DIR = "/tmp/esphome-catalog-sync";

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function parseFrontmatter(content) {
  const match = content.match(/^---\n([\s\S]+?)\n---/);
  if (!match) return {};
  const yaml = match[1];
  const meta = {};
  for (const line of yaml.split("\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim();
    let value = line.slice(colon + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
    meta[key] = value;
  }
  return meta;
}

function extractYaml(content) {
  const codeBlockRegex = /```ya?ml\n([\s\S]+?)```/g;
  const blocks = [];
  let match;
  while ((match = codeBlockRegex.exec(content)) !== null) {
    blocks.push(match[1].trim());
  }
  return blocks.join("\n\n");
}

async function downloadAndExtract() {
  console.log("📥 Téléchargement tarball ESPHome devices...");
  
  await rm(WORK_DIR, { recursive: true, force: true });
  await mkdir(WORK_DIR, { recursive: true });
  
  const response = await fetch(TARBALL_URL);
  
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${TARBALL_URL}`);
  }
  
  const tarballPath = join(WORK_DIR, "repo.tar.gz");
  const fileStream = createWriteStream(tarballPath);
  await pipeline(response.body, fileStream);
  
  console.log("📦 Extraction (src/docs/devices uniquement)...");
  
  // Extraire seulement src/docs/devices pour économiser temps + espace
  execSync(
    `tar -xzf repo.tar.gz --wildcards --strip-components=1 "*/src/docs/devices"`,
    { cwd: WORK_DIR, stdio: "inherit" }
  );
  
  console.log("✅ Extraction terminée");
  
  return join(WORK_DIR, "src/docs/devices");
}

function walkDevices(dir, devices = []) {
  if (!existsSync(dir)) return devices;
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      walkDevices(fullPath, devices);
    } else if (entry.endsWith(".md") && entry !== "index.md" && entry !== "README.md") {
      devices.push(fullPath);
    }
  }
  return devices;
}

async function syncCatalog() {
  await ensureTurso();
  
  const devicesDir = await downloadAndExtract();
  const deviceFiles = walkDevices(devicesDir);
  console.log(`📦 Found ${deviceFiles.length} device files`);

  let imported = 0;
  let updated = 0;
  let skipped = 0;

  for (const filePath of deviceFiles) {
    try {
      const content = readFileSync(filePath, "utf8");
      const meta = parseFrontmatter(content);
      const yamlContent = extractYaml(content);

      const name = meta.title || meta.name || "";
      if (!name) {
        skipped++;
        continue;
      }

      const slug = slugify(name);
      const manufacturer = meta.manufacturer || meta.brand || "";
      const deviceType = meta.type || "";
      const chip = meta.board || "";
      const imageUrl = meta.image || "";
      const relativePath = filePath.replace(REPO_DIR + "/", "");
      const sourceUrl = `https://github.com/esphome/esphome-devices/blob/main/${relativePath}`;

      const existing = await db().execute({
        sql: "SELECT id FROM esphome_devices WHERE slug = ?",
        args: [slug],
      });

      const now = new Date().toISOString();

      if (existing.rows.length > 0) {
        await db().execute({
          sql: `UPDATE esphome_devices 
                SET name = ?, brand = ?, device_type = ?, chip = ?, 
                    image_url = ?, yaml_content = ?, source_url = ?, updated_at = ?
                WHERE slug = ?`,
          args: [name, manufacturer, deviceType, chip, imageUrl, yamlContent, sourceUrl, now, slug],
        });
        updated++;
      } else {
        const id = `esphome-${randomUUID()}`;
        await db().execute({
          sql: `INSERT INTO esphome_devices 
                (id, slug, name, brand, device_type, chip, image_url, yaml_content, source_url, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [id, slug, name, manufacturer, deviceType, chip, imageUrl, yamlContent, sourceUrl, now, now],
        });
        imported++;
      }

      if ((imported + updated) % 50 === 0) {
        console.log(`  ⏳ Processed ${imported + updated} devices...`);
      }
    } catch (err) {
      console.error(`  ❌ Error processing ${filePath}:`, err.message);
      skipped++;
    }
  }

  console.log(`\n✅ Sync complete:`);
  console.log(`   • Imported: ${imported}`);
  console.log(`   • Updated: ${updated}`);
  console.log(`   • Skipped: ${skipped}`);
  console.log(`   • Total: ${deviceFiles.length}`);
}

async function syncComponents() {
  await ensureTurso();
  const connection = db();
  const now = new Date().toISOString();
  
  // Liste de composants populaires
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
    { slug: "ld2451", name: "HLK-LD2451", category: "sensor", bus: "uart" },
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

// Exécution CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  syncCatalog()
    .then(() => syncComponents())
    .catch((err) => {
      console.error("❌ Fatal error:", err);
      process.exit(1);
    });
}

export { syncCatalog, syncComponents };
