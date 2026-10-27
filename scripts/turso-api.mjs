import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { handleLegacyRedirect } from "./legacy-redirects.mjs";
import { forgetMqttStatus } from "./mqtt-probe.mjs";
import { readDeviceDesk } from "./device-detail.mjs";
import {
  currentDeviceYaml,
  ensureDeviceYaml,
  ensureYamlMigrated,
  getDeviceYamlVersion,
  listDeviceYamlVersions,
  modelSummary,
  saveDeviceYaml,
  renameDeviceYaml,
  handleDiagnosticRoute,
  yamlForLegacyDevice,
} from "./device-yaml.mjs";
import { callDevice, detectCandidates, hostOf, isAllowedNativePath, privateIpv4, resolvePrivateHost } from "./device-native.mjs";
import { existingSession, nativeSession } from "./esphome-native.mjs";
import { handleDeviceHomeAssistantRoute } from "./device-home-assistant.mjs";
import { componentFiles, componentsUsedBy, includeFilesUsedBy, listIncludes, listLocalComponents, localComponentsDir } from "./esphome-local-components.mjs";
import { zipStore } from "./zip-store.mjs";
import {
  createFirstAdmin,
  createUser,
  isAdmin,
  isStaffPlus,
  listUsers,
  login,
  logout,
  requireAuth,
  requireSession,
  sessionCookie,
  sessionForCookie,
  setupNeeded,
  signup,
  updateUser,
} from "./turso-identity.mjs";
import {
  addDevice,
  publicApiBase,
  addProject,
  checkedMqttTarget,
  deviceJournal,
  deviceSettings,
  dashboardSnapshot,
  fleetStats,
  homeAssistantSettings,
  listBusNodes,
  listDevices,
  listFirmwares,
  listProjects,
  listTelemetry,
  mqttStatus,
  removeDevice,
  probeHomeAssistant,
  removeProject,
  requestDeviceOta,
  saveBusNodes,
  saveDeviceSettings,
  saveHomeAssistant,
  sendDeviceCmd,
  setFirmwareStable,
  updateDevice,
  updateProject,
  listWifiSecrets,
  listWifiNetworks,
  getWifiSecret,
  findDeviceRow,
  recordHeartbeat,
  sanitizeSetupMeta,
  setDeviceLocalAddress,
  db,
  saveWifiSecret,
  deleteWifiSecret,
  listEsphomeDevices,
  listEsphomeCatalog,
  getEsphomeDevice,
  listEsphomeComponents,
  getEsphomeComponent,
  getCatalogStats,
  isDbUnavailable,
  networkCause,
} from "./turso-store.mjs";

const DB_UNAVAILABLE = "Base indisponible : réessayez, ou contactez l’administrateur.";

function json(res, status, body, headers) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  if (headers) {
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  }
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Requête illisible.");
    error.status = 400;
    throw error;
  }
}

function text(value, label, max) {
  const clean = String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim()
    .slice(0, max);
  if (!clean) {
    const error = new Error(`${label} est obligatoire.`);
    error.status = 400;
    throw error;
  }
  return clean;
}

function cookieHeader(token) {
  return `dfesp_session=${token}`;
}

async function requireAdmin(req) {
  const session = await requireSession(req.headers.cookie);
  if (!isAdmin(session)) {
    const error = new Error("Réservé à l'administration.");
    error.status = 403;
    throw error;
  }
  return session;
}

async function requireAuthSession(req) {
  const session = await requireSession(req.headers.cookie);
  requireAuth(session);
  return session;
}

async function requireFleetSession(req) {
  const session = await requireSession(req.headers.cookie);
  if (!isStaffPlus(session)) {
    const error = new Error("Réservé aux membres de la flotte.");
    error.status = 403;
    throw error;
  }
  return session;
}

/**
 * Contrôle d'accès à un appareil. Le modèle actuel n'a pas de propriétaire par appareil :
 * la flotte est partagée entre admin, owner et staff. On refuse tout autre rôle.
 */
