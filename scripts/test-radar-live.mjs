#!/usr/bin/env node
/**
 * Tests de la vue radar en direct (web/lib/radar-live.ts) : repérage des entités LD2451 v3
 * (et anciens noms), cibles courantes, passages, histogramme des vitesses, heatmap.
 *   node scripts/test-radar-live.mjs
 */
import assert from "node:assert/strict";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

const lib = await loadWebLib("radar-live");
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`✅ ${name}`);
  } catch (err) {
    failed++;
    process.exitCode = 1;
    console.log(`❌ ${name}\n   ${err.stack?.split("\n").slice(0, 3).join("\n   ")}`);
  }
}

// Entités telles que l'API native les liste pour radar51 en v3 (object_id calculés par ESPHome).
let key = 1;
const E = (domain, objectId, name, extra = {}) => ({ key: key++, domain, objectId, name, ...extra });
const entities = [
  E("binary_sensor", "pr_sence_garage", "Présence garage", { deviceClass: "presence" }),
  E("binary_sensor", "cible_qui_approche_ld2451", "Cible qui approche LD2451", { deviceClass: "motion" }),
  E("sensor", "cibles_ld2451", "Cibles LD2451"),
  ...[1, 2].flatMap((n) => [
    E("sensor", `cible_${n}_distance`, `Cible ${n} distance`),
    E("sensor", `cible_${n}_vitesse`, `Cible ${n} vitesse`),
    E("sensor", `cible_${n}_angle`, `Cible ${n} angle`),
    E("sensor", `cible_${n}_x`, `Cible ${n} X`),
    E("sensor", `cible_${n}_y`, `Cible ${n} Y`),
    E("text_sensor", `cible_${n}_sens`, `Cible ${n} sens`),
  ]),
  E("sensor", "ld2451_octets_re_us", "LD2451 octets reçus", { category: "diagnostic" }),
  E("number", "port_e_max", "Portée max"),
  E("switch", "d_tection_activ_e", "Détection activée"),
];
const by = (id) => entities.find((e) => e.objectId === id);
const state = (values = {}, history = {}) => ({
  entities,
  values: Object.fromEntries(Object.entries(values).map(([id, v]) => [by(id).key, { value: v, at: 1000 }])),
  history: Object.fromEntries(Object.entries(history).map(([id, h]) => [by(id).key, h])),
});

await test("Repérage : 2 emplacements de cibles, portée, présence, approche, compteur, interrupteur", () => {
  const r = lib.radarEntities(entities);
  assert.equal(r.slots.length, 2);
  assert.equal(r.slots[0].distance.objectId, "cible_1_distance");
  assert.equal(r.slots[1].dir.objectId, "cible_2_sens");
  assert.equal(r.slots[0].x.objectId, "cible_1_x");
  assert.equal(r.range.objectId, "port_e_max");
  assert.equal(r.presence.objectId, "pr_sence_garage");
  assert.equal(r.approaching.objectId, "cible_qui_approche_ld2451");
  assert.equal(r.count.objectId, "cibles_ld2451");
  assert.equal(r.enabled.objectId, "d_tection_activ_e");
  // Ancienne fausse carte / ancien YAML : une seule cible sans numéro.
  const old = lib.radarEntities([E("sensor", "radar_distance", "Distance cible"), E("sensor", "radar_angle", "Angle cible"), E("sensor", "radar_speed", "Vitesse cible")]);
  assert.equal(old.slots.length, 1);
  assert.equal(old.slots[0].speed.objectId, "radar_speed");
  assert.equal(lib.radarEntities([E("sensor", "temperature", "Température")]), null);
});

await test("Cibles courantes : distance, angle, x/y du composant, sens, libellé « 12 m · 18 km/h ↗ »", () => {
  const ents = lib.radarEntities(entities);
  const s = state({ cible_1_distance: 12, cible_1_angle: 20, cible_1_vitesse: 18, cible_1_x: 4.1, cible_1_y: 11.3, cible_1_sens: "s'éloigne", cible_2_distance: null, port_e_max: 40 });
  const t = lib.currentTargets(s, ents);
  assert.equal(t.length, 1, "cible 2 absente (NAN → null)");
  assert.deepEqual([t[0].distance, t[0].angle, t[0].speed, t[0].x, t[0].y, t[0].dir], [12, 20, 18, 4.1, 11.3, "eloigne"]);
  assert.equal(lib.targetLabel(t[0]), "12 m · 18 km/h ↗");
  assert.equal(lib.targetLabel({ ...t[0], dir: "approche" }), "12 m · 18 km/h ↙");
  assert.equal(lib.rangeOf(s, ents), 40);
  assert.equal(lib.rangeOf(state({}), ents), 100, "portée par défaut");
  // Sans x/y : calculés depuis distance et angle (angle négatif = à gauche).
  const left = lib.currentTargets(state({ cible_1_distance: 10, cible_1_angle: -30 }), ents)[0];
  assert.ok(Math.abs(left.x - -5) < 1e-9 && Math.abs(left.y - 8.660254) < 1e-6);
});

