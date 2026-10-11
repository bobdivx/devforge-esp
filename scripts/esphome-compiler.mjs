#!/usr/bin/env node
/**
 * Service de compilation ESPHome
 * 
 * Utilise le conteneur Docker officiel esphome/esphome pour compiler
 * les configurations YAML en firmwares binaires.
 * 
 * Architecture:
 * - Conteneur séparé pour isolation et sécurité
 * - Cache PlatformIO persistant (volume Docker)
 * - File de compilation (1 job à la fois pour économiser RAM/CPU)
 * - Logs en temps réel via EventEmitter
 * - Injection automatique des secrets Wi-Fi
 */

import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { EventEmitter } from "node:events";
import { db } from "./turso-store.mjs";
import { getAllWifiSecretsDecrypted } from "./turso-store.mjs";
import { loadDotEnv } from "./load-dotenv.mjs";

loadDotEnv();

const ESPHOME_IMAGE = "esphome/esphome:2024.12.2";
const BUILDS_DIR = process.env.ESPHOME_BUILDS_DIR || "/tmp/devforge-esphome";
const CACHE_VOLUME = "devforge-esphome-cache";

// File de compilation (max 1 job en parallèle)
const compileQueue = [];
let currentJob = null;

/**
 * Événements de compilation
 * - start: { jobId }
 * - progress: { jobId, progress, message }
 * - log: { jobId, line }
 * - complete: { jobId, binPath, binSize }
 * - error: { jobId, error }
 */
export const compilerEvents = new EventEmitter();

/**
 * Créer un job de compilation
 */
export async function createCompileJob(options) {
  const {
    yamlContent,
    chip = "esp32",
    deviceId = null,
    userId = null,
    deviceName = "devforge-device",
  } = options;

  const jobId = randomUUID();
  const now = new Date().toISOString();

  // Insérer en base
  await db().execute({
    sql: `
      INSERT INTO esphome_compile_jobs 
      (id, device_id, user_id, yaml_content, chip, status, progress, created_at)
      VALUES (?, ?, ?, ?, ?, 'pending', 0, ?)
    `,
    args: [jobId, deviceId, userId, yamlContent, chip, now],
  });

  // Ajouter à la file
  const job = {
    jobId,
    yamlContent,
    chip,
    deviceId,
    userId,
    deviceName,
    status: "pending",
    progress: 0,
  };

  compileQueue.push(job);
  processQueue();

  return { jobId, status: "pending" };
}

/**
 * Récupérer un job
 */
export async function getCompileJob(jobId) {
  const result = await db().execute({
    sql: "SELECT * FROM esphome_compile_jobs WHERE id = ?",
    args: [jobId],
  });

  if (result.rows.length === 0) return null;

  const row = result.rows[0];
  return {
    id: String(row.id),
    deviceId: row.device_id ? String(row.device_id) : null,
    userId: row.user_id ? String(row.user_id) : null,
    chip: String(row.chip),
    status: String(row.status),
    progress: Number(row.progress || 0),
    logs: row.logs ? String(row.logs) : null,
    error: row.error ? String(row.error) : null,
    binPath: row.bin_path ? String(row.bin_path) : null,
    binSize: row.bin_size ? Number(row.bin_size) : null,
    startedAt: row.started_at ? String(row.started_at) : null,
    completedAt: row.completed_at ? String(row.completed_at) : null,
    createdAt: String(row.created_at),
  };
}

/**
 * Mettre à jour un job
 */
async function updateJob(jobId, updates) {
  const sets = [];
  const args = [];

  if (updates.status !== undefined) {
    sets.push("status = ?");
    args.push(updates.status);
  }
  if (updates.progress !== undefined) {
    sets.push("progress = ?");
    args.push(updates.progress);
  }
  if (updates.logs !== undefined) {
    sets.push("logs = ?");
    args.push(updates.logs);
  }
  if (updates.error !== undefined) {
    sets.push("error = ?");
    args.push(updates.error);
  }
  if (updates.binPath !== undefined) {
    sets.push("bin_path = ?");
    args.push(updates.binPath);
  }
  if (updates.binSize !== undefined) {
    sets.push("bin_size = ?");
    args.push(updates.binSize);
  }
  if (updates.startedAt !== undefined) {
    sets.push("started_at = ?");
    args.push(updates.startedAt);
  }
  if (updates.completedAt !== undefined) {
    sets.push("completed_at = ?");
    args.push(updates.completedAt);
  }

  args.push(jobId);

  await db().execute({
    sql: `UPDATE esphome_compile_jobs SET ${sets.join(", ")} WHERE id = ?`,
    args,
  });
}

