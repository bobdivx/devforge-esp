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

    // Pas de durée totale fixe : on n'abandonne que si l'envoi ne progresse plus (Wi-Fi ralenti par le
    // Bluetooth, signal faible…), avec un plafond large pour ne jamais rester bloqué.
    const stallMs = Number(options.stallMs) || Number(process.env.DFESP_OTA_STALL_MS) || 90000;
    const maxMs = Number(options.maxMs) || Number(process.env.DFESP_OTA_MAX_MS) || 600000;
    let lastMove = Date.now();
    const started = Date.now();
    let stopped = "";
    const fail = (message, kind) => {
      const err = new Error(message);
      err.progress = lastProgress;
      err.kind = kind;
      return err;
    };
    const watchdog = setInterval(() => {
      if (stopped) return;
      if (Date.now() - lastMove > stallMs) stopped = "stall";
      else if (Date.now() - started > maxMs) stopped = "max";
      if (stopped) proc.kill();
    }, Math.min(1000, stallMs / 4));
    const moved = () => (lastMove = Date.now());
    proc.stdout.on("data", moved);
    proc.stderr.on("data", moved);

    proc.on("exit", (code) => {
      clearInterval(watchdog);
      if (stopped) {
        reject(
          stopped === "stall"
            ? fail(`Envoi bloqué à ${lastProgress} % (aucune progression depuis ${Math.round(stallMs / 1000)} s).`, "stall")
            : fail(`OTA trop long (> ${Math.round(maxMs / 60000)} min).`, "stall"),
        );
        return;
      }
      if (code === 0) {
        onProgress?.(100, "OTA terminé, l'ESP redémarre.");
        resolve({ success: true, message: "Firmware envoyé. L'ESP va redémarrer." });
      } else {
        const hint = /timed out|Connecting to .* failed|No route|refused/i.test(output)
          ? "ESP injoignable depuis le serveur."
          : /auth|password/i.test(output)
            ? "Mot de passe OTA refusé (compilez avec le même appareil)."
            : "Voir les logs serveur.";
        reject(fail(`OTA échoué (code ${code}). ${hint}`, /auth|password/i.test(output) ? "auth" : "other"));
      }
    });
    proc.on("error", (err) => {
      clearInterval(watchdog);
      reject(err);
    });
  });
}

/**
 * Envoi avec nouveaux essais. Une coupure au-delà de 90 % n'est pas un échec tant qu'on n'a pas vérifié
 * si la carte a redémarré avec le nouveau firmware (la fin de l'envoi a pu passer sans accusé de réception).
 * @param {{ send: () => Promise<unknown>, verify?: () => Promise<boolean>, onProgress?: (p: number, m: string) => void,
 *           attempts?: number, pauseMs?: number }} o
 * @returns {Promise<{ verified: boolean, attempts: number }>}
 */
export async function otaWithRetry({ send, verify, onProgress, attempts = 3, pauseMs = 5000 }) {
  let last;
  for (let i = 1; i <= attempts; i++) {
    try {
      await send();
      return { verified: false, attempts: i };
    } catch (err) {
      last = err;
      const progress = Number(err?.progress) || 0;
      if (err?.kind === "auth") throw err;
      if (progress >= 90 && verify) {
        onProgress?.(99, `Envoi interrompu à ${progress} % : vérification du redémarrage de la carte…`);
        if (await verify()) return { verified: true, attempts: i };
      }
      if (i === attempts) break;
      onProgress?.(2, `Nouvel essai (${i + 1}/${attempts}) dans ${Math.round(pauseMs / 1000)} s…`);
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
  const progress = Number(last?.progress) || 0;
  const err = new Error(
    progress >= 90
      ? `${last.message} La carte a gardé l'ancien firmware après ${attempts} essais.`
      : `${last?.message || "OTA échoué."} (${attempts} essais)`,
  );
  err.progress = progress;
  throw err;
}

/** Date de compilation lue sur la carte (« 2026-10-27 14:20:11 +0100 » ou « Oct 27 2026, 13:20:11 »). */
export function parseCompilationTime(text) {
  const v = String(text || "").trim();
  if (!v) return NaN;
  const iso = v.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\s*([+-]\d{2}):?(\d{2}))?/);
  if (iso) return Date.parse(`${iso[1]}T${iso[2]}${iso[3] ? `${iso[3]}:${iso[4]}` : "Z"}`);
  const us = v.match(/^([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{4}),?\s+(\d{2}:\d{2}:\d{2})/);
  if (us) return Date.parse(`${us[1]} ${us[2]} ${us[3]} ${us[4]} UTC`);
  return NaN;
}

/**
 * La carte tourne-t-elle le firmware du job ? Date de compilation différente de celle d'avant l'envoi,
 * ou (avant inconnu) postérieure au début de la compilation (tolérance 15 min pour le fuseau / l'horloge).
 */
export function isNewFirmware(info, before, jobStartedAt) {
  const now = String(info?.compilationTime || "");
  if (!now) return false;
  if (before) return now !== before;
  const at = parseCompilationTime(now);
  const start = Date.parse(String(jobStartedAt || ""));
  return Number.isFinite(at) && Number.isFinite(start) && at >= start - 15 * 60000;
}
