#!/usr/bin/env node
/**
 * Compilateur ESPHome intégré
 * 
 * - ESPHome installé via pip dans /opt/esphome-venv
 * - Cache PlatformIO dans /app/.platformio (volume optionnel)
 * - Une compilation à la fois avec timeout
 * - Logs en direct dans la DB
 */

import { spawn } from "node:child_process";
import { mkdir, writeFile, rm, readdir, stat, utimes } from "node:fs/promises";
import { open } from "node:fs/promises";
import { basename, join } from "node:path";
import { existsSync } from "node:fs";
import { randomUUID, randomBytes } from "node:crypto";
import { ensureTurso, db } from "./turso-store.mjs";
import { getAllWifiSecretsDecrypted, getWifiSecret, findDeviceRow } from "./turso-store.mjs";
import { resolveDevforgeComponents, usesDevforgeComponents } from "./shared/esphome-yaml.mjs";
import { includeFilesUsedBy, listLocalComponents, localComponentsDir } from "./esphome-local-components.mjs";
import { BuildTracker, cleanBuildLog } from "./shared/build-progress.mjs";
import { parseEsphomeYaml } from "./shared/esphome-model.mjs";
import {
  INSTANCE_ID,
  LOCK_REFRESH_MS,
  describeLock,
  forceReleaseLock,
  readLock,
  refreshLock,
  releaseLock,
  staleReason,
  tryAcquireLock,
} from "./compile-lock.mjs";

export const ARTIFACTS_DIR = process.env.DFESP_ESPHOME_ARTIFACTS_DIR || "/app/esphome-artifacts";
const ESPHOME_BIN = process.env.ESPHOME_BIN || "/opt/esphome-venv/bin/esphome";
const PLATFORMIO_DIR = process.env.PLATFORMIO_CORE_DIR || "/app/.platformio";
/**
 * Dossier de build STABLE par appareil (<BUILDS_DIR>/<deviceId>) sur le volume persistant :
 * une recompilation du même appareil est incrémentale. Par défaut sous PLATFORMIO_CORE_DIR,
 * le volume déjà monté (aucune configuration supplémentaire côté hébergeur).
 */
export const BUILDS_DIR = process.env.DFESP_ESPHOME_BUILDS_DIR || process.env.DFESP_ESPHOME_WORK_DIR || join(PLATFORMIO_DIR, "esphome-builds");
/** Ancien emplacement éphémère des builds (/tmp/esphome-builds/job-xxx), purgé au démarrage. */
const LEGACY_WORK_DIR = "/tmp/esphome-builds";
/**
 * Cache ESPHome (XDG_CACHE_HOME) : outils ESP-IDF (~2 Go, une fois par version) et ccache commun
 * à tous les appareils. Sans ça, il vit dans ~/.cache du conteneur et disparaît à chaque déploiement.
 */
export const CACHE_DIR = process.env.XDG_CACHE_HOME || process.env.DFESP_ESPHOME_CACHE_DIR || join(PLATFORMIO_DIR, "cache");

/** Environnement des processus ESPHome : caches persistants et ccache partagé (si présent). */
export function buildEnv(extra = {}) {
  return {
    ...process.env,
    PLATFORMIO_CORE_DIR: PLATFORMIO_DIR,
    XDG_CACHE_HOME: CACHE_DIR,
    CCACHE_MAXSIZE: process.env.CCACHE_MAXSIZE || "5G",
    ...extra,
  };
}

/** Clé de dossier sûre pour un appareil (ou un job sans appareil). */
export function buildKeyFor(deviceId, jobId) {
  const raw = deviceId && !String(deviceId).startsWith("anon-") ? String(deviceId) : `_job-${jobId}`;
  return raw.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
}
const COMPILE_TIMEOUT = Number(process.env.ESPHOME_COMPILE_TIMEOUT_MS) || 1200000; // 20 minutes par défaut
/** Watchdog : aucune ligne de log pendant ce délai → processus tué, job en échec. */
const WATCHDOG_MS = Number(process.env.ESPHOME_WATCHDOG_MS) || 300000;
const QUEUE_POLL_MS = Number(process.env.DFESP_QUEUE_POLL_MS) || 2000;
export const LOCK_PATH = join(PLATFORMIO_DIR, ".compile.lock");
export const INTERRUPTED = "Interrompu par une mise à jour de l'application";
export const STALLED = "Bloqué (aucune sortie depuis 5 min)";
const ACTIVE_STATUSES = "('pending', 'compiling', 'queued', 'running')";
const BOOT_AT = new Date().toISOString();

/** Jobs de CETTE instance : en attente du verrou ou en cours (processus ESPHome). */
const active = new Map();
const health = { bootAt: BOOT_AT, instance: INSTANCE_ID, orphansCleaned: 0, staleLockTaken: false };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function killTree(child, signal) {
  try {
    // Groupe de processus (ESPHome lance PlatformIO, gcc…) : on tue tout le groupe.
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      /* déjà terminé */
    }
  }
}

function controller(jobId, deviceId) {
  return {
    jobId,
    deviceId,
    state: "waiting",
    reason: null,
    child: null,
    abort(reason) {
      if (!this.reason) this.reason = reason;
      const child = this.child;
      if (child && child.exitCode === null && child.signalCode === null) {
        killTree(child, "SIGTERM");
        setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) killTree(child, "SIGKILL");
        }, 5000).unref();
      }
    },
  };
}

async function failJob(jobId, message) {
  await db().execute({
    sql: `UPDATE esphome_compile_jobs SET status = 'failed', error = ?, completed_at = ?, wait_json = NULL WHERE id = ? AND status IN ${ACTIVE_STATUSES}`,
    args: [String(message).slice(0, 500), new Date().toISOString(), jobId],
  });
}

/**
 * Au démarrage : tout job « en attente » ou « en cours » d'une autre instance (ancien conteneur
 * blue-green tué) ou antérieur au démarrage passe en échec — l'UI propose « Relancer ».
 * Un verrou abandonné est aussi supprimé tout de suite.
 */
export async function cleanupOrphanJobs() {
  await ensureTurso();
  const result = await db().execute({
    sql: `SELECT id FROM esphome_compile_jobs WHERE status IN ${ACTIVE_STATUSES} AND (instance IS NULL OR instance != ? OR created_at < ?)`,
    args: [INSTANCE_ID, BOOT_AT],
  });
  let cleaned = 0;
  for (const row of result.rows) {
    const id = String(row.id);
    if (active.has(id)) continue;
    await failJob(id, INTERRUPTED);
    cleaned += 1;
    console.log(`♻️  Job ${id} orphelin (instance arrêtée) → échec « ${INTERRUPTED} »`);
  }
  health.orphansCleaned += cleaned;
  const lock = await readLock(LOCK_PATH);
  const reason = lock ? staleReason(lock) : null;
  if (lock && reason) {
    await forceReleaseLock(LOCK_PATH);
    health.staleLockTaken = true;
    console.log(`🔓 Verrou de compilation abandonné supprimé au démarrage (${reason}, job ${lock.jobId || "?"})`);
  }
  return cleaned;
}

