/**
 * Verrou de compilation sur le volume PlatformIO partagé (blue-green : deux conteneurs peuvent
 * coexister). Le fichier contient le propriétaire (hostname du conteneur, PID), le job et un
 * horodatage rafraîchi toutes les 10 s. Un verrou non rafraîchi depuis 45 s, ou dont le processus
 * n'existe plus sur la même machine, est abandonné : il est repris automatiquement (avec un log).
 */
import { hostname } from "node:os";
import { mkdir, open, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export const LOCK_REFRESH_MS = 10_000;
export const LOCK_STALE_MS = Number(process.env.DFESP_LOCK_STALE_MS) || 45_000;
export const INSTANCE = { host: hostname(), pid: process.pid };
export const INSTANCE_ID = `${INSTANCE.host}:${INSTANCE.pid}`;

/** Contenu du verrou, ou null. Accepte l'ancien format « PID\nISO\n ». */
export async function readLock(path) {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return null;
  }
  try {
    const data = JSON.parse(text);
    if (data && typeof data === "object") return data;
  } catch {
    /* ancien format */
  }
  const [pid, at] = text.split("\n");
  return { host: "", pid: Number(pid) || 0, jobId: null, acquiredAt: at || null, refreshedAt: at || null, legacy: true };
}

function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

/** Raison de l'abandon (texte) ou null si le verrou est vivant. */
export function staleReason(lock, now = Date.now(), self = INSTANCE) {
  if (!lock) return "absent";
  const at = Date.parse(lock.refreshedAt || lock.acquiredAt || "");
  if (!Number.isFinite(at)) return "horodatage illisible";
  const age = now - at;
  if (age > LOCK_STALE_MS) return `non rafraîchi depuis ${Math.round(age / 1000)} s`;
  if (lock.host && lock.host === self.host && lock.pid !== self.pid && !pidAlive(lock.pid)) return `processus ${lock.pid} disparu`;
  return null;
}

export function isOwnLock(lock, owner) {
  return Boolean(lock && lock.host === INSTANCE.host && lock.pid === INSTANCE.pid && lock.jobId === owner.jobId);
}

function payload(owner, acquiredAt) {
  const now = new Date().toISOString();
  return JSON.stringify({ ...INSTANCE, jobId: owner.jobId, deviceId: owner.deviceId || null, acquiredAt: acquiredAt || now, refreshedAt: now });
}

/**
 * Tente de prendre le verrou (sans attendre). Renvoie { ok: true } ou { ok: false, holder }.
 * Un verrou abandonné est supprimé puis repris, avec `log`.
 */
export async function tryAcquireLock(path, owner, log = console.log) {
  await mkdir(dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const handle = await open(path, "wx");
      await handle.writeFile(payload(owner));
      await handle.close();
      return { ok: true };
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
    const holder = await readLock(path);
    const reason = staleReason(holder);
    if (!reason) return { ok: false, holder };
    log(`🔓 Verrou de compilation abandonné (${reason}, job ${holder?.jobId || "?"}, ${holder?.host || "?"}:${holder?.pid || "?"}) → repris par ${owner.jobId}`);
    await rm(path, { force: true });
  }
  return { ok: false, holder: await readLock(path) };
}

/** Rafraîchit l'horodatage si le verrou nous appartient toujours. */
export async function refreshLock(path, owner) {
  const lock = await readLock(path);
  if (!isOwnLock(lock, owner)) return false;
  await writeFile(path, payload(owner, lock.acquiredAt));
  return true;
}

/** Libère le verrou s'il nous appartient. */
export async function releaseLock(path, owner) {
  const lock = await readLock(path);
  if (!isOwnLock(lock, owner)) return false;
  await rm(path, { force: true });
  return true;
}

/** Déblocage administrateur : supprime le verrou quel que soit son propriétaire. */
export async function forceReleaseLock(path) {
  const lock = await readLock(path);
  await rm(path, { force: true });
  return lock;
}

/** Vue publique du verrou (pour /api/esphome/compile/status). */
export function describeLock(lock, now = Date.now()) {
  if (!lock) return { held: false };
  const at = Date.parse(lock.refreshedAt || lock.acquiredAt || "");
  const since = Date.parse(lock.acquiredAt || "");
  return {
    held: true,
    jobId: lock.jobId || null,
    deviceId: lock.deviceId || null,
    instance: lock.host ? `${lock.host}:${lock.pid}` : `pid ${lock.pid}`,
    mine: lock.host === INSTANCE.host && lock.pid === INSTANCE.pid,
    sinceSec: Number.isFinite(since) ? Math.round((now - since) / 1000) : null,
    refreshedAgoSec: Number.isFinite(at) ? Math.round((now - at) / 1000) : null,
    stale: staleReason(lock, now),
  };
}
