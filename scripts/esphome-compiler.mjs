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

const WORK_DIR = process.env.DFESP_ESPHOME_WORK_DIR || "/tmp/esphome-builds";
export const ARTIFACTS_DIR = process.env.DFESP_ESPHOME_ARTIFACTS_DIR || "/app/esphome-artifacts";
const ESPHOME_BIN = process.env.ESPHOME_BIN || "/opt/esphome-venv/bin/esphome";
const PLATFORMIO_DIR = process.env.PLATFORMIO_CORE_DIR || "/app/.platformio";
const COMPILE_TIMEOUT = Number(process.env.ESPHOME_COMPILE_TIMEOUT_MS) || 1200000; // 20 minutes par défaut
let currentCompilation = null;
let lockFileHandle = null;

// Remettre en pending les jobs bloqués en "compiling" au démarrage
async function resetStuckJobs() {
  try {
    await ensureTurso();
    const result = await db().execute({
      sql: "SELECT id, started_at FROM esphome_compile_jobs WHERE status = 'compiling'",
      args: [],
    });
    
    for (const row of result.rows) {
      const startedAt = new Date(String(row.started_at));
      const elapsed = Date.now() - startedAt.getTime();
      
      // Si démarré il y a plus de 30 min, considérer comme bloqué
      if (elapsed > 1800000) {
        console.log(`♻️  Job ${row.id} bloqué depuis ${Math.round(elapsed / 60000)} min → remise en pending`);
        await db().execute({
          sql: "UPDATE esphome_compile_jobs SET status = 'pending', progress = 0 WHERE id = ?",
          args: [String(row.id)],
        });
      }
    }
  } catch (error) {
    console.error("⚠️  Erreur reset stuck jobs:", error.message);
  }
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

// Acquérir le verrou PlatformIO (partagé entre conteneurs blue-green)
async function acquirePlatformIOLock() {
  const lockPath = join(PLATFORMIO_DIR, ".compile.lock");
  await mkdir(PLATFORMIO_DIR, { recursive: true });
  
  let attempts = 0;
  while (attempts < 120) { // 10 min max d'attente
    try {
      // Ouvrir en mode exclusif (échoue si déjà ouvert)
      lockFileHandle = await open(lockPath, "wx");
      await lockFileHandle.writeFile(`${process.pid}\n${new Date().toISOString()}\n`);
      console.log(`🔒 Verrou PlatformIO acquis (PID ${process.pid})`);
      return true;
    } catch (error) {
      if (error.code === "EEXIST") {
        // Fichier existe, attendre
        attempts++;
        await new Promise((resolve) => setTimeout(resolve, 5000));
      } else {
        throw error;
      }
    }
  }
  
  throw new Error("Impossible d'acquérir le verrou PlatformIO après 10 min");
}

// Libérer le verrou
async function releasePlatformIOLock() {
  if (lockFileHandle) {
    try {
      await lockFileHandle.close();
      const lockPath = join(PLATFORMIO_DIR, ".compile.lock");
      await rm(lockPath, { force: true });
      console.log("🔓 Verrou PlatformIO libéré");
    } catch (error) {
      console.error("⚠️  Erreur libération verrou:", error.message);
    }
    lockFileHandle = null;
  }
}

// Exécuter au démarrage du module (désactivable pour les tests unitaires)
if (!process.env.DFESP_NO_COMPILER_BOOT) {
  void resetStuckJobs();
  void cleanupOldBuilds();
}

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

// Libérer verrou à l'arrêt
process.on("SIGTERM", async () => {
  await releasePlatformIOLock();
  process.exit(0);
});
process.on("SIGINT", async () => {
  await releasePlatformIOLock();
  process.exit(0);
});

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
      (id, device_id, user_id, yaml_content, chip, status, progress, created_at)
      VALUES (?, ?, ?, ?, ?, 'pending', 0, ?)
    `,
    args: [id, deviceId, userId, yamlContent, chip, now],
  });
  
  // Lancer la compilation en arrière-plan
  compileInBackground(id, yamlContent, chip, { wifiId, manualWifi });
  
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

async function compileInBackground(jobId, yamlContent, chip, secretsOptions = {}) {
  // File d'attente : une seule compilation à la fois
  while (currentCompilation) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  
  currentCompilation = jobId;
  
  try {
    // Acquérir verrou PlatformIO (partagé entre conteneurs)
    await acquirePlatformIOLock();
    
    await compile(jobId, yamlContent, chip, secretsOptions);
  } catch (error) {
    console.error(`❌ Compilation ${jobId} interrompue:`, error.message);
    try {
      await db().execute({
        sql: "UPDATE esphome_compile_jobs SET status = 'failed', error = ?, completed_at = ? WHERE id = ?",
        args: [String(error.message || "Erreur").slice(0, 500), new Date().toISOString(), jobId],
      });
    } catch {
      /* ignore */
    }
  } finally {
    await releasePlatformIOLock();
    currentCompilation = null;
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

async function compile(jobId, yamlContent, chip, secretsOptions = {}) {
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
    sql: "UPDATE esphome_compile_jobs SET status = 'compiling', started_at = ?, progress = 10 WHERE id = ?",
    args: [now, jobId],
  });
  
  let logs = "";
  let binPath = null;
  let binSize = null;
  const hints = await previousBuildHints(deviceId && !String(deviceId).startsWith("anon-") ? String(deviceId) : null, chip).catch(() => ({}));
  const tracker = new BuildTracker({ chip, ...hints }, Date.now());
  let snapshot = tracker.update("", Date.now());
  
  try {
    // Lancer ESPHome compile
    const esphome = spawn(ESPHOME_BIN, ["compile", configPath], {
      cwd: buildDir,
      env: {
        ...process.env,
        PLATFORMIO_CORE_DIR: process.env.PLATFORMIO_CORE_DIR || "/app/.platformio",
      },
    });
    
    // Timeout avec annulation propre
    const timeout = setTimeout(() => {
      console.log(`⏱️  Timeout compilation ${jobId} après ${COMPILE_TIMEOUT / 1000}s`);
      esphome.kill("SIGTERM");
      setTimeout(() => {
        if (!esphome.killed) {
          esphome.kill("SIGKILL");
        }
      }, 5000);
    }, COMPILE_TIMEOUT);
    
    // Capturer logs (ESPHome écrit surtout sur stderr) et les pousser en base toutes les 2 s
    const append = (data) => {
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
    const message = snapshot.errorLine ? sanitizeLogs(snapshot.errorLine).slice(0, 400) : error.message;
    await connection.execute({
      sql: `
        UPDATE esphome_compile_jobs 
        SET status = 'failed', progress = ?, logs = ?, error = ?, completed_at = ?, progress_json = ?
        WHERE id = ?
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
