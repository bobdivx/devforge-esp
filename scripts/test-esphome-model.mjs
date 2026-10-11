#!/usr/bin/env node
/**
 * Tests du parseur ESPHome (web/lib/esphome-model.ts) sur des YAML réels de data/esphome-catalog.json,
 * puis rapport de couverture sur tout le catalogue (785 appareils).
 *   node scripts/test-esphome-model.mjs [--report docs/RAPPORT-PARSEUR-ESPHOME.md]
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

const m = await loadWebLib("esphome-model");
const catalog = JSON.parse(readFileSync(new URL("../data/esphome-catalog.json", import.meta.url), "utf8"));
const devices = catalog.devices.filter((d) => typeof d.yaml_content === "string" && d.yaml_content.trim());
let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ÉCHEC ${name}\n      ${err instanceof Error ? err.message : err}`);
  }
}

/** Sélection déterministe d'appareils réels par critère (premiers par slug). */
function pick(predicate, n) {
  return devices.filter((d) => predicate(d.yaml_content, d)).slice(0, n);
}
const sampled = new Set();
function each(label, list, check) {
  assert.ok(list.length > 0, `aucun échantillon pour ${label}`);
  return Promise.all(
    list.map((d) =>
      test(`${label} · ${d.slug}`, () => {
        sampled.add(d.slug);
        const model = m.parseEsphomeYaml(d.yaml_content);
        assert.deepEqual(model.errors, [], "erreur de parsing");
        check(model, d);
      }),
    ),
  );
}

console.log("Parseur ESPHome : formes de broches");
await test("GPIO, Dxx, entier, objet inversé, extenseur", () => {
  const model = m.parseEsphomeYaml(`
esp8266:
  board: d1_mini
switch:
  - platform: gpio
    pin: D1
    name: Relais
  - platform: gpio
    pin: { number: GPIO4, inverted: true, mode: { output: true, open_drain: true } }
    name: Inversé
  - platform: gpio
    pin: 12
    name: Entier
  - platform: gpio
    pin:
      pcf8574: hub
      number: 3
    name: Extenseur
binary_sensor:
  - platform: gpio
    pin:
      number: D7
      mode: INPUT_PULLUP
      inverted: true
    name: Bouton
`);
  assert.equal(m.gpioNumber("D1", "esp8266"), 5);
  const pins = model.components.map((c) => c.pins[0]);
  assert.deepEqual(pins.map((p) => p.gpio), [5, 4, 12, null, 13]);
  assert.equal(pins[1].inverted, true);
  assert.equal(pins[1].mode, "output+open_drain");
  assert.equal(pins[3].expander, "hub");
  assert.equal(pins[4].mode, "INPUT_PULLUP");
  assert.equal(model.platform, "esp8266");
  assert.equal(model.variant, "ESP8266");
});

await test("Tags opaques !secret / !lambda / !include et substitutions", () => {
  const model = m.parseEsphomeYaml(`
substitutions:
  name: salon
  relay_pin: GPIO26
esphome:
  name: \${name}
esp32:
  board: esp32-s3-devkitc-1
wifi:
  ssid: !secret wifi_ssid
  password: !secret wifi_password
packages:
  base: !include common/base.yaml
switch:
  - platform: gpio
    pin: $relay_pin
    id: relay1
    name: "Relais \${name}"
sensor:
  - platform: template
    lambda: !lambda return 42;
`);
  assert.deepEqual(model.errors, []);
  assert.equal(model.name, "salon");
  assert.equal(model.variant, "ESP32S3");
  assert.equal(model.components[0].pins[0].gpio, 26);
  assert.equal(model.components[0].name, "Relais salon");
  assert.equal(model.components[1].pins.length, 0);
});

await test("Bus : uart, i2c, spi, one_wire et rattachement des composants", () => {
  const model = m.parseEsphomeYaml(`
esp32:
  board: esp32dev
uart:
  - id: uart_radar
    rx_pin: GPIO16
    tx_pin: GPIO17
    baud_rate: 115200
i2c:
  sda: 21
  scl: 22
spi:
  clk_pin: GPIO18
  mosi_pin: GPIO23
one_wire:
  - platform: gpio
    pin: GPIO4
ld2451:
  - id: radar
    uart_id: uart_radar
sensor:
  - platform: ld2451
    ld2451_id: radar
    target_count:
      name: Cibles
  - platform: bme280_i2c
    address: 0x76
    temperature:
      name: T
  - platform: dallas_temp
    name: Sonde
display:
  - platform: ili9xxx
    cs_pin: GPIO5
    dc_pin: GPIO27
`);
  const uart = model.buses.find((b) => b.kind === "uart");
  assert.equal(uart.rx.gpio, 16);
  assert.equal(uart.tx.gpio, 17);
  assert.equal(uart.baud, 115200);
  assert.deepEqual(model.buses.map((b) => b.kind), ["uart", "i2c", "spi", "one_wire"]);
  const by = (p) => model.components.find((c) => c.platform === p);
  assert.deepEqual(by("ld2451").bus, { kind: "uart", id: "uart_radar" });
  assert.equal(model.components.filter((c) => c.platform === "ld2451")[1].parent, "radar");
  assert.equal(model.components.filter((c) => c.platform === "ld2451")[1].bus.kind, "uart");
  assert.equal(by("bme280_i2c").bus.kind, "i2c");
  assert.equal(by("dallas_temp").bus.kind, "one_wire");
  assert.equal(by("ili9xxx").bus.kind, "spi");
  assert.deepEqual([...m.usedGpios(model).keys()].sort((a, b) => a - b), [4, 5, 16, 17, 18, 21, 22, 23, 27]);
});

