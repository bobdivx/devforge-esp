/**
 * YAML ESPHome par appareil : source unique de vérité, versionnée (historique simple).
 *
 * Table device_yaml_versions : une ligne par version (1, 2, 3…), la plus haute est la version courante.
 * meta.esphomeYaml reste un miroir de la version courante pour les écrans existants.
 */
import { db, ensureTurso, findDeviceRow, publicApiBase } from "./turso-store.mjs";
import { parseEsphomeYaml } from "./shared/esphome-model.mjs";
import { generateEsphomeYaml, neutralizeDevforgeComponents } from "./shared/esphome-yaml.mjs";
import { deviceWiring } from "./shared/device-wiring.mjs";
import { setFriendlyName } from "./shared/device-naming.mjs";

export const YAML_MAX_BYTES = 200_000;
export const YAML_KEEP_VERSIONS = 30;
const SOURCES = new Set(["migration", "wizard", "editor", "import", "api", "catalog", "update", "troubleshoot", "rename"]);

let tableReady = null;
let migrated = null;

function parseMeta(value) {
  try {
    const meta = JSON.parse(String(value || "{}"));
    return meta && typeof meta === "object" ? meta : {};
  } catch {
    return {};
  }
}

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export async function ensureYamlStore() {
  await ensureTurso();
  tableReady ??= db().executeMultiple(`
    CREATE TABLE IF NOT EXISTS device_yaml_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      yaml TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'api',
      note TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(device_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_device_yaml_device ON device_yaml_versions(device_id, version DESC);
  `);
  return tableReady;
}

function versionJson(row, withYaml = true) {
  if (!row) return null;
  const out = {
    version: Number(row.version),
    source: String(row.source || "api"),
    note: row.note ? String(row.note) : "",
    createdBy: row.created_by ? String(row.created_by) : null,
    createdAt: String(row.created_at),
    size: String(row.yaml || "").length,
  };
  if (withYaml) out.yaml = String(row.yaml || "");
  return out;
}

export async function currentDeviceYaml(deviceId) {
  await ensureYamlStore();
  const r = await db().execute({
    sql: `SELECT * FROM device_yaml_versions WHERE device_id = ? ORDER BY version DESC LIMIT 1`,
    args: [deviceId],
  });
  return versionJson(r.rows[0]);
}

export async function listDeviceYamlVersions(deviceId) {
  await ensureYamlStore();
  const r = await db().execute({
    sql: `SELECT device_id, version, source, note, created_by, created_at, length(yaml) AS size, '' AS yaml
          FROM device_yaml_versions WHERE device_id = ? ORDER BY version DESC`,
    args: [deviceId],
  });
  return r.rows.map((row) => ({ ...versionJson(row, false), size: Number(row.size) || 0 }));
}

export async function getDeviceYamlVersion(deviceId, version) {
  await ensureYamlStore();
  const r = await db().execute({
    sql: `SELECT * FROM device_yaml_versions WHERE device_id = ? AND version = ?`,
    args: [deviceId, Number(version)],
  });
  return versionJson(r.rows[0]);
}

/** Vérifie un YAML avant enregistrement (taille, syntaxe). Renvoie le modèle. */
export function checkYaml(yaml) {
  const text = String(yaml ?? "");
  if (!text.trim()) throw fail(400, "Le YAML est vide.");
  if (Buffer.byteLength(text, "utf8") > YAML_MAX_BYTES) throw fail(413, "YAML trop volumineux (200 Ko maximum).");
  const model = parseEsphomeYaml(text);
  if (model.errors.length) throw fail(400, `YAML invalide : ${model.errors[0]}`);
  return model;
}

/**
 * Enregistre une nouvelle version (sauf si identique à la courante).
 * @returns {{ version: number, created: boolean }}
 */