// Purger les anciens builds et jobs échoués
async function cleanupOldBuilds() {
  const DAY = 24 * 60 * 60 * 1000;
  // Ancien emplacement éphémère : tout part.
  await rm(LEGACY_WORK_DIR, { recursive: true, force: true }).catch(() => undefined);
  try {
    await mkdir(BUILDS_DIR, { recursive: true });
    const entries = await readdir(BUILDS_DIR, { withFileTypes: true });
    const now = Date.now();
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const buildPath = join(BUILDS_DIR, entry.name);
      const age = now - (await stat(buildPath)).mtimeMs;
      if (entry.name.startsWith("_prewarm-")) continue;
      // Jobs sans appareil (catalogue) : 1 jour. Appareils : 60 jours sans compilation, ou supprimés.
      let remove = entry.name.startsWith("_job-") || entry.name.startsWith("job-") ? age > DAY : age > 60 * DAY;
      if (!remove && !entry.name.startsWith("_")) {
        const row = await db()
          .execute({ sql: "SELECT id FROM devices WHERE id = ?", args: [entry.name] })
          .then((r) => r.rows[0])
          .catch(() => true);
        if (!row) remove = true;
      }
      if (remove) {
        console.log(`🗑️  Purge du dossier de build ${entry.name} (${Math.round(age / 3600000)} h)`);
        await rm(buildPath, { recursive: true, force: true });
      }
    }
  } catch (error) {
    console.error("⚠️  Erreur cleanup builds:", error.message);
  }
}

/**
 * Le dossier de build persiste : on retire ce qui contient les secrets en clair (main.cpp généré
 * avec Wi-Fi, clé API et mot de passe OTA, son objet, les binaires et l'ELF). Seul main.cpp est
 * recompilé la fois suivante, le reste du build reste incrémental.
 */
export async function scrubBuildSecrets(dir) {
  // Uniquement le code de l'APPAREIL (src/main.cpp généré par ESPHome) et ce qui en dérive :
  // surtout pas le main.cpp du cœur Arduino ou des composants gérés.
  const SECRET_PATHS = [
    /(^|\/)\.esphome\/build\/[^/]+\/src\/main\.cpp$/,
    /\/__idf_src\.dir\/main\.cpp\.obj(\.d)?$/,
    /\/esp-idf\/src\/libsrc\.a$/,
    /\/\.pioenvs\/[^/]+\/src\/main\.cpp\.(o|d)$/,
    /\/\.esphome\/build\/[^/]+\/build\/[^/]+\.(bin|elf|map)$/,
    /\/\.pioenvs\/[^/]+\/[^/]+\.(bin|elf|map)$/,
    /(^|\/)secrets\.yaml$/,
    // Configuration validée mise en cache par ESPHome, secrets résolus : revalidée à chaque fois.
    /(^|\/)\.esphome\/storage\/[^/]+\.validated\.json$/,
  ];
  const SKIP = new Set(["managed_components", ".espressif", "bootloader", "partition_table", "esp-idf-components"]);
  let removed = 0;
  async function walk(rel, depth) {
    if (depth > 14) return;
    let entries;
    try {
      entries = await readdir(join(dir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) await walk(path, depth + 1);
      } else if (SECRET_PATHS.some((re) => re.test(`/${path}`))) {
        await rm(join(dir, path), { force: true });
        removed += 1;
      }
    }
  }
  await walk("", 0);
  return removed;
}

// Exécuter au démarrage du module (désactivable pour les tests unitaires)
export const compilerReady = process.env.DFESP_NO_COMPILER_BOOT
  ? Promise.resolve()
  : cleanupOrphanJobs()
      .catch((err) => console.error("⚠️  Nettoyage des jobs orphelins:", err.message))
      .then(() => cleanupOldBuilds())
      .then(() => {
        // Préchauffage en arrière-plan (faible priorité), seulement si le cache est vide.
        if (process.env.DFESP_PREWARM === "0") return;
        // Liste recalculée à chaque démarrage : une puce qu'aucun appareil n'utilise n'est plus préparée.
        void computePrewarmPlan().then((plan) => {
          prewarm.plan = plan;
          console.log(`🔥 Préchauffage prévu : ${plan.map((p) => p.key).join(", ")}`);
        });
        setTimeout(() => void runPrewarm(), Number(process.env.DFESP_PREWARM_DELAY_MS) || 60_000).unref();
      });

// Purger mots de passe des logs de compilation
function sanitizeLogs(logs) {
  return logs
    .replace(/wifi_password:\s*"[^"]*"/g, 'wifi_password: "****"')
    .replace(/password:\s*"[^"]*"/g, 'password: "****"')
    .replace(/api_encryption_key:\s*"[^"]*"/g, 'api_encryption_key: "****"')
    .replace(/ota_password:\s*"[^"]*"/g, 'ota_password: "****"');
}

// Obtenir ou créer secrets ESPHome pour un device
async function getOrCreateDeviceSecrets(deviceId) {
  const { encrypt, decrypt } = await import("./crypto.mjs");
  
  // Chercher secrets existants
  const result = await db().execute({
    sql: "SELECT ota_password_encrypted, api_key_encrypted FROM esphome_device_secrets WHERE device_id = ?",
    args: [deviceId],
  });
  
  if (result.rows.length > 0) {
    const row = result.rows[0];
    return {
      otaPassword: decrypt(String(row.ota_password_encrypted)),
      apiKey: decrypt(String(row.api_key_encrypted)),
    };
  }
  
  // Générer nouveaux secrets
  const apiKey = randomBytes(32).toString("base64");
  const otaPassword = randomBytes(16).toString("hex").substring(0, 16);
  const now = new Date().toISOString();
  
  await db().execute({
    sql: "INSERT INTO esphome_device_secrets (device_id, ota_password_encrypted, api_key_encrypted, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    args: [deviceId, encrypt(otaPassword), encrypt(apiKey), now, now],
  });
  
  return { otaPassword, apiKey };
}

/** Valeur YAML entre guillemets doubles (JSON est un sous-ensemble valide du YAML). */
export function yamlQuote(value) {
  return JSON.stringify(String(value ?? ""));
}

