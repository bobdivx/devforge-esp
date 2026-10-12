/**
 * Présence des cartes ESPHome sans heartbeat HTTPS : toutes les 30 s, le serveur ouvre (et referme
 * aussitôt) une connexion TCP sur le port 6053 de chaque carte ESPHome dont l'IP locale est connue.
 * Réponse → last_seen_at mis à jour (même règle ONLINE_MS que le heartbeat). Rien n'est envoyé à la
 * carte : pas de session API, pas de charge sur sa boucle principale.
 * Si une session API native est déjà ouverte et prête, elle sert de preuve (aucune sonde).
 * Désactivé par DFESP_NATIVE_PRESENCE=0 (tests).
 */
import net from "node:net";
import { db } from "./turso-store.mjs";

const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)\d+\.\d+(\.\d+)?$/;

export function probePort(ip, port = 6053, timeoutMs = 1500) {
  return new Promise((ok) => {
    const s = net.connect({ host: ip, port });
    const done = (v) => {
      clearTimeout(t);
      s.destroy();
      ok(v);
    };
    const t = setTimeout(() => done(false), timeoutMs);
    s.on("connect", () => done(true));
    s.on("error", () => done(false));
  });
}

/** Session API native déjà ouverte et prête (fiche ouverte) : elle prouve la présence sans nouvelle connexion. */
async function defaultLiveSession(id) {
  try {
    const { existingSession } = await import("./esphome-native.mjs");
    const s = existingSession(id);
    return Boolean(s && s.status === "prêt");
  } catch {
    return false;
  }
}

export async function presenceSweep({ probe = probePort, liveSession = defaultLiveSession } = {}) {
  const rows = (await db().execute("SELECT id, meta FROM devices")).rows;
  const seen = [];
  await Promise.all(
    rows.map(async (row) => {
      let meta = {};
      try {
        meta = JSON.parse(String(row.meta || "{}"));
      } catch {
        return;
      }
      const ip = typeof meta.ip === "string" ? meta.ip : "";
      if (!PRIVATE.test(ip)) return;
      // Pas de sonde si la session native est ouverte : pas de « Accept / CONNECTION_CLOSED » côté carte.
      if (!(await liveSession(String(row.id))) && !(await probe(ip))) return;
      seen.push(String(row.id));
      await db().execute({ sql: "UPDATE devices SET last_seen_at = ? WHERE id = ?", args: [new Date().toISOString(), String(row.id)] });
    }),
  );
  return seen;
}

let timer = null;
export function startEsphomePresence(intervalMs = 30000) {
  if (timer || process.env.DFESP_NATIVE_PRESENCE === "0") return;
  const tick = () => presenceSweep().catch((err) => console.warn("[presence ESPHome]", err instanceof Error ? err.message : err));
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  setTimeout(tick, 5000).unref?.();
}
