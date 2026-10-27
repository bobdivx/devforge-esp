/**
 * Client serveur de l'API native ESPHome (protobuf sur TCP 6053, chiffrement Noise avec la clé
 * API de esphome_device_secrets), via @2colors/esphome-native-api (MIT, gère Noise).
 *
 * Une session par appareil, partagée par tous les onglets ouverts : liste des entités,
 * états, petit historique des capteurs (borné), logs (bornés). Le navigateur reçoit tout en SSE
 * (route /api/devices/:id/esphome/stream), derrière la session et le contrôle d'accès ;
 * le serveur ne se connecte qu'à des IP privées. La session se ferme 60 s après le dernier
 * abonné.
 */
import esphomeApi from "@2colors/esphome-native-api";
import { db } from "./turso-store.mjs";

const { Client } = esphomeApi;
const HISTORY_POINTS = 720; // 1 h à une mesure toutes les 5 s, ou moins si plus fréquent
const HISTORY_MS = 60 * 60 * 1000;
const LOG_LINES = 300;
const IDLE_MS = 60 * 1000;
export const SOCKET_IDLE_MS = 45 * 1000;

const sessions = new Map();

const TYPE_DOMAIN = {
  Sensor: "sensor",
  BinarySensor: "binary_sensor",
  Switch: "switch",
  Light: "light",
  Number: "number",
  Select: "select",
  Button: "button",
  TextSensor: "text_sensor",
  Text: "text",
  Fan: "fan",
  Cover: "cover",
  Climate: "climate",
  Lock: "lock",
  Siren: "siren",
  MediaPlayer: "media_player",
  Camera: "camera",
};
const CATEGORY = { 0: "", 1: "config", 2: "diagnostic" };
const LOG_LEVEL = { 1: "E", 2: "W", 3: "I", 4: "C", 5: "D", 6: "V", 7: "VV" };

/** Entité normalisée (indépendante du composant : aucune UI spécifique au LD2451 etc.). */
export function normalizeEntity(type, config) {
  const c = config || {};
  return {
    key: c.key,
    domain: TYPE_DOMAIN[type] || String(type || "").toLowerCase(),
    objectId: c.objectId || "",
    name: c.name || c.objectId || String(c.key),
    unit: c.unitOfMeasurement || "",
    decimals: typeof c.accuracyDecimals === "number" ? c.accuracyDecimals : null,
    deviceClass: c.deviceClass || "",
    category: CATEGORY[c.entityCategory] ?? "",
    icon: c.icon || "",
    disabled: Boolean(c.disabledByDefault),
    min: typeof c.minValue === "number" ? c.minValue : null,
    max: typeof c.maxValue === "number" ? c.maxValue : null,
    step: typeof c.step === "number" ? c.step : null,
    options: Array.isArray(c.optionsList) ? c.optionsList : [],
    numeric: type === "Sensor" || type === "Number",
  };
}

/** Valeur d'état normalisée : nombre, booléen, texte, ou objet lumière. */
export function normalizeState(domain, s) {
  if (!s) return null;
  if (s.missingState) return null;
  if (domain === "light") return { on: Boolean(s.state), brightness: typeof s.brightness === "number" ? s.brightness : null };
  if (domain === "cover") return { position: typeof s.position === "number" ? s.position : null, operation: s.currentOperation ?? 0 };
  if (domain === "sensor" || domain === "number") return typeof s.state === "number" && Number.isFinite(s.state) ? s.state : null;
  if (domain === "binary_sensor" || domain === "switch") return Boolean(s.state);
  return s.state ?? null;
}

export async function deviceApiKey(deviceId) {
  const r = await db().execute({ sql: "SELECT api_key_encrypted FROM esphome_device_secrets WHERE device_id = ?", args: [deviceId] });
  if (!r.rows.length) return "";
  const { decrypt } = await import("./crypto.mjs");
  try {
    return decrypt(String(r.rows[0].api_key_encrypted));
  } catch {
    return "";
  }
}

export async function hasEsphomeSecrets(deviceId) {
  try {
    const r = await db().execute({ sql: "SELECT 1 FROM esphome_device_secrets WHERE device_id = ? LIMIT 1", args: [deviceId] });
    return r.rows.length > 0;
  } catch {
    return false;
  }
}

/** Redirection de test (base jetable) : « hôte:port » ou « ip=hôte:port;… » choisie selon l'IP de l'appareil. */
function nativeTestAddr(raw, ip) {
  if (!raw) return null;
  const v = String(raw);
  if (!v.includes("=")) return v.split(":");
  const hit = v.split(";").map((x) => x.split("=")).find(([k]) => k === ip);
  return hit ? hit[1].split(":") : null;
}