/** Nom ESPHome (esphome: → name:), guillemets optionnels. */
export function esphomeNameOf(yamlContent, fallback = "esphome") {
  const block = String(yamlContent || "").match(/^esphome:\s*\n((?:[ \t]+.*\n?|\s*\n)*)/m);
  const scope = block ? block[1] : String(yamlContent || "");
  const match = scope.match(/^[ \t]+name:\s*["']?([a-zA-Z0-9_-]+)["']?\s*(?:#.*)?$/m);
  return match ? match[1] : fallback;
}

/**
 * Choix du Wi-Fi pour secrets.yaml : réseau saisi à la main (jamais stocké), réseau choisi (wifiId),
 * sinon le réseau de plus haute priorité.
 */
async function resolveWifi(wifiId, manualWifi) {
  if (manualWifi && manualWifi.ssid) return manualWifi;
  if (wifiId) {
    const chosen = await getWifiSecret(wifiId);
    if (chosen) return chosen;
  }
  const wifiSecrets = await getAllWifiSecretsDecrypted();
  return wifiSecrets[0] || { ssid: "DevForge", password: "devforge123" };
}

// Générer secrets.yaml avec Wi-Fi, API et OTA
async function generateSecretsYaml(jobId, deviceId, options = {}) {
  const wifi = await resolveWifi(options.wifiId, options.manualWifi);
  let deviceToken = "";
  try {
    const row = await findDeviceRow(deviceId);
    if (row) deviceToken = String(JSON.parse(String(row.meta || "{}")).deviceToken || "");
  } catch {
    deviceToken = "";
  }
  
  // Obtenir secrets device (réutilisés entre compilations)
  const { otaPassword, apiKey } = await getOrCreateDeviceSecrets(deviceId);
  
  // Stocker référence dans le job pour récupération OTA
  const { encrypt } = await import("./crypto.mjs");
  await db().execute({
    sql: "UPDATE esphome_compile_jobs SET ota_password_encrypted = ?, api_key_encrypted = ?, device_id = ? WHERE id = ?",
    args: [encrypt(otaPassword), encrypt(apiKey), deviceId, jobId],
  });
  
  return `# Secrets générés automatiquement par DevForge
# Ne jamais committer ce fichier

wifi_ssid: ${yamlQuote(wifi.ssid)}
wifi_password: ${yamlQuote(wifi.password)}
api_encryption_key: ${yamlQuote(apiKey)}
ota_password: ${yamlQuote(otaPassword)}
dfesp_device_token: ${yamlQuote(deviceToken || "none")}
`;
}

/**
 * Arrêt (SIGTERM du déploiement blue-green, SIGINT) : les compilations en cours sont arrêtées et
 * marquées « Interrompu par une mise à jour », le verrou est libéré, avant de quitter.
 * Appelé par serve.mjs ; borné dans le temps (le conteneur a ~10 s avant SIGKILL).
 */
export async function shutdownCompiler(reason = INTERRUPTED, timeoutMs = 6000) {
  stopPrewarm();
  const jobs = [...active.values()];
  for (const ctl of jobs) ctl.abort(reason);
  const end = Date.now() + timeoutMs;
  while (active.size && Date.now() < end) await sleep(100);
  for (const ctl of active.values()) {
    await failJob(ctl.jobId, reason).catch(() => undefined);
    await releaseLock(LOCK_PATH, { jobId: ctl.jobId }).catch(() => undefined);
  }
  return jobs.length;
}

// ── Préchauffage : outils et framework compilés une fois, partagés par tous les appareils ──
//
// Cible = « puce:framework » (esp32:arduino, esp32c3:esp-idf, esp8266:arduino). Par défaut, la liste
// vient des appareils enregistrés (YAML ESPHome ou carte choisie au flash) ; sans appareil : esp32 en
// Arduino. DFESP_PREWARM_TARGETS (ex. « esp32,esp32c3:esp-idf ») est prioritaire ; DFESP_PREWARM=0 coupe tout.

/** Puces prises en charge et carte de référence pour le YAML minimal. */
export const PREWARM_CHIPS = {
  esp32: { board: "esp32dev", label: "ESP32" },
  esp32c3: { board: "esp32-c3-devkitm-1", label: "ESP32-C3" },
  esp32s3: { board: "esp32-s3-devkitc-1", label: "ESP32-S3" },
  esp32s2: { board: "esp32-s2-saola-1", label: "ESP32-S2" },
  esp32c6: { board: "esp32-c6-devkitc-1", label: "ESP32-C6" },
  esp32h2: { board: "esp32-h2-devkitm-1", label: "ESP32-H2" },
  esp8266: { board: "d1_mini", label: "ESP8266", esp8266: true },
};
const FRAMEWORK_LABEL = { arduino: "Arduino", "esp-idf": "ESP-IDF" };
const prewarm = { state: "idle", target: null, progress: 0, phase: null, startedAt: null, error: null, targets: {}, plan: [], queue: [], child: null, preempted: false, loop: null };

/** « esp32c3:esp-idf » → { key, chip, framework } (framework par défaut : Arduino), ou null. */
export function parseTarget(raw) {
  const [c, f] = String(raw || "").trim().toLowerCase().split(":");
  const chip = c.replace(/[^a-z0-9]/g, "");
  if (!PREWARM_CHIPS[chip]) return null;
  let framework = (f || "arduino").replace(/^idf$|^espidf$/, "esp-idf");
  if (!FRAMEWORK_LABEL[framework]) return null;
  if (PREWARM_CHIPS[chip].esp8266) framework = "arduino";
  return { key: `${chip}:${framework}`, chip, framework };
}

export function targetLabel(key) {
  const t = parseTarget(key);
  return t ? `${PREWARM_CHIPS[t.chip].label} · ${FRAMEWORK_LABEL[t.framework]}` : key;
}

const prewarmMarker = (key) => join(CACHE_DIR, `devforge-prewarm-${key.replace(":", "-")}.json`);
/** Préparé ? (accepte l'ancien marqueur « devforge-prewarm-esp32.json » = Arduino.) */
function markerExists(key) {
  const t = parseTarget(key);
  if (!t) return false;
  return existsSync(prewarmMarker(t.key)) || (t.framework === "arduino" && existsSync(join(CACHE_DIR, `devforge-prewarm-${t.chip}.json`)));
}

/**
 * Cible d'un appareil, d'après son YAML ESPHome (esp32.board/variant, framework.type), sinon la
 * carte ou la puce choisie au flash. Sur ESP32 sans framework déclaré : ESP-IDF (défaut d'ESPHome).
 */
export function targetOfDevice({ yaml = "", board = "", chip = "" } = {}) {
  if (yaml && yaml.trim()) {
    const m = parseEsphomeYaml(yaml);
    if (m.platform === "esp8266") return parseTarget("esp8266");
    if (m.platform === "esp32") {
      const v = String(m.variant || "ESP32").toLowerCase();
      return parseTarget(`${v}:${m.framework || "esp-idf"}`) || parseTarget(`esp32:${m.framework || "esp-idf"}`);
    }
  }
  const b = `${board} ${chip}`.toLowerCase();
  if (/8266/.test(b)) return parseTarget("esp8266");
  // Assistant DevForge : ESP32 en Arduino.
  for (const v of ["esp32c3", "esp32s3", "esp32s2", "esp32c6", "esp32h2"]) if (b.replace(/[^a-z0-9]/g, "").includes(v)) return parseTarget(`${v}:arduino`);
  return /esp32/.test(b) ? parseTarget("esp32:arduino") : null;
}

/**
 * Famille de puce du manifest de flash (noms esp-web-tools : ESP32, ESP32-C3, ESP32-S3…), d'après
 * le YAML compilé : le flash USB refuse une carte d'une autre famille (ex. firmware C3 sur un S3).
 */
export function chipFamilyOfJob(job) {
  if (String(job?.chip || "") === "esp8266") return "ESP8266";
  const t = targetOfDevice({ yaml: String(job?.yaml_content || ""), chip: String(job?.chip || "") });
  return (t && PREWARM_CHIPS[t.chip]?.label) || "ESP32";
}

/** Liste à préparer, avec la raison : [{ key, source, devices: [noms] }]. */
export async function computePrewarmPlan() {
  const env = process.env.DFESP_PREWARM_TARGETS;
  if (env && env.trim()) {
    const keys = [...new Set(env.split(",").map(parseTarget).filter(Boolean).map((t) => t.key))];
    return keys.map((key) => ({ key, source: "env", devices: [] }));
  }
  const byKey = new Map();
  try {
    const rows = (await db().execute("SELECT name, chip, meta FROM devices ORDER BY name")).rows;
    for (const r of rows) {
      let meta = {};
      try {
        meta = r.meta ? JSON.parse(String(r.meta)) : {};
      } catch {
        /* méta illisible */
      }
      const t = targetOfDevice({ yaml: typeof meta.esphomeYaml === "string" ? meta.esphomeYaml : "", board: String(meta.board || ""), chip: String(r.chip || "") });
      if (!t) continue;
      if (!byKey.has(t.key)) byKey.set(t.key, []);
      byKey.get(t.key).push(String(r.name));
    }
  } catch {
    /* base indisponible : défaut */
  }
  if (!byKey.size) return [{ key: "esp32:arduino", source: "default", devices: [] }];
  return [...byKey.entries()].map(([key, devices]) => ({ key, source: "devices", devices }));
}

/** YAML minimal mais représentatif (Wi-Fi, API chiffrée, OTA, logger) : rien de secret. */
export function prewarmYaml(key) {
  const t = parseTarget(key);
  const c = PREWARM_CHIPS[t.chip];
  const platform = c.esp8266 ? `esp8266:\n  board: ${c.board}\n` : `esp32:\n  board: ${c.board}\n  framework:\n    type: ${t.framework}\n`;
  return `esphome:\n  name: prewarm-${t.chip}-${t.framework === "arduino" ? "ard" : "idf"}\n${platform}logger:\napi:\n  encryption:\n    key: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="\nota:\n  - platform: esphome\n    password: "prewarm"\nwifi:\n  ssid: "prewarm"\n  password: "prewarm-password"\nsensor:\n  - platform: uptime\n    name: Uptime\n`;
}

/** Compilation « à chaud » pour cette puce (puce seule ou clé puce:framework) ? */
export async function isPrewarmed(chipOrKey) {
  const raw = String(chipOrKey || "").toLowerCase();
  if (raw.includes(":")) return markerExists(raw);
  const chip = raw.replace(/[^a-z0-9]/g, "");
  return ["arduino", "esp-idf"].some((f) => markerExists(`${chip}:${f}`));
}

export function prewarmStatus() {
  const targets = {};
  const keys = new Set([...prewarm.plan.map((p) => p.key), ...Object.keys(prewarm.targets)]);
  for (const key of keys) {
    const plan = prewarm.plan.find((p) => p.key === key);
    let st = prewarm.targets[key] || null;
    if ((!st || st.status === "todo") && markerExists(key)) st = { status: "done" };
    targets[key] = { label: targetLabel(key), source: plan?.source || "manual", devices: plan?.devices || [], ...(st || { status: "todo" }) };
  }
  return {
    enabled: process.env.DFESP_PREWARM !== "0",
    state: prewarm.state,
    target: prewarm.target,
    targetLabel: prewarm.target ? targetLabel(prewarm.target) : null,
    progress: Math.round(prewarm.progress),
    // Code d'avancement (traduit côté client) : waiting | preparing | phase:<id de phase>.
    detailCode: prewarm.state === "waiting" ? "waiting" : prewarm.phase ? `phase:${prewarm.phase}` : prewarm.state === "running" ? "preparing" : null,
    startedAt: prewarm.startedAt,
    error: prewarm.error,
    targets,
    cacheDir: CACHE_DIR,
    buildsDir: BUILDS_DIR,
    ccache: Boolean(whichSync("ccache")),
  };
}

function whichSync(bin) {
  for (const dir of String(process.env.PATH || "").split(":")) if (dir && existsSync(join(dir, bin))) return join(dir, bin);
  return null;
}

/**
 * Jobs utilisateur annoncés (dès la création, avant toute écriture en base) et pas encore terminés.
 * Le préchauffage ne prend jamais le verrou tant qu'il y en a un : sans cela, il pouvait le prendre
 * entre la création du job et son entrée dans `active`, et la compilation attendait derrière lui.
 */
const userDemand = new Set();
const userWaiting = () => active.size > 0 || userDemand.size > 0;
export const isPrewarmOwner = (holder) => Boolean(holder && String(holder.jobId || "").startsWith("prewarm-"));

/** Un vrai job arrive : le préchauffage s'arrête tout de suite et rend le verrou. */
function preemptPrewarm() {
  if (prewarm.state !== "running") return;
  // Pas encore lancé (préparation du dossier) : il verra la demande et rendra la main.
  prewarm.preempted = true;
  if (!prewarm.child) return;
  prewarm.preempted = true;
  console.log(`⏸️  Préchauffage ${prewarm.target} interrompu : une compilation utilisateur est prioritaire`);
  killTree(prewarm.child, "SIGTERM");
  const child = prewarm.child;
  setTimeout(() => child.exitCode === null && child.signalCode === null && killTree(child, "SIGKILL"), 5000).unref();
}

async function prewarmOne(key) {
  const owner = { jobId: `prewarm-${key.replace(":", "-")}`, deviceId: null };
  for (;;) {
    // Jamais devant un job utilisateur : on attend qu'aucun ne soit actif ici, puis le verrou.
    prewarm.state = "waiting";
    prewarm.phase = null;
    while (userWaiting()) await sleep(5000);
    // Un job utilisateur vient peut-être de remplir le cache de cette puce.
    if (markerExists(key) && prewarm.targets[key]?.status !== "forced") return true;
    const lock = await tryAcquireLock(LOCK_PATH, owner);
    if (!lock.ok || userWaiting()) {
      if (lock.ok) await releaseLock(LOCK_PATH, owner);
      await sleep(5000);
      continue;
    }
    const dir = join(BUILDS_DIR, `_prewarm-${key.replace(":", "-")}`);
    const refresher = setInterval(() => void refreshLock(LOCK_PATH, owner).catch(() => undefined), LOCK_REFRESH_MS);
    refresher.unref?.();
    const started = Date.now();
    prewarm.state = "running";
    prewarm.preempted = false;
    prewarm.progress = 0;
    let logs = "";
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "config.yaml"), prewarmYaml(key));
      const tracker = new BuildTracker({ chip: parseTarget(key).chip }, started);
      const nice = whichSync("nice");
      const [cmd, args] = nice ? [nice, ["-n", "19", ESPHOME_BIN, "compile", "config.yaml"]] : [ESPHOME_BIN, ["compile", "config.yaml"]];
      if (prewarm.preempted || userWaiting()) {
        prewarm.preempted = true;
        continue; // une compilation est arrivée pendant la préparation : on rend le verrou
      }
      const child = spawn(cmd, args, { cwd: dir, detached: true, env: buildEnv() });
      prewarm.child = child;
      const onData = (d) => {
        logs = (logs + d.toString()).slice(-400000);
      };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      const ticker = setInterval(() => {
        const snap = tracker.update(logs, Date.now());
        prewarm.progress = snap.globalProgress;
        prewarm.phase = snap.phase;
      }, 2000);
      const timeout = setTimeout(() => killTree(child, "SIGKILL"), 45 * 60_000);
      const code = await new Promise((resolve) => child.on("close", resolve));
      clearInterval(ticker);
      clearTimeout(timeout);
      prewarm.child = null;
      if (prewarm.preempted) continue; // relancé quand la voie est libre (le cache garde l'acquis)
      const durationSec = Math.round((Date.now() - started) / 1000);
      if (code !== 0) {
        const line = tracker.update(logs, Date.now(), "failed").errorLine || `code ${code}`;
        prewarm.targets[key] = { status: "failed", error: sanitizeLogs(line).slice(0, 300), durationSec, at: new Date().toISOString() };
        console.error(`⚠️  Préchauffage ${key} échoué : ${line}`);
        return false;
      }
      await markPrewarmed(key, { durationSec });
      console.log(`🔥 Outils ${key} prêts en ${durationSec} s (cache partagé)`);
      return true;
    } finally {
      clearInterval(refresher);
      prewarm.child = null;
      await releaseLock(LOCK_PATH, owner).catch(() => undefined);
      // Seuls le cache et les outils comptent : le build d'exemple est supprimé.
      if (!prewarm.preempted) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

async function markPrewarmed(key, extra = {}) {
  const done = { status: "done", at: new Date().toISOString(), ...extra };
  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(prewarmMarker(key), JSON.stringify(done));
  prewarm.targets[key] = done;
}

function startPrewarmLoop() {
  if (prewarm.loop) return;
  prewarm.startedAt = new Date().toISOString();
  prewarm.error = null;
  prewarm.loop = (async () => {
    while (prewarm.queue.length) {
      const key = prewarm.queue.shift();
      if (markerExists(key) && prewarm.targets[key]?.status !== "forced") continue;
      prewarm.target = key;
      const forced = prewarm.targets[key]?.status === "forced";
      prewarm.targets[key] = { status: forced ? "forced" : "running" };
      try {
        await prewarmOne(key);
      } catch (err) {
        prewarm.targets[key] = { status: "failed", error: err.message };
      }
    }
    prewarm.state = "idle";
    prewarm.target = null;
    prewarm.progress = 0;
    prewarm.phase = null;
    prewarm.loop = null;
  })();
}

/**
 * Prépare les cibles absentes du cache (ou toutes avec force). Ne bloque pas. Sans `targets`,
 * la liste est recalculée (appareils enregistrés, DFESP_PREWARM_TARGETS, sinon esp32 Arduino).
 */
export async function runPrewarm({ force = false, targets = null } = {}) {
  if (process.env.DFESP_PREWARM === "0" && !force) return prewarmStatus();
  if (!targets) {
    prewarm.plan = await computePrewarmPlan();
    targets = prewarm.plan.map((p) => p.key);
  }
  const keys = targets.map(parseTarget).filter(Boolean).map((t) => t.key);
  for (const key of keys) {
    if (!force && markerExists(key)) continue;
    if (prewarm.queue.includes(key) || prewarm.target === key) continue;
    prewarm.queue.push(key);
    prewarm.targets[key] = { status: force ? "forced" : "todo" };
  }
  if (prewarm.queue.length) startPrewarmLoop();
  return prewarmStatus();
}

/**
 * Nouvel appareil (création, premier flash) : si sa puce n'est pas encore préparée, on la met en
 * file en arrière-plan (elle passera après le job utilisateur, quasi gratuitement si ce job a
 * déjà rempli le cache).
 */
export async function prewarmForDevice(info) {
  if (process.env.DFESP_PREWARM === "0") return null;
  if (process.env.DFESP_PREWARM_TARGETS && process.env.DFESP_PREWARM_TARGETS.trim()) return null;
  const t = targetOfDevice(info);
  if (!t || markerExists(t.key)) return null;
  prewarm.plan = await computePrewarmPlan();
  if (!prewarm.plan.some((p) => p.key === t.key)) prewarm.plan.push({ key: t.key, source: "devices", devices: info.name ? [info.name] : [] });
  console.log(`🔥 Puce ${t.key} encore inconnue : préchauffage en arrière-plan`);
  await runPrewarm({ targets: [t.key] });
  return t.key;
}

/** Arrêt : le préchauffage est simplement abandonné (il reprendra au prochain démarrage). */
function stopPrewarm() {
  prewarm.queue.length = 0;
  if (prewarm.child) {
    prewarm.preempted = true;
    killTree(prewarm.child, "SIGKILL");
  }
}

/** Annule un job (bouton Annuler, relance du même appareil). */
export async function cancelCompileJob(jobId, reason = "Annulé") {
  const ctl = active.get(jobId);
  if (ctl) {
    ctl.abort(reason);
    if (ctl.state === "waiting") await failJob(jobId, reason).catch(() => undefined);
    return true;
  }
  const row = (await db().execute({ sql: `SELECT id FROM esphome_compile_jobs WHERE id = ? AND status IN ${ACTIVE_STATUSES}`, args: [jobId] })).rows[0];
  if (!row) return false;
  await failJob(jobId, reason);
  return true;
}

/** Déblocage administrateur : libère le verrou, puis annule les jobs orphelins (hors jobs vivants ici). */
export async function unlockCompilations() {
  const lock = await forceReleaseLock(LOCK_PATH);
  if (lock) console.log(`🔓 Verrou de compilation libéré par un administrateur (job ${lock.jobId || "?"})`);
  const rows = (await db().execute(`SELECT id FROM esphome_compile_jobs WHERE status IN ${ACTIVE_STATUSES}`)).rows;
  let cancelled = 0;
  for (const row of rows) {
    const id = String(row.id);
    if (active.has(id)) continue;
    await failJob(id, "Débloqué par un administrateur");
    cancelled += 1;
  }
  return { lockReleased: Boolean(lock), cancelled };
}

function parseJson(text) {
  try {
    return text ? JSON.parse(String(text)) : null;
  } catch {
    return null;
  }
}

/** Verrou + file d'attente + jobs récents (GET /api/esphome/compile/status). */
export async function compileStatus() {
  await ensureTurso();
  const lock = describeLock(await readLock(LOCK_PATH));
  const rows = (
    await db().execute({
      sql: `
      SELECT j.id, j.device_id, j.status, j.progress, j.error, j.created_at, j.started_at, j.completed_at, j.instance, j.wait_json, j.progress_json, d.name AS device_name
      FROM esphome_compile_jobs j LEFT JOIN devices d ON d.id = j.device_id
      WHERE j.status IN ${ACTIVE_STATUSES} OR j.created_at >= ?
      ORDER BY j.created_at DESC LIMIT 12`,
      args: [new Date(Date.now() - 86_400_000).toISOString()],
    })
  ).rows;
  const jobs = rows.map((r) => {
    const info = parseJson(r.progress_json);
    const status = String(r.status) === "completed" ? "success" : String(r.status);
    return {
      id: String(r.id),
      deviceId: r.device_id ? String(r.device_id) : null,
      deviceName: r.device_name ? String(r.device_name) : null,
      status,
      progress: Math.round(Number(info?.globalProgress ?? r.progress ?? 0)),
      phase: info?.phase || null,
      error: r.error ? String(r.error) : null,
      createdAt: r.created_at ? String(r.created_at) : null,
      startedAt: r.started_at ? String(r.started_at) : null,
      completedAt: r.completed_at ? String(r.completed_at) : null,
      waiting: status === "pending" ? parseJson(r.wait_json) : null,
      oldVersion: String(r.created_at || "") < BOOT_AT,
      local: active.has(String(r.id)),
    };
  });
  return { instance: INSTANCE_ID, prewarm: prewarmStatus(), lock, queue: jobs.filter((j) => j.status === "pending" || j.status === "compiling"), jobs };
}

/** Version d'ESPHome réellement utilisée pour compiler (« esphome version », lue une fois). */
let esphomeVersionP = null;
export function esphomeVersion() {
  esphomeVersionP ||= new Promise((resolveV) => {
    if (!existsSync(ESPHOME_BIN)) return resolveV(null);
    let out = "";
    const p = spawn(ESPHOME_BIN, ["version"], { stdio: ["ignore", "pipe", "ignore"] });
    const timer = setTimeout(() => p.kill("SIGKILL"), 20000);
    p.stdout.on("data", (d) => (out += d));
    p.on("error", () => resolveV(null));
    p.on("close", () => {
      clearTimeout(timer);
      resolveV(/(\d{4}\.\d+\.\d+\S*)/.exec(out)?.[1] || null);
    });
  });
  return esphomeVersionP;
}

/** Résumé public (sans détail des jobs) pour /api/health. */
export async function compilerHealth() {
  const lock = await readLock(LOCK_PATH).catch(() => null);
  const p = prewarmStatus();
  return {
    bootAt: health.bootAt,
    // Sans attendre (Python lent à démarrer) : null au tout premier appel, puis la version.
    esphomeVersion: await Promise.race([esphomeVersion(), new Promise((r) => setTimeout(() => r(null), 300))]),
    orphansCleaned: health.orphansCleaned,
    staleLockTaken: health.staleLockTaken,
    active: active.size,
    lockHeld: Boolean(lock),
    cache: { ccache: p.ccache, persistent: CACHE_DIR.startsWith(PLATFORMIO_DIR) || Boolean(process.env.XDG_CACHE_HOME), prewarm: p.state, current: p.target, planned: Object.entries(p.targets).map(([k, v]) => ({ target: k, status: v.status, source: v.source, devices: v.devices.length })), ready: Object.entries(p.targets).filter(([, v]) => v.status === "done").map(([k]) => k) },
  };
}

export async function createCompileJob(options) {
  await ensureTurso();
  
  const {
    yamlContent,
    chip = "esp32",
    userId = null,
    deviceId = null,
    deviceName = "devforge-device",
    wifiId = null,
    manualWifi = null,
  } = options;
  
  const id = `job-${randomUUID()}`;
  const now = new Date().toISOString();
  // Annoncé tout de suite (synchrone) : le préchauffage cède la place avant même l'écriture en base.
  userDemand.add(id);
  preemptPrewarm();

  await db().execute({
    sql: `
      INSERT INTO esphome_compile_jobs
      (id, device_id, user_id, yaml_content, chip, status, progress, created_at, instance)
      VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?)
    `,
    args: [id, deviceId, userId, yamlContent, chip, now, INSTANCE_ID],
  }).catch((err) => {
    userDemand.delete(id);
    throw err;
  });
  // Pas de préchauffage de la puce ici : ce job remplit lui-même le cache de ses outils.

  // Un seul job actif par appareil : relancer annule proprement le précédent.
  if (deviceId) {
    const previous = (
      await db().execute({ sql: `SELECT id FROM esphome_compile_jobs WHERE device_id = ? AND id != ? AND status IN ${ACTIVE_STATUSES}`, args: [deviceId, id] })
    ).rows;
    for (const row of previous) await cancelCompileJob(String(row.id), "Remplacé par une nouvelle compilation");
  }
  
  // Lancer la compilation en arrière-plan
  void compileInBackground(id, yamlContent, chip, { wifiId, manualWifi }, deviceId);
  
  return { id, status: "pending" };
}

export async function getCompileJob(id) {
  await ensureTurso();
  
  const result = await db().execute({
    sql: "SELECT * FROM esphome_compile_jobs WHERE id = ?",
    args: [id],
  });
  
  if (result.rows.length === 0) return null;
  
  const row = result.rows[0];
  return {
    id: String(row.id),
    device_id: row.device_id ? String(row.device_id) : null,
    chip: row.chip ? String(row.chip) : "esp32",
    status: String(row.status),
    progress: Number(row.progress || 0),
    logs: row.logs ? String(row.logs) : null,
    error: row.error ? String(row.error) : null,
    bin_path: row.bin_path ? String(row.bin_path) : null,
    bin_size: row.bin_size ? Number(row.bin_size) : null,
    started_at: row.started_at ? String(row.started_at) : null,
    completed_at: row.completed_at ? String(row.completed_at) : null,
    created_at: String(row.created_at),
  };
}

async function holderInfo(holder) {
  if (!holder) return null;
  let deviceName = null;
  if (holder.deviceId) {
    const row = await findDeviceRow(String(holder.deviceId)).catch(() => null);
    deviceName = row ? String(row.name) : null;
  }
  const since = Date.parse(holder.acquiredAt || "");
  return {
    holderJobId: holder.jobId || null,
    holderDeviceId: holder.deviceId || null,
    holderDeviceName: deviceName,
    holderSinceSec: Number.isFinite(since) ? Math.max(0, Math.round((Date.now() - since) / 1000)) : null,
  };
}

async function compileInBackground(jobId, yamlContent, chip, secretsOptions = {}, deviceId = null) {
  const owner = { jobId, deviceId };
  const ctl = controller(jobId, deviceId);
  active.set(jobId, ctl);
  let refresher = null;
  try {
    // File d'attente explicite : un seul build à la fois sur le cache PlatformIO partagé.
    const waitingSince = new Date().toISOString();
    for (;;) {
      if (ctl.reason) throw new Error(ctl.reason);
      const attempt = await tryAcquireLock(LOCK_PATH, owner);
      if (attempt.ok) break;
      // Un préchauffage ne fait jamais attendre un utilisateur : il est interrompu (le cache garde l'acquis).
      if (isPrewarmOwner(attempt.holder)) preemptPrewarm();
      const info = await holderInfo(attempt.holder);
      await db()
        .execute({
          sql: "UPDATE esphome_compile_jobs SET wait_json = ? WHERE id = ? AND status = 'pending'",
          args: [JSON.stringify({ ...info, waitingSince }), jobId],
        })
        .catch(() => undefined);
      await sleep(QUEUE_POLL_MS);
    }
    ctl.state = "running";
    await db().execute({ sql: "UPDATE esphome_compile_jobs SET wait_json = NULL WHERE id = ?", args: [jobId] }).catch(() => undefined);
    console.log(`🔒 Verrou de compilation pris par ${jobId} (${INSTANCE_ID})`);
    refresher = setInterval(() => void refreshLock(LOCK_PATH, owner).catch(() => undefined), LOCK_REFRESH_MS);
    refresher.unref?.();
    await compile(jobId, yamlContent, chip, secretsOptions, ctl);
  } catch (error) {
    console.error(`❌ Compilation ${jobId} interrompue:`, error.message);
    await failJob(jobId, ctl.reason || error.message || "Erreur").catch(() => undefined);
  } finally {
    if (refresher) clearInterval(refresher);
    if (await releaseLock(LOCK_PATH, owner).catch(() => false)) console.log(`🔓 Verrou de compilation libéré (${jobId})`);
    active.delete(jobId);
    userDemand.delete(jobId);
  }
}

/**
 * Binaires produits : PlatformIO (.pioenvs/<nom>/firmware.bin, ESP8266 et anciennes versions)
 * ou ESP-IDF natif d'ESPHome ≥ 2025 (build/firmware.ota.bin + build/firmware.factory.bin).
 */
export function findFirmware(projectDir, deviceName) {
  const pio = join(projectDir, ".pioenvs", deviceName);
  const idf = join(projectDir, "build");
  const appCandidates = [join(pio, "firmware.bin"), join(idf, "firmware.ota.bin"), join(idf, `${deviceName}.bin`)];
  const factoryCandidates = [join(pio, "firmware.factory.bin"), join(idf, "firmware.factory.bin")];
  const firmwarePath = appCandidates.find((p) => existsSync(p)) || appCandidates[0];
  const factoryPath = factoryCandidates.find((p) => existsSync(p)) || factoryCandidates[0];
  return { firmwarePath, factoryPath };
}

/**
 * YAML réellement compilé : la référence neutre aux composants maison (devforge://components,
 * ou l'ancienne github://bobdivx/devforge-esp) devient une source locale vers le dossier embarqué.
 * Le YAML stocké n'est pas modifié. Aucun appel réseau vers GitHub pour ces composants.
 */
export function yamlForBuild(yamlContent) {
  if (!usesDevforgeComponents(yamlContent)) return yamlContent;
  const dir = localComponentsDir();
  if (!dir || !listLocalComponents(dir).length) {
    throw new Error("Composants DevForge introuvables dans l'image (/app/esphome-components) : reconstruisez l'image Docker.");
  }
  return resolveDevforgeComponents(yamlContent, dir);
}

/**
 * Repères du build précédent pour estimer la progression : nombre de fichiers compilés (max des
 * derniers builds réussis du même appareil, sinon de la même plateforme) et durée du dernier build.
 */
export async function previousBuildHints(deviceId, chip) {
  const rows = async (where, args) =>
    (
      await db().execute({
        sql: `SELECT progress_json, started_at, completed_at FROM esphome_compile_jobs
              WHERE status IN ('success', 'completed') AND ${where} ORDER BY completed_at DESC LIMIT 5`,
        args,
      })
    ).rows;
  const deviceRows = deviceId ? await rows("device_id = ?", [deviceId]) : [];
  let found = deviceRows;
  if (!found.length) found = await rows("chip = ?", [chip]);
  const counts = found
    .map((r) => {
      try {
        return Number(JSON.parse(String(r.progress_json || "{}")).compiledCount || 0);
      } catch {
        return 0;
      }
    })
    .filter((n) => n > 0);
  const durationOf = (r) => (r && r.started_at && r.completed_at ? (Date.parse(String(r.completed_at)) - Date.parse(String(r.started_at))) / 1000 : null);
  const valid = (d) => d && d > 0 && d < 7200;
  const anyForChip = found.length ? true : (await rows("chip = ?", [chip])).length > 0;
  // Compilation « à chaud » : dossier de l'appareil déjà construit, ou ccache préparé pour la puce.
  const deviceDir = deviceId ? join(BUILDS_DIR, buildKeyFor(deviceId, "")) : null;
  const incremental = Boolean(deviceDir && existsSync(join(deviceDir, ".esphome", "build")));
  const warm = incremental || (await isPrewarmed(chip));
  let duration = durationOf(found[0]);
  const sameDevice = Boolean(deviceId && found.length && found === deviceRows);
  if (warm) {
    // À chaud, une durée de build à froid n'est pas la bonne référence : même appareil → la plus
    // courte récente (incrémental) ; même puce → la médiane des builds récents plausibles.
    const durations = found.map(durationOf).filter(valid).filter((d) => sameDevice || d >= 15).sort((x, y) => x - y);
    if (durations.length) duration = sameDevice ? durations[0] : durations[Math.floor((durations.length - 1) / 2)];
    else if (!incremental) duration = null;
  }
  return {
    estimatedFiles: counts.length ? Math.max(...counts) : null,
    previousDurationSec: valid(duration) ? Math.round(duration) : null,
    firstBuildHint: !anyForChip && !warm,
    warm,
    incremental,
  };
}

/** Logs stockés : nettoyés (ANSI, \r, séries de progression regroupées), sans secrets, bornés. */
export function storedLogs(raw) {
  return sanitizeLogs(cleanBuildLog(raw, 600).join("\n")).slice(-40000);
}

async function compile(jobId, yamlContent, chip, secretsOptions = {}, ctl = controller(jobId, null)) {
  await ensureTurso();
  const connection = db();
  
  const now = new Date().toISOString();
  
  // Dossier de build stable de l'appareil (incrémental d'une compilation à l'autre).
  const jobRow = await connection.execute({ sql: "SELECT device_id FROM esphome_compile_jobs WHERE id = ?", args: [jobId] });
  const buildDir = join(BUILDS_DIR, buildKeyFor(jobRow.rows[0]?.device_id || null, jobId));
  await mkdir(buildDir, { recursive: true });
  const nowDate = new Date();
  await utimes(buildDir, nowDate, nowDate).catch(() => undefined);

  // Créer le fichier de config
  const configPath = join(buildDir, "config.yaml");
  await writeFile(configPath, yamlForBuild(yamlContent));
  // `esphome: includes:` livrés avec l'app (ex. matelas365.h) : à côté de config.yaml.
  for (const f of includeFilesUsedBy(yamlContent)) await writeFile(join(buildDir, f.path), f.data);
  
  // Générer secrets.yaml côté serveur avec Wi-Fi + API + OTA (par device)
  const secretsPath = join(buildDir, "secrets.yaml");
  
  // Récupérer device_id du job
  const jobResult = await connection.execute({
    sql: "SELECT device_id FROM esphome_compile_jobs WHERE id = ?",
    args: [jobId],
  });
  
  const deviceId = jobResult.rows[0]?.device_id || `anon-${jobId}`;
  const secretsContent = await generateSecretsYaml(jobId, String(deviceId), secretsOptions);
  await writeFile(secretsPath, secretsContent);
  
  // Marquer comme démarré
  await connection.execute({
    sql: "UPDATE esphome_compile_jobs SET status = 'compiling', started_at = ?, progress = 10 WHERE id = ? AND status = 'pending'",
    args: [now, jobId],
  });
  
  let logs = "";
  let binPath = null;
  let binSize = null;
  const hints = await previousBuildHints(deviceId && !String(deviceId).startsWith("anon-") ? String(deviceId) : null, chip).catch(() => ({}));
  const tracker = new BuildTracker({ chip, ...hints }, Date.now());
  let snapshot = tracker.update("", Date.now());
  
  try {
    if (ctl.reason) throw new Error(ctl.reason);
    // Lancer ESPHome compile (groupe de processus à part : on peut tuer PlatformIO avec).
    const esphome = spawn(ESPHOME_BIN, ["compile", configPath], {
      cwd: buildDir,
      detached: true,
      env: buildEnv(),
    });
    ctl.child = esphome;

    // Timeout global (20 min) et watchdog (aucune sortie pendant 5 min).
    const timeout = setTimeout(() => {
      console.log(`⏱️  Timeout compilation ${jobId} après ${COMPILE_TIMEOUT / 1000}s`);
      ctl.abort(`Délai dépassé (${Math.round(COMPILE_TIMEOUT / 60000)} min)`);
    }, COMPILE_TIMEOUT);
    let lastOutputAt = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - lastOutputAt > WATCHDOG_MS) {
        console.log(`🐕 Watchdog : aucune sortie de ${jobId} depuis ${Math.round(WATCHDOG_MS / 1000)} s → arrêt`);
        ctl.abort(WATCHDOG_MS === 300000 ? STALLED : `Bloqué (aucune sortie depuis ${Math.round(WATCHDOG_MS / 1000)} s)`);
      }
    }, Math.min(5000, Math.max(200, WATCHDOG_MS / 4)));

    // Capturer logs (ESPHome écrit surtout sur stderr) et les pousser en base toutes les 2 s
    const append = (data) => {
      lastOutputAt = Date.now();
      logs += data.toString();
      // Borne mémoire : on garde la fin (le début utile — config, toolchain — est déjà analysé).
      if (logs.length > 4_000_000) logs = logs.slice(-3_000_000);
    };
    esphome.stdout.on("data", append);
    esphome.stderr.on("data", append);
    let flushed = -1;
    const flusher = setInterval(() => {
      snapshot = tracker.update(logs, Date.now());
      if (logs.length === flushed && snapshot.etaSec == null) return;
      flushed = logs.length;
      void connection
        .execute({
          sql: "UPDATE esphome_compile_jobs SET logs = ?, progress = ?, progress_json = ? WHERE id = ? AND status = 'compiling'",
          args: [storedLogs(logs), Math.round(snapshot.globalProgress), JSON.stringify(snapshot), jobId],
        })
        .catch(() => undefined);
    }, 1500);
    
    // Attendre la fin
    const exitCode = await new Promise((resolve) => {
      esphome.on("close", resolve);
      esphome.on("error", () => resolve(-1));
    });
    
    clearTimeout(timeout);
    clearInterval(flusher);
    clearInterval(watchdog);
    ctl.child = null;

    if (ctl.reason) throw new Error(ctl.reason);
    if (exitCode !== 0) {
      throw new Error(`ESPHome compile failed with code ${exitCode}`);
    }
    
    // Trouver le binaire généré (PlatformIO le met dans .pioenvs/<name>/)
    // Extraire le nom du device depuis la config
    const deviceName = esphomeNameOf(yamlContent, chip);
    
    const { firmwarePath, factoryPath } = findFirmware(join(buildDir, ".esphome", "build", deviceName), deviceName);
    
    try {
      const { stat, copyFile } = await import("node:fs/promises");
      const stats = await stat(firmwarePath);
      binSize = stats.size;
      
      // Créer dossier artefacts persistant
      await mkdir(ARTIFACTS_DIR, { recursive: true });
      const artifactDir = join(ARTIFACTS_DIR, jobId);
      await mkdir(artifactDir, { recursive: true });
      
      // Copier binaires dans artefacts (persistant)
      await copyFile(firmwarePath, join(artifactDir, "firmware.bin"));
      binPath = join(artifactDir, "firmware.bin");
      
      // Copier aussi firmware.factory.bin si disponible (pour Web Serial)
      try {
        await copyFile(factoryPath, join(artifactDir, "firmware.factory.bin"));
      } catch {
        // factory.bin optionnel
      }
      
      // Le build reste en place (incrémental) ; un job sans appareil ne sert qu'une fois.
      if (basename(buildDir).startsWith("_job-")) await rm(buildDir, { recursive: true, force: true });

    } catch (error) {
      throw new Error(`Firmware binary not found: ${error.message}`);
    }
    
    // Secrets effacés et cache marqué AVANT d'annoncer le succès (l'interface et les tests lisent le statut).
    await rm(join(buildDir, "secrets.yaml"), { force: true }).catch(() => undefined);
    await scrubBuildSecrets(buildDir).catch(() => undefined);
    // Une compilation réussie remplit le cache de sa puce : inutile de la préchauffer ensuite.
    const builtTarget = targetOfDevice({ yaml: yamlContent, chip });
    if (builtTarget && !markerExists(builtTarget.key)) await markPrewarmed(builtTarget.key, { by: "build" }).catch(() => undefined);

    // Logs nettoyés et sans mots de passe, progression finale (tailles RAM / flash).
    snapshot = tracker.update(logs, Date.now(), "success");
    const completedAt = new Date().toISOString();
    await connection.execute({
      sql: `
        UPDATE esphome_compile_jobs 
        SET status = 'success', progress = 100, logs = ?, bin_path = ?, bin_size = ?, completed_at = ?, progress_json = ?
        WHERE id = ?
      `,
      args: [storedLogs(logs), binPath, binSize, completedAt, JSON.stringify(snapshot), jobId],
    });
    
    console.log(`✅ Compilation ${jobId} terminée (${binSize} octets)`);
    
  } catch (error) {
    snapshot = tracker.update(logs, Date.now(), "failed");
    const completedAt = new Date().toISOString();
    // Message lisible : la ligne d'erreur pertinente (C++ ou config) plutôt que le code de sortie.
    const message = ctl.reason || (snapshot.errorLine ? sanitizeLogs(snapshot.errorLine).slice(0, 400) : error.message);
    await connection.execute({
      sql: `
        UPDATE esphome_compile_jobs 
        SET status = 'failed', progress = ?, logs = ?, error = ?, completed_at = ?, progress_json = ?
        WHERE id = ? AND status IN ${ACTIVE_STATUSES}
      `,
      args: [Math.round(snapshot.globalProgress), storedLogs(logs), message, completedAt, JSON.stringify(snapshot), jobId],
    });
    
    console.error(`❌ Compilation ${jobId} échouée:`, error.message);
  } finally {
    // Supprimer secrets.yaml et le code généré qui contient les secrets (sécurité), même en cas d'échec
    await rm(join(buildDir, "secrets.yaml"), { force: true }).catch(() => undefined);
    await scrubBuildSecrets(buildDir).catch(() => undefined);
  }
}