/**
 * Traiter la file de compilation
 */
async function processQueue() {
  if (currentJob || compileQueue.length === 0) return;

  const job = compileQueue.shift();
  currentJob = job;

  try {
    await compileJob(job);
  } catch (error) {
    console.error(`Erreur compilation ${job.jobId}:`, error);
  } finally {
    currentJob = null;
    // Traiter le prochain job
    setTimeout(processQueue, 1000);
  }
}

/**
 * Compiler un job
 */
async function compileJob(job) {
  const { jobId, yamlContent, chip, deviceName } = job;

  console.log(`[${jobId}] Démarrage compilation ${deviceName} (${chip})`);

  const startTime = Date.now();
  const now = new Date().toISOString();

  await updateJob(jobId, { status: "running", startedAt: now, progress: 5 });
  compilerEvents.emit("start", { jobId });

  const workDir = join(BUILDS_DIR, jobId);
  await mkdir(workDir, { recursive: true });

  let logs = "";
  const addLog = (line) => {
    logs += line + "\n";
    compilerEvents.emit("log", { jobId, line });
  };

  try {
    // 1. Injecter les secrets Wi-Fi
    addLog("📝 Injection des secrets Wi-Fi...");
    const yamlWithSecrets = await injectWifiSecrets(yamlContent);
    await updateJob(jobId, { progress: 10 });

    // 2. Écrire le fichier de configuration
    const configPath = join(workDir, `${deviceName}.yaml`);
    await writeFile(configPath, yamlWithSecrets, "utf-8");
    addLog(`✅ Configuration écrite: ${configPath}`);
    await updateJob(jobId, { progress: 15 });

    // 3. Vérifier que Docker est disponible
    try {
      await execCommand("docker", ["--version"]);
      addLog("✅ Docker disponible");
    } catch (error) {
      throw new Error("Docker n'est pas disponible. Installez Docker pour compiler.");
    }
    await updateJob(jobId, { progress: 20 });

    // 4. Créer le volume de cache si nécessaire
    try {
      await execCommand("docker", ["volume", "inspect", CACHE_VOLUME]);
    } catch {
      addLog(`📦 Création du volume de cache ${CACHE_VOLUME}...`);
      await execCommand("docker", ["volume", "create", CACHE_VOLUME]);
    }
    await updateJob(jobId, { progress: 25 });

    // 5. Compiler avec ESPHome
    addLog("🔨 Compilation ESPHome...");
    const dockerArgs = [
      "run",
      "--rm",
      "-v", `${workDir}:/config`,
      "-v", `${CACHE_VOLUME}:/cache`,
      ESPHOME_IMAGE,
      "compile",
      `/config/${deviceName}.yaml`,
    ];

    let compileProgress = 25;
    const onCompileOutput = (line) => {
      addLog(line);
      
      // Parser le progrès depuis les logs ESPHome
      if (line.includes("Reading configuration")) compileProgress = 30;
      if (line.includes("Generating C++ source")) compileProgress = 40;
      if (line.includes("Compiling")) compileProgress = 50;
      if (line.includes("Linking")) compileProgress = 80;
      if (line.includes("Building")) compileProgress = 70;
      if (line.includes("Successfully")) compileProgress = 95;
      
      updateJob(jobId, { progress: compileProgress, logs });
    };

    await execCommand("docker", dockerArgs, { onOutput: onCompileOutput });
    await updateJob(jobId, { progress: 90 });

    // 6. Récupérer le binaire compilé
    addLog("📦 Récupération du binaire...");
    const binSourcePath = join(workDir, ".esphome", "build", deviceName, ".pioenvs", deviceName, "firmware.bin");
    const binDestPath = join(workDir, `${deviceName}.bin`);

    if (!existsSync(binSourcePath)) {
      // Essayer un autre chemin possible
      const altPath = join(workDir, deviceName, ".pioenvs", deviceName, "firmware.bin");
      if (existsSync(altPath)) {
        await execCommand("cp", [altPath, binDestPath]);
      } else {
        throw new Error(`Binaire introuvable: ${binSourcePath}`);
      }
    } else {
      await execCommand("cp", [binSourcePath, binDestPath]);
    }

    const stat = await readFile(binDestPath).then(buf => buf.length);
    addLog(`✅ Binaire compilé: ${(stat / 1024).toFixed(1)} KB`);

    // 7. Marquer comme terminé
    const duration = ((Date.now() - startTime) / 1000).toFixed(1);
    addLog(`✅ Compilation terminée en ${duration}s`);

    await updateJob(jobId, {
      status: "completed",
      progress: 100,
      logs,
      binPath: binDestPath,
      binSize: stat,
      completedAt: new Date().toISOString(),
    });

    compilerEvents.emit("complete", { jobId, binPath: binDestPath, binSize: stat });

    console.log(`[${jobId}] ✅ Compilation terminée: ${(stat / 1024).toFixed(1)} KB en ${duration}s`);
  } catch (error) {
    const errorMsg = error.message || String(error);
    addLog(`❌ ERREUR: ${errorMsg}`);

    await updateJob(jobId, {
      status: "failed",
      logs,
      error: errorMsg,
      completedAt: new Date().toISOString(),
    });

    compilerEvents.emit("error", { jobId, error: errorMsg });

    console.error(`[${jobId}] ❌ Erreur:`, error);
  }
}

