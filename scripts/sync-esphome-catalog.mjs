#!/usr/bin/env node
/**
 * Synchronisation du catalogue ESPHome
 * 
 * Importe :
 * 1. Les appareils depuis github.com/esphome/esphome-devices
 * 2. Les composants depuis la documentation ESPHome
 * 
 * Licence GPL-3.0 : attribution et lien source obligatoires
 */

import { randomUUID } from "node:crypto";
import { db } from "./turso-store.mjs";
import { loadDotEnv } from "./load-dotenv.mjs";

loadDotEnv();

const ESPHOME_DEVICES_API = "https://api.github.com/repos/esphome/esphome-devices/git/trees/main?recursive=1";
const ESPHOME_DEVICES_RAW = "https://raw.githubusercontent.com/esphome/esphome-devices/main";

// Catégories de composants ESPHome
const COMPONENT_CATEGORIES = {
  sensor: "Capteurs",
  binary_sensor: "Capteurs binaires",
  switch: "Interrupteurs",
  light: "Éclairage",
  climate: "Climat",
  cover: "Volets",
  fan: "Ventilateurs",
  text_sensor: "Capteurs texte",
  display: "Affichages",
  number: "Nombres",
  select: "Sélecteurs",
  button: "Boutons",
  lock: "Serrures",
  media_player: "Lecteurs média",
  camera: "Caméras",
};

// Composants populaires à indexer
const POPULAR_COMPONENTS = [
  // Capteurs I2C
  { slug: "bme280", name: "BME280", category: "sensor", bus: "i2c", platforms: ["esp32", "esp8266"] },
  { slug: "bme680", name: "BME680", category: "sensor", bus: "i2c", platforms: ["esp32", "esp8266"] },
  { slug: "bmp280", name: "BMP280", category: "sensor", bus: "i2c", platforms: ["esp32", "esp8266"] },
  { slug: "scd30", name: "SCD30", category: "sensor", bus: "i2c", platforms: ["esp32", "esp8266"] },
  { slug: "scd40", name: "SCD40/SCD41", category: "sensor", bus: "i2c", platforms: ["esp32", "esp8266"] },
  { slug: "hdc1080", name: "HDC1080", category: "sensor", bus: "i2c", platforms: ["esp32", "esp8266"] },
  { slug: "aht10", name: "AHT10/AHT20/AHT21", category: "sensor", bus: "i2c", platforms: ["esp32", "esp8266"] },
  { slug: "sht3xd", name: "SHT3X-D", category: "sensor", bus: "i2c", platforms: ["esp32", "esp8266"] },
  { slug: "sht4x", name: "SHT4X", category: "sensor", bus: "i2c", platforms: ["esp32", "esp8266"] },
  
  // Capteurs 1-Wire
  { slug: "dallas", name: "Dallas DS18B20", category: "sensor", bus: "1-wire", platforms: ["esp32", "esp8266"] },
  
  // Capteurs GPIO
  { slug: "dht", name: "DHT11/DHT22", category: "sensor", bus: "gpio", platforms: ["esp32", "esp8266"] },
  { slug: "pulse_counter", name: "Pulse Counter", category: "sensor", bus: "gpio", platforms: ["esp32", "esp8266"] },
  { slug: "ultrasonic", name: "Ultrasonic Distance", category: "sensor", bus: "gpio", platforms: ["esp32", "esp8266"] },
  
  // Radars UART
  { slug: "ld2410", name: "HLK-LD2410", category: "sensor", bus: "uart", platforms: ["esp32", "esp8266"] },
  { slug: "ld2420", name: "HLK-LD2420", category: "sensor", bus: "uart", platforms: ["esp32"] },
  { slug: "ld2450", name: "HLK-LD2450", category: "sensor", bus: "uart", platforms: ["esp32"] },
  
  // Affichages
  { slug: "ssd1306_i2c", name: "SSD1306 OLED I2C", category: "display", bus: "i2c", platforms: ["esp32", "esp8266"] },
  { slug: "ssd1306_spi", name: "SSD1306 OLED SPI", category: "display", bus: "spi", platforms: ["esp32", "esp8266"] },
  { slug: "lcd_pcf8574", name: "LCD PCF8574", category: "display", bus: "i2c", platforms: ["esp32", "esp8266"] },
  
  // LEDs
  { slug: "neopixelbus", name: "NeoPixel (WS2812)", category: "light", bus: "gpio", platforms: ["esp32", "esp8266"] },
  { slug: "fastled", name: "FastLED", category: "light", bus: "gpio", platforms: ["esp32", "esp8266"] },
  
  // GPIO
  { slug: "gpio", name: "GPIO Switch", category: "switch", bus: "gpio", platforms: ["esp32", "esp8266"] },
  { slug: "binary_sensor", name: "GPIO Binary Sensor", category: "binary_sensor", bus: "gpio", platforms: ["esp32", "esp8266"] },
];

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "DevForge-ESP/1.0",
    },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${url}`);
  }
  return response.json();
}

async function fetchText(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "DevForge-ESP/1.0",
    },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${url}`);
  }
  return response.text();
}

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

