#!/usr/bin/env node
/**
 * Tests unitaires (sans réseau ni base) :
 * générateur YAML ESPHome, mapping usage/composants, restauration d'un appareil, état en ligne,
 * forme de la liste /api/devices, redirections /flotte → /appareils.
 *
 * Option : ESPHOME_BIN=/chemin/esphome valide aussi les YAML générés avec `esphome config`.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";
import { legacyRedirectTarget } from "./legacy-redirects.mjs";

const yaml = await loadWebLib("esphome-yaml");
const setup = await loadWebLib("device-setup");
const updates = await loadWebLib("yaml-updates");
const purposes = await loadWebLib("esp-purposes");
const components = await loadWebLib("esp-components");
const fleet = await loadWebLib("fleet");
const wiring = await loadWebLib("device-wiring");
const chart = await loadWebLib("device-chart");
const native = await import("./device-native.mjs");

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`✅ ${name}`);
  } catch (err) {
    console.error(`❌ ${name}\n   ${err.message}`);
    process.exitCode = 1;
  }
}

const LD2451 = ["wifi", "mqtt", "hlk_ld2451", "uart_bus"];

await test("LD2451 : UART RX GPIO16 / TX GPIO17 à 115200 bauds par défaut, composant externe ld2451", () => {
  const text = yaml.generateEsphomeYaml({ name: "Radar garage", deviceKey: "dfesp-radar-garage", board: "ESP32", componentIds: LD2451 });
  assert.match(text, /rx_pin: GPIO16/);
  assert.match(text, /tx_pin: GPIO17/);
  assert.match(text, /baud_rate: 115200/);
  assert.match(text, /^ld2451:/m);
  assert.doesNotMatch(text, /^ld2450:/m);
  assert.match(text, /source: devforge:\/\/components/);
  assert.doesNotMatch(text, /github/);
  assert.match(text, /components: \[ld2451\]/);
  assert.match(text, /uart_id: uart_hlk_ld2451/);
  assert.deepEqual(yaml.validateEsphomeYaml(text), []);
});

await test("LD2451 : profil personnes, diagnostic UART, logger DEBUG, tampon UART", () => {
  const text = yaml.generateEsphomeYaml({ name: "Radar51", deviceKey: "dfesp-radar51", board: "ESP32", componentIds: LD2451 });
  assert.match(text, /^logger:\n  level: DEBUG$/m);
  assert.match(text, /- id: uart_hlk_ld2451\n    rx_pin: GPIO16\n    tx_pin: GPIO17\n    baud_rate: 115200\n    parity: NONE\n    stop_bits: 1\n    rx_buffer_size: 1024/);
  assert.match(text, /max_distance: 100\n    direction: both\n    min_speed: 0/);
  for (const key of ["bytes_received", "frames_valid", "frames_invalid", "last_bytes", "radar_config"]) assert.match(text, new RegExp(`^    ${key}:$`, "m"), key);
  assert.match(text, /^text_sensor:\n  - platform: ld2451\n    ld2451_id: radar_hlk_ld2451/m);
  // external_components reste avant logger (inséré à sa place).
  assert.ok(text.indexOf("external_components:") < text.indexOf("logger:"));
  assert.deepEqual(yaml.validateEsphomeYaml(text), []);
});

await test("Composants maison : référence neutre → source locale, migration des anciennes URL GitHub", () => {
  const legacy = "external_components:\n  - source: github://bobdivx/devforge-esp@main\n    components: [ld2451]\nfoo:\n  source: 'github://bobdivx/devforge-esp'\n";
  assert.equal(yaml.usesDevforgeComponents(legacy), true);
  const neutral = yaml.neutralizeDevforgeComponents(legacy);
  assert.doesNotMatch(neutral, /github/);
  assert.match(neutral, /- source: devforge:\/\/components\n/);
  const built = yaml.resolveDevforgeComponents(neutral, "/app/esphome-components");
  assert.match(built, /  - source:\n      type: local\n      path: \/app\/esphome-components\n    components: \[ld2451\]/);
  assert.match(built, /foo:\n  source:\n    type: local\n    path: \/app\/esphome-components/);
  // Les GitHub tiers ne sont pas touchés.
  const other = "external_components:\n  - source: github://poolski/esphome-components\n";
  assert.equal(yaml.usesDevforgeComponents(other), false);
  assert.equal(yaml.resolveDevforgeComponents(other, "/x"), other);
  // Le YAML généré se résout et reste valide.
  const gen = yaml.generateEsphomeYaml({ name: "R", deviceKey: "dfesp-r", board: "ESP32", componentIds: LD2451 });
  const out = yaml.resolveDevforgeComponents(gen, "./components");
  assert.match(out, /type: local\n\s+path: \.\/components/);
  assert.deepEqual(yaml.validateEsphomeYaml(out), []);
});

await test("LD2451 v3 : 5 cibles (x/y, sens), réglages HA en direct, présence maintenue", () => {
  const text = yaml.generateEsphomeYaml({ name: "Radar51", deviceKey: "dfesp-radar51", board: "ESP32", componentIds: LD2451 });
  assert.match(text, /^# devforge: ld2451 v3\nld2451:/m);
  assert.match(text, /    no_target_delay: 5s/);
  for (let n = 1; n <= 5; n++) {
    assert.ok(text.includes(`name: "Cible ${n} X"`) && text.includes(`name: "Cible ${n} sens"`), `cible ${n}`);
  }
  assert.ok(!/name: "Cible 1 distance"\n\s+disabled_by_default/.test(text), "cible 1 visible");
  assert.match(text, /name: "Cible 2 distance"\n        disabled_by_default: true/);
  assert.match(text, /^switch:\n  # Détection coupée[^\n]*\n  - platform: template\n    id: ld2451_detection/m);
  assert.match(text, /^number:\n  - platform: template\n    id: ld2451_no_target_delay/m);
  assert.match(text, /^select:\n  - platform: template\n    id: ld2451_direction/m);
  assert.match(text, /^button:\n  - platform: template\n    id: ld2451_reapply_profile/m);
});

await test("LD2451 : broches modifiables (montage RX/TX inversé)", () => {
  const text = yaml.generateEsphomeYaml({
    name: "Radar",
    deviceKey: "dfesp-radar",
    board: "ESP32",
    componentIds: LD2451,
    pins: { "hlk_ld2451.rx": 17, "hlk_ld2451.tx": 16, "hlk_ld2451.baud": 256000 },
  });
  assert.match(text, /rx_pin: GPIO17/);
  assert.match(text, /tx_pin: GPIO16/);
  assert.match(text, /baud_rate: 256000/, "256000 reste sélectionnable");
  assert.deepEqual(yaml.RADAR_BAUDS.hlk_ld2451, [115200, 256000]);
});

await test("Wi-Fi, API et OTA en !secret, aucun mot de passe en clair", () => {
  const text = yaml.generateEsphomeYaml({ name: "X", deviceKey: "dfesp-x", board: "ESP32", componentIds: ["wifi"] });
  assert.match(text, /ssid: !secret wifi_ssid/);
  assert.match(text, /password: !secret wifi_password/);
  assert.match(text, /key: !secret api_encryption_key/);
  assert.match(text, /password: !secret ota_password/);
  assert.doesNotMatch(text, /devforge123|fallback123|ota123/);
});

await test("Portail captif : pas de SSID, captive_portal activé", () => {
  const text = yaml.generateEsphomeYaml({ name: "X", deviceKey: "dfesp-x", board: "ESP8266", componentIds: ["wifi"], wifiMode: "portal" });
  assert.doesNotMatch(text, /wifi_ssid/);
  assert.match(text, /^captive_portal:/m);
  assert.match(text, /^esp8266:/m);
});

await test("Plus de heartbeat HTTPS (task watchdog) : présence par l'API native, logger allégé, santé", () => {
  const text = yaml.generateEsphomeYaml({
    name: "X",
    deviceKey: "dfesp-x",
    board: "ESP32",
    componentIds: ["wifi"],
    heartbeat: { url: "https://devforge-esp.jeser.app/api/devices/abc/heartbeat" },
  });
  assert.doesNotMatch(text, /^http_request:|X-Device-Token|^interval:/m);
  assert.match(text, /^api:/m);
  assert.match(text, /^logger:\n  level: DEBUG\n  logs:\n    sensor: INFO\n    binary_sensor: INFO\n    text_sensor: INFO\n    ld2450: INFO/m);
  assert.match(text, /- platform: uptime/);
  assert.match(text, /^debug:/m);
  assert.match(text, /reset_reason:\n      name: "Cause du redémarrage"/);
  assert.deepEqual(yaml.validateEsphomeYaml(text), []);
});

await test("DS18B20 : one_wire sur la broche choisie", () => {
  const text = yaml.generateEsphomeYaml({ name: "Frigo", deviceKey: "dfesp-frigo", board: "ESP32", componentIds: ["wifi", "ds18b20", "onewire_bus"], pins: { "onewire.data": 13 } });
  assert.match(text, /one_wire:\n  - platform: gpio\n    pin: GPIO13/);
  assert.match(text, /platform: dallas_temp/);
});

await test("Nom ESPHome valide dérivé de la clé appareil", () => {
  assert.equal(yaml.esphomeName("dfesp-Salon_Radar.1"), "dfesp-salon-radar-1");
  assert.ok(yaml.esphomeName("x".repeat(80)).length <= 31);
});

await test("Validation : secret inconnu, nom invalide, clé dupliquée", () => {
  const errors = yaml.validateEsphomeYaml("esphome:\n  name: Bad_Name\nesp32:\n  board: esp32dev\nwifi:\n  ssid: !secret autre\nwifi:\n");
  assert.ok(errors.some((e) => e.includes("secret inconnu")));
  assert.ok(errors.some((e) => e.includes("minuscules")));
  assert.ok(errors.some((e) => e.includes("dupliquée")));
});

await test("Chaque radar a son propre profil", () => {
  const r2450 = purposes.ESP_PURPOSES.find((p) => p.id === "radar2450");
  const r2451 = purposes.ESP_PURPOSES.find((p) => p.id === "radar");
  assert.equal(r2450.profile, "radar2450");
  assert.equal(r2451.profile, "radar");
  assert.equal(components.profileFromComponents(["hlk_ld2451"]), "radar");
  assert.equal(components.profileFromComponents(["hlk_ld2450"]), "radar2450");
});

await test("HLK-LD2412 : catalogue, broches UART 256000, YAML ld2412 officiel, câblage relu", () => {
  const c = components.componentById("hlk_ld2412");
  assert.ok(c, "présent dans le catalogue");
  assert.equal(c.category, "binary");
  assert.deepEqual(c.buses, ["uart"]);
  assert.ok(c.summary && !c.summary.startsWith("espComponents."), "texte traduit");
  assert.deepEqual(c.wires.map((w) => w.role), ["vcc", "gnd", "tx", "rx"]);
  assert.equal(components.profileFromComponents(["hlk_ld2412"]), "custom");
  const slots = yaml.pinSlots(["wifi", "hlk_ld2412"], "ESP32");
  assert.deepEqual(slots.map((s) => [s.key, s.defaultGpio]), [["hlk_ld2412.rx", 16], ["hlk_ld2412.tx", 17]]);
  assert.equal(yaml.defaultBaud("hlk_ld2412"), 256000);
  assert.deepEqual(yaml.RADAR_BAUDS.hlk_ld2412, [256000, 115200]);
  const out = yaml.generateEsphomeYaml({ name: "Radar LD2412", deviceKey: "dfesp-ld2412", board: "ESP32", componentIds: ["wifi", "hlk_ld2412"], pins: { "hlk_ld2412.rx": 25, "hlk_ld2412.tx": 26 } });
  assert.match(out, /- id: uart_hlk_ld2412\n    rx_pin: GPIO25\n    tx_pin: GPIO26\n    baud_rate: 256000/);
  assert.match(out, /^ld2412:\n  - id: radar_hlk_ld2412\n    uart_id: uart_hlk_ld2412/m);
  for (const key of ["has_target", "has_moving_target", "has_still_target", "moving_distance", "still_distance", "detection_distance", "moving_energy", "still_energy", "timeout", "max_distance_gate", "distance_resolution", "query_params"]) {
    assert.ok(out.includes(`    ${key}:`), key);
  }
  assert.ok(!/^ld2450:|platform: ld2450/m.test(out), "pas de bloc LD2450");
  assert.ok(!/external_components/.test(out), "composant officiel, pas de composant externe");
  const w = wiring.wiringFromYaml(out);
  assert.ok(w.componentIds.includes("hlk_ld2412"));
  assert.equal(w.pins["hlk_ld2412.rx"], 25);
  assert.equal(w.pins["hlk_ld2412.tx"], 26);
});

await test("Usage puis modèle : modèles par usage, aucun modèle d'office sauf modèle unique", () => {
  const ids = (u) => purposes.modelsForUsage(u).map((m) => m.id);
  assert.deepEqual(ids("presence"), ["radar2450", "radar", "radar2412"]);
  assert.deepEqual(ids("climate"), ["climate", "climate_aht20"]);
  assert.equal(purposes.defaultModelFor("presence"), "", "radar : pas de présélection");
  assert.equal(purposes.defaultModelFor("climate"), "");
  assert.equal(purposes.defaultModelFor("temperature"), "temperature", "modèle unique sélectionné");
  assert.deepEqual(ids("custom"), [], "catalogue libre : étape Matériel");
  // Chaque modèle appartient à un seul usage ; chaque usage connu a ses textes.
  const seen = new Set();
  for (const u of purposes.ESP_USAGES) {
    assert.ok(u.title && u.detail && !u.title.startsWith("espPurposes."), u.id);
    for (const m of u.models) {
      assert.ok(!seen.has(m), `modèle ${m} dans deux usages`);
      seen.add(m);
      assert.ok(purposes.ESP_PURPOSES.some((p) => p.id === m), m);
    }
  }
  for (const p of purposes.ESP_PURPOSES) if (p.id !== "custom") assert.ok(seen.has(p.id), `modèle ${p.id} sans usage`);
  // Appareils existants : purposeId = modèle → usage retrouvé.
  assert.equal(purposes.usageOfPurpose("radar2450"), "presence");
  assert.equal(purposes.usageOfPurpose("radar"), "presence");
  assert.equal(purposes.usageOfPurpose("matelas365"), "matelas365");
  assert.equal(purposes.usageOfPurpose("custom"), "custom");
  assert.equal(purposes.usageOfPurpose(""), "");
  const ld2412 = purposes.ESP_PURPOSES.find((p) => p.id === "radar2412");
  assert.ok(ld2412.componentIds.includes("hlk_ld2412"));
  assert.equal(setup.restoreSetup({ profile: "custom", meta: { purposeId: "radar2412", componentIds: ld2412.componentIds } }).purposeId, "radar2412");
});

await test("Restauration exacte depuis les métadonnées (purposeId, composants, GPIO)", () => {
  const restored = setup.restoreSetup({
    profile: "custom",
    meta: { purposeId: "custom", componentIds: ["wifi", "bme280", "i2c_bus"], pins: { "i2c.sda": 25 }, gpio: 4 },
  });
  assert.equal(restored.purposeId, "custom");
  assert.deepEqual(restored.componentIds, ["wifi", "bme280", "i2c_bus"]);
  assert.equal(restored.pins["i2c.sda"], 25);
  assert.equal(restored.exact, true);
});

await test("Ancien appareil « custom » sans métadonnées : pas de LD2450 ni d'UART imposés", () => {
  const restored = setup.restoreSetup({ profile: "custom", meta: { deviceToken: "x" } });
  assert.equal(restored.purposeId, "custom");
  assert.ok(!restored.componentIds.includes("hlk_ld2450"));
  assert.ok(!restored.componentIds.includes("uart_bus"));
  assert.equal(restored.nextStep, "hardware");
});

await test("Ancien appareil à profil non ambigu : usage déduit", () => {
  assert.equal(setup.restoreSetup({ profile: "temperature", meta: {} }).purposeId, "temperature");
  assert.equal(setup.restoreSetup({ profile: "radar", meta: {} }).purposeId, "radar");
  // multi_sensor = climat ou air : ambigu → l'utilisateur choisit
  assert.equal(setup.restoreSetup({ profile: "multi_sensor", meta: {} }).purposeId, "custom");
});

await test("setupMeta contient purposeId, componentIds, GPIO et YAML", () => {
  const meta = setup.setupMeta({ purposeId: "radar", componentIds: LD2451, pins: { "hlk_ld2451.rx": 17 }, board: "ESP32", esphomeYaml: "esphome:\n" });
  assert.equal(meta.purposeId, "radar");
  assert.deepEqual(meta.componentIds, LD2451);
  assert.equal(meta.pins["hlk_ld2451.rx"], 17);
  assert.equal(meta.esphomeYaml, "esphome:\n");
});

await test("/api/devices : tableau accepté (et ancienne forme {devices})", () => {
  const list = [{ id: "a", deviceKey: "dfesp-a", name: "A" }];
  assert.equal(fleet.normalizeDeviceList(list).length, 1);
  assert.equal(fleet.normalizeDeviceList({ devices: list }).length, 1);
  assert.equal(fleet.normalizeDeviceList(null).length, 0);
});

await test("En ligne : MQTT, heartbeat, IP récente ou last_seen récent", () => {
  const now = Date.parse("2026-10-11T15:00:00Z");
  const ago = (s) => new Date(now - s * 1000).toISOString();
  assert.equal(fleet.presenceOf({ online: true, onlineVia: "mqtt" }, now), "mqtt");
  assert.equal(fleet.presenceOf({ online: false, heartbeatAt: ago(30) }, now), "heartbeat");
  assert.equal(fleet.presenceOf({ online: false, ip: "192.168.1.20", ipSeenAt: ago(60) }, now), "ip");
  assert.equal(fleet.presenceOf({ online: false, lastSeenAt: ago(90) }, now), "recent");
  assert.equal(fleet.presenceOf({ online: false, lastSeenAt: ago(600), ip: "192.168.1.20", ipSeenAt: ago(600) }, now), null);
  const stats = fleet.fleetStats([{ online: true }, { online: false }], now);
  assert.deepEqual(stats, { total: 2, online: 1, offline: 1 });
});

await test("Redirections /flotte/* → /appareils/* (query conservée)", () => {
  assert.equal(legacyRedirectTarget("/flotte"), "/appareils");
  assert.equal(legacyRedirectTarget("/flotte/"), "/appareils");
  assert.equal(legacyRedirectTarget("/flotte/flash?device=abc"), "/appareils/flash?device=abc");
  assert.equal(legacyRedirectTarget("/flotte/fiche?id=1"), "/appareils/fiche?id=1");
  assert.equal(legacyRedirectTarget("/flotte/nouveau"), "/appareils/flash");
  assert.equal(legacyRedirectTarget("/flotte/abc-123"), "/appareils/fiche?id=abc-123");
  assert.equal(legacyRedirectTarget("/appareils/abc-123"), "/appareils/fiche?id=abc-123");
  assert.equal(legacyRedirectTarget("/appareils/flash"), null);
  assert.equal(legacyRedirectTarget("/flotteX"), null);
  assert.equal(legacyRedirectTarget("/appareils"), null);
});

await test("schéma : métadonnées du wizard prioritaires, broches enregistrées appliquées", () => {
  const w = wiring.deviceWiring({ fwVersion: "2.2.0-ld2451", componentIds: ["wifi", "mqtt", "hlk_ld2451", "uart_bus"], pins: { "hlk_ld2451.rx": 17, "hlk_ld2451.tx": 16 } });
  assert.equal(w.source, "meta");
  const comps = wiring.wiredComponents(w.componentIds, "ESP32", w.pins);
  assert.deepEqual(comps.map((c) => c.id), ["hlk_ld2451"], "uart_bus n'est pas dessiné en double");
  const wires = Object.fromEntries(comps[0].wires.map((x) => [x.role, x.gpioEsp32]));
  assert.equal(wires.tx, 17, "TX du radar → RX ESP (inversé par Mathieu)");
  assert.equal(wires.rx, 16);
});

await test("schéma : ancien appareil 2.2.0-ld2451 sans métadonnées → LD2451 RX16/TX17", () => {
  const w = wiring.deviceWiring({ profile: "custom", fwVersion: "2.2.0-ld2451" });
  assert.equal(w.source, "firmware");
  const comps = wiring.wiredComponents(w.componentIds, "ESP32", w.pins);
  const wires = Object.fromEntries(comps[0].wires.map((x) => [x.role, x.gpioEsp32]));
  assert.equal(comps[0].id, "hlk_ld2451");
  assert.equal(wires.tx, 16);
  assert.equal(wires.rx, 17);
});

await test("schéma : YAML enregistré, puis profil, sinon vide", () => {
  const y = yaml.generateEsphomeYaml({ name: "T", deviceKey: "dfesp-t", board: "ESP32", componentIds: ["wifi", "ds18b20", "onewire_bus"], pins: { "onewire.data": 13 } });
  const w = wiring.deviceWiring({ profile: "custom", fwVersion: "esphome", esphomeYaml: y });
  assert.equal(w.source, "yaml");
  assert.ok(w.componentIds.includes("ds18b20"));
  assert.equal(w.pins["onewire.data"], 13);
  assert.equal(wiring.deviceWiring({ profile: "temperature" }).source, "profile");
  const none = wiring.deviceWiring({ profile: "custom", fwVersion: "2.1.0" });
  assert.equal(none.source, null);
  assert.equal(wiring.wiredComponents(none.componentIds, "ESP32", none.pins).length, 0);
});

await test("graphique : une mesure, dernière heure, 120 points max", () => {
  const now = Date.parse("2026-10-11T12:00:00Z");
  const items = [];
  for (let i = 0; i < 500; i++) items.push({ at: new Date(now - i * 1000).toISOString(), kind: "metric", key: "target_1", value: String(i % 7), unit: "m" });
  items.push({ at: new Date(now - 2 * 3600_000).toISOString(), kind: "metric", key: "target_1", value: "1", unit: "m" });
  items.push({ at: new Date(now).toISOString(), kind: "event", key: "boot", value: "x", unit: null });
  const s = chart.chartSeries(items, now);
  assert.equal(s.key, "target_1");
  assert.equal(s.points.length, chart.CHART_MAX_POINTS);
  assert.ok(s.points.every((p, i, all) => i === 0 || all[i - 1].at <= p.at), "trié");
  assert.ok(s.points.every((p) => now - p.at <= chart.CHART_WINDOW_MS));
  assert.equal(chart.chartSeries([], now), null);
});

await test("relais API native : IP privées uniquement, chemins en liste blanche", async () => {
  assert.equal(native.privateIpv4("10.1.0.60"), "10.1.0.60");
  assert.equal(native.privateIpv4("192.168.1.2"), "192.168.1.2");
  assert.equal(native.privateIpv4("172.20.0.1"), "172.20.0.1");
  for (const bad of ["127.0.0.1", "169.254.169.254", "8.8.8.8", "172.32.0.1", "10.evil.com", "10.0.0.256", "0.0.0.0", "::1"]) {
    assert.equal(native.privateIpv4(bad), "", bad);
  }
  assert.equal(native.hostOf("http://10.1.0.60/"), "10.1.0.60");
  assert.equal(native.hostOf("10.1.0.60"), "10.1.0.60");
  assert.equal(native.hostOf("https://10.1.0.60"), "", "https non relayé");
  assert.equal(native.hostOf("http://10.1.0.60:8080"), "", "port imposé (80)");
  assert.equal(await native.resolvePrivateHost("example.com"), "");
  assert.equal(await native.resolvePrivateHost("10.1.0.60"), "10.1.0.60");
  assert.ok(native.isAllowedNativePath("GET", "/api/status"));
  assert.ok(native.isAllowedNativePath("POST", "/api/radar/config"));
  assert.ok(!native.isAllowedNativePath("POST", "/api/config"), "pas de réécriture Wi-Fi via le relais");
  assert.ok(!native.isAllowedNativePath("GET", "/../admin"));
  const list = native.detectCandidates({ given: "", meta: { ip: "10.1.0.60", localUrl: "http://10.1.0.60" }, deviceKey: "dfesp-radar51" });
  assert.deepEqual(list.map((c) => c.host), ["10.1.0.60", "dfesp-radar51.local"]);
});

const esphomeBin = process.env.ESPHOME_BIN;
if (esphomeBin) {
  await test("esphome config valide les YAML générés", () => {
    const dir = mkdtempSync(join(tmpdir(), "dfesp-yaml-"));
    writeFileSync(
      join(dir, "secrets.yaml"),
      `wifi_ssid: "x"\nwifi_password: "yyyyyyyy"\napi_encryption_key: "${Buffer.alloc(32, 1).toString("base64")}"\nota_password: "o"\ndfesp_device_token: "t"\n`,
    );
    const cases = [
      { board: "ESP32", componentIds: LD2451 },
      { board: "ESP32", componentIds: ["wifi", "hlk_ld2450", "uart_bus"] },
      { board: "ESP32", componentIds: ["wifi", "hlk_ld2412"] },
      { board: "ESP32", componentIds: ["wifi", "ds18b20", "onewire_bus", "bme280", "i2c_bus", "relay"] },
      { board: "ESP8266", componentIds: ["wifi", "ds18b20", "onewire_bus", "relay"], pins: { "onewire.data": 2 } },
    ];
    // radar51 en service (v2) mis à jour automatiquement en v3 : doit rester valide.
    const v3 = updates.applyUpdates(readFileSync(new URL("./test-lib/fixtures/radar51-v2.yaml", import.meta.url), "utf8"));
    writeFileSync(join(dir, "radar51-v3.yaml"), yaml.resolveDevforgeComponents(v3, fileURLToPath(new URL("../components", import.meta.url))));
    execFileSync(esphomeBin, ["config", join(dir, "radar51-v3.yaml")], { stdio: "pipe" });
    for (const [i, c] of cases.entries()) {
      const file = join(dir, `c${i}.yaml`);
      const gen = yaml.generateEsphomeYaml({ name: `Cas ${i}`, deviceKey: `dfesp-cas-${i}`, heartbeat: { url: "https://example.test/api/devices/x/heartbeat" }, ...c });
      // Composants maison : référence neutre → dossier components/ du dépôt (comme le serveur à la compilation).
      writeFileSync(file, yaml.resolveDevforgeComponents(gen, fileURLToPath(new URL("../components", import.meta.url))));
      execFileSync(esphomeBin, ["config", file], { stdio: "pipe" });
    }
  });
}

console.log(`\n${passed} test(s) réussi(s)${process.exitCode ? " — des échecs" : ""}.`);
