/**
 * Accès serveur → API HTTP native du firmware dfesp (http://<ip>/api/...).
 * Le navigateur est en HTTPS : il ne peut pas joindre http://10.x directement (contenu mixte),
 * donc la fiche passe par POST /api/devices/:id/native et /detect.
 *
 * Garde-fous : cible = IP privée IPv4 (10/8, 172.16/12, 192.168/16) ou <nom>.local résolu en IP privée,
 * chemins en liste blanche, pas de redirection suivie, délai court, jeton ajouté côté serveur.
 */
import dgram from "node:dgram";
import { lookup } from "node:dns/promises";

const ALLOWED = new Map([
  ["GET /api/status", true],
  ["GET /api/sensors", true],
  ["GET /api/radar", true],
  ["GET /api/radar/config", true],
  ["POST /api/radar/config", true],
  ["GET /api/logs", true],
]);

export function isAllowedNativePath(method, path) {
  return ALLOWED.has(`${String(method || "GET").toUpperCase()} ${String(path || "").split("?")[0]}`);
}

/** IPv4 privée stricte (pas de loopback, pas de link-local, pas de nom d'hôte déguisé). */
export function privateIpv4(value) {
  const text = String(value || "").trim();
  const m = text.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return "";
  const n = m.slice(1).map(Number);
  if (n.some((x) => x > 255)) return "";
  const [a, b] = n;
  const ok = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  return ok ? n.join(".") : "";
}

/** Extrait l'hôte d'une adresse saisie (« 10.1.0.60 », « http://10.1.0.60/ », « radar.local »). */
export function hostOf(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`);
    if (url.protocol !== "http:") return "";
    if (url.port && url.port !== "80") return "";
    return url.hostname.toLowerCase();
  } catch {
    return "";
  }
}

function encodeName(name) {
  const parts = name.split(".").filter(Boolean);
  const bufs = parts.map((p) => Buffer.concat([Buffer.from([Buffer.byteLength(p)]), Buffer.from(p)]));
  return Buffer.concat([...bufs, Buffer.from([0])]);
}

function skipName(buf, offset) {
  while (offset < buf.length) {
    const len = buf[offset];
    if (len === 0) return offset + 1;
    if ((len & 0xc0) === 0xc0) return offset + 2;
    offset += len + 1;
  }
  return offset;
}

/** Requête mDNS minimale (type A) sur 224.0.0.251:5353. */
export function mdnsResolve(name, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
    const header = Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
    // QTYPE A, QCLASS IN avec bit « unicast response »
    const question = Buffer.concat([encodeName(name), Buffer.from([0, 1, 0x80, 1])]);
    const packet = Buffer.concat([header, question]);
    let done = false;
    const finish = (ip) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        /* déjà fermé */
      }
      resolve(ip || "");
    };
    const timer = setTimeout(() => finish(""), timeoutMs);
    socket.on("error", () => finish(""));
    socket.on("message", (msg) => {
      try {
        const qd = msg.readUInt16BE(4);
        const an = msg.readUInt16BE(6) + msg.readUInt16BE(8) + msg.readUInt16BE(10);
        let off = 12;
        for (let i = 0; i < qd; i++) off = skipName(msg, off) + 4;
        for (let i = 0; i < an && off < msg.length; i++) {
          off = skipName(msg, off);
          const type = msg.readUInt16BE(off);
          const len = msg.readUInt16BE(off + 8);
          const data = msg.subarray(off + 10, off + 10 + len);
          off += 10 + len;
          if (type === 1 && len === 4) {
            const ip = privateIpv4([...data].join("."));
            if (ip) return finish(ip);
          }
        }
      } catch {
        /* paquet illisible */
      }
    });
    socket.bind(0, () => {
      try {
        socket.send(packet, 5353, "224.0.0.251");
      } catch {
        finish("");
      }
    });
  });
}

/** Résout un hôte en IP privée : IPv4 directe, sinon <nom>.local (résolveur système puis mDNS). */
export async function resolvePrivateHost(host) {
  const direct = privateIpv4(host);
  if (direct) return direct;
  if (!/^[a-z0-9-]{1,63}\.local$/.test(host)) return "";
  try {
    const found = await lookup(host, { family: 4 });
    const ip = privateIpv4(found.address);
    if (ip) return ip;
  } catch {
    /* pas de nss-mdns dans le conteneur */
  }
  return mdnsResolve(host);
}

/** Appel HTTP vers la carte (IP privée déjà résolue). */
export async function callDevice(ip, path, { method = "GET", token = "", body, timeoutMs = 4000 } = {}) {
  const target = privateIpv4(ip);
  if (!target) throw Object.assign(new Error("Adresse locale non privée : refusée."), { status: 400 });
  const headers = { accept: "application/json" };
  if (token) headers["X-Device-Token"] = token;
  let payload;
  if (body && typeof body === "object") {
    headers["content-type"] = "application/x-www-form-urlencoded";
    payload = new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)])).toString();
  }
  const port = process.env.DFESP_NATIVE_TEST_PORT ? `:${Number(process.env.DFESP_NATIVE_TEST_PORT)}` : "";
  const response = await fetch(`http://${target}${port}${path}`, {
    method,
    headers,
    body: payload,
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = (await response.text()).slice(0, 64000);
  return { ok: response.ok, status: response.status, data: text };
}

/** Candidats à essayer, dans l'ordre : saisie, IP remontée, adresse locale, <deviceKey>.local. */
export function detectCandidates({ given, meta = {}, deviceKey }) {
  const list = [];
  const push = (value, via) => {
    const host = hostOf(value);
    if (host && !list.some((c) => c.host === host)) list.push({ host, via });
  };
  if (given) push(given, "saisie");
  if (meta.ip) push(meta.ip, "ip-remontee");
  if (meta.localUrl) push(meta.localUrl, "adresse-locale");
  if (deviceKey) push(`${String(deviceKey).toLowerCase().replace(/[^a-z0-9-]/g, "-")}.local`, "mdns");
  return list;
}
