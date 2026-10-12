/**
 * Ajout d'un appareil ESPHome à Home Assistant par l'API REST de HA (connexion configurée dans
 * /admin/home-assistant : device_settings.ha_url / ha_token).
 *
 * Config flow ESPHome : POST /api/config/config_entries/flow {handler:"esphome"} → étape « user »
 * (host, port) → étape « encryption_key » (noise_psk) → create_entry. Un flow de découverte
 * (zeroconf, étape discovery_confirm) déjà en attente pour la même carte est réutilisé.
 * La clé de chiffrement n'est envoyée qu'à HA ; elle n'apparaît dans aucun message ni journal.
 */

const TIMEOUT_MS = 15000;

/** Traduction des raisons HA (abort / errors) ; le code HA exact est toujours renvoyé à côté. */
const REASONS = {
  already_configured: "Déjà configuré dans Home Assistant.",
  already_in_progress: "Un ajout de cette carte est déjà en cours dans Home Assistant (notification « Découvert ») : terminez-le ou ignorez-le dans HA.",
  connection_error: "Home Assistant n'arrive pas à joindre la carte (IP, port 6053, réseau).",
  resolve_error: "Home Assistant ne résout pas l'adresse de la carte.",
  invalid_psk: "Clé de chiffrement refusée par la carte.",
  invalid_auth: "Authentification refusée par la carte.",
  reauth_successful: "Clé mise à jour dans Home Assistant.",
  mdns_missing_mac: "La découverte mDNS ne donne pas l'adresse MAC de la carte.",
  unknown: "Erreur inconnue côté Home Assistant.",
};

