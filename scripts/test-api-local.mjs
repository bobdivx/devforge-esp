#!/usr/bin/env node
/**
 * Tests locaux de l'API authentifiée, sur une base SQLite jetable (aucun compte réel, aucune prod) :
 * forme de GET /api/devices, métadonnées du wizard, /api/wifi-networks, provisioning,
 * absence de mots de passe Wi-Fi en masse, heartbeat, statut des jobs ESPHome.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";

const dir = mkdtempSync(join(tmpdir(), "dfesp-api-"));
process.env.TURSO_DATABASE_URL = `file:${join(dir, "test.db")}`;
process.env.TURSO_AUTH_TOKEN = "local-test";
process.env.DFESP_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.DFESP_NO_COMPILER_BOOT = "1";
process.env.DFESP_SKIP_CATALOG_SEED = "1";
delete process.env.DEMO_SEED;

const { handleTursoRequest } = await import("./turso-api.mjs");
const identity = await import("./turso-identity.mjs");
const store = await import("./turso-store.mjs");
const { loadWebLib } = await import("./test-lib/load-web-lib.mjs");
const setup = await loadWebLib("device-setup");
const fleet = await loadWebLib("fleet");

async function call(method, url, { cookie, body, headers = {} } = {}) {
  const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = Readable.from(payload);
  req.method = method;
  req.url = url;
  req.headers = { host: "local", ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}), ...headers };
  const out = { status: 0, headers: {}, text: "" };
  const res = {
    statusCode: 200,
    headersSent: false,
    setHeader(name, value) {
      out.headers[name.toLowerCase()] = value;
    },
    getHeader(name) {
      return out.headers[name.toLowerCase()];
    },
    writeHead(status, h = {}) {
      this.statusCode = status;
      for (const [k, v] of Object.entries(h)) out.headers[k.toLowerCase()] = v;
    },
    write(chunk) {
      out.text += String(chunk);
    },
    end(chunk = "") {
      out.text += String(chunk);
      out.status = this.statusCode;
      this.headersSent = true;
    },
  };
  try {
    await handleTursoRequest(req, res);
  } catch (err) {
    out.status = err.status || 500;
    out.text = JSON.stringify({ error: err.message });
  }
  if (!out.status) out.status = res.statusCode;
  let json = null;
  try {
    json = JSON.parse(out.text);
  } catch {
    json = null;
  }
  return { ...out, json };
}

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (err) {
    console.error(`❌ ${name}\n   ${err.stack || err.message}`);
    process.exitCode = 1;
  }
}

await store.ensureTurso();
const admin = await identity.createFirstAdmin({ name: "Admin test", email: "admin-test@example.test", password: "motdepasse-admin-1" });
const adminCookie = `dfesp_session=${admin.token || admin}`;
await identity.createUser({ name: "Staff", email: "staff@example.test", password: "motdepasse-staff-1", role: "staff" });
const staffLogin = await identity.login("staff@example.test", "motdepasse-staff-1");
const staffCookie = `dfesp_session=${staffLogin.token || staffLogin}`;
const PASSWORD = "SuperSecretWifi!42";

await test("Sans session : /api/devices et /api/wifi-networks → 401", async () => {
  assert.equal((await call("GET", "/api/devices")).status, 401);
  assert.equal((await call("GET", "/api/wifi-networks")).status, 401);
  assert.equal((await call("POST", "/api/devices/x/provisioning", { body: {} })).status, 401);
});

let wifiA;
await test("Admin : enregistrement de deux réseaux Wi-Fi", async () => {
  const a = await call("POST", "/api/admin/wifi-secrets", { cookie: adminCookie, body: { ssid: "Maison", password: PASSWORD, priority: 5 } });
  assert.equal(a.status, 200, a.text);
  wifiA = a.json.id;
  const b = await call("POST", "/api/admin/wifi-secrets", { cookie: adminCookie, body: { ssid: "Atelier", password: "autre-mdp-123", priority: 1 } });
  assert.equal(b.status, 200, b.text);
});

await test("GET /api/admin/wifi-secrets?passwords=true ne renvoie aucun mot de passe", async () => {
  const r = await call("GET", "/api/admin/wifi-secrets?passwords=true", { cookie: adminCookie });
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.json));
  assert.ok(!r.text.includes(PASSWORD));
  assert.ok(r.json.every((n) => !("password" in n)));
  const one = await call("GET", `/api/admin/wifi-secrets/${wifiA}`, { cookie: adminCookie });
  assert.ok(!one.text.includes(PASSWORD));
});

await test("Staff : GET /api/wifi-networks → [{id, ssid, priority}] triés, sans mot de passe", async () => {
  const r = await call("GET", "/api/wifi-networks", { cookie: staffCookie });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.map((n) => n.ssid), ["Maison", "Atelier"]);
  assert.ok(r.json.every((n) => Object.keys(n).sort().join(",") === "id,priority,ssid"));
  assert.ok(!r.text.includes(PASSWORD));
  assert.equal(r.headers["cache-control"], "no-store");
});

let device;
await test("POST /api/devices enregistre purposeId, componentIds et GPIO dans meta", async () => {
  const meta = setup.setupMeta({ purposeId: "radar", componentIds: ["wifi", "mqtt", "hlk_ld2451", "uart_bus"], pins: { "hlk_ld2451.rx": 17, "hlk_ld2451.tx": 16 }, board: "ESP32" });
  const r = await call("POST", "/api/devices", { cookie: staffCookie, body: { name: "Radar garage", profile: "radar", chip: "esp32", meta } });
  assert.equal(r.status, 200, r.text);
  device = r.json;
  assert.equal(device.meta.purposeId, "radar");
  assert.equal(device.meta.pins["hlk_ld2451.rx"], 17);
  assert.ok(device.meta.deviceToken, "jeton appareil généré");
});

await test("GET /api/devices renvoie un tableau ; restauration exacte (pas de LD2450 imposé)", async () => {
  const r = await call("GET", "/api/devices", { cookie: staffCookie });
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.json), "la réponse est un tableau");
  const list = fleet.normalizeDeviceList(r.json);
  const found = list.find((d) => d.id === device.id);
  assert.ok(found);
  const restored = setup.restoreSetup(found);
  assert.equal(restored.purposeId, "radar");
  assert.ok(restored.componentIds.includes("hlk_ld2451"));
  assert.ok(!restored.componentIds.includes("hlk_ld2450"));
});

await test("PATCH /api/devices/:id met à jour les métadonnées (et protège le jeton)", async () => {
  const token = device.meta.deviceToken;
  const r = await call("PATCH", `/api/devices/${device.id}`, {
    cookie: staffCookie,
    body: { meta: { purposeId: "custom", componentIds: ["wifi", "bme280", "i2c_bus"], deviceToken: "pirate", esphomeYaml: "esphome:\n  name: x\n" } },
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.meta.purposeId, "custom");
  assert.deepEqual(r.json.meta.componentIds, ["wifi", "bme280", "i2c_bus"]);
  assert.equal(r.json.meta.deviceToken, token);
  assert.match(r.json.meta.esphomeYaml, /esphome:/);
});

await test("POST /api/devices/:id/provisioning : mot de passe d'un seul réseau, no-store", async () => {
  const r = await call("POST", `/api/devices/${device.id}/provisioning`, { cookie: staffCookie, body: { wifiId: wifiA } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.ssid, "Maison");
  assert.equal(r.json.password, PASSWORD);
  assert.equal(r.headers["cache-control"], "no-store");
  assert.ok(!r.text.includes("autre-mdp-123"), "un seul réseau");
  const missing = await call("POST", `/api/devices/${device.id}/provisioning`, { cookie: staffCookie, body: { wifiId: "inconnu" } });
  assert.equal(missing.status, 404);
  const ghost = await call("POST", "/api/devices/inconnu/provisioning", { cookie: staffCookie, body: { wifiId: wifiA } });
  assert.equal(ghost.status, 404);
});

await test("Heartbeat : jeton requis, puis appareil en ligne avec IP", async () => {
  const bad = await call("POST", `/api/devices/${device.id}/heartbeat`, { body: { ip: "192.168.1.42" }, headers: { "x-device-token": "faux" } });
  assert.equal(bad.status, 401);
  const ok = await call("POST", `/api/devices/${device.id}/heartbeat`, {
    body: { ip: "192.168.1.42", fw: "esphome" },
    headers: { "x-device-token": device.meta.deviceToken },
  });
  assert.equal(ok.status, 200, ok.text);
  const list = (await call("GET", "/api/devices", { cookie: staffCookie })).json;
  const found = list.find((d) => d.id === device.id);
  assert.equal(found.ip, "192.168.1.42");
  assert.equal(found.online, true);
  assert.equal(found.onlineVia, "heartbeat");
  assert.equal(fleet.presenceOf(found), "heartbeat");
});

await test("Job ESPHome terminé : statut « success » et logs exposés", async () => {
  const now = new Date().toISOString();
  await store.db().execute({
    sql: "INSERT INTO esphome_compile_jobs (id, device_id, user_id, yaml_content, status, progress, logs, created_at, completed_at, bin_size) VALUES (?, ?, ?, ?, 'success', 100, ?, ?, ?, 1234)",
    args: ["job-test", device.id, "usr-admin", "esphome:\n", "INFO Successfully compiled program.", now, now],
  });
  const r = await call("GET", "/api/esphome/compile/job-test", { cookie: staffCookie });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.status, "success");
  assert.match(r.json.logs, /Successfully compiled/);
  assert.equal(r.json.binSize, 1234);
  assert.equal(r.json.deviceId, device.id);
});

await test("Compilation : appareil inconnu refusé, OTA vers une IP publique refusé", async () => {
  const r = await call("POST", "/api/esphome/compile", { cookie: staffCookie, body: { yamlContent: "esphome:\n  name: x\n", deviceId: "inconnu" } });
  assert.equal(r.status, 404);
  const ota = await call("POST", "/api/esphome/ota", { cookie: staffCookie, body: { deviceIp: "8.8.8.8", jobId: "job-test" } });
  assert.equal(ota.status, 400);
});

console.log(`\n${passed} test(s) réussi(s)${process.exitCode ? " — des échecs" : ""}.`);
process.exit(process.exitCode || 0);
