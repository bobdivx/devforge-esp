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
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";
import { legacyRedirectTarget } from "./legacy-redirects.mjs";

const yaml = await loadWebLib("esphome-yaml");
const setup = await loadWebLib("device-setup");
const purposes = await loadWebLib("esp-purposes");
const components = await loadWebLib("esp-components");
const fleet = await loadWebLib("fleet");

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

await test("LD2451 : UART RX GPIO16 / TX GPIO17 à 256000 bauds par défaut, composant ld2450", () => {
  const text = yaml.generateEsphomeYaml({ name: "Radar garage", deviceKey: "dfesp-radar-garage", board: "ESP32", componentIds: LD2451 });
  assert.match(text, /rx_pin: GPIO16/);
  assert.match(text, /tx_pin: GPIO17/);
  assert.match(text, /baud_rate: 256000/);
  assert.match(text, /^ld2450:/m);
  assert.match(text, /uart_id: uart_hlk_ld2451/);
  assert.deepEqual(yaml.validateEsphomeYaml(text), []);
});

await test("LD2451 : broches modifiables (montage RX/TX inversé)", () => {
  const text = yaml.generateEsphomeYaml({
    name: "Radar",
    deviceKey: "dfesp-radar",
    board: "ESP32",
    componentIds: LD2451,
    pins: { "hlk_ld2451.rx": 17, "hlk_ld2451.tx": 16, "hlk_ld2451.baud": 115200 },
  });
  assert.match(text, /rx_pin: GPIO17/);
  assert.match(text, /tx_pin: GPIO16/);
  assert.match(text, /baud_rate: 115200/);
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

await test("Heartbeat : URL de l'appareil et jeton en !secret", () => {
  const text = yaml.generateEsphomeYaml({
    name: "X",
    deviceKey: "dfesp-x",
    board: "ESP32",
    componentIds: ["wifi"],
    heartbeat: { url: "https://devforge-esp.jeser.app/api/devices/abc/heartbeat" },
  });
  assert.match(text, /url: "https:\/\/devforge-esp\.jeser\.app\/api\/devices\/abc\/heartbeat"/);
  assert.match(text, /X-Device-Token: !secret dfesp_device_token/);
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
      { board: "ESP32", componentIds: ["wifi", "ds18b20", "onewire_bus", "bme280", "i2c_bus", "relay"] },
      { board: "ESP8266", componentIds: ["wifi", "ds18b20", "onewire_bus", "relay"], pins: { "onewire.data": 2 } },
    ];
    for (const [i, c] of cases.entries()) {
      const file = join(dir, `c${i}.yaml`);
      writeFileSync(file, yaml.generateEsphomeYaml({ name: `Cas ${i}`, deviceKey: `dfesp-cas-${i}`, heartbeat: { url: "https://example.test/api/devices/x/heartbeat" }, ...c }));
      execFileSync(esphomeBin, ["config", file], { stdio: "pipe" });
    }
  });
}

console.log(`\n${passed} test(s) réussi(s)${process.exitCode ? " — des échecs" : ""}.`);
