import { randomUUID } from "node:crypto";
import { createClient } from "@libsql/client";
import mqtt from "mqtt";
import { loadDotEnv } from "./load-dotenv.mjs";
import { brokerConnectOptions, brokerUrl } from "./mqtt-url.mjs";
import { mqttStatus as probeMqttStatus } from "./mqtt-probe.mjs";
import { ensureIdentity } from "./turso-identity.mjs";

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
  ready ??= migrate();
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
  const host = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^mqtt:\/\//, "")
    .split("/")[0]
    .split(":")[0];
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
    .slice(0, 32)
    .replace(/[^a-z0-9._-]/g, "");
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
  `);
  await connection.execute({
    sql: "INSERT OR IGNORE INTO device_settings (id, mqtt_host, mqtt_port, gpio, period_sec, bench) VALUES ('default', ?, ?, ?, ?, 0)",
    args: [DEVICE_DEFAULTS.mqttHost, DEVICE_DEFAULTS.mqttPort, DEVICE_DEFAULTS.gpio, DEVICE_DEFAULTS.periodSec],
  });
  await ensureIdentity(connection);
  await migrateLegacyKeys(connection);
  await seedFirmwares(connection);
  await seedSpaces(connection);
  await ensureIntegrations(connection);
  startLive();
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

async function findDeviceRow(deviceRef) {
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
  };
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

/**
 * Ingest générique : ne refuse jamais faute d'adresse Dallas.
 * Accepte metrics[] / events[] ou clés top-level (temp_c, key/value).
 */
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
      const label = clip(body.name || body.label || "", 40);
      const cleanLabel = !label || label.toLowerCase() === "dallas" ? "" : label;
      await upsertBusNode(connection, id, "dallas", address, cleanLabel);
    }
  } else if (!wrote && (body.key != null || body.value != null)) {
    const key = clip(body.key || "value", 64) || "value";
    const kind = body.kind === "event" || body.kind === "log" ? body.kind : "metric";
    const tags = body.tags && typeof body.tags === "object" ? body.tags : {};
    await insertTelemetry(connection, id, at, kind, key, body.value, clip(body.unit || "", 24), tags, body);
    wrote = true;
  }

  if (!wrote) {
    await insertTelemetry(connection, id, at, "log", "heartbeat", "1", null, { rssi: meta.rssi }, body);
  }

  if (meta.alerting) {
    await connection.execute({
      sql: "UPDATE devices SET meta = ? WHERE id = ?",
      args: [JSON.stringify(meta), id],
    });
  }
}

async function requireDevice(id) {
  const row = await findDeviceRow(id);
  if (!row || !isDfespDeviceKey(row.device_key)) throw fail(404, "Appareil introuvable.");
  return row;
}

export async function listDevices(projectId) {
  await ensureTurso();
  const place = projectId ? String(projectId) : "";
  const rows = place
    ? await db().execute({
        sql: `SELECT id, device_key, name, project_id, chip, fw_version, profile, online, last_seen_at,
                     wifi, mqtt_host, gpio_map, meta, created_at
              FROM devices WHERE project_id = ? ORDER BY name`,
        args: [place],
      })
    : await db().execute(`
        SELECT id, device_key, name, project_id, chip, fw_version, profile, online, last_seen_at,
               wifi, mqtt_host, gpio_map, meta, created_at
        FROM devices ORDER BY name
      `);
  return rows.rows.map((row) => deviceJson(row));
}

export async function addDevice({ name, profile, chip, projectId } = {}) {
  await ensureTurso();
  let key = "";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    key = deviceKeyOf("");
    const taken = await db().execute({ sql: "SELECT id FROM devices WHERE device_key = ?", args: [key] });
    if (!taken.rows[0]) break;
    key = "";
  }
  if (!key) throw fail(500, "Identifiant impossible à générer.");

  const id = `dev-${randomUUID()}`;
  const label = clip(name, 80) || key;
  const kind = clip(profile || "generic", 40) || "generic";
  const board = clip(chip || "", 32);
  let project = projectId ? String(projectId) : "prj-lab";
  const known = await db().execute({ sql: "SELECT id FROM projects WHERE id = ?", args: [project] });
  if (!known.rows[0]) project = "prj-lab";
  const now = new Date().toISOString();
  await db().execute({
    sql: `INSERT INTO devices
            (id, device_key, name, project_id, chip, fw_version, profile, online, last_seen_at, wifi, mqtt_host, gpio_map, meta, created_at)
          VALUES (?, ?, ?, ?, ?, '', ?, 0, NULL, NULL, NULL, NULL, '{}', ?)`,
    args: [id, key, label, project, board, kind, now],
  });
  const row = await requireDevice(id);
  return deviceJson(row);
}

export async function updateDevice(id, patch = {}) {
  await ensureTurso();
  const row = await requireDevice(id);
  const name = hasField(patch, "name") ? clip(patch.name, 80) : String(row.name);
  if (hasField(patch, "name") && [...name].length < 2) throw fail(400, "Le nom est obligatoire.");
  const profile = hasField(patch, "profile") ? clip(patch.profile, 40) || "generic" : String(row.profile || "generic");
  const chip = hasField(patch, "chip") ? clip(patch.chip, 32) : String(row.chip || "");
  let projectId = row.project_id ? String(row.project_id) : null;
  if (hasField(patch, "projectId")) {
    projectId = patch.projectId ? String(patch.projectId) : null;
    if (projectId) {
      const known = await db().execute({ sql: "SELECT id FROM projects WHERE id = ?", args: [projectId] });
      if (!known.rows[0]) throw fail(400, "Projet inconnu.");
    }
  }
  const meta = parseJson(row.meta, {});
  if (hasField(patch, "alerting")) meta.alerting = Boolean(patch.alerting);
  if (hasField(patch, "meta") && patch.meta && typeof patch.meta === "object") Object.assign(meta, patch.meta);

  let wifi = row.wifi;
  if (hasField(patch, "wifi")) wifi = patch.wifi == null ? null : JSON.stringify(patch.wifi);
  let gpioMap = row.gpio_map;
  if (hasField(patch, "gpioMap")) gpioMap = patch.gpioMap == null ? null : JSON.stringify(patch.gpioMap);
  const mqttHost = hasField(patch, "mqttHost")
    ? patch.mqttHost
      ? normalizeMqttHost(patch.mqttHost)
      : null
    : row.mqtt_host
      ? String(row.mqtt_host)
      : null;

  await db().execute({
    sql: `UPDATE devices SET name = ?, profile = ?, chip = ?, project_id = ?, wifi = ?, mqtt_host = ?, gpio_map = ?, meta = ?
          WHERE id = ?`,
    args: [name, profile, chip, projectId, wifi, mqttHost, gpioMap, JSON.stringify(meta), String(row.id)],
  });
  return deviceJson(await requireDevice(String(row.id)));
}

export async function removeDevice(id) {
  await ensureTurso();
  const row = await requireDevice(id);
  const deviceId = String(row.id);
  await db().batch(
    [
      { sql: "DELETE FROM device_telemetry WHERE device_id = ?", args: [deviceId] },
      { sql: "DELETE FROM device_bus_nodes WHERE device_id = ?", args: [deviceId] },
      { sql: "DELETE FROM devices WHERE id = ?", args: [deviceId] },
    ],
    "write",
  );
  mqttSeen.delete(deviceId);
  return { ok: true };
}

export async function deviceJournal(id) {
  await ensureTurso();
  const row = await requireDevice(id);
  const deviceId = String(row.id);
  const telemetry = await db().execute({
    sql: `SELECT at, kind, key, value, unit, tags FROM device_telemetry
          WHERE device_id = ? ORDER BY id DESC LIMIT 40`,
    args: [deviceId],
  });
  const items = telemetry.rows.map((item) => ({
    at: String(item.at),
    kind: String(item.kind),
    key: String(item.key),
    value: item.value == null ? null : String(item.value),
    unit: item.unit ? String(item.unit) : null,
    tags: parseJson(item.tags, null),
  }));
  const bus = await listBusNodes(deviceId);
  const device = deviceJson(row);
  return {
    ...device,
    live: device.online,
    items,
    bus,
    dallas: bus.filter((node) => node.bus === "dallas"),
  };
}

export async function listTelemetry(id, { limit = 100, kind } = {}) {
  await ensureTurso();
  const row = await requireDevice(id);
  const cap = clampInt(limit, 1, 500, 100);
  const filterKind = kind ? String(kind) : "";
  const rows = filterKind
    ? await db().execute({
        sql: `SELECT id, at, kind, key, value, unit, tags, raw FROM device_telemetry
              WHERE device_id = ? AND kind = ? ORDER BY id DESC LIMIT ?`,
        args: [String(row.id), filterKind, cap],
      })
    : await db().execute({
        sql: `SELECT id, at, kind, key, value, unit, tags, raw FROM device_telemetry
              WHERE device_id = ? ORDER BY id DESC LIMIT ?`,
        args: [String(row.id), cap],
      });
  return rows.rows.map((item) => ({
    id: Number(item.id),
    at: String(item.at),
    kind: String(item.kind),
    key: String(item.key),
    value: item.value == null ? null : String(item.value),
    unit: item.unit ? String(item.unit) : null,
    tags: parseJson(item.tags, null),
    raw: parseJson(item.raw, null),
  }));
}

export async function listBusNodes(id) {
  await ensureTurso();
  const row = await requireDevice(id);
  const rows = await db().execute({
    sql: "SELECT bus, address, label FROM device_bus_nodes WHERE device_id = ? ORDER BY bus, address",
    args: [String(row.id)],
  });
  return rows.rows.map((item) => ({
    bus: String(item.bus),
    address: String(item.address),
    label: String(item.label || ""),
  }));
}

export async function saveBusNodes(id, nodes) {
  await ensureTurso();
  const row = await requireDevice(id);
  const deviceId = String(row.id);
  const clean = [];
  const seen = new Set();
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const address = busAddressOf(node?.address);
    const bus = clip(node?.bus || "dallas", 32) || "dallas";
    const stamp = `${bus}:${address}`;
    if (!address || seen.has(stamp)) continue;
    seen.add(stamp);
    clean.push({ bus, address, label: clip(node?.label || "", 40) });
    if (clean.length >= 32) break;
  }
  const statements = [{ sql: "DELETE FROM device_bus_nodes WHERE device_id = ?", args: [deviceId] }];
  for (const node of clean) {
    statements.push({
      sql: "INSERT INTO device_bus_nodes (device_id, bus, address, label) VALUES (?, ?, ?, ?)",
      args: [deviceId, node.bus, node.address, node.label],
    });
  }
  await db().batch(statements, "write");
  return clean;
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

/** Statut MQTT via les réglages courants (ou cible fournie). */
export async function mqttStatus(options = {}) {
  await ensureTurso();
  const current = await readDeviceSettings();
  const host = options.mqttHost != null && String(options.mqttHost).trim() !== "" ? options.mqttHost : current.mqttHost;
  const port = options.mqttPort != null && options.mqttPort !== "" ? options.mqttPort : current.mqttPort;
  const target = checkedMqttTarget({ mqttHost: host, mqttPort: port });
  return probeMqttStatus(target.mqttHost, target.mqttPort, {
    fresh: Boolean(options.fresh),
    timeoutMs: Number(options.timeoutMs) || 2500,
  });
}

export async function requestDeviceOta(id, { origin, chip } = {}) {
  await ensureTurso();
  await syncRemoteBroker().catch(() => undefined);
  const row = await requireDevice(id);
  const key = String(row.device_key);
  const meta = parseJson(row.meta, {});
  let kind = String(chip || meta.chip || row.chip || "").toLowerCase();
  if (kind.includes("8266")) kind = "esp8266";
  else if (kind.includes("esp32")) kind = "esp32";
  else kind = "esp32";
  const base = String(origin || "")
    .trim()
    .replace(/\/$/, "");
  if (!/^https?:\/\//i.test(base)) throw fail(400, "URL du serveur DevForgeESP invalide.");
  const binPath = kind === "esp8266" ? "/firmware/esp8266/dfesp.bin" : "/firmware/dfesp.bin";
  const url = `${base}${binPath}`;
  const topic = deviceTopic(key, "cmd");
  const body = JSON.stringify({ cmd: "ota", url, version: FIRMWARE_VERSION, chip: kind });
  if (!mqttPublish(topic, body)) {
    throw fail(503, "Courtier MQTT indisponible. Vérifiez le broker dans les réglages.");
  }
  const warning = /localhost|127\.0\.0\.1/i.test(base)
    ? "localhost n’est pas joignable depuis l’ESP : utilisez l’IP LAN du PC ou un domaine public."
    : null;
  return { ok: true, topic, url, chip: kind, deviceKey: key, version: FIRMWARE_VERSION, warning };
}

export async function sendDeviceCmd(id, cmd) {
  await ensureTurso();
  await syncRemoteBroker().catch(() => undefined);
  const row = await requireDevice(id);
  const action = String(cmd || "").toLowerCase();
  if (action !== "ping" && action !== "reboot") throw fail(400, "Commande inconnue (ping ou reboot).");
  const topic = deviceTopic(String(row.device_key), "cmd");
  const body = JSON.stringify({ cmd: action });
  if (!mqttPublish(topic, body)) {
    throw fail(503, "Courtier MQTT indisponible. Vérifiez le broker dans les réglages.");
  }
  return { ok: true, topic, cmd: action, deviceKey: String(row.device_key) };
}

function projectJson(row) {
  const stage = String(row.stage || "production") === "lab" ? "lab" : "production";
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description || ""),
    stage,
    createdAt: String(row.created_at),
  };
}

export async function listProjects(stage = "") {
  await ensureTurso();
  const wanted = stage === "lab" || stage === "production" ? stage : "";
  const rows = wanted
    ? await db().execute({
        sql: "SELECT id, name, description, created_at, stage FROM projects WHERE stage = ? ORDER BY name",
        args: [wanted],
      })
    : await db().execute("SELECT id, name, description, created_at, stage FROM projects ORDER BY stage, name");
  const projects = [];
  for (const row of rows.rows) {
    const stats = await db().execute({
      sql: `SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN online = 1 THEN 1 ELSE 0 END) AS online
            FROM devices WHERE project_id = ?`,
      args: [row.id],
    });
    const total = Number(stats.rows[0]?.total || 0);
    const online = Number(stats.rows[0]?.online || 0);
    projects.push({ ...projectJson(row), deviceCount: total, onlineCount: online });
  }
  return projects;
}

export async function addProject({ name, description, stage } = {}) {
  await ensureTurso();
  const label = clip(name, 80);
  if ([...label].length < 2) throw fail(400, "Le nom est obligatoire.");
  const space = stage === "lab" ? "lab" : "production";
  const id = `prj-${randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  await db().execute({
    sql: "INSERT INTO projects (id, name, description, created_at, stage) VALUES (?, ?, ?, ?, ?)",
    args: [id, label, clip(description || "", 400), now, space],
  });
  return { id, name: label, description: clip(description || "", 400), stage: space, createdAt: now, deviceCount: 0, onlineCount: 0 };
}

