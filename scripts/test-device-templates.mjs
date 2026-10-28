#!/usr/bin/env node
/** Modèles d'affichage par type de périphérique (web/lib/device-templates.ts). */
import assert from "node:assert/strict";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

const { planDevice, isHealth, isTroubleshootOnly, TEMPLATES } = await loadWebLib("device-templates");
let k = 0;
const ent = (domain, name, extra = {}) => ({ key: ++k, domain, objectId: name.toLowerCase().replace(/[^a-z0-9]+/g, "_"), name, unit: "", deviceClass: "", category: "", ...extra });

const list = [
  ent("binary_sensor", "Présence LD2450", { deviceClass: "occupancy" }),
  ent("sensor", "Cibles LD2450"),
  ent("sensor", "Cible 1 X LD2450", { unit: "mm" }),
  ent("sensor", "Cible 2 distance LD2450", { unit: "mm", deviceClass: "distance" }),
  ent("sensor", "Température", { unit: "°C", deviceClass: "temperature" }),
  ent("sensor", "Humidité", { unit: "%", deviceClass: "humidity" }),
  ent("sensor", "CO2", { unit: "ppm", deviceClass: "carbon_dioxide" }),
  ent("sensor", "Puissance", { unit: "W", deviceClass: "power" }),
  ent("switch", "Relais"),
  ent("light", "LED"),
  ent("cover", "Volet salon"),
  ent("binary_sensor", "Porte", { deviceClass: "door" }),
  ent("sensor", "Niveau cuve", { unit: "cm" }),
  ent("text_sensor", "Mode"),
  ent("sensor", "Signal Wi-Fi", { unit: "dBm", deviceClass: "signal_strength", category: "diagnostic" }),
  ent("text_sensor", "Adresse IP"),
  ent("sensor", "Uptime", { unit: "s" }),
  ent("text_sensor", "Diag UART"),
  ent("binary_sensor", "Diag GPIO4"),
  ent("number", "Délai", { category: "config" }),
];
const plan = planDevice(list, ["ld2450", "bme280_i2c"]);
const by = Object.fromEntries(plan.sections.map((s) => [s.template.id, s.entities.map((e) => e.name)]));
assert.equal(plan.sections[0].template.id, "radar", "le radar est le héros");
assert.deepEqual(by.radar, ["Présence LD2450", "Cibles LD2450", "Cible 1 X LD2450", "Cible 2 distance LD2450"]);
assert.deepEqual(by.climate, ["Température", "Humidité"]);
assert.deepEqual(by.air, ["CO2"]);
assert.deepEqual(by.energy, ["Puissance"]);
assert.deepEqual(by.switch, ["Relais"]);
assert.deepEqual(by.light, ["LED"]);
assert.deepEqual(by.cover, ["Volet salon"]);
assert.deepEqual(by.binary, ["Porte"]);
assert.deepEqual(by.level, ["Niveau cuve"]);
assert.deepEqual(by.generic, ["Mode"]);
assert.deepEqual(plan.health.map((e) => e.name), ["Signal Wi-Fi", "Adresse IP", "Uptime", "Délai"]);
assert.deepEqual(plan.troubleshoot.map((e) => e.name), ["Diag UART", "Diag GPIO4"]);
// Aucune entité de santé ni de diagnostic dans une section Live.
for (const s of plan.sections) for (const e of s.entities) assert.ok(!isHealth(e) && !isTroubleshootOnly(e), e.name);
// Sans radar : pas de section radar, la présence va aux binaires.
const noRadar = planDevice([ent("binary_sensor", "Mouvement", { deviceClass: "motion" })], []);
assert.deepEqual(noRadar.sections.map((s) => s.template.id), ["binary"]);
// Radar déclaré dans le YAML mais pas encore de mesure : le héros est quand même là.
assert.equal(planDevice([], ["ld2451"]).sections[0]?.template.id, "radar");
// LD2412 (composant officiel) : présence, mouvement, immobile, distances et énergie dans le héros radar.
const ld2412 = planDevice([
  ent("binary_sensor", "Présence LD2412", { deviceClass: "occupancy" }),
  ent("binary_sensor", "Mouvement LD2412", { deviceClass: "motion" }),
  ent("binary_sensor", "Présence immobile LD2412", { deviceClass: "occupancy" }),
  ent("sensor", "Distance en mouvement LD2412", { unit: "cm", deviceClass: "distance" }),
  ent("sensor", "Énergie immobile LD2412", { unit: "%" }),
  ent("number", "Porte max LD2412", { category: "config" }),
], ["ld2412"]);
assert.equal(ld2412.sections[0].template.id, "radar");
assert.deepEqual(ld2412.sections[0].entities.map((e) => e.name), ["Présence LD2412", "Mouvement LD2412", "Présence immobile LD2412", "Distance en mouvement LD2412", "Énergie immobile LD2412"]);
// Chaque entrée du registre a un titre traduit.
const fr = (await import("../web/i18n/fr.ts").catch(() => null))?.fr;
for (const t of TEMPLATES) assert.ok(!fr || fr[t.titleKey], t.titleKey);
console.log("✅ device-templates : 10 classes, santé repliée, diagnostic réservé au Dépannage");
const { firmwareMismatch, expectedEntityNames } = await loadWebLib("device-templates");
const expected = expectedEntityNames([{ name: null, config: { platform: "ld2450", target_count: { name: "Cibles LD2450" }, target_1: { x: { name: "Cible 1 X LD2450" } } } }, { name: "Présence LD2450", config: {} }]);
assert.deepEqual(expected.sort(), ["Cible 1 X LD2450", "Cibles LD2450", "Présence LD2450"].sort());
const diagFw = [ent("binary_sensor", "Diag GPIO4"), ent("text_sensor", "Diag UART"), ent("sensor", "Signal Wi-Fi", { unit: "dBm" }), ent("text_sensor", "Adresse IP")];
assert.equal(firmwareMismatch(diagFw, expected), "diagnostic");
assert.equal(firmwareMismatch([ent("sensor", "Ancien capteur"), ent("sensor", "Autre")], expected), "outdated");
assert.equal(firmwareMismatch([ent("sensor", "Cibles LD2450"), ent("binary_sensor", "Présence LD2450"), ent("sensor", "Cible 1 X LD2450")], expected), null);
assert.equal(firmwareMismatch([], expected), null);
console.log("✅ firmware ≠ YAML enregistré : diagnostic / ancien / conforme");
