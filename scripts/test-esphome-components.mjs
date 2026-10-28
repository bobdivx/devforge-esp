#!/usr/bin/env node
/** Référentiel ESPHome, moteur de broches et insertion / retrait de blocs YAML. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

const refLib = await loadWebLib("esphome-components");
const model = await loadWebLib("esphome-model");
const engine = await loadWebLib("pin-engine");
const yamlLib = await loadWebLib("esphome-yaml");
const raw = JSON.parse(readFileSync(new URL("../data/esphome-components.json", import.meta.url), "utf8"));
const ref = refLib.withExternal(raw);
const list = refLib.choices(ref);
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`❌ ${name}\n   ${err?.stack || err}`);
  }
}
const pick = (key) => {
  const c = list.find((x) => x.key === key);
  assert.ok(c, `choix ${key} absent`);
  return c;
};
const base = yamlLib.generateEsphomeYaml({ name: "Test", deviceKey: "dfesp-test", board: "ESP32", componentIds: ["wifi"] });

await test("Référentiel : source officielle, licence, > 600 composants, bus et broches", () => {
  assert.match(raw.source, /github\.com\/esphome\/esphome/);
  assert.match(raw.license, /MIT/);
  assert.ok(raw.count > 600, `${raw.count}`);
  const by = Object.fromEntries(raw.components.map((c) => [c.name, c]));
  assert.deepEqual(by.dht.platforms.sensor.pinKeys.map((p) => p.key), ["pin"]);
  assert.ok(by.bme280_i2c.platforms.sensor.bus.includes("i2c"));
  assert.ok(by.ld2450.bus.includes("uart"));
  assert.ok(by.dallas_temp.platforms.sensor.bus.includes("one_wire"));
  assert.match(by.dht.platforms.sensor.doc, /^https:\/\/esphome\.io\/components\/sensor\/dht\/$/);
  assert.ok(list.length > 300, `${list.length} choix`);
});

await test("Recherche et filtres par bus / domaine ; surcouche maison en tête", () => {
  const i2c = refLib.searchChoices(list, "", { bus: "i2c", domain: "sensor" });
  assert.ok(i2c.length > 50 && i2c.every((c) => c.bus.includes("i2c") && c.domain === "sensor"));
  assert.ok(refLib.searchChoices(list, "bme280").some((c) => c.name === "bme280_i2c"));
  assert.ok(list[0].overlay, "les entrées avec fiche maison d'abord");
  assert.equal(pick("dallas_temp/sensor").overlay.id, "ds18b20");
  assert.ok(refLib.searchChoices(list, "ld2451").length >= 1, "composant externe DevForge");
});

await test("Moteur de broches : contraintes ESP32 / ESP8266", () => {
  const esp32 = engine.CHIPS.ESP32;
  assert.ok(engine.pinWarnings(esp32, 34, "output").some((w) => /entrée seule/.test(w)));
  assert.ok(engine.pinWarnings(esp32, 6).some((w) => /flash/.test(w)));
  assert.ok(engine.pinWarnings(esp32, 12).some((w) => /strapping/.test(w)));
  assert.ok(engine.pinWarnings(esp32, 25, "analog").some((w) => /ADC2/.test(w)));
  assert.deepEqual(engine.pinWarnings(esp32, 33, "analog"), []);
  const out = engine.suggestPins(esp32, "output", [4, 13], 3);
  assert.ok(!out.includes(4) && !out.includes(13) && out.every((g) => engine.pinWarnings(esp32, g, "output").length === 0));
  assert.deepEqual(engine.suggestPins(esp32, "analog", [], 2).every((g) => g >= 32), true);
  const e8266 = engine.CHIPS.ESP8266;
  assert.deepEqual(engine.suggestPins(e8266, "sda"), [4]);
  assert.ok(!engine.suggestPins(e8266, "output", [], 10).some((g) => [1, 3, 6, 7, 8, 9, 10, 11].includes(g)));
});

await test("Insertion : DHT (broche libre), BME280 + bus I²C partagé, retrait inverse", () => {
  let r = refLib.insertComponent(base, pick("dht/sensor"));
  let m = model.parseEsphomeYaml(r.yaml);
  assert.deepEqual(m.errors, []);
  const dht = m.components.find((c) => c.platform === "dht");
  assert.ok(dht && dht.pins[0].gpio != null);
  r = refLib.insertComponent(r.yaml, pick("bme280_i2c/sensor"));
  r = refLib.insertComponent(r.yaml, pick("bh1750/sensor"));
  m = model.parseEsphomeYaml(r.yaml);
  assert.equal(m.buses.filter((b) => b.kind === "i2c").length, 1, "un seul bus I²C");
  assert.deepEqual([m.buses[0].sda.gpio, m.buses[0].scl.gpio], [21, 22]);
  assert.ok(m.components.filter((c) => c.bus?.kind === "i2c").length >= 2);
  const pins = [...model.usedGpios(m).entries()].filter(([, who]) => who.length > 1);
  assert.deepEqual(pins, [], "aucune broche en double");
  // Retrait : le DHT disparaît, le reste est intact (commentaires et !secret compris).
  const target = m.components.find((c) => c.platform === "dht");
  const after = refLib.removeComponent(r.yaml, target);
  const m2 = model.parseEsphomeYaml(after);
  assert.deepEqual(m2.errors, []);
  assert.ok(!m2.components.some((c) => c.platform === "dht"));
  assert.ok(m2.components.some((c) => c.platform === "bme280_i2c"));
  assert.match(after, /ssid: !secret wifi_ssid/);
  assert.match(after, /^# Généré par DevForgeESP/m);
});

await test("Insertion : LD2412 officiel (UART 256000 + hub ld2412)", () => {
  const r = refLib.insertComponent(base, pick("ld2412/binary_sensor"));
  const m = model.parseEsphomeYaml(r.yaml);
  assert.deepEqual(m.errors, []);
  assert.equal(m.buses.find((b) => b.kind === "uart").baud, 256000);
  assert.match(r.yaml, /baud_rate: 256000\n    rx_buffer_size: 1024/);
  const hub = m.components.find((c) => c.domain === "component" && c.platform === "ld2412");
  assert.equal(hub?.bus?.kind, "uart");
  assert.ok(!m.externalComponents.length, "pas de composant externe");
});

await test("Insertion : LD2450 (UART + hub), LD2451 externe, DS18B20 (bus 1-Wire)", () => {
  let r = refLib.insertComponent(base, pick("ld2450/sensor"));
  let m = model.parseEsphomeYaml(r.yaml);
  assert.deepEqual(m.errors, []);
  const uart = m.buses.find((b) => b.kind === "uart");
  assert.equal(uart.baud, 256000);
  const hub = m.components.find((c) => c.domain === "component" && c.platform === "ld2450");
  assert.equal(hub.bus.kind, "uart");
  assert.ok(m.components.some((c) => c.domain === "sensor" && c.platform === "ld2450" && c.parent === hub.id));
  r = refLib.insertComponent(base, pick("ld2451/sensor"));
  m = model.parseEsphomeYaml(r.yaml);
  assert.ok(m.externalComponents.some((s) => s === "devforge://components"));
  assert.equal(m.buses.find((b) => b.kind === "uart").baud, 115200);
  assert.match(r.yaml, /rx_pin: GPIO16\n    tx_pin: GPIO17\n    baud_rate: 115200\n    rx_buffer_size: 1024/);
  assert.match(r.yaml, /max_distance: 100\n    direction: both\n    min_speed: 0/);
  assert.match(r.yaml, /    target_1:\n      distance:\n/);
  assert.match(r.yaml, /    bytes_received:\n/);
  assert.match(r.yaml, /^logger:\n  level: DEBUG/m);
  assert.equal(refLib.ensureLoggerDebug("logger:\n  level: INFO\n"), "logger:\n  level: INFO\n", "niveau choisi conservé");
  r = refLib.insertComponent(base, pick("dallas_temp/sensor"));
  m = model.parseEsphomeYaml(r.yaml);
  assert.ok(m.buses.some((b) => b.kind === "one_wire" && b.pin?.gpio === 4));
  assert.ok(r.notes.some((n) => /4,7 kΩ/.test(n)));
});

await test("Insertion dans un YAML ESP8266 : broches Dxx valides, pas de broche flash", () => {
  const y = yamlLib.generateEsphomeYaml({ name: "T", deviceKey: "dfesp-t", board: "ESP8266", componentIds: ["wifi"] });
  let r = refLib.insertComponent(y, pick("gpio/switch"), "Relais");
  r = refLib.insertComponent(r.yaml, pick("gpio/binary_sensor"), "Bouton");
  const m = model.parseEsphomeYaml(r.yaml);
  assert.equal(m.platform, "esp8266");
  const gpios = m.components.flatMap((c) => c.pins.map((p) => p.gpio));
  assert.equal(gpios.length, 2);
  assert.ok(gpios.every((g) => g != null && engine.pinWarnings(engine.CHIPS.ESP8266, g).length === 0), JSON.stringify(gpios));
});

const updates = await loadWebLib("yaml-updates");

await test("Wi‑Fi v2 : power_save_mode none + BSSID (générateur et mise à jour), plus de mise à jour en attente", () => {
  const g = yamlLib.generateEsphomeYaml({ name: "R", deviceKey: "dfesp-r", board: "ESP32", componentIds: ["wifi"] });
  assert.match(g, /^# devforge: wifi v2\nwifi:\n  ssid: !secret wifi_ssid[\s\S]*?\n  power_save_mode: none/m);
  assert.match(g, /bssid:\n      name: "Point d'accès Wi-Fi"/);
  assert.deepEqual(updates.pendingUpdates(g).map((u) => u.id), []);
  const old = 'esphome:\n  name: x\n\nwifi:\n  ssid: !secret wifi_ssid\n  password: !secret wifi_password\n  ap:\n    ssid: "X Setup"\n\ntext_sensor:\n  - platform: wifi_info\n    ip_address:\n      name: "Adresse IP"\n';
  const p = updates.pendingUpdates(old);
  assert.deepEqual(p.map((u) => [u.id, u.from, u.to]), [["wifi", 1, 2]]);
  assert.match(p[0].next, /    ssid: "X Setup"\n  power_save_mode: none\n/);
  assert.match(p[0].next, /ip_address:\n      name: "Adresse IP"\n    bssid:\n      name: "Point d'accès Wi-Fi"/);
  assert.match(p[0].next, /^# devforge: wifi v2\nwifi:/m);
  assert.ok(model.parseEsphomeYaml(p[0].next).errors.length === 0);
});
const radar51v1 = readFileSync(new URL("./test-lib/fixtures/radar51-v1.yaml", import.meta.url), "utf8");

await test("Mises à jour YAML : radar51 v1 → LD2451 v3 + heartbeat v3 (supprimé), fusion sans écraser broches ni noms", () => {
  const pending = updates.pendingUpdates(radar51v1);
  assert.deepEqual(pending.map((u) => [u.id, u.from, u.to]), [["ld2451", 1, 3], ["heartbeat", 1, 3], ["wifi", 1, 2]]);
  assert.equal(pending[0].label, "LD2451");
  assert.equal(pending[0].summary, "présence maintenue, 5 cibles et réglages en direct depuis Home Assistant");
  const next = updates.applyUpdates(radar51v1);
  // Réglages personnalisés conservés : broches inversées, nom de la présence.
  assert.match(next, /rx_pin: GPIO17\n    tx_pin: GPIO16\n    baud_rate: 115200/);
  assert.match(next, /name: "Présence garage"/);
  // Ajouts : diagnostic, profil, tampon, logger, marqueurs.
  for (const key of ["bytes_received", "frames_valid", "frames_invalid", "last_bytes", "radar_config", "max_distance: 100", "direction: both", "min_speed: 0", "rx_buffer_size: 1024"]) assert.ok(next.includes(key), key);
  assert.match(next, /^logger:\n  level: DEBUG/m);
  assert.match(next, /^# devforge: ld2451 v3\nld2451:/m);
  assert.doesNotMatch(next, /^http_request:|X-Device-Token|devforge: heartbeat/m);
  assert.match(next, /^    ld2450: INFO$/m);
  assert.match(next, /- platform: uptime/);
  assert.match(next, /reset_reason:/);
  assert.deepEqual(updates.pendingUpdates(next), [], "idempotent : plus rien à proposer");
  assert.equal(updates.applyUpdates(next), next);
  assert.deepEqual(model.parseEsphomeYaml(next).errors, []);
  const diff = updates.lineDiff(radar51v1, next);
  assert.ok(diff.some((l) => l.kind === "add" && l.text.includes("bytes_received")));
  assert.ok(diff.some((l) => l.kind === "del" && l.text.includes("X-Device-Token")));
  assert.ok(diff.some((l) => l.kind === "gap"), "diff réduit aux changements");
});

const radar51v2 = readFileSync(new URL("./test-lib/fixtures/radar51-v2.yaml", import.meta.url), "utf8");

await test("Mises à jour YAML : radar51 v2 (en service) → v3 : 5 cibles, x/y, sens, réglages HA, noms et broches gardés", () => {
  const pending = updates.pendingUpdates(radar51v2);
  assert.deepEqual(pending.map((u) => [u.id, u.from, u.to]), [["ld2451", 2, 3], ["heartbeat", 2, 3], ["wifi", 1, 2]]);
  const next = updates.applyUpdates(radar51v2);
  assert.match(next, /^# devforge: ld2451 v3\nld2451:/m);
  assert.match(next, /rx_pin: GPIO17\n    tx_pin: GPIO16/);
  assert.match(next, /name: "Présence garage"/);
  // Cible 1 complétée sur place (x, y) ; cibles 2 à 5 ajoutées, désactivées par défaut dans HA.
  assert.match(next, /        name: "Cible 1 angle"\n      x:\n        name: "Cible 1 X"\n      y:\n        name: "Cible 1 Y"/);
  for (let n = 2; n <= 5; n++) assert.match(next, new RegExp(`    target_${n}:\\n      distance:\\n        name: "Cible ${n} distance"\\n        disabled_by_default: true`));
  for (let n = 1; n <= 5; n++) assert.ok(next.includes(`name: "Cible ${n} sens"`), `sens ${n}`);
  assert.equal((next.match(/^    target_1:/gm) || []).length, 2, "target_1 : une fois en sensor, une fois en text_sensor");
  // Entités de réglage HA (une seule fois chacune), reliées au hub existant.
  for (const id of ["ld2451_detection", "ld2451_no_target_delay", "ld2451_max_distance", "ld2451_min_speed", "ld2451_direction", "ld2451_reapply_profile"]) {
    assert.equal((next.match(new RegExp(`id: ${id}$`, "gm")) || []).length, 1, id);
  }
  assert.match(next, /name: "Détection activée"[\s\S]*restore_mode: RESTORE_DEFAULT_ON[\s\S]*id\(radar_hlk_ld2451\)\.set_enabled\(false\);/);
  assert.match(next, /options: \["Approche", "Éloignement", "Les deux"\]\n    initial_option: "Les deux"/);
  assert.match(next, /id\(radar_hlk_ld2451\)\.set_max_distance\(\(uint8_t\) x\);\n {10}id\(radar_hlk_ld2451\)\.update_profile\(\);/);
  assert.match(next, /name: "Réappliquer le profil"[\s\S]*apply_profile\(\);/);
  for (const name of ["Délai sans cible", "Portée max", "Vitesse min", "Direction", "Réappliquer le profil"]) {
    assert.match(next, new RegExp(`name: "${name}"\\n(    icon: .*\\n)?    entity_category: config`), name);
  }
  assert.deepEqual(updates.pendingUpdates(next), [], "idempotent");
  assert.equal(updates.applyUpdates(next), next);
  assert.deepEqual(model.parseEsphomeYaml(next).errors, []);
  // Valeurs de départ reprises du hub : réglages personnalisés respectés.
  const custom = updates.applyUpdates(radar51v2.replace("    direction: both\n", "    direction: approaching\n").replace("    min_speed: 0\n", "    min_speed: 3\n"));
  assert.match(custom, /initial_option: "Approche"/);
  assert.match(custom, /id: ld2451_min_speed[\s\S]*?initial_value: 3\n/);
  // Le diff montre l'ajout des réglages.
  assert.ok(updates.lineDiff(radar51v2, next).some((l) => l.kind === "add" && l.text.includes("Détection activée")));
});

await test("Mises à jour YAML : YAML généré à jour, réglages choisis respectés, forme dictionnaire", () => {
  const gen = yamlLib.generateEsphomeYaml({ name: "R", deviceKey: "dfesp-r", board: "ESP32", componentIds: ["wifi", "hlk_ld2451", "uart_bus"], heartbeat: { url: "https://x/hb" } });
  assert.deepEqual(updates.pendingUpdates(gen), []);
  // Valeurs personnalisées : ni écrasées ni dupliquées ; timeout/intervalle choisis gardés.
  const custom = radar51v1
    .replace("    uart_id: uart_hlk_ld2451\n", "    uart_id: uart_hlk_ld2451\n    min_speed: 3\n")
    .replace("timeout: 10s", "timeout: 8s")
    .replace("- interval: 20s", "- interval: 25s");
  const next = updates.applyUpdates(custom);
  assert.equal((next.match(/min_speed:/g) || []).length, 1);
  assert.match(next, /min_speed: 3/);
  // Heartbeat supprimé quels que soient ses réglages (cause de task watchdog).
  assert.doesNotMatch(next, /timeout: 8s|- interval: 25s|X-Device-Token/);
  // Forme dictionnaire (esphome-test-configs) et logger avec niveau choisi.
  const dict = "esphome:\n  name: t\nlogger:\n  level: INFO\nuart:\n  id: u\n  rx_pin: GPIO16\n  tx_pin: GPIO17\n  baud_rate: 115200\nld2451:\n  id: radar\n  uart_id: u\n";
  const out = updates.applyUpdates(dict);
  assert.match(out, /ld2451:\n  id: radar\n  uart_id: u\n  max_distance: 100/);
  assert.match(out, /  baud_rate: 115200\n  rx_buffer_size: 1024/);
  assert.match(out, /level: INFO/);
  assert.match(out, /sensor:\n  - platform: ld2451\n    ld2451_id: radar\n    bytes_received:/);
  assert.deepEqual(model.parseEsphomeYaml(out).errors, []);
  // Sans le composant : rien.
  assert.deepEqual(updates.pendingUpdates(base), []);
});

console.log(`\n${passed} test(s) réussi(s)${failed ? `, ${failed} en échec` : ""}.`);
// Dépannage (YAML de diagnostic, règles de la checklist) : même suite, sans toucher à package.json.
console.log("\n— Dépannage —");
await import("./test-troubleshoot.mjs");
console.log("\n— Vue radar —");
await import("./test-radar-live.mjs");
process.exit(failed || process.exitCode ? 1 : 0);
