/**
 * OTA ESPHome natif via le module Python esphome.espota2 (installé avec ESPHome dans l'image).
 * Le mot de passe OTA passe par une variable d'environnement, jamais en argument ni dans les logs.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const ESPHOME_PYTHON = process.env.ESPHOME_PYTHON || "/opt/esphome-venv/bin/python";

const OTA_SCRIPT = `
import os, sys
from pathlib import Path
from esphome import espota2
try:
    # Sans TTY, ProgressBar d'ESPHome reste muet sauf en mode dashboard : on l'active pour relayer les « Uploading: NN% ».
    from esphome.core import CORE
    CORE.dashboard = True
except Exception:
    pass
host = os.environ["DFESP_OTA_HOST"]
port = int(os.environ.get("DFESP_OTA_PORT", "3232"))
password = os.environ.get("DFESP_OTA_PASSWORD") or None
result = espota2.run_ota(host, port, password, Path(os.environ["DFESP_OTA_FILE"]))
code = result[0] if isinstance(result, tuple) else result
sys.exit(int(code or 0))
`;

/** Validation stricte de l'adresse (IPv4 privée ou nom .local) : pas de cible arbitraire. */
export function checkedOtaHost(value) {
  const host = String(value || "").trim();
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (ipv4.slice(1).some((n) => Number(n) > 255)) return "";
    const isPrivate = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
    return isPrivate ? host : "";
  }
  if (/^[a-z0-9-]{1,63}\.local$/i.test(host)) return host;
  return "";
}

/**
 * Flash firmware via OTA ESPHome
 * @param {string} deviceIp - IP privée de l'ESP (ou nom.local)
 * @param {string} binPath - Chemin vers firmware.bin
 * @param {string} otaPassword - Mot de passe OTA (esphome_device_secrets)
 * @param {function} onProgress - Callback (progress: 0-100, message: string)
 * @param {{ chip?: string }} options
 */
export async function flashOta(deviceIp, binPath, otaPassword = "", onProgress, options = {}) {
  const host = checkedOtaHost(deviceIp);
  if (!host) throw new Error("Adresse de l'ESP invalide (IP privée ou nom .local attendu).");
  if (!existsSync(ESPHOME_PYTHON)) throw new Error("ESPHome non installé sur le serveur.");
  if (!existsSync(binPath)) throw new Error("Firmware introuvable.");

  const port = String(options.chip || "").toLowerCase().includes("8266") ? "8266" : "3232";

  return new Promise((resolve, reject) => {
    onProgress?.(2, `Connexion à ${host}:${port}…`);
    const proc = spawn(ESPHOME_PYTHON, ["-c", OTA_SCRIPT], {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        DFESP_OTA_HOST: host,
        DFESP_OTA_PORT: port,
        DFESP_OTA_PASSWORD: otaPassword || "",
        DFESP_OTA_FILE: binPath,
      },
    });

    let output = "";
    let lastProgress = 0;
    const onData = (chunk) => {
      const text = chunk.toString();
      output = (output + text).slice(-4000);
      const matches = [...text.matchAll(/(\d{1,3})\s*%/g)];
      const last = matches.length ? Number(matches[matches.length - 1][1]) : NaN;
      if (Number.isFinite(last) && last !== lastProgress && last <= 100) {
        lastProgress = last;
        onProgress?.(Math.max(5, Math.min(99, last)), `Envoi du firmware : ${last} %`);
      } else if (/Connecting|Connected/i.test(text)) {
        onProgress?.(5, "Connecté, authentification…");
      }
    };
    proc.stdout.on("data", onData);
    proc.stderr.on("data", onData);

    const timeout = setTimeout(() => {
      proc.kill();
      reject(new Error("OTA trop long (> 120 s)."));
    }, 120000);

    proc.on("exit", (code) => {
      clearTimeout(timeout);
      if (code === 0) {
        onProgress?.(100, "OTA terminé, l'ESP redémarre.");
        resolve({ success: true, message: "Firmware envoyé. L'ESP va redémarrer." });
      } else {
        const hint = /timed out|Connecting to .* failed|No route|refused/i.test(output)
          ? "ESP injoignable depuis le serveur."
          : /auth|password/i.test(output)
            ? "Mot de passe OTA refusé (compilez avec le même appareil)."
            : "Voir les logs serveur.";
        reject(new Error(`OTA échoué (code ${code}). ${hint}`));
      }
    });
    proc.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}