/** Nom ESPHome (esphome.name) du YAML courant de l'appareil, sinon sa clé. */
async function esphomeNameOf(row) {
  const current = await currentDeviceYaml(String(row.id)).catch(() => null);
  const block = String(current?.yaml || "").match(/^esphome:\s*\n((?:[ \t]+.*\n?|\s*\n)*)/m);
  const name = block ? (block[1].match(/^[ \t]+name:\s*["']?([a-zA-Z0-9_-]+)["']?\s*(?:#.*)?$/m) || [])[1] || "" : "";
  return (name || String(row.device_key || "")).toLowerCase();
}

/** IP déjà vues sur les appareils : indiquent le(s) /24 du réseau des cartes. */
async function knownDeviceIps() {
  try {
    const r = await db().execute("SELECT meta FROM devices");
    return r.rows.map((x) => parseMeta(x.meta).ip).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * IP privée de l'API native : IP remontée / adresse locale, sinon <nom ESPHome>.local, sinon
 * découverte sur le réseau local (port 6053 + hello natif dont le nom doit correspondre).
 * Une IP trouvée par découverte est enregistrée (adresse automatique, jamais une saisie manuelle).
 */
async function nativeHostOf(row, { discover = true, report, onDiscovery } = {}) {
  const meta = parseMeta(row.meta);
  for (const candidate of [meta.localUrl, meta.ip]) {
    const host = hostOf(candidate || "");
    const ip = host ? await resolvePrivateHost(host) : "";
    if (ip) return ip;
  }
  const name = await esphomeNameOf(row);
  const viaMdns = name ? await resolvePrivateHost(`${name}.local`) : "";
  if (viaMdns || !discover || !name) return viaMdns;
  report?.("recherche", name);
  const { discoverEsphomeDevice } = await import("./esphome-discover.mjs");
  const found = await discoverEsphomeDevice(name, { knownIps: await knownDeviceIps() }).catch(() => ({ ip: "", subnets: [], found: [] }));
  onDiscovery?.(found);
  if (found.ip) {
    await setDeviceLocalAddress(row.id, found.ip, { manual: false }).catch(() => {});
    return found.ip;
  }
  return "";
}

function assertDeviceAccess(session, row) {
  if (!row || !isStaffPlus(session)) {
    const error = new Error("Accès refusé à cet appareil.");
    error.status = 403;
    throw error;
  }
}

/** Un YAML ESPHome reçu dans meta (assistant, éditeur) devient une nouvelle version. */
async function versionYamlFromMeta(deviceId, body, session) {
  const yaml = body?.meta?.esphomeYaml;
  if (!deviceId || typeof yaml !== "string" || !yaml.trim()) return;
  try {
    await saveDeviceYaml(String(deviceId), yaml, { source: body.yamlSource === "wizard" ? "wizard" : "editor", userId: session?.user?.id || null, validate: false });
  } catch (err) {
    console.error(`[device-yaml] version : ${err instanceof Error ? err.message : err}`);
  }
}

/** Tout nouvel appareil naît avec un YAML ESPHome (fourni par l'assistant, sinon généré). */
async function initialDeviceYaml(deviceId, body, session) {
  if (!deviceId) return;
  if (typeof body?.meta?.esphomeYaml === "string" && body.meta.esphomeYaml.trim()) {
    await versionYamlFromMeta(deviceId, { ...body, yamlSource: "wizard" }, session);
    return;
  }
  try {
    const row = await findDeviceRow(String(deviceId));
    if (row) await saveDeviceYaml(String(deviceId), yamlForLegacyDevice(row).yaml, { source: "wizard", note: "Création", userId: session?.user?.id || null, validate: false });
  } catch (err) {
    console.error(`[device-yaml] création : ${err instanceof Error ? err.message : err}`);
  }
}

async function provisioningPayload(row, wifiId) {
  const meta = (() => {
    try {
      return JSON.parse(String(row.meta || "{}"));
    } catch {
      return {};
    }
  })();
  const settings = await deviceSettings();
  let wifi = null;
  if (typeof wifiId === "string" && wifiId) {
    wifi = await getWifiSecret(wifiId);
    if (!wifi) {
      const error = new Error("Réseau Wi-Fi introuvable.");
      error.status = 404;
      throw error;
    }
  }
  return {
    deviceId: String(row.id),
    deviceKey: String(row.device_key),
    deviceToken: typeof meta.deviceToken === "string" ? meta.deviceToken : "",
    ssid: wifi ? wifi.ssid : "",
    password: wifi ? wifi.password : "",
    mqttHost: settings.mqttHost,
    mqttPort: settings.mqttPort,
    gpio: settings.gpio,
    periodSec: settings.periodSec,
    bench: settings.bench,
  };
}

function artifactsDir() {
  return process.env.DFESP_ESPHOME_ARTIFACTS_DIR || "/app/esphome-artifacts";
}

export function isJobDone(status) {
  return status === "success" || status === "completed";
}

function compileJobJson(job) {
  const status = String(job.status || "pending");
  return {
    id: String(job.id),
    status: isJobDone(status) ? "success" : status,
    progress: Number(job.progress || 0),
    error: job.error ? String(job.error) : null,
    logs: job.logs ? String(job.logs) : "",
    binSize: job.bin_size != null ? Number(job.bin_size) : null,
    deviceId: job.device_id ? String(job.device_id) : null,
    createdAt: job.created_at ? String(job.created_at) : null,
    completedAt: job.completed_at ? String(job.completed_at) : null,
    startedAt: job.started_at ? String(job.started_at) : null,
    // Progression structurée (phase, %, détail, temps restant, tailles) : voir web/lib/build-progress.ts.
    progressInfo: (() => {
      try {
        return job.progress_json ? JSON.parse(String(job.progress_json)) : null;
      } catch {
        return null;
      }
    })(),
    // En attente du verrou : quelle compilation passe avant (appareil, depuis combien de temps).
    waiting: (() => {
      if (status !== "pending" || !job.wait_json) return null;
      try {
        return JSON.parse(String(job.wait_json));
      } catch {
        return null;
      }
    })(),
  };
}

function parseMeta(value) {
  try {
    return JSON.parse(String(value || "{}")) || {};
  } catch {
    return {};
  }
}

let yamlKick = false;

/** Jetons de téléchargement OTA de migration (mémoire, courte durée). */
const migrationGrants = new Map();

function isApiPath(path) {
  return (
    path === "/api/health" ||
    path === "/api/esphome/reference" ||
    path === "/api/setup" ||
    path === "/api/setup/admin" ||
    path === "/api/session" ||
    path === "/api/auth/login" ||
    path === "/api/auth/logout" ||
    path === "/api/auth/signup" ||
    path === "/api/admin/devices" ||
    path.startsWith("/api/admin/devices/") ||
    path === "/api/admin/settings" ||
    path === "/api/admin/mqtt-test" ||
    path === "/api/admin/wifi-secrets" ||
    path.startsWith("/api/admin/wifi-secrets/") ||
    path === "/api/admin/firmwares" ||
    path === "/api/admin/esphome/unlock" ||
    path === "/api/admin/esphome/prewarm" ||
    path === "/api/admin/firmware/build" ||
    path.startsWith("/api/admin/firmwares/") ||
    path === "/api/admin/users" ||
    path.startsWith("/api/admin/users/") ||
    path === "/api/projects" ||
    path.startsWith("/api/projects/") ||
    path === "/api/devices" ||
    path.startsWith("/api/devices/") ||
    path === "/api/fleet/stats" ||
    path === "/api/dashboard" ||
    path === "/api/integrations/home-assistant" ||
    path === "/api/integrations/home-assistant/test" ||
    path === "/api/esphome/catalog" ||
    path === "/api/esphome/catalog/stats" ||
    path === "/api/esphome/catalog/sync" ||
    path === "/api/esphome/catalog/import/status" ||
    /^\/api\/esphome\/compile\/[^/]+$/.test(path) ||
    path.startsWith("/api/esphome/devices/") ||
    path.startsWith("/api/esphome/components/") ||
    path === "/api/esphome/compile" ||
    path === "/api/esphome/ota" ||
    path === "/api/wifi-networks" ||
    path.startsWith("/api/esphome/compile/") ||
    /^\/api\/devices\/[^/]+\/desk$/.test(path)
  );
}

export async function handleTursoRequest(req, res) {
  // Migrations YAML (appareils sans YAML, références GitHub des composants maison) : une fois par processus.
  if (!yamlKick && String(req.url || "").startsWith("/api/devices")) {
    yamlKick = true;
    ensureYamlMigrated().catch(() => {
      yamlKick = false;
    });
  }
  let pass = false;
  const skip = () => {
    pass = true;
  };
  await routeTurso(req, res, skip);
  return !pass;
}

async function routeTurso(req, res, next) {
  const path = (req.url || "").split("?", 1)[0];
  if (!isApiPath(path)) {
    next();
    return;
  }

  try {
    const method = (req.method || "GET").toUpperCase();

    if (path === "/api/setup" && method === "GET") {
      json(res, 200, { needed: await setupNeeded() });
      return;
    }

    if (path === "/api/setup/admin" && method === "POST") {
      const body = await readJson(req);
      const token = await createFirstAdmin(body);
      const nextSession = await sessionForCookie(cookieHeader(token));
      json(res, 200, nextSession, { "set-cookie": sessionCookie(token, 60 * 60 * 24 * 30) });
      return;
    }

    if (path === "/api/health" && method === "GET") {
      let host = "127.0.0.1";
      let port = 1883;
      try {
        const settings = await deviceSettings();
        host = settings.mqttHost;
        port = settings.mqttPort;
      } catch {
        /* défaut local */
      }
      const status = await mqttStatus({ mqttHost: host, mqttPort: port });
      json(res, 200, {
        ok: true,
        mqtt: status.mqtt,
        mqttState: status.state,
        transport: status.transport,
        // Repère de déploiement (vérifiable sans session).
        features: ["appareils", "wifi-networks", "provisioning", "esphome-yaml-wizard", "heartbeat", "native-relay", "detect", "firmware-2.3", "device-yaml", "esphome-reference", "esphome-native", "migrate-esphome", "esphome-local-components", "esphome-includes"],
        // Composants maison embarqués dans l'image (compilés en `type: local`, sans GitHub).
        esphomeComponents: { dir: localComponentsDir() || null, components: listLocalComponents(), includes: listIncludes() },
        // Garde-fous de compilation : jobs orphelins nettoyés au démarrage, verrou (sans détail des jobs).
        compiler: await import("./esphome-compiler.mjs")
          .then(async (m) => {
            await m.compilerReady;
            return m.compilerHealth();
          })
          .catch(() => null),
      });
      return;
    }

    if (path === "/api/session" && method === "GET") {
      json(res, 200, await sessionForCookie(req.headers.cookie));
      return;
    }

    if (path === "/api/auth/login" && method === "POST") {
      const body = await readJson(req);
      const token = await login(body.email, body.password);
      const nextSession = await sessionForCookie(cookieHeader(token));
      json(res, 200, nextSession, { "set-cookie": sessionCookie(token, 60 * 60 * 24 * 30) });
      return;
    }

    if (path === "/api/auth/logout" && method === "POST") {
      await logout(req.headers.cookie);
      json(res, 200, { ok: true }, { "set-cookie": sessionCookie("", 0) });
      return;
    }

    if (path === "/api/auth/signup" && method === "POST") {
      const body = await readJson(req);
      const token = await signup(body);
      const nextSession = await sessionForCookie(cookieHeader(token));
      json(res, 200, nextSession, { "set-cookie": sessionCookie(token, 60 * 60 * 24 * 30) });
      return;
    }

    if (path === "/api/fleet/stats" && method === "GET") {
      await requireFleetSession(req);
      json(res, 200, await fleetStats());
      return;
    }

    if (path === "/api/dashboard" && method === "GET") {
      await requireFleetSession(req);
      json(res, 200, await dashboardSnapshot());
      return;
    }

    if (path === "/api/integrations/home-assistant") {
      if (method === "GET") {
        await requireFleetSession(req);
        const settings = await homeAssistantSettings();
        const probe = await probeHomeAssistant();
        json(res, 200, { ...settings, probe });
        return;
      }
      if (method === "PATCH") {
        await requireAdmin(req);
        const saved = await saveHomeAssistant(await readJson(req));
        const probe = await probeHomeAssistant({ fresh: true });
        json(res, 200, { ...saved, probe });
        return;
      }
      json(res, 404, { error: "Adresse inconnue." });
      return;
    }

    if (path === "/api/integrations/home-assistant/test" && method === "POST") {
      await requireAdmin(req);
      const body = await readJson(req);
      json(res, 200, await probeHomeAssistant({ url: body.url, token: body.token, fresh: true }));
      return;
    }

    if (path === "/api/devices" && method === "GET") {
      await requireFleetSession(req);
      const url = new URL(req.url || "/", "http://local");
      const projectId = url.searchParams.get("projectId") || "";
      json(res, 200, await listDevices(projectId || undefined));
      return;
    }

    if (path === "/api/devices" && method === "POST") {
      const session = await requireFleetSession(req);
      const body = await readJson(req);
      const created = await addDevice({
        name: body.name,
        profile: body.profile,
        chip: body.chip,
        projectId: body.projectId,
        stage: body.stage === "production" ? "production" : body.stage === "lab" ? "lab" : undefined,
        meta: sanitizeSetupMeta(body.meta),
      });
      await initialDeviceYaml(created?.id, body, session);
      // Nouvelle puce (ou nouveau framework) : préchauffage en arrière-plan.
      void import("./esphome-compiler.mjs")
        .then((m) =>
          m.prewarmForDevice({ yaml: typeof body.meta?.esphomeYaml === "string" ? body.meta.esphomeYaml : "", board: String(body.meta?.board || ""), chip: String(body.chip || ""), name: String(body.name || "") }),
        )
        .catch(() => undefined);
      json(res, 200, created);
      return;
    }

    if (path === "/api/wifi-networks" && method === "GET") {
      await requireFleetSession(req);
      json(res, 200, await listWifiNetworks(), { "cache-control": "no-store" });
      return;
    }

    const heartbeat = path.match(/^\/api\/devices\/([^/]+)\/heartbeat$/);
    if (heartbeat && method === "POST") {
      // Authentifié par le jeton de l'appareil (pas de session) : appelé par la carte elle-même.
      const body = await readJson(req);
      const token = req.headers["x-device-token"] || body.token || "";
      json(res, 200, await recordHeartbeat(decodeURIComponent(heartbeat[1]), token, body), { "cache-control": "no-store" });
      return;
    }

    const native = path.match(/^\/api\/devices\/([^/]+)\/native$/);
    if (native && method === "POST") {
      const session = await requireFleetSession(req);
      const body = await readJson(req);
      const row = await findDeviceRow(decodeURIComponent(native[1]));
      if (!row) {
        json(res, 404, { error: "Appareil inconnu." });
        return;
      }
      assertDeviceAccess(session, row);
      const espPath = String(body.path || "");
      const espMethod = String(body.method || "GET").toUpperCase();
      if (!isAllowedNativePath(espMethod, espPath)) {
        json(res, 400, { error: "Chemin non autorisé vers la carte." });
        return;
      }
      const meta = parseMeta(row.meta);
      const host = hostOf(meta.localUrl || meta.ip || "");
      const ip = host ? await resolvePrivateHost(host) : "";
      if (!ip) {
        json(res, 409, { error: "Adresse locale inconnue.", code: "no-address" }, { "cache-control": "no-store" });
        return;
      }
      try {
        const result = await callDevice(ip, espPath, {
          method: espMethod,
          token: typeof meta.deviceToken === "string" ? meta.deviceToken : "",
          body: espMethod === "POST" && body.body && typeof body.body === "object" ? body.body : undefined,
        });
        json(res, 200, { ...result, ip }, { "cache-control": "no-store" });
      } catch (err) {
        json(res, 200, { ok: false, status: 0, ip, error: err instanceof Error && err.name === "TimeoutError" ? "La carte ne répond pas (délai dépassé)." : "Carte injoignable depuis le serveur." }, { "cache-control": "no-store" });
      }
      return;
    }

    // « Migrer vers ESPHome » : ordre OTA MQTT au firmware maison, avec le binaire compilé du job.
    const migrateOta = path.match(/^\/api\/devices\/([^/]+)\/migrate\/ota$/);
    if (migrateOta && method === "POST") {
      const session = await requireFleetSession(req);
      const body = await readJson(req);
      const row = await findDeviceRow(decodeURIComponent(migrateOta[1]));
      if (!row) {
        json(res, 404, { error: "Appareil inconnu." });
        return;
      }
      assertDeviceAccess(session, row);
      const { getCompileJob } = await import("./esphome-compiler.mjs");
      const job = await getCompileJob(String(body.jobId || ""));
      if (!job || !isJobDone(job.status) || job.device_id !== String(row.id)) {
        json(res, 409, { error: "Compilez d’abord le YAML de cet appareil." });
        return;
      }
      if (!existsSync(join(artifactsDir(), String(job.id), "firmware.bin"))) {
        json(res, 409, { error: "Binaire de mise à jour absent." });
        return;
      }
      const token = randomBytes(24).toString("base64url");
      for (const [k, g] of migrationGrants) if (g.exp < Date.now()) migrationGrants.delete(k);
      migrationGrants.set(token, { jobId: String(job.id), exp: Date.now() + 15 * 60 * 1000, uses: 0 });
      const given = String(body.origin || "").replace(/\/+$/, "");
      const origin = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(given) ? given : publicApiBase();
      const url = `${origin}/api/esphome/compile/${job.id}/ota/${token}.bin`;
      const sent = await sendDeviceCmd(String(row.id), "ota", { url, chip: String(job.chip || row.chip || "esp32") });
      json(res, 200, { ok: sent.ok, topic: sent.topic, url, expiresInMin: 15 }, { "cache-control": "no-store" });
      return;
    }

    // Export « YAML + components/ » utilisable ailleurs (source locale ./components, sans GitHub).
    const yamlZip = path.match(/^\/api\/devices\/([^/]+)\/yaml\/export\.zip$/);
    if (yamlZip && method === "GET") {
      const session = await requireFleetSession(req);
      const row = await findDeviceRow(decodeURIComponent(yamlZip[1]));
      if (!row) {
        json(res, 404, { error: "Appareil inconnu." });
        return;
      }
      assertDeviceAccess(session, row);
      await ensureDeviceYaml(row).catch(() => {});
      const current = await currentDeviceYaml(String(row.id));
      const yaml = String(current?.yaml || "");
      if (!yaml.trim()) {
        json(res, 404, { error: "Aucun YAML pour cet appareil." });
        return;
      }
      const { resolveDevforgeComponents, usesDevforgeComponents } = await import("./shared/esphome-yaml.mjs");
      const base = String(row.device_key || "esphome").replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase();
      const files = [{ path: `${base}/${base}.yaml`, data: Buffer.from(usesDevforgeComponents(yaml) ? resolveDevforgeComponents(yaml, "./components") : yaml) }];
      if (usesDevforgeComponents(yaml)) {
        for (const name of componentsUsedBy(yaml)) for (const f of componentFiles(name)) files.push({ path: `${base}/components/${f.path}`, data: f.data });
      }
      // `esphome: includes:` livrés avec l'app (ex. matelas365.h) : à côté du YAML.
      for (const f of includeFilesUsedBy(yaml)) files.push({ path: `${base}/${f.path}`, data: f.data });
      files.push({
        path: `${base}/secrets.yaml.example`,
        data: Buffer.from('wifi_ssid: "MonWifi"\nwifi_password: "motdepasse"\napi_encryption_key: "clé base64 de 32 octets (esphome : api encryption key)"\nota_password: "motdepasse-ota"\ndfesp_device_token: "none"\n'),
      });
      files.push({
        path: `${base}/LISEZMOI.txt`,
        data: Buffer.from(
          `${row.name} — export DevForgeESP (YAML version ${current?.version ?? "?"}).\n\nCopiez secrets.yaml.example en secrets.yaml et remplissez-le, puis :\n  esphome run ${base}.yaml\n\nLes composants maison sont dans ./components (source « type: local »), aucun accès GitHub n'est nécessaire.\n`,
        ),
      });
      const zip = zipStore(files);
      res.writeHead(200, {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${base}-esphome.zip"`,
        "content-length": zip.length,
        "cache-control": "no-store",
      });
      res.end(zip);
      return;
    }

    // Home Assistant : ajout par config flow, situation dans HA, clé de chiffrement (secours).
    if (
      await handleDeviceHomeAssistantRoute(req, res, path, method, {
        requireFleetSession,
        assertDeviceAccess,
        isAdmin,
        findDeviceRow,
        nativeHostOf,
        readJson,
        json,
        peekInfo: (id) => existingSession(id)?.deviceInfo || null,
      })
    )
      return;

    // API native ESPHome : flux SSE (entités, états, historique borné, logs) et commandes.
    const esStream = path.match(/^\/api\/devices\/([^/]+)\/esphome\/stream$/);
    if (esStream && method === "GET") {
      const session = await requireFleetSession(req);
      const row = await findDeviceRow(decodeURIComponent(esStream[1]));
      if (!row) {
        json(res, 404, { error: "Appareil inconnu." });
        return;
      }
      assertDeviceAccess(session, row);
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      });
      let searchedName = "";
      const ip = await nativeHostOf(row, {
        report: (status, name) => {
          searchedName = name;
          res.write(`event: status\ndata: ${JSON.stringify({ status, error: "", name })}\n\n`);
        },
      });
      if (!ip) {
        // Code + nom ESPHome : le navigateur affiche le message dans sa langue.
        // Le navigateur se reconnecte dans 5 s : nouvelle recherche (la carte peut encore démarrer).
        res.write("retry: 5000\n\n");
        res.write(`event: status\ndata: ${JSON.stringify({ status: "sans-adresse", code: "no-address", name: searchedName || (await esphomeNameOf(row)), error: "Adresse locale inconnue : ni IP remontée, ni nom .local résolu, ni carte trouvée sur le réseau local." })}\n\n`);
        res.end();
        return;
      }
      const native = await nativeSession(String(row.id), ip);
      native.subscribe(res);
      return;
    }

    const esCommand = path.match(/^\/api\/devices\/([^/]+)\/esphome\/command$/);
    if (esCommand && method === "POST") {
      const session = await requireFleetSession(req);
      const body = await readJson(req);
      const row = await findDeviceRow(decodeURIComponent(esCommand[1]));
      if (!row) {
        json(res, 404, { error: "Appareil inconnu." });
        return;
      }
      assertDeviceAccess(session, row);
      const native = existingSession(String(row.id));
      if (!native) {
        json(res, 409, { error: "Pas de connexion à la carte : ouvrez l’onglet Live." });
        return;
      }
      native.command({ key: body.key, value: body.value, brightness: body.brightness });
      json(res, 200, { ok: true }, { "cache-control": "no-store" });
      return;
    }

    const detect = path.match(/^\/api\/devices\/([^/]+)\/detect$/);
    if (detect && method === "POST") {
      const session = await requireFleetSession(req);
      const body = await readJson(req);
      const row = await findDeviceRow(decodeURIComponent(detect[1]));
      if (!row) {
        json(res, 404, { error: "Appareil inconnu." });
        return;
      }
      assertDeviceAccess(session, row);
      const meta = parseMeta(row.meta);
      const deviceKey = String(row.device_key);
      const tried = [];
      for (const candidate of detectCandidates({ given: body.address, meta, deviceKey })) {
        const ip = await resolvePrivateHost(candidate.host);
        if (!ip) {
          tried.push({ host: candidate.host, via: candidate.via, result: candidate.via === "mdns" ? "nom .local non résolu" : "adresse non privée" });
          continue;
        }
        try {
          const result = await callDevice(ip, "/api/status", { timeoutMs: 3000 });
          let status = null;
          try {
            status = JSON.parse(result.data);
          } catch {
            status = null;
          }
          const answeredId = String(status?.device_id || "").toLowerCase();
          if (!result.ok || !status) {
            tried.push({ host: candidate.host, ip, via: candidate.via, result: `réponse HTTP ${result.status}` });
            continue;
          }
          if (answeredId && answeredId !== deviceKey.toLowerCase()) {
            tried.push({ host: candidate.host, ip, via: candidate.via, result: `autre carte (${answeredId})` });
            continue;
          }
          const saved = await setDeviceLocalAddress(row.id, ip, { manual: candidate.via === "saisie" });
          json(res, 200, { ok: true, ip, localUrl: saved.localUrl, via: candidate.via, status, tried }, { "cache-control": "no-store" });
          return;
        } catch {
          tried.push({ host: candidate.host, ip, via: candidate.via, result: "pas de réponse" });
        }
      }
      // Carte ESPHome : pas de /api/status HTTP ; on la cherche par l'API native (port 6053 + nom).
      if (meta.firmware === "esphome" || meta.migratedToEsphome) {
        const { forgetDiscovery, identifyEsphomeAt } = await import("./esphome-discover.mjs");
        const name = await esphomeNameOf(row);
        forgetDiscovery(name);
        // IP donnée (vue dans la box) : vérifiée par l'API native (port 6053 + nom), sans clé.
        const givenIp = body.address ? privateIpv4(hostOf(String(body.address))) : "";
        if (givenIp) {
          const check = await identifyEsphomeAt(givenIp, name).catch(() => ({ ok: false, code: "closed", name: "" }));
          if (check.ok) {
            const saved = await setDeviceLocalAddress(row.id, givenIp, { manual: true });
            json(res, 200, { ok: true, ip: givenIp, localUrl: saved.localUrl, via: "saisie", status: null, tried, code: "ok" }, { "cache-control": "no-store" });
            return;
          }
          tried.push({ host: `${givenIp}:6053`, ip: givenIp, via: "saisie", code: check.code, name: check.name, result: check.code === "other" ? `autre carte (${check.name})` : check.code === "closed" ? "port 6053 fermé ou injoignable depuis le serveur" : "réponse sans nom" });
        }
        let discovery = null;
        const ip = await nativeHostOf(row, { onDiscovery: (d) => (discovery = d) });
        const scan = discovery ? { subnets: discovery.subnets || [], found: (discovery.found || []).slice(0, 20) } : null;
        if (ip) {
          const saved = parseMeta((await findDeviceRow(row.id))?.meta);
          json(res, 200, { ok: true, ip, localUrl: saved.localUrl || `http://${ip}`, via: "reseau", status: null, tried, scan }, { "cache-control": "no-store" });
          return;
        }
        tried.push({ host: `${name}:6053`, via: "reseau", result: "aucune carte de ce nom sur le réseau local" });
        json(res, 200, { ok: false, tried, name, scan }, { "cache-control": "no-store" });
        return;
      }
      json(res, 200, { ok: false, tried }, { "cache-control": "no-store" });
      return;
    }

    const provisioning = path.match(/^\/api\/devices\/([^/]+)\/provisioning$/);
    if (provisioning && method === "POST") {
      const session = await requireFleetSession(req);
      const body = await readJson(req);
      const row = await findDeviceRow(decodeURIComponent(provisioning[1]));
      if (!row) {
        json(res, 404, { error: "Appareil inconnu." }, { "cache-control": "no-store" });
        return;
      }
      assertDeviceAccess(session, row);
      const payload = await provisioningPayload(row, body.wifiId);
      // Jamais journalisé : ce corps contient le mot de passe Wi-Fi.
      json(res, 200, payload, { "cache-control": "no-store", pragma: "no-cache" });
      return;
    }

    // Référentiel des composants ESPHome (données publiques, extraites du code MIT d'ESPHome)
    if (path === "/api/esphome/reference" && method === "GET") {
      const file = fileURLToPath(new URL("../data/esphome-components.json", import.meta.url));
      if (!existsSync(file)) {
        json(res, 404, { error: "Référentiel ESPHome absent." });
        return;
      }
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=3600" });
      res.end(readFileSync(file));
      return;
    }

    // YAML ESPHome versionné (source unique de vérité de l'appareil)
    const yamlRoute = path.match(/^\/api\/devices\/([^/]+)\/yaml(?:\/(\d+)(\/restore)?)?$/);
    if (yamlRoute) {
      const session = await requireFleetSession(req);
      const row = await findDeviceRow(decodeURIComponent(yamlRoute[1]));
      if (!row) {
        json(res, 404, { error: "Appareil inconnu." });
        return;
      }
      assertDeviceAccess(session, row);
      await ensureYamlMigrated();
      await ensureDeviceYaml(row);
      const deviceId = String(row.id);
      const userId = session?.user?.id || null;
      if (!yamlRoute[2] && method === "GET") {
        const current = await currentDeviceYaml(deviceId);
        json(res, 200, { current, versions: await listDeviceYamlVersions(deviceId), model: current ? modelSummary(current.yaml) : null });
        return;
      }
      if (!yamlRoute[2] && method === "PUT") {
        const body = await readJson(req);
        const saved = await saveDeviceYaml(deviceId, body.yaml, { source: String(body.source || "editor"), note: body.note, userId });
        const current = await currentDeviceYaml(deviceId);
        json(res, 200, { ...saved, current, model: modelSummary(current?.yaml || "") });
        return;
      }
      if (yamlRoute[2] && !yamlRoute[3] && method === "GET") {
        const version = await getDeviceYamlVersion(deviceId, yamlRoute[2]);
        if (!version) {
          json(res, 404, { error: "Version inconnue." });
          return;
        }
        json(res, 200, version);
        return;
      }
      if (yamlRoute[2] && yamlRoute[3] && method === "POST") {
        const version = await getDeviceYamlVersion(deviceId, yamlRoute[2]);
        if (!version) {
          json(res, 404, { error: "Version inconnue." });
          return;
        }
        const saved = await saveDeviceYaml(deviceId, version.yaml, { source: "editor", note: `Restauration de la version ${version.version}`, userId, validate: false });
        json(res, 200, { ...saved, current: await currentDeviceYaml(deviceId) });
        return;
      }
      json(res, 405, { error: "Méthode non autorisée." });
      return;
    }

    // YAML de diagnostic (onglet Dépannage) : versionné à part de l'historique normal.
    const diagRoute = path.match(/^\/api\/devices\/([^/]+)\/diagnostic$/);
    if (diagRoute) {
      const session = await requireFleetSession(req);
      const row = await findDeviceRow(decodeURIComponent(diagRoute[1]));
      if (!row) {
        json(res, 404, { error: "Appareil inconnu." });
        return;
      }
      assertDeviceAccess(session, row);
      await handleDiagnosticRoute(req, res, method, row, session, { readJson, json });
      return;
    }

    const desk = path.match(/^\/api\/devices\/([^/]+)\/desk$/);
    if (desk && method === "GET") {
      await requireFleetSession(req);
      await ensureYamlMigrated().catch(() => {});
      const deskRow = await findDeviceRow(decodeURIComponent(desk[1]));
      if (deskRow) await ensureDeviceYaml(deskRow).catch(() => {});
      json(res, 200, await readDeviceDesk(decodeURIComponent(desk[1])));
      return;
    }

    const oneFleetDevice = path.match(/^\/api\/devices\/([^/]+)$/);
    if (oneFleetDevice && method === "DELETE") {
      await requireFleetSession(req);
      json(res, 200, await removeDevice(decodeURIComponent(oneFleetDevice[1])));
      return;
    }
    if (oneFleetDevice && method === "PATCH") {
      const session = await requireFleetSession(req);
      const body = await readJson(req);
      const before = body?.name != null ? await findDeviceRow(decodeURIComponent(oneFleetDevice[1])) : null;
      const updated = await updateDevice(decodeURIComponent(oneFleetDevice[1]), body);
      await versionYamlFromMeta(updated?.id, body, session);
      if (before && updated && String(before.name) !== String(updated.name) && typeof body?.meta?.esphomeYaml !== "string") {
        const r = await renameDeviceYaml(updated.id, updated.name, { userId: session?.user?.id || null }).catch(() => ({ changed: false }));
        updated.renamedYaml = Boolean(r?.changed);
      }
      json(res, 200, updated);
      return;
    }
    const fleetTelemetry = path.match(/^\/api\/devices\/([^/]+)\/telemetry$/);
    if (fleetTelemetry && method === "GET") {
      await requireFleetSession(req);
      const url = new URL(req.url || "/", "http://local");
      json(res, 200, await listTelemetry(decodeURIComponent(fleetTelemetry[1]), { limit: Number(url.searchParams.get("limit")) || 40 }));
      return;
    }
    const fleetCmd = path.match(/^\/api\/devices\/([^/]+)\/cmd$/);
    if (fleetCmd && method === "POST") {
      await requireFleetSession(req);
      const body = await readJson(req);
      const extra = {};
      if (body.url) extra.url = String(body.url).slice(0, 240);
      if (body.state != null) extra.state = body.state;
      json(res, 200, await sendDeviceCmd(decodeURIComponent(fleetCmd[1]), body.cmd || body.command, extra));
      return;
    }


    if (path === "/api/projects" && method === "GET") {
      await requireAuthSession(req);
      const url = new URL(req.url || "/", "http://local");
      json(res, 200, await listProjects(url.searchParams.get("stage") || ""));
      return;
    }

    if (path === "/api/projects" && method === "POST") {
      await requireFleetSession(req);
      const body = await readJson(req);
      json(res, 200, await addProject({ name: body.name, description: body.description }));
      return;
    }

    const oneProject = path.match(/^\/api\/projects\/([^/]+)$/);
    if (oneProject && method === "PATCH") {
      await requireFleetSession(req);
      const body = await readJson(req);
      json(res, 200, await updateProject(decodeURIComponent(oneProject[1]), body));
      return;
    }
    if (oneProject && method === "DELETE") {
      await requireFleetSession(req);
      json(res, 200, await removeProject(decodeURIComponent(oneProject[1])));
      return;
    }

    if (path === "/api/admin/settings") {
      await requireAdmin(req);
      if (method === "GET") {
        json(res, 200, await deviceSettings());
        return;
      }
      if (method === "PATCH") {
        const saved = await saveDeviceSettings(await readJson(req));
        forgetMqttStatus();
        json(res, 200, saved);
        return;
      }
      json(res, 404, { error: "Adresse inconnue." });
      return;
    }

    if (path === "/api/admin/mqtt-test") {
      await requireAdmin(req);
      if (method !== "POST") {
        json(res, 404, { error: "Adresse inconnue." });
        return;
      }
      const body = await readJson(req);
      const current = await deviceSettings();
      const target = checkedMqttTarget({
        mqttHost: body.mqttHost == null || String(body.mqttHost).trim() === "" ? current.mqttHost : body.mqttHost,
        mqttPort: body.mqttPort == null || body.mqttPort === "" ? current.mqttPort : body.mqttPort,
      });
      const status = await mqttStatus({
        mqttHost: target.mqttHost,
        mqttPort: target.mqttPort,
        fresh: true,
        timeoutMs: 4000,
      });
      json(res, 200, {
        ok: true,
        mqtt: status.mqtt,
        mqttState: status.state,
        transport: status.transport,
        host: target.mqttHost,
        port: target.mqttPort,
      });
      return;
    }

    if (path === "/api/admin/wifi-secrets" && method === "GET") {
      await requireAdmin(req);
      // Le paramètre historique ?passwords=true est ignoré : aucune route ne renvoie les mots de passe en masse.
      json(res, 200, await listWifiSecrets(), { "cache-control": "no-store" });
      return;
    }

    if (path === "/api/admin/wifi-secrets" && method === "POST") {
      await requireAdmin(req);
      const body = await readJson(req);
      json(res, 200, await saveWifiSecret(body));
      return;
    }

    const oneWifiSecret = path.match(/^\/api\/admin\/wifi-secrets\/([^/]+)$/);
    if (oneWifiSecret && method === "GET") {
      await requireAdmin(req);
      const data = await getWifiSecret(decodeURIComponent(oneWifiSecret[1]));
      if (!data) {
        json(res, 404, { error: "Réseau Wi-Fi introuvable." });
        return;
      }
      json(res, 200, { id: data.id, ssid: data.ssid, priority: data.priority, passwordMasked: "••••••••" });
      return;
    }
    if (oneWifiSecret && method === "DELETE") {
      await requireAdmin(req);
      json(res, 200, await deleteWifiSecret(decodeURIComponent(oneWifiSecret[1])));
      return;
    }

    if (path === "/api/admin/firmware/build" && method === "GET") {
      await requireAdmin(req);
      const { firmwareStatus } = await import("./firmware-job.mjs");
      json(res, 200, firmwareStatus());
      return;
    }

    if (path === "/api/admin/firmware/build" && method === "POST") {
      await requireAdmin(req);
      const { startFirmwareBuild } = await import("./firmware-job.mjs");
      json(res, 202, startFirmwareBuild({ force: true }));
      return;
    }

    if (path === "/api/admin/firmwares" && method === "GET") {
      await requireAdmin(req);
      json(res, 200, await listFirmwares());
      return;
    }

    if (path === "/api/admin/firmwares" && method === "POST") {
      await requireAdmin(req);
      const body = await readJson(req);
      const id = typeof body.id === "string" ? body.id : "";
      if (!id) {
        json(res, 400, { error: "Identifiant firmware manquant." });
        return;
      }
      json(res, 200, await setFirmwareStable(id));
      return;
    }

    const firmwareStable = path.match(/^\/api\/admin\/firmwares\/([^/]+)\/stable$/);
    if (firmwareStable && method === "POST") {
      await requireAdmin(req);
      json(res, 200, await setFirmwareStable(decodeURIComponent(firmwareStable[1])));
      return;
    }

    if (path === "/api/admin/users" && method === "GET") {
      await requireAdmin(req);
      json(res, 200, await listUsers());
      return;
    }
    
    // Force disable demo admin (sécurité)
    if (path === "/api/admin/users" && method === "POST") {
      await requireAdmin(req);
      const body = await readJson(req);
      json(res, 200, await createUser(body));
      return;
    }

    const oneUser = path.match(/^\/api\/admin\/users\/([^/]+)$/);
    if (oneUser && method === "PATCH") {
      const session = await requireAdmin(req);
      const body = await readJson(req);
      json(res, 200, await updateUser(decodeURIComponent(oneUser[1]), body, session.user.id));
      return;
    }

    if (path === "/api/admin/devices" || path.startsWith("/api/admin/devices/")) {
      await requireAdmin(req);

      const bus = path.match(/^\/api\/admin\/devices\/([^/]+)\/bus$/);
      if (bus && method === "GET") {
        json(res, 200, { nodes: await listBusNodes(decodeURIComponent(bus[1])) });
        return;
      }
      if (bus && method === "PUT") {
        const body = await readJson(req);
        const nodes = body.nodes ?? body.sensors ?? [];
        json(res, 200, { nodes: await saveBusNodes(decodeURIComponent(bus[1]), nodes) });
        return;
      }

      const journal = path.match(/^\/api\/admin\/devices\/([^/]+)\/journal$/);
      if (journal && method === "GET") {
        json(res, 200, await deviceJournal(decodeURIComponent(journal[1])));
        return;
      }

      const telemetry = path.match(/^\/api\/admin\/devices\/([^/]+)\/telemetry$/);
      if (telemetry && method === "GET") {
        const url = new URL(req.url || "/", "http://local");
        const limit = Number(url.searchParams.get("limit")) || 100;
        const kind = url.searchParams.get("kind") || "";
        json(res, 200, await listTelemetry(decodeURIComponent(telemetry[1]), { limit, kind: kind || undefined }));
        return;
      }

      const ota = path.match(/^\/api\/admin\/devices\/([^/]+)\/ota$/);
      if (ota && method === "POST") {
        const body = await readJson(req);
        json(
          res,
          200,
          await requestDeviceOta(decodeURIComponent(ota[1]), {
            origin: typeof body.origin === "string" ? body.origin : "",
            chip: typeof body.chip === "string" ? body.chip : "",
          }),
        );
        return;
      }

      const cmd = path.match(/^\/api\/admin\/devices\/([^/]+)\/cmd$/);
      if (cmd && method === "POST") {
        const body = await readJson(req);
        json(res, 200, await sendDeviceCmd(decodeURIComponent(cmd[1]), body.cmd || body.command));
        return;
      }

      const oneDevice = path.match(/^\/api\/admin\/devices\/([^/]+)$/);
      if (oneDevice && method === "PATCH") {
        const body = await readJson(req);
        if (body.name != null) text(body.name, "Le nom", 80);
        const before = body?.name != null ? await findDeviceRow(decodeURIComponent(oneDevice[1])) : null;
        const updated = await updateDevice(decodeURIComponent(oneDevice[1]), body);
        await versionYamlFromMeta(updated?.id, body, null);
        if (before && updated && String(before.name) !== String(updated.name) && typeof body?.meta?.esphomeYaml !== "string") {
          const r = await renameDeviceYaml(updated.id, updated.name, { userId: null?.user?.id || null }).catch(() => ({ changed: false }));
          updated.renamedYaml = Boolean(r?.changed);
        }
        json(res, 200, updated);
        return;
      }
      if (oneDevice && method === "DELETE") {
        json(res, 200, await removeDevice(decodeURIComponent(oneDevice[1])));
        return;
      }

      if (path === "/api/admin/devices" && method === "GET") {
        json(res, 200, await listDevices());
        return;
      }
      if (path === "/api/admin/devices" && method === "POST") {
        const body = await readJson(req);
        json(
          res,
          200,
          await addDevice({
            name: body.name,
            profile: body.profile,
            chip: body.chip,
            projectId: body.projectId,
            meta: sanitizeSetupMeta(body.meta),
          }),
        );
        return;
      }

      json(res, 404, { error: "Adresse inconnue." });
      return;
    }

    // ===== CATALOGUE ESPHOME =====
    
    if (path === "/api/esphome/catalog/stats" && method === "GET") {
      try {
        const stats = await getCatalogStats();
        json(res, 200, stats);
      } catch (err) {
        console.error("[ESPHome Stats Error]", err);
        json(res, 500, { error: "Erreur lors de la récupération des statistiques", details: err.message });
      }
      return;
    }
    
    if (path === "/api/esphome/catalog/import/status" && method === "GET") {
      const { getImportState } = await import("./esphome-catalog-state.mjs");
      json(res, 200, getImportState());
      return;
    }
    
    if (path === "/api/esphome/catalog/sync" && method === "POST") {
      const { getImportState } = await import("./esphome-catalog-state.mjs");
      const state = getImportState();
      
      if (state.status === "importing") {
        json(res, 409, { error: "Import déjà en cours", state });
        return;
      }
      
      // Lancer en arrière-plan
      (async () => {
        try {
          console.log("🚀 Import catalogue ESPHome...");
          const { syncCatalogWithYield } = await import("./sync-esphome-catalog-v2.mjs");
          const result = await syncCatalogWithYield();
          console.log(`✅ Import OK : ${result.devices} devices, ${result.components} components`);
        } catch (error) {
          console.error("❌ Erreur import:", error);
          const { setImportState } = await import("./esphome-catalog-state.mjs");
          setImportState({ status: "error", error: error.message, completedAt: new Date().toISOString() });
        }
      })();
      
      json(res, 202, { message: "Import démarré en arrière-plan", checkStatus: "/api/esphome/catalog/import/status" });
      return;
    }
    
    if (path === "/api/esphome/catalog" && method === "GET") {
      const url = new URL(req.url || "/", "http://local");
      const filters = {
        brand: url.searchParams.get("brand") || undefined,
        chip: url.searchParams.get("chip") || undefined,
        type: url.searchParams.get("type") || undefined,
        search: url.searchParams.get("search") || undefined,
        limit: Number(url.searchParams.get("limit")) || 100,
      };
      
      const includeComponents = url.searchParams.get("components") === "true";
      const devices = await listEsphomeDevices(filters);
      
      if (includeComponents) {
        const components = await listEsphomeComponents({ limit: 200 });
        json(res, 200, { devices, components });
      } else {
        json(res, 200, { devices });
      }
      return;
    }
    
    const deviceSlug = path.match(/^\/api\/esphome\/devices\/([^/]+)$/);
    if (deviceSlug && method === "GET") {
      const device = await getEsphomeDevice(decodeURIComponent(deviceSlug[1]));
      if (!device) {
        json(res, 404, { error: "Appareil introuvable." });
        return;
      }
      json(res, 200, device);
      return;
    }
    
    const componentSlug = path.match(/^\/api\/esphome\/components\/([^/]+)$/);
    if (componentSlug && method === "GET") {
      const component = await getEsphomeComponent(decodeURIComponent(componentSlug[1]));
      if (!component) {
        json(res, 404, { error: "Composant introuvable." });
        return;
      }
      json(res, 200, component);
      return;
    }
    
    // ===== COMPILATION ESPHOME =====
    
    if (path === "/api/esphome/compile/status" && method === "GET") {
      await requireFleetSession(req);
      const { compileStatus } = await import("./esphome-compiler.mjs");
      json(res, 200, await compileStatus(), { "cache-control": "no-store" });
      return;
    }

    // Job actif (ou le plus récent) d'un appareil : la fiche reprend l'affichage au retour.
    if (path === "/api/esphome/compile/active" && method === "GET") {
      const session = await requireFleetSession(req);
      const ref = new URL(req.url || "/", "http://local").searchParams.get("deviceId") || "";
      const row = ref ? await findDeviceRow(ref) : null;
      if (!row) {
        json(res, 404, { error: "Appareil inconnu." });
        return;
      }
      assertDeviceAccess(session, row);
      const found = await db().execute({
        sql: "SELECT * FROM esphome_compile_jobs WHERE device_id = ? ORDER BY CASE WHEN status IN ('pending','compiling') THEN 0 ELSE 1 END, created_at DESC LIMIT 1",
        args: [String(row.id)],
      });
      const job = found.rows[0];
      const { compilerHealth } = await import("./esphome-compiler.mjs");
      const { bootAt } = await compilerHealth();
      // Job créé avant le démarrage actuel : « ancienne version de l'app ».
      json(res, 200, job ? { ...compileJobJson(job), oldVersion: String(job.created_at || "") < bootAt } : null, { "cache-control": "no-store" });
      return;
    }

    const jobCancel = path.match(/^\/api\/esphome\/compile\/([^/]+)\/cancel$/);
    if (jobCancel && method === "POST") {
      const session = await requireFleetSession(req);
      const { getEsphomeJob } = await import("./turso-store.mjs");
      const job = await getEsphomeJob(decodeURIComponent(jobCancel[1]));
      if (!job) {
        json(res, 404, { error: "Job introuvable" });
        return;
      }
      if (job.device_id) {
        const row = await findDeviceRow(String(job.device_id));
        if (row) assertDeviceAccess(session, row);
      }
      const { cancelCompileJob } = await import("./esphome-compiler.mjs");
      const cancelled = await cancelCompileJob(String(job.id), "Annulé");
      json(res, 200, { ok: true, cancelled });
      return;
    }

    // Relancer un job (panneau du header) : même YAML, même appareil ; Wi-Fi choisi pour l'appareil.
    const jobRetry = path.match(/^\/api\/esphome\/compile\/([^/]+)\/retry$/);
    if (jobRetry && method === "POST") {
      const session = await requireFleetSession(req);
      const { getEsphomeJob } = await import("./turso-store.mjs");
      const job = await getEsphomeJob(decodeURIComponent(jobRetry[1]));
      if (!job) {
        json(res, 404, { error: "Job introuvable" });
        return;
      }
      let row = null;
      let wifiId = null;
      if (job.device_id) {
        row = await findDeviceRow(String(job.device_id));
        if (row) {
          assertDeviceAccess(session, row);
          try {
            const meta = row.meta ? JSON.parse(String(row.meta)) : {};
            wifiId = typeof meta.wifiId === "string" ? meta.wifiId : null;
          } catch {
            /* méta illisible : réseau prioritaire */
          }
        }
      }
      const { createCompileJob } = await import("./esphome-compiler.mjs");
      const result = await createCompileJob({
        yamlContent: String(job.yaml_content || ""),
        chip: String(job.chip || "esp32"),
        deviceId: row ? String(row.id) : null,
        userId: session.user.id,
        deviceName: row ? String(row.name) : "devforge-device",
        wifiId,
      });
      json(res, 202, { ...result, jobId: result.id });
      return;
    }

    // « Préparer les outils » : compile en arrière-plan un YAML minimal par puce (cache partagé).
    if (path === "/api/admin/esphome/prewarm" && method === "POST") {
      await requireAdmin(req);
      const body = await readJson(req).catch(() => ({}));
      const { runPrewarm } = await import("./esphome-compiler.mjs");
      json(res, 202, await runPrewarm({ force: body?.force === true }));
      return;
    }

    if (path === "/api/admin/esphome/unlock" && method === "POST") {
      await requireAdmin(req);
      const { unlockCompilations } = await import("./esphome-compiler.mjs");
      json(res, 200, await unlockCompilations());
      return;
    }

    const jobStatus = path.match(/^\/api\/esphome\/compile\/([^/]+)$/);
    if (jobStatus && method === "GET") {
      await requireFleetSession(req);
      const { getEsphomeJob } = await import("./turso-store.mjs");
      const job = await getEsphomeJob(decodeURIComponent(jobStatus[1]));
      if (!job) {
        json(res, 404, { error: "Job introuvable" });
        return;
      }
      json(res, 200, compileJobJson(job), { "cache-control": "no-store" });
      return;
    }

    if (path === "/api/esphome/compile" && method === "POST") {
      const session = await requireAuthSession(req);
      const body = await readJson(req);
      
      if (!body.yamlContent) {
        json(res, 400, { error: "yamlContent requis" });
        return;
      }
      
      let deviceId = null;
      const deviceRef = body.deviceId || body.device_id;
      if (deviceRef) {
        const row = await findDeviceRow(String(deviceRef));
        if (!row) {
          json(res, 404, { error: "Appareil inconnu." });
          return;
        }
        assertDeviceAccess(session, row);
        deviceId = String(row.id);
      }
      // Réseau « Autre » : identifiants saisis à la main, utilisés seulement en mémoire pour secrets.yaml.
      const manualWifi =
        body.wifi && typeof body.wifi === "object" && typeof body.wifi.ssid === "string" && body.wifi.ssid.trim()
          ? { ssid: String(body.wifi.ssid).slice(0, 64), password: String(body.wifi.password ?? "").slice(0, 64) }
          : null;
      const { createCompileJob } = await import("./esphome-compiler.mjs");
      const result = await createCompileJob({
        yamlContent: String(body.yamlContent).slice(0, 64000),
        chip: body.chip || "esp32",
        deviceId,
        userId: session.user.id,
        deviceName: body.deviceName || "devforge-device",
        wifiId: typeof body.wifiId === "string" ? body.wifiId : null,
        manualWifi,
      });
      
      json(res, 202, { ...result, jobId: result.id });
      return;
    }
    
    // Migration OTA d'un appareil sous firmware maison : la carte télécharge elle-même le binaire
    // ESPHome compilé, via une URL à jeton unique (15 min, 3 téléchargements max), sans session.
    const otaDownload = path.match(/^\/api\/esphome\/compile\/([^/]+)\/ota\/([A-Za-z0-9_-]{20,64})\.bin$/);
    if (otaDownload && method === "GET") {
      const jobId = decodeURIComponent(otaDownload[1]);
      const grant = migrationGrants.get(otaDownload[2]);
      if (!grant || grant.jobId !== jobId || grant.exp < Date.now() || grant.uses >= 3) {
        json(res, 404, { error: "Lien de mise à jour expiré." });
        return;
      }
      grant.uses += 1;
      const { readFileSync } = await import("node:fs");
      const binPath = join(artifactsDir(), jobId, "firmware.bin");
      if (!existsSync(binPath)) {
        json(res, 404, { error: "Firmware introuvable." });
        return;
      }
      const data = readFileSync(binPath);
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": data.length, "cache-control": "no-store" });
      res.end(data);
      return;
    }

    const firmwareBin = path.match(/^\/api\/esphome\/compile\/([^/]+)\/firmware\.bin$/);
    if (firmwareBin && method === "GET") {
      await requireAuthSession(req);
      const { getCompileJob } = await import("./esphome-compiler.mjs");
      const { readFileSync, statSync } = await import("node:fs");
      const job = await getCompileJob(decodeURIComponent(firmwareBin[1]));
      
      if (!job || !isJobDone(job.status) || !job.bin_path) {
        json(res, 404, { error: "Firmware introuvable." });
        return;
      }
      
      try {
        const binPath = join(artifactsDir(), String(job.id), "firmware.bin");
        const stats = statSync(binPath);
        const data = readFileSync(binPath);
        
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Disposition", `attachment; filename="firmware-${job.id}.bin"`);
        res.setHeader("Content-Length", stats.size);
        res.end(data);
      } catch (error) {
        json(res, 500, { error: "Erreur lecture firmware", details: error.message });
      }
      return;
    }
    
    const firmwareFactory = path.match(/^\/api\/esphome\/compile\/([^/]+)\/firmware\.factory\.bin$/);
    if (firmwareFactory && method === "GET") {
      await requireAuthSession(req);
      const { getCompileJob } = await import("./esphome-compiler.mjs");
      const { readFileSync, statSync, existsSync } = await import("node:fs");
      const job = await getCompileJob(decodeURIComponent(firmwareFactory[1]));
      
      if (!job || !isJobDone(job.status) || !job.bin_path) {
        json(res, 404, { error: "Firmware introuvable." });
        return;
      }
      
      try {
        const factoryPath = join(artifactsDir(), String(job.id), "firmware.factory.bin");
        if (!existsSync(factoryPath)) {
          json(res, 404, { error: "firmware.factory.bin absent (uniquement ESP32)" });
          return;
        }
        
        const stats = statSync(factoryPath);
        const data = readFileSync(factoryPath);
        
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Disposition", `attachment; filename="firmware-factory-${job.id}.bin"`);
        res.setHeader("Content-Length", stats.size);
        res.end(data);
      } catch (error) {
        json(res, 500, { error: "Erreur lecture firmware.factory", details: error.message });
      }
      return;
    }
    
    const manifestJson = path.match(/^\/api\/esphome\/compile\/([^/]+)\/manifest\.json$/);
    if (manifestJson && method === "GET") {
      await requireAuthSession(req);
      const { getCompileJob, chipFamilyOfJob } = await import("./esphome-compiler.mjs");
      const { existsSync } = await import("node:fs");
      const job = await getCompileJob(decodeURIComponent(manifestJson[1]));
      
      if (!job || !isJobDone(job.status) || !job.bin_path) {
        json(res, 404, { error: "Firmware introuvable." });
        return;
      }
      
      const factoryPath = join(artifactsDir(), String(job.id), "firmware.factory.bin");
      const hasFactory = existsSync(factoryPath);
      
      const manifest = {
        name: job.device_id || job.deviceId || `devforge-${job.id}`,
        version: job.completed_at ? new Date(job.completed_at).toISOString().split("T")[0] : "dev",
        home_assistant_domain: "esphome",
        new_install_prompt_erase: true,
        builds: [
          {
            chipFamily: chipFamilyOfJob(job),
            parts: hasFactory
              ? [{ path: `/api/esphome/compile/${job.id}/firmware.factory.bin`, offset: 0 }]
              : [{ path: `/api/esphome/compile/${job.id}/firmware.bin`, offset: job.chip === "esp8266" ? 0 : 0x10000 }],
          },
        ],
      };
      
      json(res, 200, manifest);
      return;
    }
    
    // ===== OTA ESPHome =====
    
    if (path === "/api/esphome/ota" && method === "POST") {
      await requireFleetSession(req);
      const body = await readJson(req);
      const { deviceIp, jobId } = body;
      
      if (!deviceIp || !jobId) {
        json(res, 400, { error: "deviceIp et jobId requis" });
        return;
      }
      
      const { checkedOtaHost } = await import("./esphome-ota.mjs");
      if (!checkedOtaHost(deviceIp)) {
        json(res, 400, { error: "Adresse de l'ESP invalide (IP privée ou nom .local attendu)." });
        return;
      }
      const { getEsphomeJob } = await import("./turso-store.mjs");
      const job = await getEsphomeJob(String(jobId));
      
      if (!job || !isJobDone(String(job.status))) {
        json(res, 404, { error: "Job introuvable ou non terminé" });
        return;
      }
      
      const binPath = join(artifactsDir(), String(job.id), "firmware.bin");
      if (!existsSync(binPath)) {
        json(res, 404, { error: "Firmware bin introuvable" });
        return;
      }
      
      // Récupérer le mot de passe OTA depuis la DB job (chiffré)
      const { decrypt } = await import("./crypto.mjs");
      let otaPassword = "";
      
      const jobResult = await db().execute({
        sql: "SELECT ota_password_encrypted FROM esphome_compile_jobs WHERE id = ?",
        args: [jobId],
      });
      
      if (jobResult.rows.length > 0 && jobResult.rows[0].ota_password_encrypted) {
        try {
          otaPassword = decrypt(String(jobResult.rows[0].ota_password_encrypted));
        } catch {
          console.warn(`[OTA] Impossible de déchiffrer mot de passe OTA pour job ${jobId}`);
        }
      }
      
      // Lancer OTA en arrière-plan avec SSE pour progression
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
      });
      
      const { flashOta, otaWithRetry, isNewFirmware } = await import("./esphome-ota.mjs");
      const { existingSession, probeNativeKey } = await import("./esphome-native.mjs");
      const send = (data) => {
        if (!res.writableEnded) res.write(`data: ${JSON.stringify(data)}\n\n`);
      };
      // Flux gardé ouvert pendant les pauses (vérification, nouvel essai) : commentaire SSE toutes les 15 s.
      const keepAlive = setInterval(() => {
        if (!res.writableEnded) res.write(": ping\n\n");
      }, 15000);
      const deviceId = job.device_id ? String(job.device_id) : "";
      const before = deviceId ? String(existingSession(deviceId)?.deviceInfo?.compilationTime || "") : "";
      const ipv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(String(deviceIp).trim());
      // Après une coupure en fin d'envoi : la carte revient-elle (API native) avec le nouveau firmware ?
      const verify = deviceId && ipv4
        ? async () => {
            const deadline = Date.now() + (Number(process.env.DFESP_OTA_VERIFY_MS) || 150000);
            while (Date.now() < deadline) {
              const probe = await probeNativeKey(deviceId, String(deviceIp).trim(), { timeoutMs: 8000 }).catch(() => null);
              if (probe?.ok && isNewFirmware(probe.info, before, job.started_at || job.created_at)) return true;
              await new Promise((r) => setTimeout(r, 4000));
            }
            return false;
          }
        : undefined;

      try {
        const result = await otaWithRetry({
          send: () =>
            flashOta(deviceIp, binPath, otaPassword || "", (progress, message) => send({ progress, message }), {
              chip: String(job.chip || ""),
            }),
          verify,
          onProgress: (progress, message) => send({ progress, message }),
        });
        send({
          progress: 100,
          message: result.verified ? "✅ OTA terminé : la carte a redémarré avec le nouveau firmware" : "✅ OTA terminé",
          done: true,
          verified: result.verified,
        });
      } catch (error) {
        send({ progress: 0, message: `❌ ${error.message}`, error: true });
      } finally {
        clearInterval(keepAlive);
      }
      
      res.end();
      return;
    }

    json(res, 404, { error: "Adresse inconnue." });
  } catch (error) {
    if (isDbUnavailable(error)) {
      console.error(`[Turso API Error] ${req.method} ${req.url} → 503 base injoignable`, { message: error.message, cause: networkCause(error) });
      json(res, 503, { error: DB_UNAVAILABLE, code: "db-unavailable" }, { "retry-after": "10" });
      return;
    }
    const status = Number(error?.status) || 500;
    const safe = status === 400 || status === 401 || status === 403 || status === 404 || status === 409 || status === 503;
    
    // Journaliser l'erreur côté serveur avec contexte
    console.error(`[Turso API Error] ${req.method} ${req.url} → ${status}`, {
      message: error.message,
      cause: networkCause(error) || undefined,
      stack: error.stack?.split('\n').slice(0, 3).join('\n'),
      safe
    });
    
    const clientMessage = safe 
      ? error.message || "Requête refusée." 
      : "Erreur serveur. Consultez les logs.";
    
    json(res, status, { error: clientMessage });
  }
}

function attachTurso(server) {
  server.middlewares.use(async (req, res, next) => {
    if (handleLegacyRedirect(req, res)) return;
    if (await handleTursoRequest(req, res)) return;
    next();
  });
}

export function tursoApiPlugin() {
  return {
    name: "dfesp-turso-api",
    configureServer(server) {
      attachTurso(server);
    },
    configurePreviewServer(server) {
      attachTurso(server);
    },
  };
}