export async function updateProject(id, patch = {}) {
  await ensureTurso();
  const projectId = String(id || "");
  const known = await db().execute({ sql: "SELECT id, name, description, created_at FROM projects WHERE id = ?", args: [projectId] });
  if (!known.rows[0]) throw fail(404, "Projet introuvable.");
  const name = hasField(patch, "name") ? clip(patch.name, 80) : String(known.rows[0].name);
  if ([...name].length < 2) throw fail(400, "Le nom est obligatoire.");
  const description = hasField(patch, "description")
    ? clip(patch.description || "", 400)
    : String(known.rows[0].description || "");
  await db().execute({
    sql: "UPDATE projects SET name = ?, description = ? WHERE id = ?",
    args: [name, description, projectId],
  });
  const row = await db().execute({
    sql: "SELECT id, name, description, created_at FROM projects WHERE id = ?",
    args: [projectId],
  });
  return projectJson(row.rows[0]);
}

export async function removeProject(id) {
  await ensureTurso();
  const projectId = String(id || "");
  const result = await db().execute({ sql: "DELETE FROM projects WHERE id = ?", args: [projectId] });
  if (Number(result.rowsAffected) === 0) throw fail(404, "Projet introuvable.");
  await db().execute({ sql: "UPDATE devices SET project_id = NULL WHERE project_id = ?", args: [projectId] });
  return { ok: true };
}

