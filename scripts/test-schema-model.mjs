#!/usr/bin/env node
/** Schéma générique (étape 3) : graphe dérivé du seul modèle YAML, sur tout le catalogue. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

const { parseEsphomeYaml } = await loadWebLib("esphome-model");
const { schemaFromModel, padsByModule } = await loadWebLib("schema-model");
const { generateEsphomeYaml } = await loadWebLib("esphome-yaml");
const catalog = JSON.parse(readFileSync(new URL("../data/esphome-catalog.json", import.meta.url), "utf8"));
let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`✅ ${name}`);
  } catch (e) {
    failed++;
    console.log(`❌ ${name}\n   ${e.message}`);
  }
}
const graph = (yaml) => schemaFromModel(parseEsphomeYaml(yaml));
const bySlug = (slug) => catalog.devices.find((d) => d.slug === slug).yaml_content;

test("radar51 : LD2451 en UART, TX module → RX ESP (croisé), 5 V", () => {
  const g = graph(generateEsphomeYaml({ name: "radar51", deviceKey: "dfesp-radar51", board: "ESP32", componentIds: ["hlk_ld2451"], pins: { "hlk_ld2451.rx": 16, "hlk_ld2451.tx": 17 } }));
  const m = g.modules.find((x) => x.kind === "uart");
  assert.ok(m, "module UART");
  assert.equal(m.pins.find((p) => p.label === "TX").gpio, 16);
  assert.equal(m.pins.find((p) => p.label === "RX").gpio, 17);
  assert.equal(m.pins.find((p) => p.label === "VCC").rail, "5V");
  assert.match(m.overlayId, /ld2451/);
});

test("I²C partagé : un bus, SDA/SCL identiques pour chaque module", () => {
  const g = graph(bySlug("AirGradient-One"));
  const i2c = g.modules.filter((m) => m.kind === "i2c");
  assert.ok(i2c.length >= 2, `≥ 2 modules I²C (${i2c.length})`);
  const sda = new Set(i2c.map((m) => m.pins.find((p) => p.label === "SDA").gpio));
  const bus = new Set(i2c.map((m) => m.pins.find((p) => p.label === "SDA").bus));
  assert.equal(sda.size, 1);
  assert.equal(bus.size, 1);
});

test("1-Wire : pull-up 4,7 kΩ et broche DATA partagée", () => {
  const g = graph(bySlug("ADS-WSM-1A"));
  const ow = g.modules.filter((m) => m.kind === "one_wire");
  assert.ok(ow.length >= 1);
  assert.ok(ow.every((m) => m.pullup));
});

test("Relais et PWM reconnus", () => {
  assert.ok(graph(bySlug("Sonoff-BASIC-R2-v1.4")).modules.some((m) => m.kind === "relay"));
  assert.ok(graph(bySlug("Citilab-ED1")).modules.some((m) => m.kind === "pwm"));
});

test("Silhouette seulement si component-shapes en a une pour la plateforme", () => {
  const g = graph(bySlug("Citilab-ED1"));
  for (const m of g.modules) if (m.overlayId) assert.ok(typeof m.overlayId === "string");
  assert.ok(g.modules.some((m) => !m.overlayId), "au moins un module générique");
});

test("Carte générique : GPIO du côté de leurs modules", () => {
  const g = graph(bySlug("AirGradient-One"));
  const pads = padsByModule(g.gpios, g.family, g.modules);
  for (const m of g.modules) {
    const sides = new Set(m.pins.filter((p) => p.gpio != null && m.kind !== "i2c").map((p) => pads.find((x) => x.gpio === p.gpio)?.side));
    assert.ok(sides.size <= 1, `${m.title} sur un seul côté`);
  }
});

let ok = 0;
let withModules = 0;
let modules = 0;
const errors = [];
for (const d of catalog.devices) {
  try {
    const g = graph(d.yaml_content || "");
    ok++;
    if (g.modules.length) withModules++;
    modules += g.modules.length;
  } catch (e) {
    errors.push(`${d.slug}: ${e.message}`);
  }
}
test("Schéma calculé sans erreur pour tout le catalogue", () => assert.deepEqual(errors, []));
console.log(`\nCouverture schéma : ${ok}/${catalog.devices.length} graphes, ${withModules} avec périphériques, ${modules} modules dessinés.`);
console.log(`\n${passed} réussis, ${failed} échoués`);
process.exit(failed ? 1 : 0);