// CLI: compiler un fichier YAML
if (import.meta.url === `file://${process.argv[1]}`) {
  const yamlPath = process.argv[2];
  if (!yamlPath) {
    console.error("Usage: node esphome-compiler.mjs <config.yaml>");
    process.exit(1);
  }
  
  const { readFile } = await import("node:fs/promises");
  const yamlContent = await readFile(yamlPath, "utf-8");
  const chip = yamlContent.match(/platform:\s*(ESP\d+)/i)?.[1]?.toLowerCase() || "esp32";
  
  console.log(`🚀 Compilation de ${yamlPath} (${chip})...`);
  const job = await createCompileJob({ yamlContent, chip });
  console.log(`📝 Job ID: ${job.id}`);
  
  // Attendre la fin
  let lastStatus = "pending";
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const status = await getCompileJob(job.id);
    
    if (status.status !== lastStatus) {
      console.log(`📊 Status: ${status.status} (${status.progress}%)`);
      lastStatus = status.status;
    }
    
    if (status.status === "success") {
      console.log(`✅ Compilation réussie !`);
      console.log(`   Binaire: ${status.bin_path} (${status.bin_size} octets)`);
      process.exit(0);
    }
    
    if (status.status === "failed") {
      console.log(`❌ Compilation échouée: ${status.error}`);
      if (status.logs) {
        console.log("\nLogs:");
        console.log(status.logs.split("\n").slice(-20).join("\n"));
      }
      process.exit(1);
    }
  }
}

export { compile };
