#!/usr/bin/env node
/**
 * Tests locaux de l'API authentifiée, sur une base SQLite jetable (aucun compte réel, aucune prod) :
 * forme de GET /api/devices, métadonnées du wizard, /api/wifi-networks, provisioning,
 * absence de mots de passe Wi-Fi en masse, heartbeat, statut des jobs ESPHome.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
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
// Pas de balayage du réseau local pendant les tests (testé à part avec des sondes simulées).
process.env.DFESP_LAN_SCAN = "0";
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
  const out = { status: 0, headers: {}, text: "", chunks: [] };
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
      if (Buffer.isBuffer(chunk)) out.chunks.push(chunk);
      out.text += String(chunk);
    },
    end(chunk = "") {
      if (Buffer.isBuffer(chunk)) out.chunks.push(chunk);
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

await test("IP remontée → adresse locale automatique (sauf saisie manuelle)", async () => {
  let desk = (await call("GET", `/api/devices/${device.id}/desk`, { cookie: staffCookie })).json;
  assert.equal(desk.localUrl, "http://192.168.1.42");
  assert.equal(desk.localUrlAuto, true);
  const row0 = await store.findDeviceRow(device.id);
  assert.deepEqual(desk.componentIds, JSON.parse(row0.meta).componentIds, "composants exposés pour le schéma");
  assert.ok(desk.pins && typeof desk.pins === "object");
  await store.ingestMqtt({ device_id: device.deviceKey, fw: "2.3.0-ld2451", rssi: -61, ip: "192.168.1.43", metrics: [] });
  desk = (await call("GET", `/api/devices/${device.id}/desk`, { cookie: staffCookie })).json;
  assert.equal(desk.localUrl, "http://192.168.1.43", "MQTT met à jour l'adresse auto");
  let row = await store.findDeviceRow(device.id);
  assert.ok(!JSON.parse(row.meta).pairSentAt, "heartbeat récent : pas de commande pair");
  const aged = { ...JSON.parse(row.meta), heartbeatAt: new Date(Date.now() - 3600_000).toISOString() };
  await store.db().execute({ sql: "UPDATE devices SET meta = ? WHERE id = ?", args: [JSON.stringify(aged), device.id] });
  await store.ingestMqtt({ device_id: device.deviceKey, fw: "2.3.0-ld2451", ip: "192.168.1.43", metrics: [] });
  row = await store.findDeviceRow(device.id);
  assert.ok(JSON.parse(row.meta).pairSentAt, "firmware 2.3 sans heartbeat récent : commande pair envoyée");
  await call("PATCH", `/api/devices/${device.id}`, { cookie: staffCookie, body: { localUrl: "http://192.168.1.99" } });
  await store.ingestMqtt({ device_id: device.deviceKey, fw: "2.3.0-ld2451", ip: "192.168.1.44", metrics: [] });
  desk = (await call("GET", `/api/devices/${device.id}/desk`, { cookie: staffCookie })).json;
  assert.equal(desk.localUrl, "http://192.168.1.99", "saisie manuelle conservée");
  await call("PATCH", `/api/devices/${device.id}`, { cookie: staffCookie, body: { localUrl: "" } });
});

await test("OTA firmware maison : l'ordre MQTT porte l'URL du binaire et le jeton", async () => {
  const r = await store.requestDeviceOta(device.id, { origin: "https://devforge-esp.jeser.app", chip: "esp32" });
  assert.match(r.url, /^https:\/\/devforge-esp\.jeser\.app\/firmware\/dfesp\.bin\?v=/);
  const evil = await store.requestDeviceOta(device.id, { origin: "http://evil.test", chip: "esp32" });
  assert.match(evil.url, /^https:\/\/devforge-esp\.jeser\.app\//, "origine non https ignorée");
});

await test("Relais API native : session, liste blanche, IP privée, détection", async () => {
  const { createServer } = await import("node:http");
  const { networkInterfaces } = await import("node:os");
  const lan = Object.values(networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address));
  const anon = await call("POST", `/api/devices/${device.id}/native`, { body: { path: "/api/status" } });
  assert.equal(anon.status, 401);
  const badPath = await call("POST", `/api/devices/${device.id}/native`, { cookie: staffCookie, body: { path: "/api/config", method: "POST" } });
  assert.equal(badPath.status, 400);
  const anonDetect = await call("POST", `/api/devices/${device.id}/detect`, { body: {} });
  assert.equal(anonDetect.status, 401);
  const pub = await call("POST", `/api/devices/${device.id}/detect`, { cookie: staffCookie, body: { address: "8.8.8.8" } });
  assert.equal(pub.json.ok, false);
  assert.ok(pub.json.tried.some((t) => t.host === "8.8.8.8" && /non privée/.test(t.result)));
  if (!lan) {
    console.log("   (pas d'IP privée locale : test du faux appareil ignoré)");
    return;
  }
  let seenToken = "";
  const fake = createServer((req, res) => {
    seenToken = String(req.headers["x-device-token"] || "");
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/status") res.end(JSON.stringify({ device_id: device.deviceKey, fw_version: "2.3.0-ld2451", wifi_ip: lan.address }));
    else if (req.url === "/api/sensors") res.end(JSON.stringify({ sensors: [] }));
    else {
      res.statusCode = 404;
      res.end("{}");
    }
  });
  await new Promise((r) => fake.listen(0, lan.address, r));
  process.env.DFESP_NATIVE_TEST_PORT = String(fake.address().port);
  try {
    const found = await call("POST", `/api/devices/${device.id}/detect`, { cookie: staffCookie, body: { address: lan.address } });
    assert.equal(found.json.ok, true, found.text);
    assert.equal(found.json.ip, lan.address);
    const desk = (await call("GET", `/api/devices/${device.id}/desk`, { cookie: staffCookie })).json;
    assert.equal(desk.localUrl, `http://${lan.address}`);
    const st = await call("POST", `/api/devices/${device.id}/native`, { cookie: staffCookie, body: { path: "/api/status" } });
    assert.equal(st.status, 200);
    assert.equal(st.json.ok, true);
    assert.equal(JSON.parse(st.json.data).device_id, device.deviceKey);
    assert.equal(seenToken, device.meta.deviceToken, "jeton ajouté côté serveur");
    assert.equal(st.headers["cache-control"], "no-store");
  } finally {
    delete process.env.DFESP_NATIVE_TEST_PORT;
    fake.close();
  }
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

await test("YAML ESPHome versionné : migration (radar51 → LD2451 UART), versions, restauration", async () => {
  // Ancien appareil dfesp sans métadonnées, comme radar51 (firmware 2.2.0-ld2451).
  const now = new Date().toISOString();
  await store.db().execute({
    sql: "INSERT INTO devices (id, device_key, name, chip, profile, fw_version, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    args: ["legacy-radar51", "dfesp-radar51", "radar51", "esp32", "custom", "2.2.0-ld2451", "{}", now],
  });
  const noSession = await call("GET", "/api/devices/legacy-radar51/yaml");
  assert.equal(noSession.status, 401);
  const r = await call("GET", "/api/devices/legacy-radar51/yaml", { cookie: staffCookie });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.current.version, 1);
  assert.equal(r.json.current.source, "migration");
  assert.match(r.json.current.yaml, /^ld2451:/m);
  assert.match(r.json.current.yaml, /baud_rate: 115200/);
  const uart = r.json.model.buses.find((b) => b.kind === "uart");
  assert.deepEqual(uart.pins.map((p) => p.gpio).sort(), [16, 17]);
  assert.ok(r.json.model.components.some((c) => c.platform === "ld2451" && c.bus?.kind === "uart"));
  // Tous les appareils existants ont une version 1.
  const all = await store.db().execute("SELECT COUNT(*) AS n FROM devices d WHERE NOT EXISTS (SELECT 1 FROM device_yaml_versions v WHERE v.device_id = d.id)");
  assert.equal(Number(all.rows[0].n), 0);
  // Nouvelle version, YAML identique ignoré, YAML invalide refusé.
  const edited = r.json.current.yaml.replace("rx_pin: GPIO16", "rx_pin: GPIO17").replace("tx_pin: GPIO17", "tx_pin: GPIO16");
  const put = await call("PUT", "/api/devices/legacy-radar51/yaml", { cookie: staffCookie, body: { yaml: edited, note: "RX/TX inversés" } });
  assert.equal(put.status, 200, put.text);
  assert.equal(put.json.version, 2);
  assert.equal(put.json.model.buses[0].pins.find((p) => p.key === "rx_pin").gpio, 17);
  const same = await call("PUT", "/api/devices/legacy-radar51/yaml", { cookie: staffCookie, body: { yaml: edited } });
  assert.equal(same.json.created, false);
  const bad = await call("PUT", "/api/devices/legacy-radar51/yaml", { cookie: staffCookie, body: { yaml: "esphome: [x\n" } });
  assert.equal(bad.status, 400);
  // La fiche et meta.esphomeYaml suivent la version courante.
  const desk = await call("GET", "/api/devices/legacy-radar51/desk", { cookie: staffCookie });
  assert.equal(desk.json.yamlVersion, 2);
  assert.match(desk.json.esphomeYaml, /rx_pin: GPIO17/);
  // PATCH meta.esphomeYaml (éditeur de la fiche) → version 3 ; restauration de la 1 → version 4.
  await call("PATCH", "/api/devices/legacy-radar51", { cookie: staffCookie, body: { meta: { esphomeYaml: edited + "\n# note\n" } } });
  const list = await call("GET", "/api/devices/legacy-radar51/yaml", { cookie: staffCookie });
  assert.deepEqual(list.json.versions.map((v) => v.version), [3, 2, 1]);
  const restored = await call("POST", "/api/devices/legacy-radar51/yaml/1/restore", { cookie: staffCookie });
  assert.equal(restored.json.version, 4);
  assert.match(restored.json.current.yaml, /rx_pin: GPIO16/);
  const v1 = await call("GET", "/api/devices/legacy-radar51/yaml/1", { cookie: staffCookie });
  assert.equal(v1.json.version, 1);
});

await test("Dépannage : YAML de diagnostic versionné à part, mise à jour « update » dans l'historique", async () => {
  const diagLib = await loadWebLib("diagnostic-yaml");
  const updates = await loadWebLib("yaml-updates");
  const before = await call("GET", "/api/devices/legacy-radar51/yaml", { cookie: staffCookie });
  const versions = before.json.versions.length;
  assert.equal((await call("GET", "/api/devices/legacy-radar51/diagnostic")).status, 401);
  const empty = await call("GET", "/api/devices/legacy-radar51/diagnostic", { cookie: staffCookie });
  assert.equal(empty.status, 200, empty.text);
  assert.equal(empty.json.active, null);
  const plan = diagLib.generateDiagnosticYaml(before.json.current.yaml, { baseVersion: before.json.current.version });
  const put = await call("PUT", "/api/devices/legacy-radar51/diagnostic", { cookie: staffCookie, body: { yaml: plan.yaml, baseVersion: before.json.current.version, note: "test" } });
  assert.equal(put.status, 200, put.text);
  assert.equal(put.json.active.version, 1);
  assert.equal(put.json.active.baseVersion, before.json.current.version);
  assert.match(put.json.active.yaml, /Diag UART/);
  const again = await call("PUT", "/api/devices/legacy-radar51/diagnostic", { cookie: staffCookie, body: { yaml: plan.yaml } });
  assert.equal(again.json.active.version, 2);
  assert.deepEqual(again.json.versions.map((v) => [v.version, v.active]), [[2, true], [1, false]]);
  // L'historique normal n'a pas bougé.
  const after = await call("GET", "/api/devices/legacy-radar51/yaml", { cookie: staffCookie });
  assert.equal(after.json.versions.length, versions);
  assert.doesNotMatch(after.json.current.yaml, /DIAGNOSTIC/);
  const end = await call("DELETE", "/api/devices/legacy-radar51/diagnostic", { cookie: staffCookie });
  assert.equal(end.json.ended, true);
  assert.equal(end.json.active, null);
  assert.equal((await call("PUT", "/api/devices/legacy-radar51/diagnostic", { cookie: staffCookie, body: { yaml: "esphome: [x\n" } })).status, 400);
  // Bandeau « Appliquer » : nouvelle version source « update ».
  const v1 = readFileSync(new URL("./test-lib/fixtures/radar51-v1.yaml", import.meta.url), "utf8");
  assert.equal((await call("PUT", "/api/devices/legacy-radar51/yaml", { cookie: staffCookie, body: { yaml: v1 } })).status, 200);
  const next = updates.applyUpdates(v1);
  const up = await call("PUT", "/api/devices/legacy-radar51/yaml", { cookie: staffCookie, body: { yaml: next, source: "update", note: "Mise à jour : LD2451 v1→v2" } });
  assert.equal(up.status, 200, up.text);
  assert.equal(up.json.current.source, "update");
  assert.equal(up.json.version, after.json.current.version + 2);
  assert.deepEqual(updates.pendingUpdates(up.json.current.yaml), []);
});

await test("Composants maison sans GitHub : migration des YAML, compilation locale, export zip", async () => {
  const { migrateDevforgeSources, currentDeviceYaml } = await import("./device-yaml.mjs");
  const { yamlForBuild } = await import("./esphome-compiler.mjs");
  const before = await currentDeviceYaml("legacy-radar51");
  const legacy = before.yaml.replace(/devforge:\/\/components/g, "github://bobdivx/devforge-esp@main");
  assert.match(legacy, /github:\/\/bobdivx/);
  await call("PUT", "/api/devices/legacy-radar51/yaml", { cookie: staffCookie, body: { yaml: legacy } });
  const n = await migrateDevforgeSources();
  assert.ok(n >= 1);
  const after = await currentDeviceYaml("legacy-radar51");
  assert.equal(after.source, "migration");
  assert.doesNotMatch(after.yaml, /github/);
  assert.match(after.yaml, /source: devforge:\/\/components/);
  assert.equal(await migrateDevforgeSources(), 0);
  const desk = await call("GET", "/api/devices/legacy-radar51/desk", { cookie: staffCookie });
  assert.doesNotMatch(desk.json.esphomeYaml, /github/);
  // Compilation : source locale vers le dossier embarqué, jamais GitHub.
  const built = yamlForBuild(after.yaml);
  assert.match(built, /type: local\n\s+path: .*components/);
  assert.doesNotMatch(built, /github|devforge:\/\//);
  // Santé : dossier et composants annoncés.
  const health = await call("GET", "/api/health");
  assert.ok(health.json.features.includes("esphome-local-components"));
  assert.ok(health.json.esphomeComponents.components.includes("ld2451"));
  // Export zip : YAML en ./components + sources du composant.
  const noSession = await call("GET", "/api/devices/legacy-radar51/yaml/export.zip");
  assert.equal(noSession.status, 401);
  const zip = await call("GET", "/api/devices/legacy-radar51/yaml/export.zip", { cookie: staffCookie });
  assert.equal(zip.status, 200);
  assert.equal(zip.headers["content-type"], "application/zip");
  const dir = mkdtempSync(join(tmpdir(), "dfesp-zip-"));
  writeFileSync(join(dir, "x.zip"), Buffer.concat(zip.chunks));
  execFileSync("python3", ["-c", "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; z.extractall(sys.argv[2])", join(dir, "x.zip"), dir]);
  const exported = readFileSync(join(dir, "dfesp-radar51", "dfesp-radar51.yaml"), "utf8");
  assert.match(exported, /type: local\n\s+path: \.\/components/);
  assert.ok(existsSync(join(dir, "dfesp-radar51", "components", "ld2451", "__init__.py")));
  assert.ok(existsSync(join(dir, "dfesp-radar51", "components", "ld2451", "ld2451.cpp")));
  assert.ok(existsSync(join(dir, "dfesp-radar51", "secrets.yaml.example")));
});

await test("GET /api/esphome/reference : référentiel public, cache", async () => {
  const r = await call("GET", "/api/esphome/reference");
  assert.equal(r.status, 200);
  assert.ok(r.json.count > 600);
  assert.match(r.headers["cache-control"], /max-age/);
});

await test("Nouvel appareil : YAML version 1 dès la création", async () => {
  const r = await call("POST", "/api/devices", { cookie: staffCookie, body: { name: "Serre", profile: "custom", meta: { purposeId: "custom", componentIds: ["wifi", "bme280", "i2c_bus"], esphomeExtras: ["dht/sensor"] } } });
  assert.deepEqual(r.json.meta?.esphomeExtras ?? ["dht/sensor"], ["dht/sensor"]);
  assert.equal(r.status, 200, r.text);
  const y = await call("GET", `/api/devices/${r.json.id}/yaml`, { cookie: staffCookie });
  assert.equal(y.json.current.version, 1);
  assert.ok(y.json.model.buses.some((b) => b.kind === "i2c"));
});

await test("Découverte ESPHome : hello natif, sous-réseaux, nom vérifié, IP enregistrée", async () => {
  const d = await import("./esphome-discover.mjs");
  // Réponse Noise « server hello » : 0x01, longueur, protocole, nom\0mac\0.
  const payload = Buffer.concat([Buffer.from([1]), Buffer.from("dfesp-monesp\0AA:BB:CC:DD:EE:FF\0", "latin1")]);
  const frame = Buffer.concat([Buffer.from([1, payload.length >> 8, payload.length & 255]), payload]);
  assert.deepEqual(d.parseHelloReply(frame), { encrypted: true, name: "dfesp-monesp", mac: "AA:BB:CC:DD:EE:FF" });
  assert.equal(d.parseHelloReply(Buffer.from([1, 0])), null);
  assert.equal(d.sameEsphomeName("DFESP_monesp", "dfesp-monesp"), true);
  assert.equal(d.sameEsphomeName("", ""), false);
  // Sous-réseaux : env d'abord, puis IP connues, puis interfaces hors pont Docker ; jamais d'IP publique.
  const subnets = d.lanSubnets({
    env: { DFESP_LAN_SUBNETS: "192.168.1.0/24" },
    knownIps: ["10.1.0.60", "8.8.8.8", "10.1.0.61"],
    interfaces: { eth0: [{ family: "IPv4", address: "172.17.0.16", internal: false }], lan: [{ family: "IPv4", address: "10.2.0.5", internal: false }] },
  });
  assert.deepEqual(subnets, ["192.168.1", "10.1.0", "10.2.0"]);
  // Seule la carte dont le nom ESPHome correspond est retenue.
  const open = new Set(["10.1.0.55", "10.1.0.145", "10.1.0.77"]);
  const names = { "10.1.0.55": "volet", "10.1.0.145": "porte", "10.1.0.77": "dfesp-monesp" };
  const opts = { env: {}, knownIps: ["10.1.0.60"], interfaces: {}, probePort: async (ip) => (open.has(ip) ? ip : null), hello: async (ip) => ({ encrypted: true, name: names[ip], mac: "" }) };
  d.forgetDiscovery();
  const hit = await d.discoverEsphomeDevice("dfesp-monesp", opts);
  assert.equal(hit.ip, "10.1.0.77");
  assert.equal(hit.found.length, 3);
  d.forgetDiscovery();
  assert.equal((await d.discoverEsphomeDevice("radar50", opts)).ip, "");
  assert.equal((await d.discoverEsphomeDevice("dfesp-monesp", { ...opts, env: { DFESP_LAN_SCAN: "0" } })).skipped, true);
  // Une IP non privée n'est jamais sondée.
  assert.equal(await d.nativeHello("8.8.8.8"), null);
});

await test("API native ESPHome : flux SSE protégé, session Noise, entités, états, logs, commandes", async () => {
  const { startFakeDevice } = await import("./test-lib/fake-esphome-device.mjs");
  const native = await import("./esphome-native.mjs");
  const { encrypt } = await import("./crypto.mjs");
  assert.equal((await call("GET", "/api/devices/x/esphome/stream")).status, 401);
  assert.equal((await call("POST", "/api/devices/x/esphome/command", { body: { key: 1 } })).status, 401);
  const created = await call("POST", "/api/devices", { cookie: staffCookie, body: { name: "Radar ESPHome", profile: "custom", meta: { firmware: "esphome" } } });
  const id = created.json.id;
  // Sans adresse : le flux s'ouvre puis se ferme avec un statut clair.
  const noAddr = await call("GET", `/api/devices/${id}/esphome/stream`, { cookie: staffCookie });
  assert.equal(noAddr.headers["content-type"], "text/event-stream; charset=utf-8");
  assert.match(noAddr.text, /sans-adresse/);
  assert.match(noAddr.text, /"code":"no-address"/);
  // Pas de session native ouverte → commande refusée proprement.
  assert.equal((await call("POST", `/api/devices/${id}/esphome/command`, { cookie: staffCookie, body: { key: 1 } })).status, 409);
  const desk = await call("GET", `/api/devices/${id}/desk`, { cookie: staffCookie });
  assert.equal(desk.json.transport, "esphome");
  // IP publique jamais contactée.
  await store.db().execute({ sql: "UPDATE devices SET meta = json_set(meta, '$.ip', '8.8.8.8') WHERE id = ?", args: [id] });
  assert.match((await call("GET", `/api/devices/${id}/esphome/stream`, { cookie: staffCookie })).text, /sans-adresse/);
  // Session Noise avec la clé de esphome_device_secrets, contre une fausse carte locale.
  const key = randomBytes(32).toString("base64");
  const now = new Date().toISOString();
  await store.db().execute({ sql: "INSERT INTO esphome_device_secrets (device_id, ota_password_encrypted, api_key_encrypted, created_at, updated_at) VALUES (?,?,?,?,?)", args: [id, encrypt("ota"), encrypt(key), now, now] });
  const port = 20000 + Math.floor(Math.random() * 20000);
  const srv = await startFakeDevice({ port, encryptionKey: key });
  const session = await native.nativeSession(id, "127.0.0.1", { port });
  const chunks = [];
  const res = { write: (c) => chunks.push(String(c)), end() {}, on() {} };
  session.subscribe(res);
  const wait = async (pred, ms = 6000) => {
    const t0 = Date.now();
    while (!pred()) {
      if (Date.now() - t0 > ms) throw new Error("délai dépassé");
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  await wait(() => session.status === "prêt" && session.entities.size >= 12 && session.logs.length > 0);
  const snap = session.snapshot();
  const relay = snap.entities.find((e) => e.objectId === "relay");
  assert.equal(relay.domain, "switch");
  assert.ok(snap.entities.find((e) => e.objectId === "max_distance").max === 10);
  assert.deepEqual(snap.entities.find((e) => e.objectId === "sensitivity").options, ["Basse", "Normale", "Haute"]);
  assert.ok(chunks.some((c) => c.startsWith("event: state")));
  const cmd = await call("POST", `/api/devices/${id}/esphome/command`, { cookie: staffCookie, body: { key: relay.key, value: true } });
  assert.equal(cmd.status, 200, cmd.text);
  await wait(() => session.states.get(relay.key)?.value === true);
  const bad = await call("POST", `/api/devices/${id}/esphome/command`, { cookie: staffCookie, body: { key: snap.entities.find((e) => e.objectId === "sensitivity").key, value: "Inconnue" } });
  assert.equal(bad.status, 400);
  // Historique borné.
  for (const h of session.history.values()) assert.ok(h.length <= 720);
  native.closeAllNativeSessions();
  srv.close();
});

await test("Home Assistant et clé de chiffrement : 401 sans session, 403 invité, ajout réservé admin, clé sur confirmation et no-store", async () => {
  const { encrypt } = await import("./crypto.mjs");
  for (const [m, u, b] of [["GET", "/api/devices/x/home-assistant"], ["POST", "/api/devices/x/home-assistant", {}], ["POST", "/api/devices/x/esphome/encryption-key", { confirm: true }], ["GET", "/api/devices/x/esphome/encryption-key"]]) {
    assert.equal((await call(m, u, { body: b })).status, 401, `${m} ${u}`);
  }
  await identity.createUser({ name: "Invité", email: "guest@example.test", password: "motdepasse-guest-1", role: "guest" });
  const g = await identity.login("guest@example.test", "motdepasse-guest-1");
  const guestCookie = `dfesp_session=${g.token || g}`;
  const created = await call("POST", "/api/devices", { cookie: staffCookie, body: { name: "Radar HA", profile: "custom", meta: { firmware: "esphome" } } });
  const id = created.json.id;
  assert.equal((await call("POST", `/api/devices/${id}/esphome/encryption-key`, { cookie: guestCookie, body: { confirm: true } })).status, 403);
  assert.equal((await call("GET", `/api/devices/${id}/home-assistant`, { cookie: guestCookie })).status, 403);
  assert.equal((await call("POST", `/api/devices/${id}/home-assistant`, { cookie: staffCookie, body: {} })).status, 403, "ajout HA réservé admin");
  assert.equal((await call("POST", `/api/devices/${id}/esphome/encryption-key`, { cookie: staffCookie, body: {} })).status, 400, "confirmation requise");
  assert.equal((await call("POST", `/api/devices/${id}/esphome/encryption-key`, { cookie: staffCookie, body: { confirm: true } })).status, 404, "jamais compilé");
  const key = randomBytes(32).toString("base64");
  const now = new Date().toISOString();
  await store.db().execute({ sql: "INSERT INTO esphome_device_secrets (device_id, ota_password_encrypted, api_key_encrypted, created_at, updated_at) VALUES (?,?,?,?,?)", args: [id, encrypt("ota"), encrypt(key), now, now] });
  const r = await call("POST", `/api/devices/${id}/esphome/encryption-key`, { cookie: staffCookie, body: { confirm: true } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.key, key);
  assert.match(r.headers["cache-control"], /no-store/);
  assert.equal(r.json.verified.device, false, "sans adresse : non vérifiée sur la carte");
  assert.equal((await call("GET", `/api/devices/${id}/esphome/encryption-key`, { cookie: staffCookie })).status, 405);
  const st = await call("GET", `/api/devices/${id}/home-assistant`, { cookie: staffCookie });
  assert.equal(st.status, 200);
  assert.ok(!st.text.includes(key));
});

await test("Migrer vers ESPHome : radar51 reste en MQTT, OTA à jeton unique, confirmation puis retour possible", async () => {
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const artifacts = join(dir, "artifacts");
  process.env.DFESP_ESPHOME_ARTIFACTS_DIR = artifacts;
  const before = await call("GET", "/api/devices/legacy-radar51/desk", { cookie: staffCookie });
  assert.equal(before.json.transport, "dfesp");
  assert.equal((await call("POST", "/api/devices/legacy-radar51/migrate/ota", { body: { jobId: "x" } })).status, 401);
  assert.equal((await call("POST", "/api/devices/legacy-radar51/migrate/ota", { cookie: staffCookie, body: { jobId: "job-test" } })).status, 409, "job d'un autre appareil refusé");
  const now = new Date().toISOString();
  await store.db().execute({
    sql: "INSERT INTO esphome_compile_jobs (id, device_id, user_id, yaml_content, chip, status, progress, logs, created_at, completed_at, bin_size, bin_path) VALUES (?, ?, ?, ?, 'esp32', 'success', 100, '', ?, ?, 4, ?)",
    args: ["job-migr", "legacy-radar51", "usr-admin", "esphome:\n", now, now, join(artifacts, "job-migr", "firmware.bin")],
  });
  mkdirSync(join(artifacts, "job-migr"), { recursive: true });
  writeFileSync(join(artifacts, "job-migr", "firmware.bin"), Buffer.from([0xe9, 1, 2, 3]));
  const r = await call("POST", "/api/devices/legacy-radar51/migrate/ota", { cookie: staffCookie, body: { jobId: "job-migr", origin: "https://devforge.test" } });
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.url, /^https:\/\/devforge\.test\/api\/esphome\/compile\/job-migr\/ota\/[A-Za-z0-9_-]{20,}\.bin$/);
  const path = new URL(r.json.url).pathname;
  assert.equal((await call("GET", path.replace(/ota\/[^/]+\.bin$/, "ota/aaaaaaaaaaaaaaaaaaaaaaaa.bin"))).status, 404, "jeton inconnu");
  assert.equal((await call("GET", path.replace("job-migr", "job-test"))).status, 404, "jeton lié au job");
  const dl = await call("GET", path);
  assert.equal(dl.status, 200);
  assert.equal(dl.headers["content-type"], "application/octet-stream");
  await call("GET", path);
  await call("GET", path);
  assert.equal((await call("GET", path)).status, 404, "3 téléchargements au plus");
  // Toujours MQTT tant que la migration n'est pas confirmée.
  assert.equal((await call("GET", "/api/devices/legacy-radar51/desk", { cookie: staffCookie })).json.transport, "dfesp");
  await call("PATCH", "/api/devices/legacy-radar51", { cookie: staffCookie, body: { meta: { firmware: "esphome", migratedToEsphome: now } } });
  const after = await call("GET", "/api/devices/legacy-radar51/desk", { cookie: staffCookie });
  assert.equal(after.json.transport, "esphome");
  assert.equal(after.json.migratedToEsphome, now);
  await call("PATCH", "/api/devices/legacy-radar51", { cookie: staffCookie, body: { meta: { firmware: "dfesp", migratedToEsphome: null } } });
  assert.equal((await call("GET", "/api/devices/legacy-radar51/desk", { cookie: staffCookie })).json.transport, "dfesp");
});

console.log(`\n${passed} test(s) réussi(s)${process.exitCode ? " — des échecs" : ""}.`);
process.exit(process.exitCode || 0);
