#!/usr/bin/env node
/**
 * Ajout à Home Assistant (config flow ESPHome simulé) et clé de chiffrement, sur base jetable :
 * flow de découverte réutilisé, flow « user » complet, clé refusée, déjà configuré, HA injoignable,
 * jeton refusé ; route complète avec contrôle de la clé sur une fausse carte (poignée de main Noise).
 *   node scripts/test-home-assistant.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const dir = mkdtempSync(join(tmpdir(), "dfesp-ha-"));
process.env.TURSO_DATABASE_URL = `file:${join(dir, "test.db")}`;
process.env.TURSO_AUTH_TOKEN = "local-test";
process.env.DFESP_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.DFESP_NO_COMPILER_BOOT = "1";
process.env.DFESP_SKIP_CATALOG_SEED = "1";

const store = await import("./turso-store.mjs");
const { encrypt } = await import("./crypto.mjs");
const native = await import("./esphome-native.mjs");
const haLib = await import("./home-assistant-esphome.mjs");
const { handleDeviceHomeAssistantRoute } = await import("./device-home-assistant.mjs");
const { startFakeHomeAssistant } = await import("./test-lib/fake-home-assistant.mjs");
const { startFakeDevice } = await import("./test-lib/fake-esphome-device.mjs");

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`✅ ${name}`);
  } catch (err) {
    process.exitCode = 1;
    console.log(`❌ ${name}\n   ${err.stack?.split("\n").slice(0, 4).join("\n   ")}`);
  }
}

const KEY = randomBytes(32).toString("base64");
const device = { host: "10.1.0.60", port: 6053, key: KEY, name: "dfesp-radar51", friendlyName: "radar51", deviceKey: "dfesp-radar51", mac: "AA:BB:CC:DD:EE:FF" };

await test("Découverte zeroconf en attente (discovery_confirm) : réutilisée, clé envoyée, N entités + lien appareil", async () => {
  const ha = await startFakeHomeAssistant({ deviceKey: KEY, discovery: true });
  const out = await haLib.addToHomeAssistant({ url: ha.url, token: "ha-token" }, device, { entityWaitMs: 0 });
  assert.equal(out.status, "added");
  assert.equal(out.viaDiscovery, true);
  assert.equal(out.entry.entities, 34);
  assert.equal(out.entry.link, `${ha.url}/config/devices/device/dev123`);
  assert.ok(!ha.state.calls.includes("POST /api/config/config_entries/flow"), "aucun second flow créé");
  assert.equal(ha.state.flows.size, 0, "flow de découverte terminé");
  assert.ok(ha.state.bodies.some((b) => b?.noise_psk === KEY));
  // Deuxième clic : déjà là.
  const again = await haLib.addToHomeAssistant({ url: ha.url, token: "ha-token" }, device, { entityWaitMs: 0 });
  assert.equal(again.status, "already");
  assert.equal(again.entry.entities, 34);
  ha.close();
});

await test("Sans découverte : flow user (host, port 6053) puis encryption_key → entrée créée", async () => {
  const ha = await startFakeHomeAssistant({ deviceKey: KEY });
  const out = await haLib.addToHomeAssistant({ url: ha.url, token: "ha-token" }, device, { entityWaitMs: 0 });
  assert.equal(out.status, "added");
  assert.equal(out.viaDiscovery, false);
  assert.deepEqual(ha.state.bodies.find((b) => b?.host), { host: "10.1.0.60", port: 6053 });
  assert.deepEqual(ha.state.bodies.find((b) => b?.handler), { handler: "esphome", show_advanced_options: false });
  ha.close();
});

await test("Erreurs HA exactes : clé invalide, injoignable, déjà configuré, jeton refusé, HA hors ligne — sans jamais la clé", async () => {
  const add = (ha, d = device, token = "ha-token") => haLib.addToHomeAssistant({ url: ha.url, token }, d, { entityWaitMs: 0 });
  let ha = await startFakeHomeAssistant({ deviceKey: "autre-cle" });
  await assert.rejects(add(ha), (e) => e.code === "invalid_psk" && /Clé de chiffrement refusée/.test(e.message) && !e.message.includes(KEY));
  assert.equal(ha.state.flows.size, 0, "flow abandonné proprement");
  ha.close();
  ha = await startFakeHomeAssistant({ deviceKey: KEY, reachable: false });
  await assert.rejects(add(ha), (e) => e.code === "connection_error" && /joindre la carte/.test(e.message));
  ha.close();
  ha = await startFakeHomeAssistant({ deviceKey: KEY, entries: [{ entry_id: "e1", domain: "esphome", title: "Garage", unique_id: "aa:bb:cc:dd:ee:ff", entities: 12, device_id: "d1" }] });
  const already = await add(ha);
  assert.equal(already.status, "already");
  assert.equal(already.entry.title, "Garage");
  // MAC inconnue (carte jamais connectée) : HA répond already_configured au flow user → « déjà ».
  const noMac = await add(ha, { ...device, mac: "", friendlyName: "x", name: "y", deviceKey: "z" });
  assert.equal(noMac.status, "already");
  ha.close();
  ha = await startFakeHomeAssistant({ token: "bon" });
  await assert.rejects(add(ha, device, "mauvais"), (e) => e.code === "ha_auth");
  ha.close();
  await assert.rejects(haLib.addToHomeAssistant({ url: "http://127.0.0.1:1", token: "t" }, device), (e) => e.code === "ha_unreachable");
  await assert.rejects(haLib.addToHomeAssistant({ url: "", token: "" }, device), (e) => e.code === "not_configured" && e.status === 409);
});

await test("Correspondance carte ↔ HA : MAC (unique_id), nom « radar51 (dfesp-radar51) », pas de faux positif", () => {
  assert.ok(haLib.matchesDevice({ unique_id: "aa:bb:cc:dd:ee:ff" }, device));
  assert.ok(haLib.matchesDevice({ context: { title_placeholders: { name: "radar51 (dfesp-radar51)" } } }, { ...device, mac: "" }));
  assert.ok(haLib.matchesDevice({ title: "dfesp-radar51" }, { ...device, mac: "" }));
  assert.ok(!haLib.matchesDevice({ unique_id: "11:22:33:44:55:66", title: "radar52" }, device));
});

await test("Route complète : clé vérifiée sur la carte (Noise), MAC de la carte, admin requis, clé révélée no-store + même clé que le dernier build", async () => {
  await store.ensureTurso();
  const id = "dev-radar51";
  const now = new Date().toISOString();
  await store.db().execute({ sql: "INSERT INTO devices (id, device_key, name, chip, profile, fw_version, meta, created_at) VALUES (?,?,?,?,?,?,?,?)", args: [id, "dfesp-radar51", "radar51", "esp32", "radar", "esphome 2026.6.5", "{}", now] });
  await store.db().execute({ sql: "INSERT INTO esphome_device_secrets (device_id, ota_password_encrypted, api_key_encrypted, created_at, updated_at) VALUES (?,?,?,?,?)", args: [id, encrypt("ota"), encrypt(KEY), now, now] });
  await store.db().execute({
    sql: "INSERT INTO esphome_compile_jobs (id, device_id, user_id, yaml_content, chip, status, progress, created_at, completed_at, api_key_encrypted) VALUES ('job1', ?, 'u', '', 'esp32', 'success', 100, ?, ?, ?)",
    args: [id, now, now, encrypt(KEY)],
  });
  const port = 20000 + Math.floor(Math.random() * 20000);
  const card = await startFakeDevice({ port, encryptionKey: KEY, name: "dfesp-radar51" });
  const ha = await startFakeHomeAssistant({ deviceKey: KEY, discovery: true, device: { name: "dfesp-radar51", friendlyName: "radar51", mac: "aa:bb:cc:dd:ee:ff" } });
  await store.saveHomeAssistant({ url: ha.url, token: "ha-token" });
  const calls = [];
  const run = async (method, path, { admin = true, body = {} } = {}) => {
    const res = { status: 0, headers: {}, body: null };
    const ctx = {
      requireFleetSession: async () => ({ user: { role: admin ? "admin" : "staff" } }),
      assertDeviceAccess: () => undefined,
      isAdmin: (s) => s.user.role === "admin",
      findDeviceRow: async (x) => (x === id ? (await store.db().execute({ sql: "SELECT * FROM devices WHERE id = ?", args: [id] })).rows[0] : null),
      nativeHostOf: async () => "10.1.0.60",
      readJson: async () => body,
      json: (_r, status, b, h) => Object.assign(res, { status, body: b, headers: h || {} }),
      probe: (devId, _host) => {
        calls.push(devId);
        return native.probeNativeKey(devId, "127.0.0.1", { port });
      },
    };
    assert.equal(await handleDeviceHomeAssistantRoute({}, {}, path, method, ctx), true);
    return res;
  };
  const st = await run("GET", `/api/devices/${id}/home-assistant`);
  assert.equal(st.status, 200);
  assert.equal(st.body.entry, null);
  assert.equal(st.body.discovery.step, "discovery_confirm");
  assert.equal((await run("POST", `/api/devices/${id}/home-assistant`, { admin: false })).status, 403, "ajout réservé à l'admin");
  const added = await run("POST", `/api/devices/${id}/home-assistant`);
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.status, "added");
  assert.equal(added.body.keyCheckedOnDevice, true, "la carte accepte la clé");
  assert.equal(added.body.entry.entities, 34);
  assert.equal(added.headers["cache-control"], "no-store, private");
  assert.ok(!JSON.stringify(added.body).includes(KEY), "la clé ne revient pas au navigateur");
  const st2 = await run("GET", `/api/devices/${id}/home-assistant`);
  assert.equal(st2.body.entry.entities, 34);
  // Clé : confirmation obligatoire ; puis exactement la clé acceptée par la carte et compilée.
  assert.equal((await run("POST", `/api/devices/${id}/esphome/encryption-key`, { admin: false, body: {} })).status, 400);
  const k = await run("POST", `/api/devices/${id}/esphome/encryption-key`, { admin: false, body: { confirm: true } });
  assert.equal(k.status, 200);
  assert.equal(k.body.key, KEY);
  assert.equal(k.body.verified.device, true);
  assert.deepEqual([k.body.verified.lastBuild.same, k.body.verified.lastBuild.jobId], [true, "job1"]);
  assert.equal(k.headers["cache-control"], "no-store, private");
  assert.equal((await run("GET", `/api/devices/${id}/esphome/encryption-key`)).status, 405, "jamais en GET");
  // Mauvaise clé côté carte : la vérification le dit.
  card.close();
  native.closeAllNativeSessions();
  const other = await startFakeDevice({ port, encryptionKey: randomBytes(32).toString("base64") });
  const bad = await run("POST", `/api/devices/${id}/esphome/encryption-key`, { body: { confirm: true } });
  assert.equal(bad.body.verified.device, false);
  other.close();
  native.closeAllNativeSessions();
  ha.close();
});

console.log(`\n${passed} test(s) réussi(s)${process.exitCode ? " — des échecs" : ""}.`);
process.exit(process.exitCode || 0);