class NativeSession {
  constructor(deviceId, ip, port, encryptionKey, factory) {
    this.deviceId = deviceId;
    this.ip = ip;
    this.port = port;
    this.status = "connexion";
    this.error = "";
    this.deviceInfo = null;
    this.entities = new Map();
    this.states = new Map();
    this.history = new Map();
    this.logs = [];
    this.subscribers = new Set();
    this.idleTimer = null;
    // Tests et captures sur base jetable : DFESP_NATIVE_TEST_ADDR=127.0.0.1:port redirige vers une fausse carte
    // (ou « ip=127.0.0.1:port;ip2=… » : une fausse carte par adresse d'appareil).
    const testAddr = nativeTestAddr(process.env.DFESP_NATIVE_TEST_ADDR, ip);
    this.client = (factory || ((o) => new Client(o)))({
      host: testAddr ? testAddr[0] : ip,
      port: testAddr ? Number(testAddr[1]) : port,
      encryptionKey,
      clientInfo: "DevForgeESP",
      // dumpConfig : la carte rejoue sa configuration à la connexion (scan I²C, sondes 1-Wire) pour le Dépannage.
      initializeSubscribeLogs: { level: 5, dumpConfig: true },
      reconnect: true,
      reconnectInterval: 10000,
      clearSession: true,
    });
    this.client.on("connected", () => {
      // Nouvelle connexion (redémarrage, OTA, autre firmware) : on repart d'une liste vide. Sans cela, les
      // entités d'un ancien firmware (ex. « Diag UART » du mode diagnostic) restaient affichées après l'OTA.
      if (this.entities.size || this.states.size) {
        this.entities.clear();
        this.states.clear();
        this.history.clear();
        this.broadcast("reset", {});
      }
      this.client.connection?.setMaxListeners?.(0);
      this.setStatus("connecté");
    });
    this.client.on("initialized", () => {
      this.setStatus("prêt");
      this.touch();
    });
    this.client.on("disconnected", () => this.setStatus("déconnecté"));
    this.client.on("deviceInfo", (info) => {
      this.deviceInfo = {
        name: info.name,
        friendlyName: info.friendlyName || "",
        model: info.model || "",
        esphomeVersion: info.esphomeVersion || "",
        compilationTime: info.compilationTime || "",
        mac: info.macAddress || "",
        manufacturer: info.manufacturer || "",
      };
      this.broadcast("info", this.deviceInfo);
    });
    this.client.on("newEntity", (entity) => {
      const e = normalizeEntity(entity.type, entity.config);
      this.entities.set(e.key, { ...e, ref: entity });
      this.broadcast("entity", e);
      entity.on("state", (s) => this.onState(e, s));
    });
    // Logs lus sur la trame brute : la lib décode le texte en ASCII (accents perdus), on veut de l'UTF-8.
    const helper = this.client.connection?.frameHelper;
    const onLog = (l) => {
      if (isProbeNoise(String(l.message || ""))) return;
      const line = { at: Date.now(), level: LOG_LEVEL[l.level] || String(l.level), message: String(l.message || "").replace(/\x1b\[[0-9;]*m/g, "") };
      this.logs.push(line);
      if (this.logs.length > LOG_LINES) this.logs.splice(0, this.logs.length - LOG_LINES);
      this.broadcast("log", line);
    };
    if (helper) {
      helper.on("message", (m) => {
        if (m?.constructor?.type !== "SubscribeLogsResponse") return;
        onLog({ level: m.getLevel(), message: Buffer.from(m.getMessage_asU8()).toString("utf8") });
      });
    } else this.client.on("logs", onLog);
    // Chien de garde du socket : la bibliothèque n'a ni délai de connexion ni délai de poignée de main, et après
    // 3 pings sans réponse elle ne fait qu'un end() (FIN) qui attend la carte indéfiniment si elle ne répond plus
    // sur le réseau : la session restait figée sur « Connexion à la carte… ». 45 s sans aucun échange (la carte
    // envoie logs et réponses aux pings toutes les 15 s) → socket détruit, la reconnexion repart 10 s plus tard.
    const sock = this.client.connection?.frameHelper?.socket;
    if (sock?.setTimeout) {
      sock.setTimeout(SOCKET_IDLE_MS);
      sock.on("timeout", () => sock.destroy(Object.assign(new Error("socket timeout"), { code: "ETIMEDOUT" })));
    }
    this.client.on("error", (err) => {
      // Erreurs de socket pendant une reconnexion (« write after end », EPIPE, ECONNRESET…) : la
      // bibliothèque se reconnecte seule ; on publie un code traduisible, jamais le message brut.
      const { code, message } = classifyNativeError(err);
      // Journal serveur : une ligne par changement de cause (IP + code système), pour distinguer
      // carte absente du réseau (EHOSTUNREACH, délai) et API fermée (ECONNREFUSED : démarrage, mode sans échec).
      if (code !== this.code) console.warn(`[esphome-native] ${this.ip}:${this.port} ${code} (${err?.code || String(err?.message || err).slice(0, 80)})`);
      this.error = message;
      this.code = code;
      this.broadcast("status", { status: this.status, error: this.error, code });
    });
    this.client.connect();
  }

  setStatus(status) {
    this.status = status;
    if (status === "prêt") {
      this.error = "";
      this.code = "";
    }
    this.broadcast("status", { status, error: this.error, code: this.code || "" });
  }

  /** Présence : l'API native compte comme « vu » (au plus une écriture par minute). */
  touch() {
    const now = Date.now();
    if (now - (this.touchedAt || 0) < 60000) return;
    this.touchedAt = now;
    db()
      .execute({ sql: "UPDATE devices SET last_seen_at = ? WHERE id = ?", args: [new Date(now).toISOString(), this.deviceId] })
      .catch(() => {});
  }

  onState(e, s) {
    this.touch();
    const value = normalizeState(e.domain, s);
    const at = Date.now();
    this.states.set(e.key, { value, at });
    // Historique : capteurs numériques, et binaires en 0/1 (frise de présence).
    const point = e.domain === "sensor" && typeof value === "number" ? value : e.domain === "binary_sensor" && typeof value === "boolean" ? Number(value) : null;
    if (point != null) {
      const h = this.history.get(e.key) || [];
      h.push([at, point]);
      while (h.length > HISTORY_POINTS || (h.length && at - h[0][0] > HISTORY_MS)) h.shift();
      this.history.set(e.key, h);
    }
    this.broadcast("state", { key: e.key, value, at });
  }

  snapshot() {
    return {
      status: this.status,
      error: this.error,
      code: this.code || "",
      ip: this.ip,
      info: this.deviceInfo,
      entities: [...this.entities.values()].map(({ ref, ...e }) => e),
      states: Object.fromEntries([...this.states].map(([k, v]) => [k, v])),
      history: Object.fromEntries([...this.history].map(([k, v]) => [k, v])),
      logs: this.logs.slice(-100),
    };
  }

  broadcast(event, data) {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of [...this.subscribers]) safeWrite(res, chunk, () => this.subscribers.delete(res));
  }