await test("Position dans l'éventail : 0° droit devant, angle négatif à gauche, distance bornée", () => {
  assert.deepEqual(lib.fanPoint(50, 0, 100, 200, 222, 200), [200, 122]);
  const [x] = lib.fanPoint(50, -60, 100, 200, 222, 200);
  assert.ok(x < 200);
  const [, y] = lib.fanPoint(500, 0, 100, 200, 222, 200);
  assert.equal(y, 222 - 210, "au-delà de la portée : bord du plan (+5 %)");
});

// Historique d'une heure : 3 passages (approche, éloignement, quasi immobile).
const now = 10_000_000;
const pass = (t0, from, to, speed, n = 8) => Array.from({ length: n }, (_, i) => [t0 + i * 500, from + ((to - from) * i) / (n - 1), speed + (i % 3)]);
const p1 = pass(now - 50 * 60_000, 40, 6, 25);
const p2 = pass(now - 20 * 60_000, 3, 30, 4);
const p3 = pass(now - 5 * 60_000, 10, 10.5, 2);
const old = pass(now - 2 * 3600_000, 50, 5, 70);
const all = [...old, ...p1, ...p2, ...p3];
const hist = {
  cible_1_distance: all.map(([t, d]) => [t, d]),
  cible_1_vitesse: all.map(([t, , v]) => [t, v]),
  cible_1_angle: all.map(([t], i) => [t, i % 2 ? -25 : 25]),
};

await test("Passages sur l'heure : sens d'après la distance, hors fenêtre ignorés, vitesse max", () => {
  const ents = lib.radarEntities(entities);
  const list = lib.passages(state({}, hist), ents, now);
  assert.equal(list.length, 3);
  assert.deepEqual(list.map((p) => p.dir), ["approche", "eloigne", null]);
  assert.equal(list[0].maxSpeed, 27);
  assert.equal(list[0].minDistance, 6);
  assert.deepEqual(lib.passageCounts(list), { approche: 1, eloigne: 1, autre: 1 });
  // Coupure de plus de 6,5 s au milieu d'un passage → deux passages.
  const split = [...p1.slice(0, 4), ...p1.slice(4).map(([t, d, v]) => [t + 7000, d, v])];
  assert.equal(lib.passages(state({}, { cible_1_distance: split.map(([t, d]) => [t, d]) }), ents, now).length, 2);
  // Enchaînement sans trou : voiture qui arrive (60 → 4 m), piéton qui repart (3 → 15 m), puis la
  // cible 1 reprend une voiture lointaine (saut à 45 m qui s'éloigne) → trois passages.
  const t0 = now - 60_000;
  const seq = [
    ...Array.from({ length: 9 }, (_, i) => [t0 + i * 1000, 60 - i * 7, 25]),
    ...Array.from({ length: 8 }, (_, i) => [t0 + 10_000 + i * 1000, 3 + i * 1.7, 4]),
    ...Array.from({ length: 4 }, (_, i) => [t0 + 18_000 + i * 1000, 45 + i * 6, 22]),
  ];
  const chain = lib.passages(state({}, { cible_1_distance: seq.map(([t, d]) => [t, d]), cible_1_vitesse: seq.map(([t, , v]) => [t, v]) }), ents, now);
  assert.deepEqual(chain.map((p) => p.dir), ["approche", "eloigne", "eloigne"]);
  assert.deepEqual(chain.map((p) => p.maxSpeed), [25, 4, 22]);
});

await test("Histogramme des vitesses : tranches 0–5, 5–10, 10–20, 20–30, 30–50, 50+", () => {
  const h = lib.speedHistogram([{ maxSpeed: 3 }, { maxSpeed: 6 }, { maxSpeed: 27 }, { maxSpeed: 27 }, { maxSpeed: 80 }]);
  assert.deepEqual(h.map((b) => b.label), ["0–5", "5–10", "10–20", "20–30", "30–50", "50+"]);
  assert.deepEqual(h.map((b) => b.count), [1, 1, 0, 2, 0, 1]);
});

