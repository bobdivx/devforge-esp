#!/usr/bin/env node
import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { ensureTurso, db } from "./turso-store.mjs";

const REPO_URL = "https://github.com/esphome/esphome-devices.git";
const REPO_DIR = "./.esphome-devices-repo";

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

function cloneOrPull() {
  if (existsSync(REPO_DIR)) {
    console.log("📥 Pulling esphome-devices updates...");
    execSync("git pull", { cwd: REPO_DIR, stdio: "inherit" });
  } else {
    console.log("📥 Cloning esphome-devices repository...");
    execSync(`git clone --depth 1 ${REPO_URL} ${REPO_DIR}`, { stdio: "inherit" });
  }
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
  cloneOrPull();

  const devicesDir = join(REPO_DIR, "src/docs/devices");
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
        sql: "SELECT id FROM esphome_catalog WHERE slug = ?",
        args: [slug],
      });

      const now = new Date().toISOString();

      if (existing.rows.length > 0) {
        await db().execute({
          sql: `UPDATE esphome_catalog 
                SET name = ?, manufacturer = ?, device_type = ?, chip = ?, 
                    image_url = ?, yaml_content = ?, source_url = ?, updated_at = ?
                WHERE slug = ?`,
          args: [name, manufacturer, deviceType, chip, imageUrl, yamlContent, sourceUrl, now, slug],
        });
        updated++;
      } else {
        const id = `esphome-${randomUUID()}`;
        await db().execute({
          sql: `INSERT INTO esphome_catalog 
                (id, slug, name, manufacturer, device_type, chip, image_url, yaml_content, source_url, created_at, updated_at)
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

syncCatalog().catch((err) => {
  console.error("❌ Fatal error:", err);
  process.exit(1);
});
