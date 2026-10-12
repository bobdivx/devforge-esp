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
import { mkdir, writeFile, rm, readdir, stat } from "node:fs/promises";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { randomUUID, randomBytes } from "node:crypto";
import { ensureTurso, db } from "./turso-store.mjs";
import { getAllWifiSecretsDecrypted, getWifiSecret, findDeviceRow } from "./turso-store.mjs";
import { resolveDevforgeComponents, usesDevforgeComponents } from "./shared/esphome-yaml.mjs";
import { listLocalComponents, localComponentsDir } from "./esphome-local-components.mjs";
import { BuildTracker, cleanBuildLog } from "./shared/build-progress.mjs";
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

const WORK_DIR = process.env.DFESP_ESPHOME_WORK_DIR || "/tmp/esphome-builds";
export const ARTIFACTS_DIR = process.env.DFESP_ESPHOME_ARTIFACTS_DIR || "/app/esphome-artifacts";
const ESPHOME_BIN = process.env.ESPHOME_BIN || "/opt/esphome-venv/bin/esphome";
const PLATFORMIO_DIR = process.env.PLATFORMIO_CORE_DIR || "/app/.platformio";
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
  try {
    await mkdir(WORK_DIR, { recursive: true });
    const entries = await readdir(WORK_DIR, { withFileTypes: true });
    const now = Date.now();
    const ONE_DAY = 24 * 60 * 60 * 1000;
    
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      
      const buildPath = join(WORK_DIR, entry.name);
      const stats = await stat(buildPath);
      const age = now - stats.mtimeMs;
      
      // Purger si > 24h
      if (age > ONE_DAY) {
        console.log(`🗑️  Purge build ancien: ${entry.name} (${Math.round(age / 3600000)}h)`);
        await rm(buildPath, { recursive: true, force: true });
        continue;
      }
      
      // Purger job échoué
      const jobId = entry.name;
      try {
        const result = await db().execute({
          sql: "SELECT status FROM esphome_compile_jobs WHERE id = ?",
          args: [jobId],
        });
        
        if (result.rows.length > 0 && String(result.rows[0].status) === "failed") {
          console.log(`🗑️  Purge build échoué: ${jobId}`);
          await rm(buildPath, { recursive: true, force: true });
        }
      } catch (error) {
        // Ignorer erreurs DB sur cleanup
      }
    }
  } catch (error) {
    console.error("⚠️  Erreur cleanup builds:", error.message);
  }
}

// Exécuter au démarrage du module (désactivable pour les tests unitaires)
export const compilerReady = process.env.DFESP_NO_COMPILER_BOOT
  ? Promise.resolve()
  : cleanupOrphanJobs()
      .catch((err) => console.error("⚠️  Nettoyage des jobs orphelins:", err.message))
      .then(() => cleanupOldBuilds());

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
  return { instance: INSTANCE_ID, lock, queue: jobs.filter((j) => j.status === "pending" || j.status === "compiling"), jobs };
}

/** Résumé public (sans détail des jobs) pour /api/health. */
export async function compilerHealth() {
  const lock = await readLock(LOCK_PATH).catch(() => null);
  return { bootAt: health.bootAt, orphansCleaned: health.orphansCleaned, staleLockTaken: health.staleLockTaken, active: active.size, lockHeld: Boolean(lock) };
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
  
  await db().execute({
    sql: `
      INSERT INTO esphome_compile_jobs
      (id, device_id, user_id, yaml_content, chip, status, progress, created_at, instance)
      VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?)
    `,
    args: [id, deviceId, userId, yamlContent, chip, now, INSTANCE_ID],
  });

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
  let found = deviceId ? await rows("device_id = ?", [deviceId]) : [];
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
  const last = found[0];
  const duration = last && last.started_at && last.completed_at ? (Date.parse(String(last.completed_at)) - Date.parse(String(last.started_at))) / 1000 : null;
  const anyForChip = found.length ? true : (await rows("chip = ?", [chip])).length > 0;
  return {
    estimatedFiles: counts.length ? Math.max(...counts) : null,
    previousDurationSec: duration && duration > 0 && duration < 7200 ? Math.round(duration) : null,
    firstBuildHint: !anyForChip,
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
  
  // Créer le dossier de travail
  const buildDir = join(WORK_DIR, jobId);
  await mkdir(buildDir, { recursive: true });
  
  // Créer le fichier de config
  const configPath = join(buildDir, "config.yaml");
  await writeFile(configPath, yamlForBuild(yamlContent));
  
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
      env: {
        ...process.env,
        PLATFORMIO_CORE_DIR: process.env.PLATFORMIO_CORE_DIR || "/app/.platformio",
      },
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
      
      // Nettoyer le build dir (garder seulement artefacts)
      console.log(`🗑️  Nettoyage build dir ${buildDir}...`);
      await rm(join(buildDir, ".esphome"), { recursive: true, force: true });
      await rm(join(buildDir, ".pioenvs"), { recursive: true, force: true });
      await rm(join(buildDir, ".pio"), { recursive: true, force: true });
      
    } catch (error) {
      throw new Error(`Firmware binary not found: ${error.message}`);
    }
    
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
    // Supprimer secrets.yaml (sécurité), même en cas d'échec
    await rm(join(buildDir, "secrets.yaml"), { force: true }).catch(() => undefined);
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
