import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { devicesInStage, stageOfProject, stageSummary } from "./shared/stages.mjs";
import { createClient } from "@libsql/client";
import mqtt from "mqtt";
import { loadDotEnv } from "./load-dotenv.mjs";
import { brokerConnectOptions, brokerUrl } from "./mqtt-url.mjs";
import { mqttStatus as probeMqttStatus } from "./mqtt-probe.mjs";
import { ensureIdentity } from "./turso-identity.mjs";
import { encrypt, decrypt } from "./crypto.mjs";

export const ONLINE_MS = 45000;
export const FIRMWARE_VERSION = "1.0.0";

const DEVICE_DEFAULTS = {
  mqttHost: process.env.DFESP_MQTT_HOST || "127.0.0.1",
  mqttPort: 1883,
  gpio: 4,
  periodSec: 15,
  bench: false,
};

let client;
let ready;
let ticking = false;
/** @type {Map<string, number>} */
const mqttSeen = new Map();
let remoteBroker = null;
let localBroker = null;
let remoteTarget = "";
let lastPruneAt = 0;

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

const NETWORK_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT"]);

/** Base injoignable (réseau, DNS, Turso arrêté) — à distinguer d'un bug : 503 + message clair. */
export function isDbUnavailable(error) {
  if (!error) return false;
  if (error.code === "db-unavailable") return true;
  const code = String(error.cause?.code || error.cause?.cause?.code || error.code || "");
  if (NETWORK_CODES.has(code)) return true;
  return /fetch failed/i.test(String(error.message || ""));
}

/** Code réseau sous-jacent (pour le journal serveur). */
export function networkCause(error) {
  const c = error?.cause;
  return [c?.code, c?.message, c?.cause?.code].filter(Boolean).join(" · ") || String(error?.code || "");
}

/** Tests : oublie le client (changement d'URL). */
export function __resetDbForTests() {
  client = undefined;
  ready = undefined;
}

export function db() {
  if (!client) {
    const url = process.env.TURSO_DATABASE_URL;
    const authToken = process.env.TURSO_AUTH_TOKEN;
    if (!url || !authToken) throw fail(503, "Base distante non configurée.");
    client = createClient({ url, authToken });
  }
  return client;
}

export async function ensureTurso() {
  loadDotEnv();
  DEVICE_DEFAULTS.mqttHost = process.env.DFESP_MQTT_HOST || DEVICE_DEFAULTS.mqttHost || "127.0.0.1";
  // Une migration échouée (base injoignable) ne doit pas rester en cache : on réessaie à la requête suivante.
  ready ??= migrate().catch((error) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

function fresh(iso) {
  const at = Date.parse(String(iso || ""));
  return Number.isFinite(at) && Date.now() - at < ONLINE_MS;
}

function round1(value) {
  return Math.round(Number(value) * 10) / 10;
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function hasField(input, key) {
  return input != null && Object.prototype.hasOwnProperty.call(input, key);
}

function parseJson(value, fallback) {
  if (value == null || value === "") return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return fallback;
  }
}

function clip(value, max) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim()
    .slice(0, max);
}

function normalizeMqttHost(value) {
  let raw = String(value ?? "").trim().toLowerCase();
  raw = raw.replace(/^(mqtts?|wss?|tcp):\/\//, "");
  let host = raw.split("/")[0];
  if (host.includes("@")) host = host.split("@").pop() || host;
  if (host.includes(":")) host = host.split(":")[0];
  host = host.trim();
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)*$/.test(host) &&
    host !== "127.0.0.1" &&
    host !== "::1"
  ) {
    throw fail(400, "Adresse MQTT invalide.");
  }
  return host;
}

export function isDfespDeviceKey(key) {
  const value = String(key || "").toLowerCase();
  return value.startsWith("dfesp-") || value.startsWith("vigie-") || value.startsWith("esp32-");
}

export function deviceKeyOf(raw) {
  let key = String(raw || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "-")
    .slice(0, 32)
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/-+/g, "-")
    .replace(/-$/, "");
  key = key.replace(/^(dfesp-|vigie-|esp32-)/, "");
  if (!key) key = randomUUID().slice(0, 8);
  return `dfesp-${key}`.slice(0, 40);
}

function deviceTopic(deviceKey, kind = "telemetry") {
  return `dfesp/device/${deviceKey}/${kind}`;
}

function busAddressOf(value) {
  const hex = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^0x/, "")
    .replace(/[^0-9a-f]/g, "");
  return hex.length >= 8 && hex.length <= 32 ? hex : "";
}

