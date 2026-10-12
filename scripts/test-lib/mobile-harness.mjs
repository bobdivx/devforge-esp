/**
 * Banc mobile sur BASE JETABLE (jamais la prod, aucun compte réel) : API Turso en processus,
 * fichiers statiques de dist/, un appareil ESPHome LD2450 (+ climat) servi par une fausse carte
 * locale (API native Noise), avec des entités de santé et de diagnostic comme en vrai.
 * Utilisé par scripts/test-mobile-overflow.mjs (test + captures).
 */
import http from "node:http";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";

const ROOT = resolve(new URL("../..", import.meta.url).pathname);
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };

const LD2450_YAML = `esphome:
  name: dfesp-monesp
  friendly_name: "Mon ESP"

esp32:
  board: esp32dev
  framework:
    type: arduino

api:
  encryption:
    key: !secret api_encryption_key

wifi:
  ssid: !secret wifi_ssid
  password: !secret wifi_password

uart:
  - id: uart_hlk_ld2450
    rx_pin: GPIO16
    tx_pin: GPIO17
    baud_rate: 256000
    rx_buffer_size: 1024

ld2450:
  - id: radar_hlk_ld2450
    uart_id: uart_hlk_ld2450

i2c:
  sda: GPIO21
  scl: GPIO22

sensor:
  - platform: ld2450
    ld2450_id: radar_hlk_ld2450
    target_count:
      name: "Cibles LD2450"
  - platform: bme280_i2c
    temperature:
      name: "Température"
    humidity:
      name: "Humidité"
`;

function entities() {
  const t = () => Date.now() / 1000;
  const list = [
    { type: "BinarySensor", objectId: "pr_sence_ld2450", name: "Présence LD2450", deviceClass: "occupancy", value: () => true },
    { type: "BinarySensor", objectId: "cible_en_mouvement_ld2450", name: "Cible en mouvement LD2450", deviceClass: "motion", value: () => Math.sin(t() / 3) > 0 },
    { type: "Sensor", objectId: "cibles_ld2450", name: "Cibles LD2450", value: () => 2 },
    { type: "Sensor", objectId: "cibles_mobiles_ld2450", name: "Cibles mobiles LD2450", value: () => 1 },
  ];
  const tgt = [
    [() => -800 + Math.sin(t() / 4) * 600, () => 1800 + Math.cos(t() / 5) * 500, () => 350],
    [() => 900, () => 3200, () => 0],
    [() => 0, () => 0, () => 0],
  ];
  tgt.forEach(([x, y, v], i) => {
    const n = i + 1;
    list.push(
      { type: "Sensor", objectId: `cible_${n}_x_ld2450`, name: `Cible ${n} X LD2450`, unit: "mm", decimals: 0, value: x },
      { type: "Sensor", objectId: `cible_${n}_y_ld2450`, name: `Cible ${n} Y LD2450`, unit: "mm", decimals: 0, value: y },
      { type: "Sensor", objectId: `cible_${n}_vitesse_ld2450`, name: `Cible ${n} vitesse LD2450`, unit: "mm/s", decimals: 0, deviceClass: "speed", value: v },
      { type: "Sensor", objectId: `cible_${n}_angle_ld2450`, name: `Cible ${n} angle LD2450`, unit: "°", decimals: 1, value: () => (Math.atan2(x(), y()) * 180) / Math.PI },
      { type: "Sensor", objectId: `cible_${n}_distance_ld2450`, name: `Cible ${n} distance LD2450`, unit: "mm", decimals: 0, deviceClass: "distance", value: () => Math.hypot(x(), y()) },
    );
  });
  list.push(
    { type: "Sensor", objectId: "temp_rature", name: "Température", unit: "°C", decimals: 1, deviceClass: "temperature", value: () => 21.4 + Math.sin(t() / 30) },
    { type: "Sensor", objectId: "humidit_", name: "Humidité", unit: "%", decimals: 0, deviceClass: "humidity", value: () => 48 },
    { type: "Switch", objectId: "relais_ventilation_tres_long_nom", name: "Relais ventilation de la salle de bains (très long nom)", value: () => true, state: true },
    // Santé : jamais dans Live.
    { type: "Sensor", objectId: "signal_wi_fi", name: "Signal Wi-Fi", unit: "dBm", decimals: 0, deviceClass: "signal_strength", category: 2, value: () => -47 },
    { type: "TextSensor", objectId: "adresse_ip", name: "Adresse IP", category: 2, value: () => "10.1.0.31" },
    { type: "Sensor", objectId: "diag_uptime", name: "Diag uptime", unit: "s", value: () => Math.round(t() % 10000) },
    // Dépannage seulement.
    { type: "TextSensor", objectId: "diag_uart", name: "Diag UART", value: () => "16@256000=21820/11;16@9600=5586/0;16@115200=12402/0;r16=361;17@256000=0/0;17@9600=0/0;17@115200=0/0;r17=0;test=115200" },
    { type: "BinarySensor", objectId: "diag_gpio4", name: "Diag GPIO4", value: () => false },
    { type: "BinarySensor", objectId: "diag_gpio13", name: "Diag GPIO13", value: () => false },
  );
  return list;
}