export class HaError extends Error {
  constructor(message, { status = 502, code = "", detail = "" } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

function client({ url, token, fetchImpl = fetch }) {
  const base = String(url || "").trim().replace(/\/$/, "");
  if (!base || !token) throw new HaError("Connexion Home Assistant non configurée (Admin → Home Assistant).", { status: 409, code: "not_configured" });
  return async (method, path, body) => {
    let r;
    try {
      r = await fetchImpl(`${base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
        body: body == null ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new HaError(`Home Assistant injoignable (${err instanceof Error ? err.message : "réseau"}).`, { code: "ha_unreachable" });
    }
    const text = await r.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (r.status === 401 || r.status === 403) throw new HaError(`Jeton Home Assistant refusé (HTTP ${r.status}) : il faut un jeton d'un compte administrateur.`, { code: "ha_auth" });
    if (!r.ok) throw new HaError(`Home Assistant a répondu HTTP ${r.status}${typeof data === "object" && data?.message ? ` : ${data.message}` : ""}.`, { code: `http_${r.status}` });
    return data;
  };
}

const norm = (s) => String(s ?? "").trim().toLowerCase();

/** Cette entrée / ce flow concerne-t-il la carte ? (MAC = unique_id ESPHome, sinon nom ESPHome ou nom convivial). */
export function matchesDevice(obj, device) {
  const mac = norm(device.mac);
  const names = [device.name, device.friendlyName, device.deviceKey].map(norm).filter(Boolean);
  const uid = norm(obj?.unique_id ?? obj?.context?.unique_id);
  if (mac && uid && uid.replace(/[^0-9a-f]/g, "") === mac.replace(/[^0-9a-f]/g, "")) return true;
  const ph = obj?.context?.title_placeholders || {};
  const candidates = [obj?.title, ph.name, ph.title, obj?.context?.host].map(norm).filter(Boolean);
  if (device.host && candidates.includes(norm(device.host))) return true;
  return candidates.some((c) => names.some((n) => c === n || c.includes(`(${n})`) || c.startsWith(`${n} (`)));
}

function entryLink(base, entryId) {
  return `${String(base).replace(/\/$/, "")}/config/integrations/integration/esphome#config_entry=${encodeURIComponent(entryId)}`;
}

/** Entités et appareil HA d'une entrée (API template ; vide si indisponible). */
async function entryEntities(call, entryId) {
  const safe = String(entryId).replace(/[^A-Za-z0-9_]/g, "");
  const template =
    "{% set ns = namespace(n=0, dev='') %}{% for e in integration_entities('esphome') %}" +
    `{% if config_entry_id(e) == '${safe}' %}{% set ns.n = ns.n + 1 %}{% if not ns.dev %}{% set ns.dev = device_id(e) or '' %}{% endif %}{% endif %}` +
    "{% endfor %}{{ ns.n }}|{{ ns.dev }}";
  try {
    const out = String(await call("POST", "/api/template", { template }));
    const [n, dev] = out.trim().split("|");
    return { entities: Number(n) || 0, deviceId: dev || "" };
  } catch {
    return { entities: null, deviceId: "" };
  }
}

async function describeEntry(call, base, entry, waitForEntities = 0) {
  let info = await entryEntities(call, entry.entry_id);
  for (let waited = 0; info.entities === 0 && waited < waitForEntities; waited += 1000) {
    await new Promise((r) => setTimeout(r, 1000));
    info = await entryEntities(call, entry.entry_id);
  }
  return {
    entryId: entry.entry_id,
    title: entry.title || "",
    state: entry.state || "",
    entities: info.entities,
    link: info.deviceId ? `${String(base).replace(/\/$/, "")}/config/devices/device/${encodeURIComponent(info.deviceId)}` : entryLink(base, entry.entry_id),
  };
}

/** Situation de la carte dans HA : entrée existante et/ou flow de découverte en attente. */
export async function homeAssistantStatus(ha, device) {
  const call = client(ha);
  const entries = (await call("GET", "/api/config/config_entries/entry?domain=esphome")) || [];
  const entry = (Array.isArray(entries) ? entries : []).find((e) => (!e.domain || e.domain === "esphome") && matchesDevice(e, device));
  const flows = (await call("GET", "/api/config/config_entries/flow").catch(() => [])) || [];
  const discovery = (Array.isArray(flows) ? flows : []).find((f) => f.handler === "esphome" && matchesDevice(f, device)) || null;
  return {
    entry: entry ? await describeEntry(call, ha.url, entry) : null,
    discovery: discovery ? { flowId: discovery.flow_id, step: discovery.step_id, source: discovery.context?.source || "" } : null,
  };
}

function failFromStep(step) {
  const code = step?.type === "abort" ? step.reason : Object.values(step?.errors || {})[0] || "unknown";
  return new HaError(`${REASONS[code] || `Home Assistant a refusé l'ajout`} (HA : ${code}).`, { status: 409, code });
}

/**
 * Ajoute la carte à HA. `device` : { host, port, key, name, friendlyName, deviceKey, mac }.
 * Renvoie { status: "added" | "already", entry, viaDiscovery }.
 */
export async function addToHomeAssistant(ha, device, { entityWaitMs = 10000 } = {}) {
  const call = client(ha);
  const before = await homeAssistantStatus(ha, device);
  if (before.entry) return { status: "already", entry: before.entry, viaDiscovery: false };

  let step;
  let viaDiscovery = false;
  if (before.discovery) {
    // Flow zeroconf en attente (discovery_confirm) : on le confirme plutôt que d'en créer un second
    // (HA refuserait « already_in_progress »).
    viaDiscovery = true;
    step = await call("POST", `/api/config/config_entries/flow/${encodeURIComponent(before.discovery.flowId)}`, before.discovery.step === "encryption_key" ? { noise_psk: device.key } : {});
  } else {
    step = await call("POST", "/api/config/config_entries/flow", { handler: "esphome", show_advanced_options: false });
    if (step?.type === "form" && step.step_id === "user") {
      step = await call("POST", `/api/config/config_entries/flow/${encodeURIComponent(step.flow_id)}`, { host: device.host, port: device.port || 6053 });
    }
  }
  for (let i = 0; i < 4 && step?.type === "form"; i++) {
    if (step.errors && Object.keys(step.errors).length) {
      await call("DELETE", `/api/config/config_entries/flow/${encodeURIComponent(step.flow_id)}`).catch(() => undefined);
      throw failFromStep(step);
    }
    if (step.step_id === "encryption_key" || step.step_id === "reauth_confirm") {
      step = await call("POST", `/api/config/config_entries/flow/${encodeURIComponent(step.flow_id)}`, { noise_psk: device.key });
    } else if (step.step_id === "discovery_confirm") {
      step = await call("POST", `/api/config/config_entries/flow/${encodeURIComponent(step.flow_id)}`, {});
    } else if (step.step_id === "user") {
      step = await call("POST", `/api/config/config_entries/flow/${encodeURIComponent(step.flow_id)}`, { host: device.host, port: device.port || 6053 });
    } else {
      await call("DELETE", `/api/config/config_entries/flow/${encodeURIComponent(step.flow_id)}`).catch(() => undefined);
      throw new HaError(`Étape Home Assistant inattendue (HA : ${step.step_id}).`, { status: 409, code: step.step_id });
    }
  }
  if (step?.type === "abort" && step.reason === "already_configured") {
    const after = await homeAssistantStatus(ha, device);
    return { status: "already", entry: after.entry, viaDiscovery };
  }
  if (step?.type !== "create_entry") throw failFromStep(step);
  const entry = step.result && step.result.entry_id ? step.result : { entry_id: step.result?.entry_id || step.entry_id, title: step.title };
  return { status: "added", entry: await describeEntry(call, ha.url, { ...entry, title: entry.title || step.title }, entityWaitMs), viaDiscovery };
}