export async function listFirmwares() {
  await ensureTurso();
  const rows = await db().execute(
    "SELECT id, chip, version, path, stable, created_at FROM firmware_artifacts ORDER BY chip, created_at DESC",
  );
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
  const firmwareId = String(id || "");
  const found = await db().execute({
    sql: "SELECT id, chip FROM firmware_artifacts WHERE id = ?",
    args: [firmwareId],
  });
  if (!found.rows[0]) throw fail(404, "Firmware introuvable.");
  const chip = String(found.rows[0].chip);
  await db().batch(
    [
      { sql: "UPDATE firmware_artifacts SET stable = 0 WHERE chip = ?", args: [chip] },
      { sql: "UPDATE firmware_artifacts SET stable = 1 WHERE id = ?", args: [firmwareId] },
    ],
    "write",
  );
  return { ok: true, id: firmwareId, chip };
}

export async function fleetStats() {
  await ensureTurso();
  const devices = await listDevices();
  let online = 0;
  let offline = 0;
  let alerting = 0;
  for (const device of devices) {
    if (device.online) online += 1;
    else offline += 1;
    if (device.alerting) alerting += 1;
  }
  return { online, offline, alerting, total: devices.length };
}

function maskSecret(value) {
  const token = String(value || "");
  if (!token) return "";
  if (token.length <= 4) return "••••";
  return `••••${token.slice(-4)}`;
}

