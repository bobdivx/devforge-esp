#!/usr/bin/env node
/** API native : erreurs de socket classées (jamais « write after end » brut), écriture SSE sûre, sonde de présence. */
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.TURSO_DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), "dfesp-nat-")), "t.db")}`;
process.env.TURSO_AUTH_TOKEN = "local-test";
process.env.DFESP_NO_COMPILER_BOOT = "1";
const { classifyNativeError, safeWrite } = await import("./esphome-native.mjs");
const wae = Object.assign(new Error("write after end"), { code: "ERR_STREAM_WRITE_AFTER_END" });
assert.deepEqual(classifyNativeError(wae).code, "disconnected");
assert.doesNotMatch(classifyNativeError(wae).message, /write after end/);
assert.equal(classifyNativeError(Object.assign(new Error("x"), { code: "EPIPE" })).code, "disconnected");
assert.equal(classifyNativeError(new Error("connect ECONNREFUSED 10.1.0.31:6053")).code, "refused", "API fermée (démarrage, mode sans échec)");
assert.equal(classifyNativeError(new Error("connect EHOSTUNREACH 10.1.0.251:6053")).code, "unreachable");
assert.equal(classifyNativeError(Object.assign(new Error("socket timeout"), { code: "ETIMEDOUT" })).code, "timeout");
// Chien de garde : un socket muet est détruit (la bibliothèque n'a ni délai de connexion ni de poignée de main).
{
  await (await import("./turso-store.mjs")).ensureTurso();
  const net = await import("node:net");
  const { nativeSession, SOCKET_IDLE_MS } = await import("./esphome-native.mjs");
  assert.equal(SOCKET_IDLE_MS, 45000);
  const sock = new net.Socket();
  let destroyed = null;
  sock.destroy = (e) => { destroyed = e; return sock; };
  const handlers = {};
  const { EventEmitter } = await import("node:events");
  const fh = Object.assign(new EventEmitter(), { socket: sock });
  const fake = { connection: { frameHelper: fh }, on: (ev, fn) => { (handlers[ev] ||= []).push(fn); }, connect() {}, disconnect() {} };
  const s = await nativeSession("wd1", "10.1.0.251", { factory: () => fake });
  assert.equal(sock.timeout, 45000, "délai d'inactivité posé sur le socket");
  sock.emit("timeout");
  assert.equal(destroyed?.code, "ETIMEDOUT", "socket muet détruit → close → reconnexion de la bibliothèque");
  handlers.error.forEach((fn) => fn(destroyed));
  assert.equal(s.code, "timeout");
  s.close();
}
const res = new PassThrough();
let dead = 0;
assert.equal(safeWrite(res, "a", () => dead++), true);
res.end();
assert.equal(safeWrite(res, "b", () => dead++), false, "flux fermé : pas d'écriture");
assert.equal(dead, 1);
const store = await import("./turso-store.mjs");
await store.ensureTurso();
const { presenceSweep } = await import("./esphome-presence.mjs");
await store.db().execute({ sql: "INSERT INTO devices (id, device_key, name, meta, created_at) VALUES ('d1','k1','A',?,?), ('d2','k2','B',?,?)", args: [JSON.stringify({ ip: "10.1.0.31" }), new Date().toISOString(), JSON.stringify({ ip: "8.8.8.8" }), new Date().toISOString()] });
const seen = await presenceSweep({ probe: async (ip) => ip === "10.1.0.31" });
assert.deepEqual(seen, ["d1"], "IP privée sondée, IP publique ignorée");
{
  const { probePort } = await import("./esphome-presence.mjs");
  const net = await import("node:net");
  const srv = net.createServer().listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const closed = srv.address().port;
  srv.close();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(await probePort("127.0.0.1", closed), true, "port fermé → RST → carte vivante (aucun slot API)");
  assert.equal(await probePort("10.255.255.1", 9, 300), false, "pas de réponse → absente");
}
let probed = 0;
const viaSession = await presenceSweep({ probe: async () => (probed++, true), liveSession: async (id) => id === "d1" });
assert.deepEqual(viaSession, ["d1"]);
assert.equal(probed, 0, "session native prête : aucune sonde TCP (pas de Accept/CONNECTION_CLOSED)");
const { isProbeNoise } = await import("./esphome-native.mjs");
assert.ok(isProbeNoise("[D][api:140]: Accept 192.168.1.20"));
assert.ok(isProbeNoise("[W][api.connection:1505]: 192.168.1.20 (192.168.1.20): Reading failed CONNECTION_CLOSED errno=128"));
assert.ok(!isProbeNoise("[I][ld2450:300]: Accept target 1"), "autres composants conservés");
assert.ok(!isProbeNoise("[D][api.connection:200]: Home Assistant 2026.10 (10.0.0.2): connected"));
const row = (await store.db().execute("SELECT last_seen_at FROM devices WHERE id = 'd1'")).rows[0];
assert.ok(row.last_seen_at);
console.log("✅ API native : erreurs classées, SSE sûr, présence par sonde 6053");
process.exit(0);
