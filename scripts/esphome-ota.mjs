/**
 * OTA ESPHome native via espota.py (Python)
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const ESPOTA_PATH = "/app/.esphome/venv/bin/espota.py";

/**
 * Flash firmware via OTA ESPHome native
 * @param {string} deviceIp - IP de l'ESP
 * @param {string} binPath - Chemin vers firmware.bin
 * @param {string} otaPassword - Mot de passe OTA (depuis YAML)
 * @param {function} onProgress - Callback (progress: 0-100, message: string)
 * @returns {Promise<{success: boolean, message: string}>}
 */
export async function flashOta(deviceIp, binPath, otaPassword = "", onProgress) {
  if (!existsSync(ESPOTA_PATH)) {
    throw new Error("espota.py introuvable. ESPHome non installé.");
  }
  
  if (!existsSync(binPath)) {
    throw new Error(`Firmware introuvable : ${binPath}`);
  }
  
  return new Promise((resolve, reject) => {
    const args = [
      "-i", deviceIp,
      "-f", binPath,
      "-p", "3232",
    ];
    
    if (otaPassword) {
      args.push("-a", otaPassword);
    }
    
    console.log(`🔄 OTA vers ${deviceIp}...`);
    onProgress?.(0, `Connexion à ${deviceIp}...`);
    
    const proc = spawn("python3", [ESPOTA_PATH, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    
    let output = "";
    let lastProgress = 0;
    
    proc.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      output += text;
      
      // Parser progression (espota.py affiche "Uploading: XX%")
      const progressMatch = text.match(/(\d+)%/);
      if (progressMatch) {
        const progress = parseInt(progressMatch[1], 10);
        if (progress !== lastProgress) {
          lastProgress = progress;
          onProgress?.(progress, `Envoi firmware : ${progress}%`);
        }
      }
      
      if (text.includes("Connecting")) {
        onProgress?.(5, "Connexion...");
      }
      if (text.includes("Uploading")) {
        onProgress?.(10, "Téléversement...");
      }
    });
    
    proc.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      output += text;
      console.error(`[espota] ${text.trim()}`);
    });
    
    proc.on("exit", (code) => {
      if (code === 0) {
        onProgress?.(100, "✅ OTA terminé avec succès");
        resolve({ success: true, message: "Firmware envoyé. L'ESP va redémarrer.", output });
      } else {
        const error = `OTA échoué (code ${code}). ${output.includes("timed out") ? "ESP non joignable." : "Erreur inconnue."}`;
        onProgress?.(0, `❌ ${error}`);
        reject(new Error(error));
      }
    });
    
    proc.on("error", (err) => {
      onProgress?.(0, `❌ Erreur : ${err.message}`);
      reject(err);
    });
    
    // Timeout 60s
    setTimeout(() => {
      if (!proc.killed) {
        proc.kill();
        reject(new Error("OTA timeout (>60s)"));
      }
    }, 60000);
  });
}