await test("YAML invalide : erreur sans exception", () => {
  const model = m.parseEsphomeYaml("esphome:\n  name: [x\n");
  assert.ok(model.errors.length > 0);
});

console.log("YAML réels du catalogue (devices.esphome.io)");
await each("ESP32", pick((y) => /^esp32:/m.test(y), 5), (model) => {
  assert.equal(model.platform, "esp32");
  assert.ok(model.variant?.startsWith("ESP32"));
});
await each("ESP8266 + Dxx", pick((y) => /^esp8266:/m.test(y) && /pin:\s*D\d/.test(y), 5), (model) => {
  assert.equal(model.platform, "esp8266");
  const d = model.components.flatMap((c) => c.pins).filter((p) => /^D\d+$/i.test(p.raw));
  assert.ok(d.length > 0 && d.every((p) => p.gpio != null), "broches Dxx résolues");
});
await each("I²C", pick((y) => /^i2c:/m.test(y) && /^\s+sda:\s*(GPIO)?\d+\s*$/m.test(y), 5), (model) => {
  const bus = model.buses.find((b) => b.kind === "i2c");
  assert.ok(bus?.sda?.gpio != null && bus?.scl?.gpio != null, "sda/scl");
});
await each("UART", pick((y) => /^uart:/m.test(y) && /(tx|rx)_pin:\s*(GPIO)?\d+/.test(y), 5), (model) => {
  const bus = model.buses.find((b) => b.kind === "uart");
  assert.ok(bus && (bus.tx?.gpio != null || bus.rx?.gpio != null), "tx/rx");
});
await each("1-Wire / Dallas", pick((y) => /^(one_wire|dallas):/m.test(y), 5), (model) => {
  const bus = model.buses.find((b) => b.kind === "one_wire");
  assert.ok(bus?.pin, "broche one_wire");
});
await each("Relais (switch gpio)", pick((y) => /^switch:/m.test(y) && /platform:\s*gpio/.test(y), 5), (model) => {
  const relays = model.components.filter((c) => (c.domain === "switch" || c.domain === "output") && c.platform === "gpio");
  assert.ok(relays.length > 0 && relays.every((r) => r.pins.length > 0), "broche du relais");
});
await each("LED / lumière", pick((y) => /^light:/m.test(y) && /platform:\s*(monochromatic|rgb|rgbw|neopixelbus|esp32_rmt_led_strip|binary|fastled_clockless)/.test(y), 5), (model) => {
  assert.ok(model.components.some((c) => c.domain === "light"));
});
await each("Pin objet inversé", pick((y) => /inverted:\s*true/.test(y) && /number:\s*(GPIO)?\d+/.test(y), 5), (model) => {
  assert.ok(model.components.flatMap((c) => c.pins).some((p) => p.inverted), "inverted lu");
});
await each("Entrée analogique (adc)", pick((y) => /platform:\s*adc/.test(y), 3), (model) => {
  assert.ok(model.components.some((c) => c.platform === "adc" && c.pins.length > 0));
});
assert.ok(sampled.size >= 30, `au moins 30 YAML réels (${sampled.size})`);
console.log(`  ${sampled.size} YAML réels testés`);

// Rapport de couverture
const t0 = Date.now();
let ok = 0;
let withPlatform = 0;
let components = 0;
let pinsTotal = 0;
let pinsResolved = 0;
const byDomain = new Map();
const failures = [];
for (const d of devices) {
  const model = m.parseEsphomeYaml(d.yaml_content);
  if (model.errors.length) {
    failures.push(`${d.slug} : ${model.errors[0]}`);
    continue;
  }
  ok++;
  if (model.platform !== "unknown") withPlatform++;
  components += model.components.length;
  for (const c of model.components) byDomain.set(c.domain, (byDomain.get(c.domain) || 0) + 1);
  const pins = [...model.buses.flatMap((b) => b.pins), ...model.components.flatMap((c) => c.pins)];
  pinsTotal += pins.length;
  pinsResolved += pins.filter((p) => p.gpio != null || p.expander).length;
}
const total = catalog.devices.length;
const pct = (a, b) => `${((100 * a) / b).toFixed(1)} %`;
const report = [
  "# Rapport du parseur ESPHome (web/lib/esphome-model.ts)",
  "",
  `Catalogue : ${total} appareils (data/esphome-catalog.json du ${catalog.version || "?"}), dont ${devices.length} avec YAML.`,
  "",
  `- YAML parsés sans erreur : **${ok} / ${devices.length} (${pct(ok, devices.length)})**, soit ${pct(ok, total)} des ${total} appareils (${total - devices.length} n'ont pas de YAML dans le catalogue).`,
  `- Plateforme reconnue (esp32, esp8266, bk72xx…) : ${withPlatform} (${pct(withPlatform, ok)} des YAML parsés).`,
  `- Composants reconnus : **${components}** (${(components / Math.max(ok, 1)).toFixed(1)} par appareil).`,
  `- Broches lues : ${pinsTotal}, dont ${pinsResolved} résolues en GPIO ou extenseur (${pct(pinsResolved, pinsTotal)}).`,
  `- Durée : ${Date.now() - t0} ms.`,
  "",
  "## Composants par domaine",
  "",
  ...[...byDomain].sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${k} : ${v}`),
  "",
  "## YAML en échec (YAML source mal formé dans le catalogue)",
  "",
  ...failures.map((f) => `- ${f}`),
  "",
].join("\n");
console.log(report.split("\n").slice(4, 9).join("\n"));
const out = process.argv.indexOf("--report");
if (out > 0) writeFileSync(process.argv[out + 1], report);
await test("Couverture ≥ 95 % des YAML du catalogue", () => assert.ok(ok / devices.length >= 0.95));

console.log(`\n${passed} réussis, ${failed} en échec`);
process.exit(failed ? 1 : 0);
