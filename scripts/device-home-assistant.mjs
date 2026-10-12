/**
 * Routes « Home Assistant » de la fiche appareil (session + accès à l'appareil) :
 *   GET  /api/devices/:id/home-assistant          situation dans HA (entrée, découverte en attente)
 *   POST /api/devices/:id/home-assistant          ajout via le config flow ESPHome (admin)
 *   POST /api/devices/:id/esphome/encryption-key  {confirm:true} → clé de l'API native (secours)
 * La clé déchiffrée ne sort que vers HA (ajout) ou, à la demande explicite, dans une réponse
 * no-store ; jamais dans un journal ni un message d'erreur.
 */
import { db, homeAssistantSettings } from "./turso-store.mjs";
import { decrypt } from "./crypto.mjs";
import { deviceApiKey, probeNativeKey } from "./esphome-native.mjs";
import { HaError, addToHomeAssistant, homeAssistantStatus } from "./home-assistant-esphome.mjs";

const NO_STORE = { "cache-control": "no-store, private", pragma: "no-cache" };

/** Clé compilée dans le dernier firmware réussi (job de compilation), ou null. */
async function lastCompiledKey(deviceId) {
  try {
    const r = await db().execute({
      sql: "SELECT id, api_key_encrypted, completed_at FROM esphome_compile_jobs WHERE device_id = ? AND status = 'success' AND api_key_encrypted IS NOT NULL ORDER BY COALESCE(completed_at, created_at) DESC LIMIT 1",
      args: [deviceId],
    });
    const row = r.rows[0];
    if (!row) return null;
    return { jobId: String(row.id), at: row.completed_at ? String(row.completed_at) : "", key: decrypt(String(row.api_key_encrypted)) };
  } catch {
    return null;
  }
}

function deviceIdentity(row, info, host) {
  return {
    host,
    port: 6053,
    deviceKey: String(row.device_key || ""),
    name: info?.name || String(row.device_key || ""),
    friendlyName: info?.friendlyName || String(row.name || ""),
    mac: info?.mac || "",
  };
}

/**
 * @returns {Promise<boolean>} true si la route a été traitée.
 * ctx : { requireFleetSession, assertDeviceAccess, isAdmin, findDeviceRow, nativeHostOf, readJson, json, probe?, haFetch? }
 */
export async function handleDeviceHomeAssistantRoute(req, res, path, method, ctx) {
  const ha = path.match(/^\/api\/devices\/([^/]+)\/home-assistant$/);
  const keyRoute = path.match(/^\/api\/devices\/([^/]+)\/esphome\/encryption-key$/);
  if (!ha && !keyRoute) return false;
  const { json } = ctx;
  if ((ha && method !== "GET" && method !== "POST") || (keyRoute && method !== "POST")) {
    json(res, 405, { error: "Méthode non permise." }, NO_STORE);
    return true;
  }
  const session = await ctx.requireFleetSession(req);
  const row = await ctx.findDeviceRow(decodeURIComponent((ha || keyRoute)[1]));
  if (!row) {
    json(res, 404, { error: "Appareil inconnu." }, NO_STORE);
    return true;
  }
  ctx.assertDeviceAccess(session, row);
  const deviceId = String(row.id);
  const probe = ctx.probe || probeNativeKey;

  if (keyRoute) {
    const body = await ctx.readJson(req);
    if (body?.confirm !== true) {
      json(res, 400, { error: "Confirmation requise pour afficher la clé." }, NO_STORE);
      return true;
    }
    const key = await deviceApiKey(deviceId);
    if (!key) {
      json(res, 404, { error: "Aucune clé : l'appareil n'a jamais été compilé par DevForge." }, NO_STORE);
      return true;
    }
    // Preuve que c'est la clé du firmware en service : la carte accepte la poignée de main Noise avec
    // elle (même clé que notre client d'API native) ; et comparaison avec le dernier firmware compilé.
    const host = await ctx.nativeHostOf(row);
    const live = host ? await probe(deviceId, host).catch((e) => ({ ok: false, status: "erreur", error: e instanceof Error ? e.message : "" })) : { ok: false, status: "sans-adresse", error: "" };
    const compiled = await lastCompiledKey(deviceId);
    json(
      res,
      200,
      {
        key,
        verified: {
          device: live.ok,
          deviceStatus: live.status,
          lastBuild: compiled ? { same: compiled.key === key, jobId: compiled.jobId, at: compiled.at } : null,
        },
      },
      NO_STORE,
    );
    return true;
  }

  const settings = await homeAssistantSettings();
  const haConn = { url: settings.url, token: settings.token, ...(ctx.haFetch ? { fetchImpl: ctx.haFetch } : {}) };
  const host = await ctx.nativeHostOf(row);
  try {
    if (method === "GET") {
      if (!settings.url || !settings.token) {
        json(res, 200, { configured: false }, NO_STORE);
        return true;
      }
      const ident = deviceIdentity(row, ctx.peekInfo?.(deviceId), host);
      const st = await homeAssistantStatus(haConn, ident);
      json(res, 200, { configured: true, haUrl: settings.url.replace(/\/$/, ""), ...st }, NO_STORE);
      return true;
    }
    if (!ctx.isAdmin(session)) {
      json(res, 403, { error: "Réservé à l'administration (utilise la connexion Home Assistant de la plateforme)." }, NO_STORE);
      return true;
    }
    if (!host) {
      json(res, 409, { error: "Adresse locale de l'appareil inconnue : détectez-la d'abord (onglet Live)." }, NO_STORE);
      return true;
    }
    const key = await deviceApiKey(deviceId);
    if (!key) {
      json(res, 409, { error: "Aucune clé d'API native : compilez et flashez d'abord l'appareil avec DevForge." }, NO_STORE);
      return true;
    }
    // Identité de la carte (MAC = unique_id ESPHome dans HA) et contrôle de la clé avant de l'envoyer.
    const live = await probe(deviceId, host).catch(() => ({ ok: false, status: "erreur", info: null }));
    const ident = { ...deviceIdentity(row, live.info, host), key };
    const out = await addToHomeAssistant(haConn, ident);
    json(res, 200, { ...out, name: String(row.name || row.device_key), keyCheckedOnDevice: Boolean(live.ok) }, NO_STORE);
  } catch (err) {
    if (err instanceof HaError) {
      json(res, err.status === 409 ? 409 : 502, { error: err.message, code: err.code }, NO_STORE);
      return true;
    }
    throw err;
  }
  return true;
}