function serveStatic(req, res) {
  const dist = join(ROOT, "dist");
  let path = decodeURIComponent((req.url || "/").split("?")[0]);
  let file = join(dist, path);
  if (!file.startsWith(dist)) file = join(dist, "404.html");
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  else if (!existsSync(file) && existsSync(`${file}.html`)) file = `${file}.html`;
  if (!existsSync(file)) {
    res.writeHead(404, { "content-type": MIME[".html"] });
    res.end(existsSync(join(dist, "404.html")) ? readFileSync(join(dist, "404.html")) : "404");
    return;
  }
  res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
}

export async function startMobileHarness() {
  const dir = mkdtempSync(join(tmpdir(), "dfesp-mobile-"));
  process.env.TURSO_DATABASE_URL = `file:${join(dir, "test.db")}`;
  process.env.TURSO_AUTH_TOKEN = "local-test";
  process.env.DFESP_ENCRYPTION_KEY ||= randomBytes(32).toString("hex");
  process.env.DFESP_NO_COMPILER_BOOT = "1";
  process.env.DFESP_SKIP_CATALOG_SEED = "1";
  process.env.DFESP_LAN_SCAN = "0";
  process.env.DFESP_PREWARM = "0";
  delete process.env.DEMO_SEED;
  const { handleTursoRequest } = await import("../turso-api.mjs");
  const identity = await import("../turso-identity.mjs");
  const store = await import("../turso-store.mjs");
  const { encrypt } = await import("../crypto.mjs");
  const { startFakeDevice } = await import("./fake-esphome-device.mjs");
  await store.ensureTurso();
  const admin = await identity.createFirstAdmin({ name: "Banc mobile", email: "mobile-bench@example.test", password: "banc-mobile-jetable-1" });
  const token = admin.token || admin;

  const server = http.createServer(async (req, res) => {
    try {
      if (await handleTursoRequest(req, res)) return;
    } catch (err) {
      res.statusCode = err.status || 500;
      res.end(JSON.stringify({ error: err.message }));
      return;
    }
    serveStatic(req, res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const cookie = `dfesp_session=${token}`;
  const api = async (method, path, body) => {
    const r = await fetch(url + path, { method, headers: { cookie, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return r.json().catch(() => ({}));
  };
  const device = await api("POST", "/api/devices", { name: "Mon ESP", profile: "custom", chip: "esp32", meta: { firmware: "esphome", esphomeYaml: LD2450_YAML } });
  await store.setDeviceLocalAddress(device.id, "10.1.0.31");
  const key = randomBytes(32).toString("base64");
  const now = new Date().toISOString();
  await store.db().execute({ sql: "INSERT INTO esphome_device_secrets (device_id, ota_password_encrypted, api_key_encrypted, created_at, updated_at) VALUES (?,?,?,?,?)", args: [device.id, encrypt("ota"), encrypt(key), now, now] });
  const port = 20000 + Math.floor(Math.random() * 20000);
  const fake = await startFakeDevice({ port, encryptionKey: key, entities: entities(), periodicLog: () => [5, "[D][ld2450:500]: 2 cibles"] });
  process.env.DFESP_NATIVE_TEST_ADDR = `127.0.0.1:${port}`;
  return {
    url,
    token,
    deviceId: device.id,
    async close() {
      const { closeAllNativeSessions } = await import("../esphome-native.mjs");
      closeAllNativeSessions();
      await new Promise((r) => server.close(r));
      fake.close?.();
    },
  };
}