export async function saveDeviceYaml(deviceRef, yaml, { source = "api", note = "", userId = null, validate = true } = {}) {
  await ensureYamlStore();
  const row = await findDeviceRow(deviceRef);
  if (!row) throw fail(404, "Appareil inconnu.");
  const text = String(yaml ?? "").replace(/\r\n/g, "\n");
  if (validate) checkYaml(text);
  const current = await currentDeviceYaml(String(row.id));
  if (current && current.yaml === text) return { version: current.version, created: false };
  const version = (current?.version || 0) + 1;
  await db().execute({
    sql: `INSERT INTO device_yaml_versions (device_id, version, yaml, source, note, created_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [String(row.id), version, text, SOURCES.has(source) ? source : "api", String(note || "").slice(0, 200) || null, userId ? String(userId).slice(0, 80) : null, new Date().toISOString()],
  });
  // Historique simple : on garde les N dernières versions.
  await db().execute({
    sql: `DELETE FROM device_yaml_versions WHERE device_id = ? AND version <= ?`,
    args: [String(row.id), version - YAML_KEEP_VERSIONS],
  });
  // Miroir pour les écrans existants (fiche, assistant).
  const meta = parseMeta(row.meta);
  if (meta.esphomeYaml !== text) {
    meta.esphomeYaml = text;
    await db().execute({ sql: `UPDATE devices SET meta = ? WHERE id = ?`, args: [JSON.stringify(meta), String(row.id)] });
  }
  return { version, created: true };
}

/** YAML généré pour un appareil qui n'en a pas encore (métadonnées, firmware, profil). */
export function yamlForLegacyDevice(row, bus = []) {
  const meta = parseMeta(row.meta);
  if (typeof meta.esphomeYaml === "string" && meta.esphomeYaml.trim()) return { yaml: meta.esphomeYaml, from: "meta" };
  const wiring = deviceWiring({
    profile: String(row.profile || ""),
    fwVersion: String(row.fw_version || ""),
    componentIds: Array.isArray(meta.componentIds) ? meta.componentIds : null,
    pins: meta.pins && typeof meta.pins === "object" ? meta.pins : null,
    yaml: typeof meta.yaml === "string" ? meta.yaml : "",
    bus,
  });
  const chip = String(row.chip || meta.board || "").toLowerCase();
  const board = chip.includes("8266") ? "ESP8266" : "ESP32";
  const base = publicApiBase();
  let yaml = generateEsphomeYaml({
    name: String(row.name || row.device_key),
    deviceKey: String(row.device_key),
    board,
    componentIds: wiring.componentIds,
    pins: wiring.pins,
    heartbeat: base ? { url: `${base}/api/devices/${encodeURIComponent(String(row.id))}/heartbeat` } : null,
  });
  const origin = { meta: "métadonnées de l'appareil", firmware: `firmware ${row.fw_version}`, yaml: "fiche DevForge", profile: `profil ${row.profile}` }[wiring.source] || "réglages par défaut";
  yaml = `# Migration DevForge : YAML reconstitué depuis ${origin}. Vérifiez les broches avant de compiler.\n${
    wiring.componentIds.includes("hlk_ld2451")
      ? "# LD2451 : 115200 bauds (vérifié). Si le montage croise RX/TX, échangez rx_pin et tx_pin (le firmware maison testait les deux).\n"
      : ""
  }${yaml}`;
  return { yaml, from: wiring.source || "default" };
}

/** Garantit qu'un appareil a au moins une version (appareil créé par MQTT, admin…). */
export async function ensureDeviceYaml(row) {
  const current = await currentDeviceYaml(String(row.id));
  if (current) return current;
  const bus = await db().execute({ sql: `SELECT bus FROM device_bus_nodes WHERE device_id = ?`, args: [row.id] }).then((x) => x.rows.map((b) => ({ bus: String(b.bus) }))).catch(() => []);
  const { yaml, from } = yamlForLegacyDevice(row, bus);
  await saveDeviceYaml(String(row.id), yaml, { source: "migration", note: `Migration (${from})`, validate: false });
  return currentDeviceYaml(String(row.id));
}

/** Migration idempotente : chaque appareil reçoit une version 1 s'il n'en a aucune. */
export async function migrateDeviceYamls() {
  await ensureYamlStore();
  const r = await db().execute(`
    SELECT d.* FROM devices d
    WHERE NOT EXISTS (SELECT 1 FROM device_yaml_versions v WHERE v.device_id = d.id)
  `);
  let count = 0;
  for (const row of r.rows) {
    try {
      const bus = await db().execute({ sql: `SELECT bus FROM device_bus_nodes WHERE device_id = ?`, args: [row.id] }).then((x) => x.rows.map((b) => ({ bus: String(b.bus) }))).catch(() => []);
      const { yaml, from } = yamlForLegacyDevice(row, bus);
      await saveDeviceYaml(String(row.id), yaml, { source: "migration", note: `Migration (${from})`, validate: false });
      count++;
    } catch (err) {
      console.error(`[device-yaml] migration ${row.id} : ${err instanceof Error ? err.message : err}`);
    }
  }
  return count;
}

/** Une seule migration par processus (appelée paresseusement par les routes). */
/**
 * YAML stockés qui pointent encore vers le dépôt GitHub (privé) pour les composants maison :
 * nouvelle version avec la référence neutre devforge://components (traduite à la compilation).
 */
export async function migrateDevforgeSources() {
  await ensureYamlStore();
  const r = await db().execute(`
    SELECT v.device_id, v.yaml FROM device_yaml_versions v
    WHERE v.version = (SELECT MAX(version) FROM device_yaml_versions w WHERE w.device_id = v.device_id)
      AND v.yaml LIKE '%github://bobdivx/devforge-esp%'
  `);
  let count = 0;
  for (const row of r.rows) {
    const next = neutralizeDevforgeComponents(String(row.yaml));
    if (next === String(row.yaml)) continue;
    await saveDeviceYaml(String(row.device_id), next, { source: "migration", note: "Composants DevForge embarqués (sans GitHub)", validate: false });
    count++;
  }
  return count;
}

export function ensureYamlMigrated() {
  migrated ??= migrateDeviceYamls().then(async (n) => n + (await migrateDevforgeSources())).catch((err) => {
    migrated = null;
    throw err;
  });
  return migrated;
}

/** Résumé du modèle pour l'API (pas de config brute, pas de secrets). */
export function modelSummary(yaml) {
  const m = parseEsphomeYaml(yaml || "");
  return {
    platform: m.platform,
    variant: m.variant,
    board: m.board,
    name: m.name,
    buses: m.buses.map((b) => ({ kind: b.kind, id: b.id, pins: b.pins.map((p) => ({ key: p.key, gpio: p.gpio, raw: p.raw, inverted: p.inverted || false })), baud: b.baud ?? null })),
    components: m.components.map((c) => ({ domain: c.domain, platform: c.platform, id: c.id, name: c.name, bus: c.bus, parent: c.parent, pins: c.pins.map((p) => ({ key: p.key, gpio: p.gpio, raw: p.raw, inverted: p.inverted || false, expander: p.expander || null })) })),
    externalComponents: m.externalComponents,
    errors: m.errors,
  };
}

// ─── YAML de diagnostic (onglet Dépannage) : versionné à part, jamais dans l'historique normal ───

export const DIAG_KEEP_VERSIONS = 10;
let diagReady = null;

export async function ensureDiagnosticStore() {
  await ensureYamlStore();
  diagReady ??= db().executeMultiple(`
    CREATE TABLE IF NOT EXISTS device_diagnostic_yamls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      yaml TEXT NOT NULL,
      base_version INTEGER,
      note TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT,
      created_at TEXT NOT NULL,
      ended_at TEXT,
      UNIQUE(device_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_device_diag_device ON device_diagnostic_yamls(device_id, version DESC);
  `);
  return diagReady;
}

function diagJson(row, withYaml = true) {
  if (!row) return null;
  const out = {
    version: Number(row.version),
    baseVersion: row.base_version == null ? null : Number(row.base_version),
    note: row.note ? String(row.note) : "",
    active: Number(row.active) === 1,
    createdAt: String(row.created_at),
    endedAt: row.ended_at ? String(row.ended_at) : null,
  };
  if (withYaml) out.yaml = String(row.yaml || "");
  return out;
}

/** Mode diagnostic de l'appareil : version active (avec YAML) et dernières versions. */
export async function getDiagnostic(deviceId) {
  await ensureDiagnosticStore();
  const r = await db().execute({ sql: `SELECT * FROM device_diagnostic_yamls WHERE device_id = ? ORDER BY version DESC LIMIT ?`, args: [deviceId, DIAG_KEEP_VERSIONS] });
  const active = r.rows.find((row) => Number(row.active) === 1);
  return { active: diagJson(active), versions: r.rows.map((row) => diagJson(row, false)) };
}

/** Enregistre un YAML de diagnostic (devient le seul actif). */
export async function saveDiagnostic(deviceId, yaml, { baseVersion = null, note = "", userId = null } = {}) {
  await ensureDiagnosticStore();
  const text = String(yaml ?? "").replace(/\r\n/g, "\n");
  checkYaml(text);
  const last = await db().execute({ sql: `SELECT MAX(version) AS v FROM device_diagnostic_yamls WHERE device_id = ?`, args: [deviceId] });
  const version = (Number(last.rows[0]?.v) || 0) + 1;
  const now = new Date().toISOString();
  await db().execute({ sql: `UPDATE device_diagnostic_yamls SET active = 0, ended_at = COALESCE(ended_at, ?) WHERE device_id = ? AND active = 1`, args: [now, deviceId] });
  await db().execute({
    sql: `INSERT INTO device_diagnostic_yamls (device_id, version, yaml, base_version, note, active, created_by, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    args: [deviceId, version, text, baseVersion == null ? null : Number(baseVersion), String(note || "").slice(0, 200) || null, userId ? String(userId).slice(0, 80) : null, now],
  });
  await db().execute({ sql: `DELETE FROM device_diagnostic_yamls WHERE device_id = ? AND version <= ?`, args: [deviceId, version - DIAG_KEEP_VERSIONS] });
  return { version };
}

/** Fin du mode diagnostic (après retour au YAML normal). */
export async function endDiagnostic(deviceId) {
  await ensureDiagnosticStore();
  const r = await db().execute({ sql: `UPDATE device_diagnostic_yamls SET active = 0, ended_at = ? WHERE device_id = ? AND active = 1`, args: [new Date().toISOString(), deviceId] });
  return { ended: Number(r.rowsAffected || 0) > 0 };
}

/** GET / PUT / DELETE /api/devices/:id/diagnostic (accès déjà vérifié par l'appelant). */
export async function handleDiagnosticRoute(req, res, method, row, session, { readJson, json }) {
  const deviceId = String(row.id);
  if (method === "GET") {
    json(res, 200, await getDiagnostic(deviceId));
    return;
  }
  if (method === "PUT") {
    const body = await readJson(req);
    const saved = await saveDiagnostic(deviceId, body.yaml, { baseVersion: body.baseVersion ?? null, note: body.note, userId: session?.user?.id || null });
    json(res, 200, { ...saved, ...(await getDiagnostic(deviceId)) });
    return;
  }
  if (method === "DELETE") {
    json(res, 200, { ...(await endDiagnostic(deviceId)), ...(await getDiagnostic(deviceId)) });
    return;
  }
  json(res, 405, { error: "Méthode non autorisée." });
}

/** Renommage : friendly_name = nouveau nom (nouvelle version YAML). esphome.name reste stable (même adresse). */
export async function renameDeviceYaml(deviceId, name, { userId = null } = {}) {
  const current = await currentDeviceYaml(String(deviceId));
  if (!current?.yaml) return { changed: false };
  const next = setFriendlyName(current.yaml, String(name || ""));
  if (next === current.yaml) return { changed: false, version: current.version };
  const saved = await saveDeviceYaml(String(deviceId), next, { source: "rename", note: `Nom : ${String(name).slice(0, 80)}`, userId, validate: false });
  return { changed: saved.created, version: saved.version };
}
