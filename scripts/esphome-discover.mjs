/**
 * Retrouver l'IP d'une carte ESPHome quand ni l'IP remontée ni <nom>.local ne marchent
 * (cas courant en Docker : le multicast mDNS ne traverse pas le pont réseau du conteneur).
 *
 * Repli : balayage TCP du port 6053 (API native) sur les /24 privés connus, puis « hello »
 * natif qui donne le nom ESPHome de la carte ; on ne retient que la carte dont le nom
 * correspond exactement. Rien n'est envoyé d'autre qu'une poignée de main (pas de clé).
 *
 * Sous-réseaux : DFESP_LAN_SUBNETS (« 10.1.0.0/24,192.168.1.0/24 »), sinon les /24 des IP
 * déjà vues sur les autres appareils et des interfaces non Docker. DFESP_LAN_SCAN=0 désactive.
 */
import net from "node:net";
import os from "node:os";
import { privateIpv4 } from "./device-native.mjs";

const MAX_SUBNETS = 4;
// Échec mis en cache 8 s seulement : juste après un flash, la carte démarre et rejoint le Wi‑Fi
// pendant que l'assistant attend ; un cache plus long faisait rater la carte (une réussite est
// enregistrée sur l’appareil).
const CACHE_MS = 8 * 1000;
const recent = new Map(); // nom → { at, ip }

/** Lit le nom ESPHome dans une trame de réponse (Noise : 0x01, ou texte clair : 0x00). */
export function parseHelloReply(buf) {
  if (!buf || buf.length < 3) return null;
  if (buf[0] === 0x01) {
    const len = buf.readUInt16BE(1);
    if (buf.length < 3 + len || len < 1) return null;
    const payload = buf.subarray(3, 3 + len);
    // payload[0] = protocole choisi, puis « nom\0mac\0 » (mac depuis ESPHome 2023.x).
    const [name = "", mac = ""] = payload.subarray(1).toString("latin1").split("\0");
    return { encrypted: true, name, mac };
  }
  if (buf[0] === 0x00) return { encrypted: false, name: "", mac: "" };
  return null;
}

/** Poignée de main Noise minimale : renvoie { name, mac, encrypted } ou null. */
export function nativeHello(ip, { port = 6053, timeoutMs = 1500 } = {}) {
  return new Promise((resolve) => {
    const target = privateIpv4(ip);
    if (!target) return resolve(null);
    let buf = Buffer.alloc(0);
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };
    const socket = net.connect({ host: target, port });
    const timer = setTimeout(() => finish(parseHelloReply(buf)), timeoutMs);
    socket.on("connect", () => socket.write(Buffer.from([0x01, 0x00, 0x00])));
    socket.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      const parsed = parseHelloReply(buf);
      if (parsed && (parsed.name || !parsed.encrypted)) finish(parsed);
    });
    socket.on("error", () => finish(null));
    socket.on("close", () => finish(parseHelloReply(buf)));
  });
}

function subnetOf(ip) {
  const clean = privateIpv4(ip);
  return clean ? clean.split(".").slice(0, 3).join(".") : "";
}

/** /24 à balayer, dans l'ordre : configuration, IP connues, interfaces locales (hors Docker). */
export function lanSubnets({ knownIps = [], env = process.env, interfaces = os.networkInterfaces() } = {}) {
  const out = [];
  const add = (prefix) => {
    if (prefix && !out.includes(prefix)) out.push(prefix);
  };
  for (const raw of String(env.DFESP_LAN_SUBNETS || "").split(/[,\s]+/)) {
    const m = raw.trim().match(/^(\d+\.\d+\.\d+)\.\d+(?:\/24)?$/);
    if (m) add(subnetOf(`${m[1]}.1`));
  }
  for (const ip of knownIps) add(subnetOf(ip));
  for (const list of Object.values(interfaces || {})) {
    for (const i of list || []) {
      if (i.family !== "IPv4" && i.family !== 4) continue;
      if (i.internal) continue;
      // Ponts Docker (172.17-31) : jamais le réseau des cartes.
      if (/^172\.(1[6-9]|2\d|3[01])\./.test(i.address)) continue;
      add(subnetOf(i.address));
    }
  }
  return out.slice(0, MAX_SUBNETS);
}

/** Normalise un nom ESPHome pour comparaison (minuscules, « _ » = « - »). */
export function sameEsphomeName(a, b) {
  const n = (s) => String(s || "").trim().toLowerCase().replace(/_/g, "-");
  return Boolean(n(a)) && n(a) === n(b);
}

/**
 * Cherche la carte `name` sur le réseau local. Renvoie { ip, subnets, found: [{ip,name}] }.
 * Résultat mis en cache 2 min par nom pour ne pas balayer à chaque ouverture d'onglet.
 */
export async function discoverEsphomeDevice(name, { knownIps = [], env = process.env, hello = nativeHello, probePort = probeOpen, interfaces } = {}) {
  if (!name || env.DFESP_LAN_SCAN === "0") return { ip: "", subnets: [], found: [], skipped: true };
  const key = String(name).toLowerCase();
  const cached = recent.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) return { ...cached.result, cached: true };
  const subnets = lanSubnets({ knownIps, env, interfaces });
  const found = [];
  let ip = "";
  for (const prefix of subnets) {
    const hosts = Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`);
    const open = (await Promise.all(hosts.map((h) => probePort(h, 6053)))).filter(Boolean);
    const replies = await Promise.all(open.map(async (h) => ({ ip: h, ...((await hello(h)) || {}) })));
    for (const r of replies) {
      found.push({ ip: r.ip, name: r.name || "" });
      if (!ip && sameEsphomeName(r.name, name)) ip = r.ip;
    }
    if (ip) break;
  }
  const result = { ip, subnets, found };
  recent.set(key, { at: Date.now(), result });
  return result;
}

/**
 * Vérifie une IP donnée (vue dans la box, saisie par l'utilisateur) : port 6053 puis « hello »
 * natif. Aucune clé n'est envoyée. Renvoie { ok, code, name } :
 * ok (même nom) · other (autre carte) · closed (6053 fermé ou injoignable) · noname (réponse sans nom).
 */
export async function identifyEsphomeAt(ip, name, { hello = nativeHello, probePort = probeOpen } = {}) {
  const open = await probePort(ip, 6053, 2500);
  if (!open) return { ok: false, code: "closed", name: "" };
  const reply = await hello(ip, { timeoutMs: 3000 });
  if (!reply || !reply.name) return { ok: false, code: "noname", name: "", encrypted: reply ? reply.encrypted : null };
  if (!sameEsphomeName(reply.name, name)) return { ok: false, code: "other", name: reply.name };
  return { ok: true, code: "ok", name: reply.name };
}

export function forgetDiscovery(name) {
  if (name) recent.delete(String(name).toLowerCase());
  else recent.clear();
}

function probeOpen(ip, port, timeoutMs = 1200) {
  return new Promise((resolve) => {
    const s = net.connect({ host: ip, port });
    const t = setTimeout(() => {
      s.destroy();
      resolve(null);
    }, timeoutMs);
    s.on("connect", () => {
      clearTimeout(t);
      s.destroy();
      resolve(ip);
    });
    s.on("error", () => {
      clearTimeout(t);
      resolve(null);
    });
  });
}