/**
 * Injecter les secrets Wi-Fi dans le YAML
 */
async function injectWifiSecrets(yamlContent) {
  try {
    const secrets = await getAllWifiSecretsDecrypted();
    
    if (secrets.length === 0) {
      console.warn("Aucun secret Wi-Fi configuré, connexion impossible");
      return yamlContent;
    }

    // Trier par priorité
    secrets.sort((a, b) => b.priority - a.priority);

    // Générer le bloc wifi avec networks multiples
    const networks = secrets.map(s => ({
      ssid: s.ssid,
      password: s.password,
      priority: s.priority,
    }));

    const wifiBlock = `
wifi:
  networks:
${networks.map(n => `    - ssid: "${n.ssid}"
      password: "${n.password}"
      priority: ${n.priority}`).join("\n")}
  
  # Fallback AP (si aucun réseau disponible)
  ap:
    ssid: "DevForge Fallback"
    password: "devforge123"
`;

    // Remplacer ou injecter le bloc wifi
    if (yamlContent.includes("wifi:")) {
      // Remplacer le bloc wifi existant
      return yamlContent.replace(/wifi:[\s\S]*?(?=\n\w+:|$)/m, wifiBlock);
    } else {
      // Injecter après esphome:
      return yamlContent.replace(/(esphome:[\s\S]*?)\n(\w+:)/m, `$1\n${wifiBlock}\n$2`);
    }
  } catch (error) {
    console.error("Erreur injection Wi-Fi:", error);
    return yamlContent;
  }
}

/**
 * Exécuter une commande shell
 */
function execCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, {
      stdio: options.onOutput ? ["ignore", "pipe", "pipe"] : "ignore",
    });

    let output = "";

    if (options.onOutput) {
      proc.stdout.on("data", (data) => {
        const lines = data.toString().split("\n");
        lines.forEach(line => {
          if (line.trim()) {
            output += line + "\n";
            options.onOutput(line);
          }
        });
      });

      proc.stderr.on("data", (data) => {
        const lines = data.toString().split("\n");
        lines.forEach(line => {
          if (line.trim()) {
            output += line + "\n";
            options.onOutput(line);
          }
        });
      });
    }

    proc.on("close", (code) => {
      if (code === 0) {
        resolve(output);
      } else {
        reject(new Error(`Command failed with code ${code}: ${command} ${args.join(" ")}`));
      }
    });

    proc.on("error", (error) => {
      reject(error);
    });
  });
}

/**
 * Nettoyer les anciens jobs (> 7 jours)
 */
export async function cleanOldJobs() {
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  
  const result = await db().execute({
    sql: "SELECT id FROM esphome_compile_jobs WHERE created_at < ? AND status IN ('completed', 'failed')",
    args: [cutoff],
  });

  for (const row of result.rows) {
    const jobId = String(row.id);
    const workDir = join(BUILDS_DIR, jobId);
    
    try {
      await rm(workDir, { recursive: true, force: true });
      await db().execute({
        sql: "DELETE FROM esphome_compile_jobs WHERE id = ?",
        args: [jobId],
      });
      console.log(`Nettoyé job ${jobId}`);
    } catch (error) {
      console.error(`Erreur nettoyage ${jobId}:`, error);
    }
  }
}

// Nettoyage automatique toutes les 24h
setInterval(cleanOldJobs, 24 * 60 * 60 * 1000);