function normalizeHaUrl(value) {
  const raw = String(value || "").trim().replace(/\/+$/, "");
  if (!raw) return "";
  if (!/^https?:\/\//i.test(raw)) throw fail(400, "L’URL Home Assistant doit commencer par http:// ou https://.");
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw fail(400, "URL Home Assistant invalide.");
    return url.origin + (url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, ""));
  } catch (err) {
    if (err && err.status) throw err;
    throw fail(400, "URL Home Assistant invalide.");
  }
}

async function readHomeAssistant() {
  const rows = await db().execute("SELECT ha_url, ha_token FROM device_settings WHERE id = 'default'");
  const row = rows.rows[0] || {};
  return {
    url: row.ha_url ? String(row.ha_url) : "",
    token: row.ha_token ? String(row.ha_token) : "",
  };
}

export async function homeAssistantSettings() {
  await ensureTurso();
  const current = await readHomeAssistant();
  return {
    url: current.url,
    configured: Boolean(current.url && current.token),
    tokenHint: maskSecret(current.token),
  };
}

export async function saveHomeAssistant(input = {}) {
  await ensureTurso();
  const current = await readHomeAssistant();
  const url = hasField(input, "url") ? normalizeHaUrl(input.url) : current.url;
  let token = current.token;
  if (hasField(input, "token")) {
    const next = String(input.token || "").trim();
    if (next.length > 512) throw fail(400, "Jeton trop long.");
    token = next;
  }
  await db().execute({
    sql: "UPDATE device_settings SET ha_url = ?, ha_token = ? WHERE id = 'default'",
    args: [url, token],
  });
  haProbeCache = { at: 0, value: null };
  return homeAssistantSettings();
}