async function syncDevices() {
  console.log("📥 Récupération de la liste des appareils ESPHome...");
  
  const tree = await fetchJson(ESPHOME_DEVICES_API);
  const deviceFiles = tree.tree.filter(file => 
    file.path.startsWith("src/docs/devices/") && 
    file.path.endsWith(".md") &&
    !file.path.includes("index.md")
  );
  
  console.log(`✅ Trouvé ${deviceFiles.length} fiches d'appareils`);
  
  const connection = db();
  const now = new Date().toISOString();
  let imported = 0;
  let errors = 0;
  
  for (const file of deviceFiles) {
    try {
      const content = await fetchText(`${ESPHOME_DEVICES_RAW}/${file.path}`);
      const device = parseDeviceMarkdown(content, file.path);
      
      if (!device.name || !device.slug) {
        console.warn(`⚠️  Fichier ignoré (métadonnées manquantes): ${file.path}`);
        continue;
      }
      
      await connection.execute({
        sql: `
          INSERT OR REPLACE INTO esphome_devices 
          (id, slug, name, brand, device_type, chip, image_url, yaml_content, source_url, description, license, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        args: [
          device.id,
          device.slug,
          device.name,
          device.brand,
          device.device_type,
          device.chip,
          device.image_url,
          device.yaml_content,
          device.source_url,
          device.description,
          "GPL-3.0",
          now,
          now,
        ],
      });
      
      imported++;
      if (imported % 50 === 0) {
        console.log(`   ... ${imported} appareils importés`);
      }
    } catch (error) {
      errors++;
      console.error(`❌ Erreur lors de l'import de ${file.path}: ${error.message}`);
    }
  }
  
  console.log(`✅ ${imported} appareils importés (${errors} erreurs)`);
  return imported;
}

function parseDeviceMarkdown(content, path) {
  const lines = content.split("\n");
  const device = {
    id: randomUUID(),
    slug: path.replace("src/docs/devices/", "").replace(".md", ""),
    name: "",
    brand: "",
    device_type: "other",
    chip: "esp32",
    image_url: null,
    yaml_content: null,
    source_url: `https://github.com/esphome/esphome-devices/blob/main/${path}`,
    description: "",
  };
  
  // Extraire le frontmatter YAML
  let inFrontmatter = false;
  let frontmatter = {};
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
        frontmatter[match[1]] = match[2].replace(/^["']|["']$/g, "");
      }
    }
    
    // Extraire les blocs YAML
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
    
    // Extraire la description
    if (!device.description && line.trim().startsWith("#")) {
      const title = line.replace(/^#+\s*/, "").trim();
      if (title && title !== frontmatter.title) {
        device.description = title;
      }
    }
  }
  
  device.name = frontmatter.title || device.slug;
  device.brand = frontmatter.brand || "";
  device.device_type = frontmatter.type || "other";
  device.chip = (frontmatter.board || "").toLowerCase().includes("esp8266") ? "esp8266" : "esp32";
  device.image_url = frontmatter.image || null;
  
  // Prendre le plus gros bloc YAML (probable config complète)
  if (yamlBlocks.length > 0) {
    device.yaml_content = yamlBlocks.reduce((a, b) => a.length > b.length ? a : b);
  }
  
  if (!device.description && frontmatter.description) {
    device.description = frontmatter.description;
  }
  
  return device;
}

async function syncComponents() {
  console.log("📥 Synchronisation des composants ESPHome...");
  
  const connection = db();
  const now = new Date().toISOString();
  let imported = 0;
  
  for (const component of POPULAR_COMPONENTS) {
    const id = randomUUID();
    const docUrl = `https://esphome.io/components/${component.category}/${component.slug}.html`;
    
    const yamlExample = generateYamlExample(component);
    const icon = getComponentIcon(component.category);
    
    await connection.execute({
      sql: `
        INSERT OR REPLACE INTO esphome_components 
        (id, slug, name, category, platform, bus, description, yaml_example, doc_url, icon, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      args: [
        id,
        component.slug,
        component.name,
        component.category,
        component.platforms.join(","),
        component.bus,
        `Composant ${component.name} (${COMPONENT_CATEGORIES[component.category] || component.category})`,
        yamlExample,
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

function generateYamlExample(component) {
  const category = component.category;
  const slug = component.slug;
  
  // Templates YAML selon la catégorie et le bus
  if (component.bus === "i2c") {
    return `i2c:
  sda: 21
  scl: 22

${category}:
  - platform: ${slug}
    name: "${component.name}"
    update_interval: 60s`;
  }
  
  if (component.bus === "spi") {
    return `spi:
  clk_pin: GPIO18
  miso_pin: GPIO19
  mosi_pin: GPIO23

${category}:
  - platform: ${slug}
    cs_pin: GPIO5
    name: "${component.name}"`;
  }
  
  if (component.bus === "uart") {
    return `uart:
  tx_pin: GPIO17
  rx_pin: GPIO16
  baud_rate: 115200

${category}:
  - platform: ${slug}
    name: "${component.name}"`;
  }
  
  if (component.bus === "1-wire") {
    return `dallas:
  - pin: GPIO4

${category}:
  - platform: ${slug}
    name: "${component.name}"`;
  }
  
  // GPIO par défaut
  return `${category}:
  - platform: ${slug}
    pin: GPIO4
    name: "${component.name}"`;
}

function getComponentIcon(category) {
  const icons = {
    sensor: "📊",
    binary_sensor: "🔘",
    switch: "🔌",
    light: "💡",
    display: "📺",
    climate: "🌡️",
    cover: "🪟",
    fan: "🌀",
    camera: "📷",
    media_player: "🔊",
  };
  return icons[category] || "🔧";
}

async function linkDeviceComponents() {
  console.log("🔗 Liaison appareils ↔ composants...");
  
  const connection = db();
  
  // Récupérer tous les appareils avec YAML
  const devices = await connection.execute(
    "SELECT id, yaml_content FROM esphome_devices WHERE yaml_content IS NOT NULL"
  );
  
  // Récupérer tous les composants
  const components = await connection.execute("SELECT id, slug FROM esphome_components");
  const componentMap = new Map();
  for (const comp of components.rows) {
    componentMap.set(comp.slug, comp.id);
  }
  
  let linked = 0;
  
  for (const device of devices.rows) {
    const yaml = String(device.yaml_content || "");
    
    for (const [slug, componentId] of componentMap.entries()) {
      // Recherche du composant dans le YAML
      if (yaml.includes(`platform: ${slug}`) || yaml.includes(`- platform: ${slug}`)) {
        await connection.execute({
          sql: "INSERT OR IGNORE INTO esphome_device_components (device_id, component_id) VALUES (?, ?)",
          args: [device.id, componentId],
        });
        linked++;
      }
    }
  }
  
  console.log(`✅ ${linked} liaisons créées`);
  return linked;
}

async function main() {
  console.log("🚀 Synchronisation du catalogue ESPHome");
  console.log("━".repeat(60));
  
  const startTime = Date.now();
  
  try {
    const devicesCount = await syncDevices();
    const componentsCount = await syncComponents();
    await linkDeviceComponents();
    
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
if (process.argv[1] === import.meta.url.replace("file://", "")) {
  main();
}

export { syncDevices, syncComponents, linkDeviceComponents };