await test("Heatmap : positions jointes (distance + angle publiés au changement), cases gauche/droite", () => {
  const ents = lib.radarEntities(entities);
  const h = lib.heatmap(state({}, hist), ents, 40, now);
  assert.equal(h.samples, p1.length + p2.length + p3.length, "un échantillon par mesure de l'heure");
  assert.equal(h.cells.length, 10);
  assert.equal(h.cells[0].length, 12);
  const left = h.cells.flat().length && h.cells.reduce((n, row) => n + row.slice(0, 6).reduce((a, b) => a + b, 0), 0);
  const right = h.cells.reduce((n, row) => n + row.slice(6).reduce((a, b) => a + b, 0), 0);
  assert.ok(left > 0 && right > 0);
  assert.ok(h.max >= 1);
  // Angle publié moins souvent (au changement) : la dernière valeur reste valable 8 s.
  const j = lib.joinSeries([[[0, 10], [500, 11], [1000, 12]], [[0, -20]]], 8000);
  assert.deepEqual(j.map((p) => p.v), [[10, -20], [11, -20], [12, -20]]);
  assert.deepEqual(lib.joinSeries([[[0, 10], [9000, 11]], [[0, -20]]], 8000).length, 1, "angle trop ancien : pas d'échantillon");
});

await test("LD2450 : 3 cibles X/Y en mm, vitesse mm/s → mètres, km/h, portée 6 m, emplacement vide ignoré", async () => {
  let k = 500;
  const L = (domain, objectId, name, extra = {}) => ({ key: k++, domain, objectId, name, ...extra });
  const ents = [L("binary_sensor", "pr_sence_ld2450", "Présence LD2450", { deviceClass: "presence" }), L("sensor", "cibles_ld2450", "Cibles LD2450"), L("sensor", "cibles_immobiles_ld2450", "Cibles immobiles LD2450")];
  for (const n of [1, 2, 3]) {
    ents.push(L("sensor", `cible_${n}_x_ld2450`, `Cible ${n} X LD2450`, { unit: "mm" }));
    ents.push(L("sensor", `cible_${n}_y_ld2450`, `Cible ${n} Y LD2450`, { unit: "mm" }));
    ents.push(L("sensor", `cible_${n}_vitesse_ld2450`, `Cible ${n} vitesse LD2450`, { unit: "mm/s" }));
    ents.push(L("sensor", `cible_${n}_angle_ld2450`, `Cible ${n} angle LD2450`, { unit: "°" }));
    ents.push(L("sensor", `cible_${n}_distance_ld2450`, `Cible ${n} distance LD2450`, { unit: "mm" }));
  }
  const r = lib.radarEntities(ents);
  assert.ok(r);
  assert.equal(r.slots.length, 3);
  assert.equal(r.count.name, "Cibles LD2450");
  const by = (name) => ents.find((e) => e.name === name).key;
  const now = Date.now();
  const v = (name, value) => [by(name), { value, at: now }];
  const state = {
    entities: ents,
    history: {},
    values: Object.fromEntries([
      v("Cible 1 X LD2450", -600), v("Cible 1 Y LD2450", 1500), v("Cible 1 vitesse LD2450", -500), v("Cible 1 angle LD2450", -21.8), v("Cible 1 distance LD2450", 1616),
      v("Cible 2 X LD2450", 0), v("Cible 2 Y LD2450", 0), v("Cible 2 distance LD2450", 0),
      v("Cible 3 X LD2450", 400), v("Cible 3 Y LD2450", 3000),
    ]),
  };
  assert.equal(lib.rangeOf(state, r), 6);
  const ts = lib.currentTargets(state, r);
  assert.deepEqual(ts.map((x) => x.slot), [0, 2]);
  assert.ok(Math.abs(ts[0].x + 0.6) < 1e-9 && Math.abs(ts[0].y - 1.5) < 1e-9);
  assert.ok(Math.abs(ts[0].distance - 1.616) < 1e-9);
  assert.ok(Math.abs(ts[0].speed - 1.8) < 1e-9);
  // Cible 3 sans distance ni angle publiés : calculés depuis X/Y.
  assert.ok(Math.abs(ts[1].distance - Math.hypot(0.4, 3)) < 1e-9);
  assert.equal(lib.targetLabel(ts[0]), "1.6 m · 2 km/h");
});

console.log(`\n${passed} test(s) réussi(s)${failed ? `, ${failed} en échec` : ""}.`);