  subscribe(res) {
    clearTimeout(this.idleTimer);
    this.subscribers.add(res);
    const drop = () => {
      clearInterval(ping);
      if (!this.subscribers.delete(res)) return;
      if (!this.subscribers.size) this.idleTimer = setTimeout(() => this.close(), IDLE_MS);
    };
    const ping = setInterval(() => safeWrite(res, ": ping\n\n", drop), 20000);
    safeWrite(res, `event: snapshot\ndata: ${JSON.stringify(this.snapshot())}\n\n`, drop);
    res.on("close", drop);
    res.on("error", drop);
  }

  /** Commande générique, validée contre l'entité déclarée par la carte. */
  command({ key, value, brightness }) {
    const e = this.entities.get(Number(key));
    if (!e) throw Object.assign(new Error("Entité inconnue."), { status: 404 });
    const c = this.client.connection;
    if (!this.client.connected) throw Object.assign(new Error("Carte non connectée."), { status: 409 });
    switch (e.domain) {
      case "switch":
        return c.switchCommandService({ key: e.key, state: Boolean(value) });
      case "light": {
        const data = { key: e.key, state: Boolean(value) };
        if (typeof brightness === "number") data.brightness = Math.max(0, Math.min(1, brightness));
        return c.lightCommandService(data);
      }
      case "number": {
        const n = Number(value);
        if (!Number.isFinite(n)) throw Object.assign(new Error("Valeur numérique attendue."), { status: 400 });
        const lo = e.min ?? -Infinity;
        const hi = e.max ?? Infinity;
        return c.numberCommandService({ key: e.key, state: Math.max(lo, Math.min(hi, n)) });
      }
      case "select":
        if (!e.options.includes(String(value))) throw Object.assign(new Error("Option inconnue."), { status: 400 });
        return c.selectCommandService({ key: e.key, state: String(value) });
      case "button":
        return c.buttonCommandService({ key: e.key });
      case "cover": {
        // « open » / « close » / « stop », ou position 0…1.
        if (value === "stop") return c.coverCommandService({ key: e.key, stop: true });
        const position = value === "open" ? 1 : value === "close" ? 0 : Number(value);
        if (!Number.isFinite(position)) throw Object.assign(new Error("Commande de volet inconnue."), { status: 400 });
        return c.coverCommandService({ key: e.key, position: Math.max(0, Math.min(1, position)) });
      }
      default:
        throw Object.assign(new Error(`Commande non prise en charge pour ${e.domain}.`), { status: 400 });
    }
  }