let haProbeCache = { at: 0, value: null };

export async function probeHomeAssistant({ url, token, fresh = false } = {}) {
  await ensureTurso();
  const stored = await readHomeAssistant();
  const target = url != null && String(url).trim() !== "" ? normalizeHaUrl(url) : stored.url;
  const secret = token != null && String(token).trim() !== "" ? String(token).trim() : stored.token;
  if (!target || !secret) {
    return { configured: false, ok: false, state: "missing", url: target, version: "", location: "", message: "URL ou jeton manquant." };
  }
  const cacheKey = `${target}|${secret.slice(-6)}`;
  if (!fresh && haProbeCache.value && haProbeCache.key === cacheKey && Date.now() - haProbeCache.at < 20_000) {
    return haProbeCache.value;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(`${target}/api/`, {
      headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const denied = {
        configured: true,
        ok: false,
        state: response.status === 401 || response.status === 403 ? "denied" : "down",
        url: target,
        version: "",
        location: "",
        message: typeof body.message === "string" ? body.message : `HTTP ${response.status}`,
      };
      haProbeCache = { at: Date.now(), key: cacheKey, value: denied };
      return denied;
    }
    let version = "";
    let location = "";
    try {
      const config = await fetch(`${target}/api/config`, {
        headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
        signal: controller.signal,
      });
      if (config.ok) {
        const info = await config.json();
        version = String(info.version || "");
        location = String(info.location_name || "");
      }
    } catch {
      /* la racine API suffit */
    }
    const ok = {
      configured: true,
      ok: true,
      state: "up",
      url: target,
      version,
      location,
      message: typeof body.message === "string" ? body.message : "Connecté",
    };
    haProbeCache = { at: Date.now(), key: cacheKey, value: ok };
    return ok;
  } catch {
    const down = {
      configured: true,
      ok: false,
      state: "unreachable",
      url: target,
      version: "",
      location: "",
      message: "Home Assistant injoignable.",
    };
    haProbeCache = { at: Date.now(), key: cacheKey, value: down };
    return down;
  } finally {
    clearTimeout(timer);
  }
}

function hourBuckets(count) {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  const buckets = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const at = new Date(now.getTime() - i * 3_600_000);
    const key = at.toISOString().slice(0, 13);
    buckets.push({
      at: key,
      label: `${at.getUTCHours().toString().padStart(2, "0")}h`,
      production: 0,
      lab: 0,
    });
  }
  return buckets;
}

export async function dashboardSnapshot() {
  await ensureTurso();
  const projects = await listProjects();
  const devices = await listDevices();
  const stageOf = new Map(projects.map((project) => [project.id, project.stage === "lab" ? "lab" : "production"]));
  function pack(stage) {
    const list = devices.filter((device) => (stageOf.get(device.projectId) || "production") === stage);
    return {
      online: list.filter((device) => device.online).length,
      offline: list.filter((device) => !device.online).length,
      alerting: list.filter((device) => device.alerting).length,
      total: list.length,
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
    const stage = stageOf.get(row.project_id ? String(row.project_id) : "") || "production";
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