async function migrate() {
  const connection = db();
  await connection.executeMultiple(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      device_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      project_id TEXT,
      chip TEXT NOT NULL DEFAULT '',
      fw_version TEXT NOT NULL DEFAULT '',
      profile TEXT NOT NULL DEFAULT 'generic',
      online INTEGER NOT NULL DEFAULT 0,
      last_seen_at TEXT,
      wifi TEXT,
      mqtt_host TEXT,
      gpio_map TEXT,
      meta TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS devices_project ON devices (project_id);
    CREATE TABLE IF NOT EXISTS device_telemetry (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT NOT NULL,
      at TEXT NOT NULL,
      kind TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT,
      unit TEXT,
      tags TEXT,
      raw TEXT
    );
    CREATE INDEX IF NOT EXISTS telemetry_device_at ON device_telemetry (device_id, at);
    CREATE TABLE IF NOT EXISTS device_bus_nodes (
      device_id TEXT NOT NULL,
      bus TEXT NOT NULL,
      address TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (device_id, bus, address)
    );
    CREATE TABLE IF NOT EXISTS firmware_artifacts (
      id TEXT PRIMARY KEY,
      chip TEXT NOT NULL,
      version TEXT NOT NULL,
      path TEXT NOT NULL,
      stable INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS device_settings (
      id TEXT PRIMARY KEY,
      mqtt_host TEXT NOT NULL,
      mqtt_port INTEGER NOT NULL,
      gpio INTEGER NOT NULL,
      period_sec INTEGER NOT NULL,
      bench INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS wifi_secrets (
      id TEXT PRIMARY KEY,
      ssid TEXT NOT NULL,
      password_encrypted TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS wifi_secrets_priority ON wifi_secrets (priority DESC);
  `);
  await connection.execute({
    sql: "INSERT OR IGNORE INTO device_settings (id, mqtt_host, mqtt_port, gpio, period_sec, bench) VALUES ('default', ?, ?, ?, ?, 0)",
    args: [DEVICE_DEFAULTS.mqttHost, DEVICE_DEFAULTS.mqttPort, DEVICE_DEFAULTS.gpio, DEVICE_DEFAULTS.periodSec],
  });
  await ensureIdentity(connection);
  await disableDemoAdmin(connection);
  await migrateLegacyKeys(connection);
  await seedFirmwares(connection);
  await seedSpaces(connection);
  await ensureIntegrations(connection);
  await ensureEsphomeCatalog(connection);
  startLive();
}


async function disableDemoAdmin(connection) {
  if (process.env.DEMO_SEED !== "1") {
    const randomPasswordHash = randomBytes(32).toString("hex");
    await connection.execute({
      sql: "UPDATE users SET disabled = 1, password_hash = ? WHERE email = 'admin@devforge.local'",
      args: [randomPasswordHash],
    });
    // Seulement les sessions du compte démo : le premier admin réel a aussi l'id usr-admin.
    await connection.execute({
      sql: "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = 'admin@devforge.local')",
      args: [],
    });
  }
}

async function ensureIntegrations(connection) {
  for (const column of ["ha_url TEXT", "ha_token TEXT"]) {
    try {
      await connection.execute(`ALTER TABLE device_settings ADD COLUMN ${column}`);
    } catch {
      /* colonne déjà là */
    }
  }
}

async function seedEsphomeCatalogIfEmpty(connection) {
  try {
    const count = await connection.execute("SELECT COUNT(*) as count FROM esphome_devices");
    const devicesCount = Number(count.rows[0]?.count || 0);
    
    if (devicesCount === 0) {
      console.log("📦 Catalogue ESPHome vide, import depuis data/esphome-catalog.json...");
      const { syncCatalog } = await import("./sync-esphome-catalog.mjs");
      const result = await syncCatalog();
      console.log(`✅ ${result.devices} appareils, ${result.components} composants importés`);
    }
  } catch (error) {
    console.error("⚠️  Import catalogue ESPHome échoué:", error.message);
  }
}

async function ensureEsphomeCatalog(connection) {
  // Migration : recréer les tables si elles ont une ancienne structure sans slug
  try {
    const result = await connection.execute("SELECT slug FROM esphome_components LIMIT 1");
  } catch (error) {
    if (error.message && error.message.includes("no column named slug")) {
      console.log("📦 Migration ESPHome: recréation des tables (ancien schéma détecté)");
      await connection.executeMultiple(`
        DROP TABLE IF EXISTS esphome_device_components;
        DROP TABLE IF EXISTS esphome_components;
        DROP TABLE IF EXISTS esphome_compile_jobs;
        DROP TABLE IF EXISTS esphome_devices;
      `);
    }
  }
  
  await connection.executeMultiple(`
    CREATE TABLE IF NOT EXISTS esphome_devices (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      brand TEXT NOT NULL,
      device_type TEXT NOT NULL DEFAULT 'other',
      chip TEXT NOT NULL DEFAULT 'esp32',
      image_url TEXT,
      yaml_content TEXT,
      source_url TEXT,
      description TEXT,
      license TEXT DEFAULT 'GPL-3.0',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS esphome_devices_brand ON esphome_devices (brand);
    CREATE INDEX IF NOT EXISTS esphome_devices_chip ON esphome_devices (chip);
    CREATE INDEX IF NOT EXISTS esphome_devices_type ON esphome_devices (device_type);
    
    CREATE TABLE IF NOT EXISTS esphome_components (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      platform TEXT,
      bus TEXT,
      description TEXT,
      yaml_example TEXT,
      doc_url TEXT,
      icon TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS esphome_components_category ON esphome_components (category);
    CREATE INDEX IF NOT EXISTS esphome_components_bus ON esphome_components (bus);
    
    CREATE TABLE IF NOT EXISTS esphome_device_components (
      device_id TEXT NOT NULL,
      component_id TEXT NOT NULL,
      PRIMARY KEY (device_id, component_id)
    );
    CREATE INDEX IF NOT EXISTS esphome_device_components_device ON esphome_device_components (device_id);
    CREATE INDEX IF NOT EXISTS esphome_device_components_component ON esphome_device_components (component_id);
    
    CREATE TABLE IF NOT EXISTS esphome_compile_jobs (
      id TEXT PRIMARY KEY,
      device_id TEXT,
      user_id TEXT,
      yaml_content TEXT NOT NULL,
      chip TEXT NOT NULL DEFAULT 'esp32',
      status TEXT NOT NULL DEFAULT 'pending',
      progress INTEGER NOT NULL DEFAULT 0,
      logs TEXT,
      error TEXT,
      bin_path TEXT,
      bin_size INTEGER,
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS esphome_compile_jobs_status ON esphome_compile_jobs (status);
    CREATE INDEX IF NOT EXISTS esphome_compile_jobs_device ON esphome_compile_jobs (device_id);
    CREATE INDEX IF NOT EXISTS esphome_compile_jobs_user ON esphome_compile_jobs (user_id);
    
    CREATE TABLE IF NOT EXISTS esphome_device_secrets (
      device_id TEXT PRIMARY KEY,
      ota_password_encrypted TEXT NOT NULL,
      api_key_encrypted TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  // Colonnes ajoutées par la migration 013 : idempotent si déjà présentes.
  for (const column of ["ota_password_encrypted TEXT", "api_key_encrypted TEXT", "progress_json TEXT", "instance TEXT", "wait_json TEXT"]) {
    try {
      await connection.execute(`ALTER TABLE esphome_compile_jobs ADD COLUMN ${column}`);
    } catch {
      /* colonne déjà là */
    }
  }
}

async function seedSpaces(connection) {
  try {
    await connection.execute("ALTER TABLE projects ADD COLUMN stage TEXT NOT NULL DEFAULT 'production'");
  } catch {
    /* colonne déjà là */
  }
  const now = new Date().toISOString();
  await connection.execute({
    sql: "INSERT OR IGNORE INTO projects (id, name, description, created_at, stage) VALUES ('prj-lab', 'Lab', 'Cartes d’essai, flash et radars. Rien ici n’est en production.', ?, 'lab')",
    args: [now],
  });
  await connection.execute("UPDATE projects SET stage = 'production' WHERE stage IS NULL OR stage = ''");
  await connection.execute("UPDATE devices SET project_id = 'prj-lab' WHERE project_id IS NULL OR project_id = ''");
}

async function migrateLegacyKeys(connection) {
  const rows = await connection.execute(
    "SELECT id, name, device_key FROM devices WHERE device_key LIKE 'vigie-%' OR device_key LIKE 'esp32-%'",
  );
  for (const row of rows.rows) {
    const oldKey = String(row.device_key || "");
    const nextKey = deviceKeyOf(oldKey);
    if (!nextKey || nextKey === oldKey) continue;
    const taken = await connection.execute({
      sql: "SELECT id FROM devices WHERE device_key = ? AND id != ?",
      args: [nextKey, row.id],
    });
    if (taken.rows[0]) continue;
    const oldName = String(row.name || "");
    const nextName = oldName === oldKey ? nextKey : oldName;
    await connection.execute({
      sql: "UPDATE devices SET device_key = ?, name = ? WHERE id = ?",
      args: [nextKey, nextName, row.id],
    });
  }
}

async function seedFirmwares(connection) {
  const count = await connection.execute("SELECT COUNT(*) AS n FROM firmware_artifacts");
  if (Number(count.rows[0].n) > 0) return;
  const now = new Date().toISOString();
  await connection.batch(
    [
      {
        sql: "INSERT INTO firmware_artifacts (id, chip, version, path, stable, created_at) VALUES (?, 'esp32', ?, '/firmware/dfesp.bin', 1, ?)",
        args: [`fw-esp32-${FIRMWARE_VERSION}`, FIRMWARE_VERSION, now],
      },
      {
        sql: "INSERT INTO firmware_artifacts (id, chip, version, path, stable, created_at) VALUES (?, 'esp8266', ?, '/firmware/esp8266/dfesp.bin', 1, ?)",
        args: [`fw-esp8266-${FIRMWARE_VERSION}`, FIRMWARE_VERSION, now],
      },
    ],
    "write",
  );
}

function attachIngest(socket) {
  socket.on("connect", () => {
    socket.subscribe("dfesp/#");
    socket.subscribe("vigie/#");
  });
  socket.on("message", (_topic, payload) => {
    void ingestMqtt(payload).catch(() => undefined);
  });
  socket.on("error", () => undefined);
}

function mqttPublish(topic, payload) {
  const msg = typeof payload === "string" ? payload : JSON.stringify(payload);
  let ok = false;
  if (remoteBroker?.connected) {
    remoteBroker.publish(topic, msg);
    ok = true;
  }
  if (localBroker?.connected) {
    localBroker.publish(topic, msg);
    ok = true;
  }
  return ok;
}

async function syncRemoteBroker() {
  const settings = await readDeviceSettings();
  const host = settings.mqttHost;
  if (host === "127.0.0.1" || host === "localhost" || host === "::1") {
    if (remoteBroker) {
      remoteBroker.end(true);
      remoteBroker = null;
      remoteTarget = "";
    }
    return;
  }
  const target = brokerUrl(host, settings.mqttPort);
  if (target === remoteTarget && remoteBroker) return;
  if (remoteBroker) remoteBroker.end(true);
  remoteTarget = target;
  remoteBroker = mqtt.connect(
    target,
    brokerConnectOptions(host, settings.mqttPort, {
      reconnectPeriod: 8000,
      connectTimeout: 5000,
      clientId: `dfesp-${Math.random().toString(16).slice(2, 10)}`,
    }),
  );
  attachIngest(remoteBroker);
}

function startLive() {
  if (ticking) return;
  ticking = true;
  const timer = setInterval(() => {
    void tickOnline().catch(() => undefined);
  }, 5000);
  timer.unref?.();
  const watch = setInterval(() => {
    void syncRemoteBroker().catch(() => undefined);
  }, 20000);
  watch.unref?.();
  try {
    localBroker = mqtt.connect("mqtt://127.0.0.1:1883", {
      reconnectPeriod: 4000,
      connectTimeout: 3000,
      clientId: `dfesp-local-${Math.random().toString(16).slice(2, 8)}`,
    });
    attachIngest(localBroker);
  } catch {
    /* courtier local optionnel */
  }
  void syncRemoteBroker().catch(() => undefined);
}

async function tickOnline() {
  const connection = db();
  const rows = await connection.execute("SELECT id, last_seen_at, online FROM devices");
  const statements = [];
  for (const row of rows.rows) {
    const id = String(row.id);
    const heard = Date.now() - (mqttSeen.get(id) || 0) < ONLINE_MS || fresh(row.last_seen_at);
    const should = heard ? 1 : 0;
    if (Number(row.online) !== should) {
      statements.push({ sql: "UPDATE devices SET online = ? WHERE id = ?", args: [should, id] });
    }
  }
  if (statements.length) await connection.batch(statements, "write");
  if (Date.now() - lastPruneAt > 6 * 3600 * 1000) {
    lastPruneAt = Date.now();
    await pruneTelemetry(connection).catch(() => undefined);
  }
}

async function pruneTelemetry(connection = db()) {
  const count = await connection.execute("SELECT COUNT(*) AS n FROM device_telemetry");
  if (Number(count.rows[0].n) <= 20000) return;
  await connection.execute(`
    DELETE FROM device_telemetry WHERE id IN (
      SELECT id FROM device_telemetry ORDER BY id ASC LIMIT 5000
    )
  `);
}

export async function findDeviceRow(deviceRef) {
  const key = String(deviceRef || "").trim();
  if (!key) return null;
  const normalized = isDfespDeviceKey(key) ? deviceKeyOf(key) : key;
  const found = await db().execute({
    sql: `SELECT id, device_key, name, project_id, chip, fw_version, profile, online, last_seen_at,
                 wifi, mqtt_host, gpio_map, meta, created_at
          FROM devices
          WHERE device_key = ? OR device_key = ? OR id = ?`,
    args: [key, normalized, key],
  });
  return found.rows[0] || null;
}

function deviceJson(row) {
  const meta = parseJson(row.meta, {});
  const lastSeen = row.last_seen_at ? String(row.last_seen_at) : null;
  const heard = Date.now() - (mqttSeen.get(String(row.id)) || 0) < ONLINE_MS || fresh(lastSeen);
  const online = heard || Number(row.online) !== 0;
  const alerting = Boolean(meta.alerting || meta.alert);
  const key = String(row.device_key);
  const viaMqtt = Date.now() - (mqttSeen.get(String(row.id)) || 0) < ONLINE_MS;
  const viaHeartbeat = fresh(meta.heartbeatAt);
  return {
    id: String(row.id),
    deviceKey: key,
    name: String(row.name),
    projectId: row.project_id ? String(row.project_id) : null,
    chip: String(row.chip || ""),
    fwVersion: String(row.fw_version || ""),
    profile: String(row.profile || "generic"),
    online,
    alerting,
    lastSeenAt: lastSeen,
    wifi: parseJson(row.wifi, null),
    mqttHost: row.mqtt_host ? String(row.mqtt_host) : null,
    gpioMap: parseJson(row.gpio_map, null),
    meta,
    topic: deviceTopic(key, "telemetry"),
    cmdTopic: deviceTopic(key, "cmd"),
    temperatureTopic: `dfesp/device/${key}/temperature`,
    createdAt: String(row.created_at),
    latestFirmware: FIRMWARE_VERSION,
    ip: typeof meta.ip === "string" ? meta.ip : null,
    ipSeenAt: typeof meta.ipSeenAt === "string" ? meta.ipSeenAt : null,
    heartbeatAt: typeof meta.heartbeatAt === "string" ? meta.heartbeatAt : null,
    /** Canal qui a vu l'appareil récemment : mqtt, heartbeat, recent (last_seen < 45 s) ou null. */
    onlineVia: viaMqtt ? "mqtt" : viaHeartbeat ? "heartbeat" : online ? "recent" : null,
  };
}

/**
 * Adresse locale automatique : renseignée depuis l'IP remontée (MQTT ou heartbeat)
 * tant que l'utilisateur n'a pas saisi la sienne à la main.
 */
export function fwAtLeast(fw, major, minor) {
  const m = String(fw || "").match(/^(\d+)\.(\d+)/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a > major || (a === major && b >= minor);
}

function withinMs(iso, ms) {
  if (!iso) return false;
  const t = Date.parse(String(iso));
  return Number.isFinite(t) && Date.now() - t < ms;
}

/** URL publique du serveur, transmise aux cartes pour le heartbeat. */
export function publicApiBase() {
  const value = String(process.env.DFESP_PUBLIC_URL || "https://devforge-esp.jeser.app").trim().replace(/\/+$/, "");
  return /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(value) ? value : "https://devforge-esp.jeser.app";
}

function applyAutoLocalUrl(meta, ip) {
  if (!ip) return;
  if (meta.localUrl && meta.localUrlAuto !== true) return;
  meta.localUrl = `http://${ip}`;
  meta.localUrlAuto = true;
}

/** Enregistre l'adresse trouvée par « Détecter automatiquement » (ou saisie). */
export async function setDeviceLocalAddress(deviceRef, ip, { manual = false } = {}) {
  await ensureTurso();
  const row = await findDeviceRow(deviceRef);
  if (!row) throw fail(404, "Appareil inconnu.");
  const clean = ipOf(ip);
  if (!clean) throw fail(400, "Adresse IP invalide.");
  const meta = parseJson(row.meta, {});
  const at = new Date().toISOString();
  meta.ip = clean;
  meta.ipSeenAt = at;
  meta.localUrl = `http://${clean}`;
  meta.localUrlAuto = !manual;
  await db().execute({ sql: "UPDATE devices SET meta = ? WHERE id = ?", args: [JSON.stringify(meta), row.id] });
  return { localUrl: meta.localUrl, ip: clean };
}

function ipOf(value) {
  const text = String(value ?? "").trim();
  if (/^(\d{1,3})(\.\d{1,3}){3}$/.test(text) && text.split(".").every((n) => Number(n) <= 255) && text !== "0.0.0.0") {
    return text;
  }
  return "";
}

const SETUP_META_KEYS = ["purposeId", "componentIds", "gpio", "pins", "uart", "esphomeYaml", "board", "wifiId", "setupVersion", "esphomeExtras", "firmware", "migratedToEsphome", "ble"];

/** Ne garde que les métadonnées de configuration connues (wizard), avec des tailles bornées. */
export function sanitizeSetupMeta(input) {
  const out = {};
  if (!input || typeof input !== "object") return out;
  for (const key of SETUP_META_KEYS) {
    if (!hasField(input, key)) continue;
    const value = input[key];
    if (key === "componentIds" || key === "esphomeExtras") {
      if (Array.isArray(value)) out[key] = value.map((id) => clip(id, 80)).filter(Boolean).slice(0, 40);
    } else if (key === "gpio" || key === "setupVersion") {
      const n = Number(value);
      if (Number.isFinite(n)) out[key] = Math.round(n);
    } else if (key === "pins" || key === "uart") {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const pins = {};
        for (const [name, pin] of Object.entries(value).slice(0, 40)) {
          const n = Number(pin);
          if (Number.isFinite(n)) pins[clip(name, 40)] = Math.round(n);
        }
        out[key] = pins;
      }
    } else if (key === "firmware") {
      if (value === "esphome" || value === "dfesp") out[key] = value;
    } else if (key === "migratedToEsphome") {
      out[key] = value ? String(value).slice(0, 40) : null;
    } else if (key === "ble") {
      // Matelas365 : puce BLE et adresse imposée (vide = détection automatique)
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const chip = ["esp32", "esp32c3", "esp32s3"].includes(value.chip) ? value.chip : "esp32";
        const mac = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(String(value.mac || "")) ? String(value.mac).toUpperCase() : "";
        out[key] = { chip, mac };
      } else out[key] = null;
    } else if (key === "esphomeYaml") {
      out[key] = String(value ?? "").replace(/\u0000/g, "").slice(0, 64000);
    } else {
      out[key] = clip(value, 64);
    }
  }
  return out;
}

/** Heartbeat HTTP envoyé par la carte (ESPHome http_request ou firmware maison), authentifié par son jeton. */
export async function recordHeartbeat(deviceRef, token, body = {}) {
  await ensureTurso();
  const row = await findDeviceRow(deviceRef);
  if (!row) throw fail(404, "Appareil inconnu.");
  const meta = parseJson(row.meta, {});
  const expected = typeof meta.deviceToken === "string" ? meta.deviceToken : "";
  const given = String(token || "");
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) throw fail(401, "Jeton appareil invalide.");
  const at = new Date().toISOString();
  meta.heartbeatAt = at;
  const ip = ipOf(body.ip || body.wifi_ip || body.local_ip);
  if (ip) {
    meta.ip = ip;
    meta.ipSeenAt = at;
    applyAutoLocalUrl(meta, ip);
  }
  const rssi = Number(body.rssi);
  if (Number.isFinite(rssi)) meta.rssi = Math.round(rssi);
  const fw = clip(body.fw || body.version || "", 24);
  await db().execute({
    sql: `UPDATE devices SET online = 1, last_seen_at = ?, fw_version = CASE WHEN ? != '' THEN ? ELSE fw_version END, meta = ? WHERE id = ?`,
    args: [at, fw, fw, JSON.stringify(meta), row.id],
  });
  return { ok: true, at };
}

async function insertTelemetry(connection, deviceId, at, kind, key, value, unit, tags, raw) {
  await connection.execute({
    sql: `INSERT INTO device_telemetry (device_id, at, kind, key, value, unit, tags, raw)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      deviceId,
      at,
      kind,
      key,
      value == null ? null : String(value),
      unit || null,
      tags ? JSON.stringify(tags) : null,
      raw ? JSON.stringify(raw) : null,
    ],
  });
}

async function upsertBusNode(connection, deviceId, bus, address, label) {
  const addr = busAddressOf(address);
  if (!addr) return;
  const cleanBus = clip(bus || "dallas", 32) || "dallas";
  const cleanLabel = clip(label || "", 40);
  await connection.execute({
    sql: `INSERT INTO device_bus_nodes (device_id, bus, address, label) VALUES (?, ?, ?, ?)
          ON CONFLICT(device_id, bus, address) DO UPDATE SET
            label = CASE
              WHEN excluded.label != '' AND (device_bus_nodes.label = '' OR device_bus_nodes.label IS NULL)
              THEN excluded.label
              ELSE device_bus_nodes.label
            END`,
    args: [deviceId, cleanBus, addr, cleanLabel],
  });
}

export async function ingestMqtt(payload) {
  let body;
  if (payload && typeof payload === "object" && !Buffer.isBuffer(payload) && !(payload instanceof Uint8Array)) {
    body = payload;
  } else {
    try {
      body = JSON.parse(String(payload ?? ""));
    } catch {
      return;
    }
  }
  if (!body || typeof body !== "object") return;

  const deviceRef = String(body.device_id || body.deviceId || body.id || "").trim();
  if (!deviceRef) return;

  await ensureTurso();
  const row = await findDeviceRow(deviceRef);
  if (!row) return;

  const id = String(row.id);
  const at = new Date().toISOString();
  mqttSeen.set(id, Date.now());

  const fw = clip(body.fw || body.version || body.fw_version || "", 24);
  const chip = String(body.chip || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 16);
  const rssi = Number(body.rssi);
  const meta = parseJson(row.meta, {});
  if (Number.isFinite(rssi)) meta.rssi = Math.round(rssi);
  if (fw) meta.fw = fw;
  if (chip) meta.chip = chip;
  if (body.probe_name || body.probeName) meta.probeName = clip(body.probe_name || body.probeName, 80);
  if (body.zone || body.location || body.place) meta.zone = clip(body.zone || body.location || body.place, 80);
  const reportedIp = ipOf(body.ip || body.wifi_ip || body.local_ip || body.localIp);
  if (reportedIp) {
    meta.ip = reportedIp;
    meta.ipSeenAt = at;
    applyAutoLocalUrl(meta, reportedIp);
  }
  // Firmware ≥ 2.3 sans heartbeat récent : on lui renvoie (au plus toutes les 10 min) son jeton
  // et l'URL du serveur par la commande MQTT « pair », pour qu'il démarre son heartbeat HTTPS.
  const needsPair =
    fwAtLeast(fw || meta.fw, 2, 3) &&
    !withinMs(meta.heartbeatAt, 5 * 60 * 1000) &&
    !withinMs(meta.pairSentAt, 10 * 60 * 1000);
  if (needsPair) meta.pairSentAt = at;

  const connection = db();
  await connection.execute({
    sql: `UPDATE devices SET
            online = 1,
            last_seen_at = ?,
            fw_version = CASE WHEN ? != '' THEN ? ELSE fw_version END,
            chip = CASE WHEN ? != '' THEN ? ELSE chip END,
            meta = ?
          WHERE id = ?`,
    args: [at, fw, fw, chip, chip, JSON.stringify(meta), id],
  });

  if (needsPair) {
    try {
      const token = await ensureDeviceToken(row);
      mqttPublish(deviceTopic(String(row.device_key), "cmd"), {
        cmd: "pair",
        token,
        device_token: token,
        api: publicApiBase(),
        at,
      });
    } catch {
      /* nouvel essai au prochain message */
    }
  }

  const metrics = Array.isArray(body.metrics) ? body.metrics : null;
  const events = Array.isArray(body.events) ? body.events : null;
  let wrote = false;

  if (metrics) {
    for (const item of metrics) {
      if (!item || typeof item !== "object") continue;
      const key = clip(item.key || item.name || "metric", 64) || "metric";
      const value = item.value ?? item.val ?? null;
      const unit = clip(item.unit || "", 24);
      const tags = item.tags && typeof item.tags === "object" ? item.tags : {};
      await insertTelemetry(connection, id, at, "metric", key, value, unit, tags, item);
      wrote = true;
      const address = tags.address || item.address;
      if (address && (key === "temp_c" || key === "temperature" || unit === "°C" || unit === "C")) {
        await upsertBusNode(connection, id, tags.bus || "dallas", address, item.label || item.name || "");
      }
    }
  }

  if (events) {
    for (const item of events) {
      if (!item || typeof item !== "object") continue;
      const key = clip(item.key || item.name || item.type || "event", 64) || "event";
      const value = item.value ?? item.message ?? null;
      const tags = item.tags && typeof item.tags === "object" ? item.tags : {};
      await insertTelemetry(connection, id, at, "event", key, value, null, tags, item);
      wrote = true;
      if (key === "alert" || tags.severity === "warn" || tags.severity === "error") {
        meta.alerting = true;
      }
    }
  }

  const temp = Number(body.temp_c ?? body.temperature);
  if (Number.isFinite(temp)) {
    const tags = {};
    const address = body.address || body.rom;
    if (address) tags.address = busAddressOf(address) || String(address);
    await insertTelemetry(connection, id, at, "metric", "temp_c", round1(temp), "°C", tags, body);
    wrote = true;
    if (address) {
      await upsertBusNode(connection, id, "dallas", address, body.probe_name || body.probeName || "");
    }
  }

  if (!wrote && body.key) {
    const key = clip(body.key, 64) || "value";
    await insertTelemetry(connection, id, at, "metric", key, body.value ?? body.val ?? null, clip(body.unit || "", 24), {}, body);
  }

  if (meta.alerting) {
    await connection.execute({
      sql: "UPDATE devices SET meta = ? WHERE id = ?",
      args: [JSON.stringify(meta), id],
    });
  }
}

async function readDeviceSettings() {
  const rows = await db().execute(
    "SELECT mqtt_host, mqtt_port, gpio, period_sec, bench FROM device_settings WHERE id = 'default'",
  );
  const row = rows.rows[0];
  if (!row) return { ...DEVICE_DEFAULTS };
  return {
    mqttHost: String(row.mqtt_host || DEVICE_DEFAULTS.mqttHost),
    mqttPort: Number(row.mqtt_port) || DEVICE_DEFAULTS.mqttPort,
    gpio: Number(row.gpio),
    periodSec: Number(row.period_sec) || DEVICE_DEFAULTS.periodSec,
    bench: Number(row.bench) !== 0,
  };
}

export async function deviceSettings() {
  await ensureTurso();
  return readDeviceSettings();
}

export function checkedMqttTarget(input) {
  return {
    mqttHost: normalizeMqttHost(input?.mqttHost),
    mqttPort: clampInt(input?.mqttPort, 1, 65535, DEVICE_DEFAULTS.mqttPort),
  };
}

export async function saveDeviceSettings(input) {
  await ensureTurso();
  const current = await readDeviceSettings();
  const mqttHost = hasField(input, "mqttHost") ? normalizeMqttHost(input.mqttHost) : current.mqttHost;
  const mqttPort = hasField(input, "mqttPort")
    ? clampInt(input.mqttPort, 1, 65535, current.mqttPort)
    : current.mqttPort;
  const gpio = hasField(input, "gpio") ? clampInt(input.gpio, 0, 39, current.gpio) : current.gpio;
  const periodSec = hasField(input, "periodSec")
    ? clampInt(input.periodSec, 5, 300, current.periodSec)
    : current.periodSec;
  const bench = hasField(input, "bench") ? (input.bench ? 1 : 0) : current.bench ? 1 : 0;
  await db().execute({
    sql: `INSERT INTO device_settings (id, mqtt_host, mqtt_port, gpio, period_sec, bench)
          VALUES ('default', ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            mqtt_host = excluded.mqtt_host,
            mqtt_port = excluded.mqtt_port,
            gpio = excluded.gpio,
            period_sec = excluded.period_sec,
            bench = excluded.bench`,
    args: [mqttHost, mqttPort, gpio, periodSec, bench],
  });
  await syncRemoteBroker().catch(() => undefined);
  return readDeviceSettings();
}

export async function homeAssistantSettings() {
  await ensureTurso();
  const rows = await db().execute("SELECT ha_url, ha_token FROM device_settings WHERE id = 'default'");
  const row = rows.rows[0] || {};
  return {
    url: String(row.ha_url || ""),
    token: String(row.ha_token || ""),
  };
}

export async function saveHomeAssistant(input) {
  await ensureTurso();
  const current = await homeAssistantSettings();
  const url = hasField(input, "url") ? clip(input.url, 200) : current.url;
  const token = hasField(input, "token") ? clip(input.token, 200) : current.token;
  await db().execute({
    sql: `UPDATE device_settings SET ha_url = ?, ha_token = ? WHERE id = 'default'`,
    args: [url, token],
  });
  return homeAssistantSettings();
}

export async function probeHomeAssistant(options = {}) {
  const settings = await homeAssistantSettings();
  const url = (options.url != null ? String(options.url) : settings.url).trim().replace(/\/$/, "");
  const token = options.token != null ? String(options.token) : settings.token;
  if (!url || !token) {
    return { configured: false, ok: false, state: "missing", url, version: "", location: "", message: "URL ou jeton manquant." };
  }
  try {
    const response = await fetch(`${url}/api/`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(options.timeoutMs || 4000),
    });
    if (!response.ok) {
      return { configured: true, ok: false, state: "down", url, version: "", location: "", message: `HTTP ${response.status}` };
    }
    const body = await response.json().catch(() => ({}));
    return {
      configured: true,
      ok: true,
      state: "up",
      url,
      version: String(body.version || ""),
      location: String(body.location_name || body.location || ""),
      message: "Home Assistant répond.",
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      state: "unreachable",
      url,
      version: "",
      location: "",
      message: err instanceof Error ? err.message : "Injoignable.",
    };
  }
}

export async function listDevices(projectId) {
  await ensureTurso();
  const rows = projectId
    ? await db().execute({
        sql: "SELECT * FROM devices WHERE project_id = ? ORDER BY name",
        args: [projectId],
      })
    : await db().execute("SELECT * FROM devices ORDER BY name");
  return rows.rows.map(deviceJson);
}

const normDeviceName = (n) => String(n || "").trim().replace(/\s+/g, " ").toLowerCase();

/** Nom d'appareil unique (insensible à la casse) : refuse un doublon de nom. */
export async function assertDeviceNameFree(name, selfId = null) {
  const rows = await db().execute("SELECT id, name FROM devices");
  const wanted = normDeviceName(name);
  if (rows.rows.some((r) => String(r.id) !== String(selfId || "") && normDeviceName(r.name) === wanted))
    throw fail(409, `Le nom « ${String(name).trim()} » est déjà utilisé par un autre appareil.`);
}

export async function addDevice(input) {
  await ensureTurso();
  const name = clip(input?.name, 80);
  if (!name) throw fail(400, "Nom d'appareil requis.");
  await assertDeviceNameFree(name);
  const profile = clip(input?.profile, 32) || "generic";
  const chip = clip(input?.chip, 16) || "";
  // Sans projet explicite : celui du stage demandé (tuile « + » de /prod ou /lab), sinon le Lab.
  const projectId = clip(input?.projectId, 40) || (await projectIdForStage(input?.stage));
  const id = randomUUID();
  const deviceKey = deviceKeyOf(input?.deviceKey || name);
  const keyTaken = await db().execute({ sql: "SELECT id FROM devices WHERE device_key = ?", args: [deviceKey] });
  if (keyTaken.rows.length) throw fail(409, `L'identifiant « ${deviceKey} » est déjà utilisé : choisissez un autre nom.`);
  const now = new Date().toISOString();
  const meta = JSON.stringify({ ...sanitizeSetupMeta(input?.meta), deviceToken: randomBytes(16).toString("hex") });
  await db().execute({
    sql: `INSERT INTO devices (id, device_key, name, project_id, chip, profile, meta, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [id, deviceKey, name, projectId, chip, profile, meta, now],
  });
  return deviceJson((await findDeviceRow(id)) || { id, device_key: deviceKey, name, project_id: projectId, chip, profile, created_at: now });
}

export async function ensureDeviceToken(row) {
  const meta = parseJson(row.meta, {});
  if (typeof meta.deviceToken === "string" && meta.deviceToken.length >= 16) return meta.deviceToken;
  meta.deviceToken = randomBytes(16).toString("hex");
  await db().execute({
    sql: "UPDATE devices SET meta = ? WHERE id = ?",
    args: [JSON.stringify(meta), row.id],
  });
  row.meta = JSON.stringify(meta);
  return meta.deviceToken;
}

export async function updateDevice(deviceRef, patch) {
  await ensureTurso();
  const row = await findDeviceRow(deviceRef);
  if (!row) throw fail(404, "Appareil inconnu.");
  const name = hasField(patch, "name") ? clip(patch.name, 80) || String(row.name) : String(row.name);
  if (normDeviceName(name) !== normDeviceName(row.name)) await assertDeviceNameFree(name, row.id);
  const profile = hasField(patch, "profile") ? clip(patch.profile, 32) || String(row.profile) : String(row.profile);
  const chip = hasField(patch, "chip") ? clip(patch.chip, 16) : String(row.chip || "");
  const projectId = hasField(patch, "projectId") ? clip(patch.projectId, 40) || null : row.project_id ? String(row.project_id) : null;
  const mqttHost = hasField(patch, "mqttHost") ? normalizeMqttHost(patch.mqttHost) : row.mqtt_host ? String(row.mqtt_host) : null;
  const meta = parseJson(row.meta, {});
  if (patch?.rotateToken) meta.deviceToken = randomBytes(16).toString("hex");
  if (hasField(patch, "localUrl")) {
    meta.localUrl = clip(patch.localUrl, 200);
    // Saisie manuelle : on ne l'écrase plus ; champ vidé : l'IP remontée reprend la main.
    meta.localUrlAuto = !meta.localUrl;
  }
  if (hasField(patch, "meta") && patch.meta && typeof patch.meta === "object") {
    const incoming = { ...patch.meta };
    delete incoming.deviceToken;
    delete incoming.heartbeatAt;
    delete incoming.ipSeenAt;
    Object.assign(meta, incoming, sanitizeSetupMeta(incoming));
  }
  if (typeof meta.deviceToken !== "string" || meta.deviceToken.length < 16) {
    meta.deviceToken = randomBytes(16).toString("hex");
  }
  await db().execute({
    sql: `UPDATE devices SET name = ?, profile = ?, chip = ?, project_id = ?, mqtt_host = ?, meta = ? WHERE id = ?`,
    args: [name, profile, chip, projectId, mqttHost, JSON.stringify(meta), row.id],
  });
  return deviceJson((await findDeviceRow(row.id)) || row);
}

export async function removeDevice(deviceRef) {
  await ensureTurso();
  const row = await findDeviceRow(deviceRef);
  if (!row) throw fail(404, "Appareil inconnu.");
  await db().execute({ sql: "DELETE FROM devices WHERE id = ?", args: [row.id] });
  await db().execute({ sql: "DELETE FROM device_telemetry WHERE device_id = ?", args: [row.id] });
  await db().execute({ sql: "DELETE FROM device_bus_nodes WHERE device_id = ?", args: [row.id] });
  return { ok: true };
}

export async function listProjects(stage) {
  await ensureTurso();
  const rows = stage
    ? await db().execute({
        sql: "SELECT * FROM projects WHERE stage = ? ORDER BY name",
        args: [stage],
      })
    : await db().execute("SELECT * FROM projects ORDER BY name");
  const projects = [];
  for (const row of rows.rows) {
    const counts = await db().execute({
      sql: "SELECT COUNT(*) AS total, SUM(CASE WHEN online = 1 THEN 1 ELSE 0 END) AS online FROM devices WHERE project_id = ?",
      args: [row.id],
    });
    const total = Number(counts.rows[0]?.total) || 0;
    const online = Number(counts.rows[0]?.online) || 0;
    projects.push({
      id: String(row.id),
      name: String(row.name),
      description: String(row.description || ""),
      stage: String(row.stage || "production"),
      createdAt: String(row.created_at),
      deviceCount: total,
      onlineCount: online,
    });
  }
  return projects;
}

/** Projet par défaut d'un stage : « prj-lab » pour le Lab, le premier projet de production (créé au besoin). */
export async function projectIdForStage(stage) {
  if (stage !== "production") return "prj-lab";
  const rows = await db().execute("SELECT id FROM projects WHERE stage = 'production' ORDER BY created_at, name LIMIT 1");
  if (rows.rows[0]?.id) return String(rows.rows[0].id);
  return (await addProject({ name: "Production", description: "Installations en service." })).id;
}

export async function addProject(input) {
  await ensureTurso();
  const name = clip(input?.name, 80) || "Projet";
  const description = clip(input?.description, 400) || "";
  const id = `prj-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  await db().execute({
    sql: "INSERT INTO projects (id, name, description, created_at) VALUES (?, ?, ?, ?)",
    args: [id, name, description, now],
  });
  return { id, name, description, stage: "production", createdAt: now, deviceCount: 0, onlineCount: 0 };
}

export async function updateProject(id, patch) {
  await ensureTurso();
  const rows = await db().execute({ sql: "SELECT * FROM projects WHERE id = ?", args: [id] });
  const row = rows.rows[0];
  if (!row) throw fail(404, "Projet inconnu.");
  const name = hasField(patch, "name") ? clip(patch.name, 80) || String(row.name) : String(row.name);
  const description = hasField(patch, "description") ? clip(patch.description, 400) : String(row.description || "");
  const stage = hasField(patch, "stage") ? (String(patch.stage) === "lab" ? "lab" : "production") : String(row.stage || "production");
  await db().execute({
    sql: "UPDATE projects SET name = ?, description = ?, stage = ? WHERE id = ?",
    args: [name, description, stage, id],
  });
  return { id, name, description, stage, createdAt: String(row.created_at) };
}

export async function removeProject(id) {
  await ensureTurso();
  await db().execute({ sql: "UPDATE devices SET project_id = 'prj-lab' WHERE project_id = ?", args: [id] });
  await db().execute({ sql: "DELETE FROM projects WHERE id = ?", args: [id] });
  return { ok: true };
}

export async function listTelemetry(deviceRef, options = {}) {
  await ensureTurso();
  const row = await findDeviceRow(deviceRef);
  if (!row) throw fail(404, "Appareil inconnu.");
  const limit = Math.min(500, Math.max(1, Number(options.limit) || 40));
  const kind = options.kind ? String(options.kind) : "";
  const rows = kind
    ? await db().execute({
        sql: "SELECT * FROM device_telemetry WHERE device_id = ? AND kind = ? ORDER BY at DESC LIMIT ?",
        args: [row.id, kind, limit],
      })
    : await db().execute({
        sql: "SELECT * FROM device_telemetry WHERE device_id = ? ORDER BY at DESC LIMIT ?",
        args: [row.id, limit],
      });
  return rows.rows.map((item) => ({
    id: Number(item.id),
    at: String(item.at),
    kind: String(item.kind),
    key: String(item.key),
    value: item.value,
    unit: item.unit,
    tags: parseJson(item.tags, null),
  }));
}

export async function deviceJournal(deviceRef) {
  return listTelemetry(deviceRef, { limit: 200 });
}

export async function listBusNodes(deviceRef) {
  await ensureTurso();
  const row = await findDeviceRow(deviceRef);
  if (!row) throw fail(404, "Appareil inconnu.");
  const rows = await db().execute({
    sql: "SELECT * FROM device_bus_nodes WHERE device_id = ? ORDER BY bus, address",
    args: [row.id],
  });
  return rows.rows.map((node) => ({
    bus: String(node.bus),
    address: String(node.address),
    label: String(node.label || ""),
  }));
}

export async function saveBusNodes(deviceRef, nodes) {
  await ensureTurso();
  const row = await findDeviceRow(deviceRef);
  if (!row) throw fail(404, "Appareil inconnu.");
  const connection = db();
  await connection.execute({ sql: "DELETE FROM device_bus_nodes WHERE device_id = ?", args: [row.id] });
  for (const node of Array.isArray(nodes) ? nodes : []) {
    await upsertBusNode(connection, row.id, node.bus, node.address, node.label);
  }
  return listBusNodes(deviceRef);
}

export async function sendDeviceCmd(deviceRef, command, extra = {}) {
  await ensureTurso();
  const row = await findDeviceRow(deviceRef);
  if (!row) throw fail(404, "Appareil inconnu.");
  const cmd = clip(typeof command === "string" ? command : command?.cmd, 80);
  if (!cmd) throw fail(400, "Commande vide.");
  const token = await ensureDeviceToken(row);
  const topic = deviceTopic(String(row.device_key), "cmd");
  const payload = { cmd, token, at: new Date().toISOString() };
  if (extra && typeof extra === "object") Object.assign(payload, extra);
  const ok = mqttPublish(topic, payload);
  return { ok, topic, secured: true };
}

export async function requestDeviceOta(deviceRef, options = {}) {
  await ensureTurso();
  const row = await findDeviceRow(deviceRef);
  if (!row) throw fail(404, "Appareil inconnu.");
  const chip = clip(options.chip || row.chip, 16) || "esp32";
  const given = clip(options.origin, 200).replace(/\/+$/, "");
  const origin = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(given) ? given : publicApiBase();
  // Le firmware exige « url » (et le jeton s'il en a un) : sans eux l'ordre OTA était ignoré.
  const url = `${origin}/firmware/${chip.includes("8266") ? "esp8266/" : ""}dfesp.bin?v=${Date.now().toString(36)}`;
  const token = await ensureDeviceToken(row);
  const topic = deviceTopic(String(row.device_key), "cmd");
  const payload = { cmd: "ota", chip, origin, url, token, at: new Date().toISOString() };
  const ok = mqttPublish(topic, payload);
  return { ok, topic, url };
}

export async function listFirmwares() {
  await ensureTurso();
  const rows = await db().execute("SELECT * FROM firmware_artifacts ORDER BY created_at DESC");
  return rows.rows.map((row) => ({
    id: String(row.id),
    chip: String(row.chip),
    version: String(row.version),
    path: String(row.path),
    stable: Number(row.stable) !== 0,
    createdAt: String(row.created_at),
  }));
}

export async function setFirmwareStable(id) {
  await ensureTurso();
  const rows = await db().execute({ sql: "SELECT chip FROM firmware_artifacts WHERE id = ?", args: [id] });
  const row = rows.rows[0];
  if (!row) throw fail(404, "Firmware inconnu.");
  await db().execute({ sql: "UPDATE firmware_artifacts SET stable = 0 WHERE chip = ?", args: [row.chip] });
  await db().execute({ sql: "UPDATE firmware_artifacts SET stable = 1 WHERE id = ?", args: [id] });
  return listFirmwares();
}

export async function fleetStats() {
  await ensureTurso();
  const devices = await listDevices();
  const online = devices.filter((device) => device.online).length;
  return {
    total: devices.length,
    online,
    offline: devices.length - online,
    alerting: devices.filter((device) => device.alerting).length,
  };
}

function hourBuckets(hours) {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  const buckets = [];
  for (let i = hours - 1; i >= 0; i--) {
    const at = new Date(now.getTime() - i * 3600_000).toISOString().slice(0, 13);
    buckets.push({ at, production: 0, lab: 0 });
  }
  return buckets;
}

export async function dashboardSnapshot() {
  await ensureTurso();
  const devices = await listDevices();
  const projects = await listProjects();
  // Même règle que les pages /prod et /lab (web/lib/stages.ts) : compteur et listes concordent.
  const stageOf = new Map(projects.map((project) => [project.id, stageOfProject(project)]));
  function pack(stage) {
    const list = devicesInStage(devices, projects, stage);
    return {
      ...stageSummary(devices, projects, stage),
      devices: list.slice(0, 6).map((device) => ({
        id: device.id,
        name: device.name,
        online: device.online,
        alerting: device.alerting,
        lastSeenAt: device.lastSeenAt,
        chip: device.chip,
      })),
    };
  }
  const since = new Date(Date.now() - 12 * 3_600_000).toISOString();
  const rows = await db().execute({
    sql: `SELECT t.at AS at, d.project_id AS project_id
          FROM device_telemetry t
          JOIN devices d ON d.id = t.device_id
          WHERE t.at >= ?
          ORDER BY t.at`,
    args: [since],
  });
  const series = hourBuckets(12);
  const index = new Map(series.map((bucket, i) => [bucket.at, i]));
  for (const row of rows.rows) {
    const slot = index.get(String(row.at || "").slice(0, 13));
    if (slot == null) continue;
    const stage = stageOf.get(row.project_id ? String(row.project_id) : "") || "lab";
    if (stage === "lab") series[slot].lab += 1;
    else series[slot].production += 1;
  }
  let mqtt = { mqtt: false, state: "unknown", host: "", port: 0, transport: "" };
  try {
    const status = await mqttStatus({ timeoutMs: 1800 });
    const settings = await readDeviceSettings();
    mqtt = {
      mqtt: Boolean(status.mqtt),
      state: status.state || "unknown",
      host: settings.mqttHost,
      port: settings.mqttPort,
      transport: status.transport || "",
    };
  } catch {
    mqtt = { mqtt: false, state: "unreachable", host: "", port: 0, transport: "" };
  }
  let homeAssistant = { configured: false, ok: false, state: "missing", url: "", version: "", location: "", message: "" };
  try {
    homeAssistant = await probeHomeAssistant();
  } catch (err) {
    homeAssistant = {
      configured: false,
      ok: false,
      state: "down",
      url: "",
      version: "",
      location: "",
      message: err instanceof Error ? err.message : "Lecture impossible.",
    };
  }
  return { production: pack("production"), lab: pack("lab"), series, mqtt, homeAssistant };
}

export async function mqttStatus(options = {}) {
  await ensureTurso();
  const settings = options.mqttHost != null ? options : await readDeviceSettings();
  const target = checkedMqttTarget(settings);
  return probeMqttStatus(target.mqttHost, target.mqttPort, {
    fresh: Boolean(options.fresh),
    timeoutMs: options.timeoutMs,
  });
}

export async function listWifiSecrets() {
  await ensureTurso();
  const rows = await db().execute("SELECT id, ssid, priority FROM wifi_secrets ORDER BY priority DESC");
  return rows.rows.map(row => ({
    id: String(row.id || ""),
    ssid: String(row.ssid || ""),
    priority: Number(row.priority || 0),
    passwordMasked: "••••••••",
  }));
}

export async function getWifiSecret(id) {
  await ensureTurso();
  const row = await db().execute({
    sql: "SELECT id, ssid, password_encrypted, priority FROM wifi_secrets WHERE id = ?",
    args: [id],
  });
  if (row.rows.length === 0) return null;
  const data = row.rows[0];
  return {
    id: String(data.id || ""),
    ssid: String(data.ssid || ""),
    password: decrypt(String(data.password_encrypted || "")),
    priority: Number(data.priority || 0),
  };
}

/** Réseaux enregistrés, sans mot de passe (affichage dans le wizard). */
export async function listWifiNetworks() {
  await ensureTurso();
  const rows = await db().execute("SELECT id, ssid, priority FROM wifi_secrets ORDER BY priority DESC, ssid ASC");
  return rows.rows.map((row) => ({
    id: String(row.id || ""),
    ssid: String(row.ssid || ""),
    priority: Number(row.priority || 0),
  }));
}

/**
 * Usage serveur interne uniquement (provisionnement d'un appareil, secrets.yaml ESPHome).
 * Ne jamais renvoyer ce résultat en masse dans une route HTTP.
 */
export async function getAllWifiSecretsDecrypted() {
  await ensureTurso();
  const rows = await db().execute("SELECT id, ssid, password_encrypted, priority FROM wifi_secrets ORDER BY priority DESC");
  return rows.rows.map(row => ({
    id: String(row.id || ""),
    ssid: String(row.ssid || ""),
    password: decrypt(String(row.password_encrypted || "")),
    priority: Number(row.priority || 0),
  }));
}

export async function saveWifiSecret(data) {
  await ensureTurso();
  const id = data.id || crypto.randomUUID();
  const ssid = String(data.ssid || "").trim().slice(0, 64);
  if (!ssid) throw new Error("SSID requis");
  
  const currentRow = await db().execute({
    sql: "SELECT password_encrypted FROM wifi_secrets WHERE id = ?",
    args: [id],
  });
  
  let passwordEncrypted;
  if (data.password && data.password !== "UNCHANGED") {
    passwordEncrypted = encrypt(String(data.password).slice(0, 64));
  } else if (currentRow.rows.length > 0) {
    passwordEncrypted = String(currentRow.rows[0].password_encrypted || "");
  } else {
    throw new Error("Mot de passe requis pour nouveau réseau");
  }
  
  const priority = Number(data.priority ?? 0);
  const now = Math.floor(Date.now() / 1000);
  
  await db().execute({
    sql: `INSERT INTO wifi_secrets (id, ssid, password_encrypted, priority, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            ssid = excluded.ssid,
            password_encrypted = excluded.password_encrypted,
            priority = excluded.priority,
            updated_at = excluded.updated_at`,
    args: [id, ssid, passwordEncrypted, priority, now, now],
  });
  
  return { id, ssid, priority };
}

export async function deleteWifiSecret(id) {
  await ensureTurso();
  await db().execute({
    sql: "DELETE FROM wifi_secrets WHERE id = ?",
    args: [id],
  });
  return { ok: true };
}

// ===== CATALOGUE ESPHOME =====

export async function listEsphomeDevices(filters = {}) {
  await ensureTurso();
  let sql = "SELECT * FROM esphome_devices WHERE 1=1";
  const args = [];
  
  if (filters.brand) {
    sql += " AND brand = ?";
    args.push(filters.brand);
  }
  if (filters.chip) {
    sql += " AND chip = ?";
    args.push(filters.chip);
  }
  if (filters.type) {
    sql += " AND device_type = ?";
    args.push(filters.type);
  }
  if (filters.search) {
    sql += " AND (name LIKE ? OR brand LIKE ? OR description LIKE ?)";
    const pattern = `%${filters.search}%`;
    args.push(pattern, pattern, pattern);
  }
  
  sql += " ORDER BY brand, name LIMIT ?";
  args.push(filters.limit || 100);
  
  const result = await db().execute({ sql, args });
  return result.rows.map(row => ({
    id: String(row.id || ""),
    slug: String(row.slug || ""),
    name: String(row.name || ""),
    brand: String(row.brand || ""),
    device_type: String(row.device_type || "other"),
    chip: String(row.chip || "esp32"),
    image_url: row.image_url ? String(row.image_url) : null,
    source_url: row.source_url ? String(row.source_url) : null,
    description: row.description ? String(row.description) : "",
    license: String(row.license || "GPL-3.0"),
  }));
}

export async function getEsphomeDevice(slug) {
  await ensureTurso();
  const result = await db().execute({
    sql: "SELECT * FROM esphome_devices WHERE slug = ?",
    args: [slug],
  });
  
  if (result.rows.length === 0) return null;
  
  const row = result.rows[0];
  const device = {
    id: String(row.id || ""),
    slug: String(row.slug || ""),
    name: String(row.name || ""),
    brand: String(row.brand || ""),
    device_type: String(row.device_type || "other"),
    chip: String(row.chip || "esp32"),
    image_url: row.image_url ? String(row.image_url) : null,
    yaml_content: row.yaml_content ? String(row.yaml_content) : null,
    source_url: row.source_url ? String(row.source_url) : null,
    description: row.description ? String(row.description) : "",
    license: String(row.license || "GPL-3.0"),
  };
  
  // Récupérer les composants associés
  const componentsResult = await db().execute({
    sql: `
      SELECT c.* FROM esphome_components c
      JOIN esphome_device_components dc ON dc.component_id = c.id
      WHERE dc.device_id = ?
    `,
    args: [device.id],
  });
  
  device.components = componentsResult.rows.map(c => ({
    id: String(c.id || ""),
    slug: String(c.slug || ""),
    name: String(c.name || ""),
    category: String(c.category || ""),
    bus: c.bus ? String(c.bus) : null,
    icon: c.icon ? String(c.icon) : "🔧",
  }));
  
  return device;
}

export async function listEsphomeComponents(filters = {}) {
  await ensureTurso();
  let sql = "SELECT * FROM esphome_components WHERE 1=1";
  const args = [];
  
  if (filters.category) {
    sql += " AND category = ?";
    args.push(filters.category);
  }
  if (filters.bus) {
    sql += " AND bus = ?";
    args.push(filters.bus);
  }
  
  sql += " ORDER BY category, name LIMIT ?";
  args.push(filters.limit || 100);
  
  const result = await db().execute({ sql, args });
  return result.rows.map(row => ({
    id: String(row.id || ""),
    slug: String(row.slug || ""),
    name: String(row.name || ""),
    category: String(row.category || ""),
    platform: row.platform ? String(row.platform) : null,
    bus: row.bus ? String(row.bus) : null,
    description: row.description ? String(row.description) : "",
    yaml_example: row.yaml_example ? String(row.yaml_example) : null,
    doc_url: row.doc_url ? String(row.doc_url) : null,
    icon: row.icon ? String(row.icon) : "🔧",
  }));
}

export async function getEsphomeComponent(slug) {
  await ensureTurso();
  const result = await db().execute({
    sql: "SELECT * FROM esphome_components WHERE slug = ?",
    args: [slug],
  });
  
  if (result.rows.length === 0) return null;
  
  const row = result.rows[0];
  return {
    id: String(row.id || ""),
    slug: String(row.slug || ""),
    name: String(row.name || ""),
    category: String(row.category || ""),
    platform: row.platform ? String(row.platform) : null,
    bus: row.bus ? String(row.bus) : null,
    description: row.description ? String(row.description) : "",
    yaml_example: row.yaml_example ? String(row.yaml_example) : null,
    doc_url: row.doc_url ? String(row.doc_url) : null,
    icon: row.icon ? String(row.icon) : "🔧",
  };
}

export async function getCatalogStats() {
  await ensureTurso();
  
  try {
    const devicesCount = await db().execute("SELECT COUNT(*) as count FROM esphome_devices");
    const componentsCount = await db().execute("SELECT COUNT(*) as count FROM esphome_components");
    const brandsCount = await db().execute("SELECT COUNT(DISTINCT brand) as count FROM esphome_devices");
    
    return {
      devices: Number(devicesCount.rows[0]?.count || 0),
      components: Number(componentsCount.rows[0]?.count || 0),
      brands: Number(brandsCount.rows[0]?.count || 0),
    };
  } catch (error) {
    console.error("[getCatalogStats] Erreur SQL:", error.message);
    // Si les tables n'existent pas encore, retourner 0
    return {
      devices: 0,
      components: 0,
      brands: 0,
    };
  }
}

// Compatibilité : /api/esphome/catalog (îlots EsphomeCatalog / EsphomeDeviceDetail / CataloguePage)
// attend { devices } avec `manufacturer`, sur la table esphome_devices.
export async function listEsphomeCatalog(options = {}) {
  const devices = await listEsphomeDevices({ search: options.search || undefined, chip: options.chip || undefined, type: options.type || undefined, limit: 500 });
  return { devices: devices.map((d) => ({ ...d, manufacturer: d.brand, image_url: d.image_url || "", source_url: d.source_url || "" })) };
}

export async function getEsphomeJob(jobId) {
  const connection = db();
  const result = await connection.execute({
    sql: "SELECT * FROM esphome_compile_jobs WHERE id = ?",
    args: [jobId],
  });
  return result.rows[0] || null;
}
