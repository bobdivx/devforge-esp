#!/usr/bin/env node
/** Assistant : nouvel appareil = aucun composant ; bus jamais en carte séparée, retirés avec leur dernier composant. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

const cards = await loadWebLib("setup-cards");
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

await test("Nouvel appareil = aucun composant, aucun usage, pas de MQTT", () => {
  assert.equal(cards.NEW_DEVICE_SETUP.purposeId, "");
  assert.deepEqual([...cards.NEW_DEVICE_SETUP.componentIds], []);
  assert.deepEqual(cards.peripheralIds(cards.NEW_DEVICE_SETUP.componentIds), []);
  const src = readFileSync(new URL("../web/islands/EspCreateWizard.tsx", import.meta.url), "utf8");
  assert.match(src, /useState<string>\(NEW_DEVICE_SETUP\.purposeId\)/);
  assert.match(src, /useState<string\[\]>\(\[\.\.\.NEW_DEVICE_SETUP\.componentIds\]\)/);
  assert.doesNotMatch(src, /useState<string>\("temperature"\)/);
  assert.doesNotMatch(src, /useState<string\[\]>\(\["wifi"/);
  assert.match(src, /boardChosen \?/, "la carte n'est affichée qu'une fois choisie");
});

await test("Assistant : étape « Modèle » après l'usage, Continuer bloqué sans modèle", () => {
  const src = readFileSync(new URL("../web/islands/EspCreateWizard.tsx", import.meta.url), "utf8");
  const order = [...src.matchAll(/\{ id: "(\w+)", title:/g)].map((m) => m[1]);
  assert.deepEqual(order, ["name", "board", "purpose", "model", "hardware", "wiring", "network", "yaml", "flash", "done"]);
  assert.match(src, /go\(usageId === "custom" \? "hardware" : "model"\)/, "usage → modèle (catalogue libre → matériel)");
  assert.match(src, /disabled=\{!purposeId \|\| !usageModels\.some/, "Continuer désactivé sans modèle");
  assert.match(src, /defaultModelFor\(id\)/, "modèle unique déjà sélectionné");
  assert.doesNotMatch(src, /go\(purposeId === "custom" \? "hardware" : "wiring"\)/, "plus de saut usage → câblage");
});

await test("Bus générés depuis les composants, MQTT retiré", () => {
  assert.deepEqual(cards.syncBuses(["wifi", "mqtt", "ds18b20"]), ["wifi", "ds18b20", "onewire_bus"]);
  assert.deepEqual(cards.syncBuses(["wifi", "mqtt", "bme280", "i2c_bus"]), ["wifi", "bme280", "i2c_bus"]);
  assert.ok(cards.syncBuses(["hlk_ld2451"]).includes("uart_bus"));
});

await test("Retirer le dernier composant d'un bus retire le bus", () => {
  const two = cards.syncBuses(["ds18b20", "bme280"]);
  assert.ok(two.includes("onewire_bus") && two.includes("i2c_bus"));
  const one = cards.syncBuses(two.filter((id) => id !== "ds18b20"));
  assert.ok(!one.includes("onewire_bus"));
  assert.ok(one.includes("i2c_bus"));
  assert.deepEqual(cards.syncBuses(one.filter((id) => id !== "bme280")), []);
  assert.deepEqual(cards.syncBuses(["onewire_bus"]), [], "un bus seul n'est pas un périphérique");
});

await test("Cartes : jamais de bus ni Wi-Fi/MQTT, bus mentionné en petit", () => {
  assert.deepEqual(cards.peripheralIds(["wifi", "mqtt", "ds18b20", "onewire_bus", "uart_bus", "i2c_bus"]), ["ds18b20"]);
  assert.equal(cards.busNote("ds18b20", { "onewire.data": 4 }), "1-Wire · GPIO4");
  assert.equal(cards.busNote("bme280", { "i2c.sda": 21, "i2c.scl": 22 }), "I²C · SDA 21 / SCL 22");
  assert.equal(cards.busNote("hlk_ld2451", { "hlk_ld2451.rx": 16, "hlk_ld2451.tx": 17 }), "UART · RX 16 / TX 17");
  assert.equal(cards.shortBoardTitle("DevKit V1 · 30 broches"), "DevKit V1");
});

console.log(`\n${passed} test(s) réussi(s)${process.exitCode ? " — des échecs" : ""}.`);
process.exit(process.exitCode || 0);