  close() {
    clearTimeout(this.idleTimer);
    try {
      this.client.disconnect();
    } catch {
      /* déjà fermée */
    }
    const subs = [...this.subscribers];
    this.subscribers.clear();
    for (const res of subs) if (!res.writableEnded && !res.destroyed) res.end();
    if (sessions.get(this.deviceId) === this) sessions.delete(this.deviceId);
  }
}

/** Écrit sur un flux SSE seulement s'il est encore ouvert ; sinon le détache (`onDead`). */
export function safeWrite(res, chunk, onDead) {
  if (!res || res.writableEnded || res.destroyed) {
    onDead?.();
    return false;
  }
  try {
    res.write(chunk);
    return true;
  } catch {
    onDead?.();
    return false;
  }
}

/** Erreur de la bibliothèque native → code stable pour l'UI (le texte brut reste dans les logs serveur). */
export function classifyNativeError(err) {
  const raw = err instanceof Error ? `${err.code || ""} ${err.message}` : String(err || "");
  if (/write after end|EPIPE|ECONNRESET|socket hang up|ERR_STREAM|closed/i.test(raw)) return { code: "disconnected", message: "Carte déconnectée, nouvelle tentative…" };
  if (/ETIMEDOUT|timeout/i.test(raw)) return { code: "timeout", message: "La carte ne répond pas (délai dépassé)." };
  // Refus : la carte répond sur le réseau mais son API est fermée (démarrage, mode sans échec après des redémarrages en boucle).
  if (/ECONNREFUSED/i.test(raw)) return { code: "refused", message: "La carte répond mais son API (port 6053) est fermée : démarrage en cours ou mode sans échec." };
  if (/EHOSTUNREACH|ENETUNREACH/i.test(raw)) return { code: "unreachable", message: "Carte injoignable sur le port 6053." };
  if (/encrypt|noise|handshake|key|psk/i.test(raw)) return { code: "bad-key", message: "Clé de chiffrement refusée par la carte." };
  console.warn("[esphome-native]", raw);
  return { code: "native-error", message: "Erreur de l'API native." };
}

/**
 * Session (créée au besoin). `ip` doit déjà être une IP privée résolue par l'appelant.
 * Une nouvelle IP ou une nouvelle clé recrée la session.
 */
export async function nativeSession(deviceId, ip, { port = 6053, factory } = {}) {
  const key = await deviceApiKey(deviceId);
  const current = sessions.get(deviceId);
  if (current && current.ip === ip && current.port === port && current.key === key) return current;
  current?.close();
  const s = new NativeSession(deviceId, ip, port, key, factory);
  s.key = key;
  sessions.set(deviceId, s);
  return s;
}

/** Lignes « Accept <ip> » / « CONNECTION_CLOSED » du composant api : bruit des sondes TCP de présence. */
export function isProbeNoise(message) {
  const m = String(message || "").replace(/\x1b\[[0-9;]*m/g, "");
  return /\[api[\w.]*(:\d+)?\]/.test(m) && /(\bAccept(ed)?\b.*\d+\.\d+\.\d+\.\d+|CONNECTION_CLOSED)/.test(m);
}

export function existingSession(deviceId) {
  return sessions.get(deviceId) || null;
}

export function closeAllNativeSessions() {
  for (const s of [...sessions.values()]) s.close();
}

/**
 * La carte accepte-t-elle la clé enregistrée ? (poignée de main Noise réussie avec deviceApiKey).
 * Réutilise la session ouverte si elle est prête ; sinon en ouvre une, attend au plus `timeoutMs`,
 * et la ferme si personne ne la regarde. Renvoie aussi l'identité de la carte (MAC, nom).
 */
export async function probeNativeKey(deviceId, ip, { timeoutMs = 8000, factory, port = 6053 } = {}) {
  const key = await deviceApiKey(deviceId);
  const had = sessions.get(deviceId);
  const s = await nativeSession(deviceId, ip, { factory, port });
  const started = Date.now();
  while (s.status !== "prêt" && Date.now() - started < timeoutMs) await new Promise((r) => setTimeout(r, 200));
  const out = { ok: s.status === "prêt" && s.key === key, status: s.status, error: s.error, info: s.deviceInfo };
  if (s !== had && !s.subscribers.size) s.close();
  return out;
}
