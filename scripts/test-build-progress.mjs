#!/usr/bin/env node
/**
 * Parseur de progression de compilation ESPHome (web/lib/build-progress.ts) sur de vraies sorties
 * ESPHome 2026.9 : ESP32 (ESP-IDF natif) et ESP8266 (PlatformIO), première compilation et avec le
 * cache, échec C++ et échec de config (scripts/fixtures/esphome-logs).
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

const bp = await loadWebLib("build-progress");
const { md5Hex } = await loadWebLib("md5");
const FIX = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "esphome-logs");
const log = (name) => readFileSync(join(FIX, name), "utf8");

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

/** Rejoue une sortie par morceaux (une mise à jour toutes les ~2 s) et renvoie les instantanés. */
function replay(raw, options, status = "success", steps = 60) {
  const tracker = new bp.BuildTracker(options, 0);
  const snaps = [];
  for (let i = 1; i <= steps; i++) {
    snaps.push(tracker.update(raw.slice(0, Math.floor((raw.length * i) / steps)), i * 2000, i === steps ? status : "running"));
  }
  return snaps;
}

function assertMonotonic(snaps) {
  for (let i = 1; i < snaps.length; i++) {
    assert.ok(snaps[i].globalProgress >= snaps[i - 1].globalProgress, `recul ${snaps[i - 1].globalProgress} → ${snaps[i].globalProgress} (${snaps[i].phase})`);
    assert.ok(snaps[i].phaseIndex >= snaps[i - 1].phaseIndex, `phase en recul ${snaps[i - 1].phase} → ${snaps[i].phase}`);
  }
}

const phasesSeen = (snaps) => [...new Set(snaps.map((s) => s.phase))];

await test("Nettoyage : ANSI, retours chariot, séries de progression regroupées (ligne de Mathieu)", () => {
  const raw = "INFO Compiling app...\n\u001b[?25lDownloading  [####------]  45%  00:00:12\rDownloading  [########--]  89%  00:00:01\n\u001b[?25hUnpacking  [##########]  100%\nDone\n";
  const lines = bp.cleanBuildLog(raw);
  assert.deepEqual(lines, ["INFO Compiling app...", "Unpacking  [##########]  100%", "Done"]);
  const pio = bp.cleanBuildLog("Downloading 0% 10% 20% 30% 40%\nUnpacking 0% 50% 100%\n");
  assert.deepEqual(pio, ["Unpacking 100%"]);
  const a = bp.analyzeBuildLog("INFO Generating C++ source...\nTool Manager: Installing platformio/toolchain-xtensa-esp32 @ 8.4.0\n\u001b[?25lDownloading  [####------]  45%\rDownloading  [#########-]  92%", { chip: "esp32" });
  assert.equal(a.phase, "toolchain");
  assert.deepEqual(a.download, { name: "toolchain-xtensa-esp32", percent: 92 });
  assert.equal(a.detail, "Téléchargement toolchain-xtensa-esp32 — 92 %");
  assert.equal(a.firstBuild, true);
});

await test("ESP32 ESP-IDF, première compilation : phases, compteur exact, monotone, tailles", () => {
  const raw = log("esp32-idf-first.log");
  const clean = bp.cleanBuildLog(raw, 100000);
  assert.ok(!clean.some((l) => /\u001b|\r/.test(l)), "séquences ANSI / \\r restantes");
  assert.ok(clean.filter((l) => /^\[\d+\/\d+\]/.test(l)).length < 15, "lignes ninja non regroupées");
  const snaps = replay(raw, { chip: "esp32" });
  assertMonotonic(snaps);
  const seen = phasesSeen(snaps);
  assert.ok(seen.includes("toolchain") && seen.includes("compile") && seen.at(-1) === "done", seen.join(","));
  assert.ok(snaps.every((s) => s.firstBuild), "première compilation détectée");
  const mid = snaps.find((s) => s.phase === "compile" && s.files.done > 300);
  assert.equal(mid.files.total, 1173);
  assert.equal(mid.files.estimated, false);
  assert.match(mid.detail, /^Compilation \d+\/1173 fichiers · \S+/);
  assert.ok(mid.etaSec > 0);
  const last = snaps.at(-1);
  assert.equal(last.globalProgress, 100);
  assert.deepEqual(last.flash, { percent: 56, used: 1026759, total: 1835008 });
  assert.deepEqual(last.ram, { percent: 27.3, used: 49368, total: 180736 });
  assert.ok(last.compiledCount > 900);
  // Téléchargement du framework ESP-IDF : nom du paquet dans le détail.
  const cut = raw.indexOf("INFO Downloading ESP-IDF");
  const dl = bp.analyzeBuildLog(raw.slice(0, raw.indexOf("\n", cut) + 1), { chip: "esp32" });
  assert.equal(dl.phase, "toolchain");
  assert.match(dl.detail, /Téléchargement ESP-IDF 5\.5\.5 framework/);
});

await test("ESP32 ESP-IDF avec cache : pas de « première compilation », link puis firmware", () => {
  const raw = log("esp32-idf-cached.log");
  const snaps = replay(raw, { chip: "esp32" }, "success", 200);
  assertMonotonic(snaps);
  assert.ok(snaps.every((s) => !s.firstBuild));
  const t = new bp.BuildTracker({ chip: "esp32" }, 0);
  const linkAt = raw.indexOf("Linking CXX executable");
  assert.equal(t.update(raw.slice(0, raw.indexOf("\u001b", linkAt)), 1000).phase, "link");
  const ramAt = raw.indexOf("RAM:");
  assert.equal(t.update(raw.slice(0, raw.indexOf("\n", ramAt) + 1), 2000).phase, "firmware");
});

await test("ESP8266 PlatformIO, première compilation : paquet + %, compteur estimé d'après le build précédent", () => {
  const raw = log("esp8266-pio-first.log");
  const cut = raw.indexOf("Downloading 0%");
  const dl = bp.analyzeBuildLog(raw.slice(0, raw.indexOf("\n", cut) + 1), { chip: "esp8266" });
  assert.deepEqual(dl.download, { name: "espressif8266", percent: 40 });
  assert.equal(dl.detail, "Téléchargement espressif8266 — 40 %");
  const snaps = replay(raw, { chip: "esp8266", estimatedFiles: 231 });
  assertMonotonic(snaps);
  const mid = snaps.find((s) => s.phase === "compile" && s.files.done >= 100);
  assert.equal(mid.files.total, 231);
  assert.equal(mid.files.estimated, true);
  assert.match(mid.detail, /^Compilation \d+\/~231 fichiers/);
  const last = snaps.at(-1);
  assert.equal(last.phase, "done");
  assert.equal(last.compiledCount, 231);
  assert.equal(last.flash.used, 384539);
  // Sans historique : estimation par défaut, jamais 100 % avant la fin.
  const blind = replay(raw.slice(0, raw.indexOf("INFO Successfully")), { chip: "esp8266" }, "running");
  assert.ok(blind.every((s) => s.globalProgress < 100));
  const clean = bp.cleanBuildLog(raw, 100000);
  assert.ok(clean.filter((l) => l.startsWith("Compiling .pioenvs")).length <= 10, "lignes Compiling regroupées (231 → quelques séries)");
  assert.ok(!clean.some((l) => /If you like PlatformIO/.test(l)), "bandeau PlatformIO retiré");
});

await test("ESP8266 avec cache (2 fichiers) : ETA d'après la durée précédente, succès à 100 %", () => {
  const raw = log("esp8266-pio-cached.log");
  const snaps = replay(raw, { chip: "esp8266", estimatedFiles: 231, previousDurationSec: 40 });
  assertMonotonic(snaps);
  assert.ok(snaps.every((s) => !s.firstBuild));
  const compiling = snaps.filter((s) => s.phase === "compile");
  assert.ok(compiling.length && compiling.every((s) => s.etaSec != null && s.etaSec <= 40), compiling.map((s) => s.etaSec).join(","));
  assert.equal(snaps.at(-1).globalProgress, 100);
});

await test("Échec C++ : ligne d'erreur extraite, progression conservée", () => {
  const snaps = replay(log("esp8266-failed-cpp.log"), { chip: "esp8266", estimatedFiles: 231 }, "failed");
  assertMonotonic(snaps);
  const last = snaps.at(-1);
  assert.equal(last.status, "failed");
  assert.equal(last.errorLine, "b2.yaml:31:15: error: 'fonction_inconnue' was not declared in this scope");
  assert.ok(last.globalProgress > 20);
  assert.equal(last.etaSec, 0);
});

await test("Échec de config ESPHome : phrase d'erreur mise en avant", () => {
  const t = new bp.BuildTracker({ chip: "esp8266" }, 0);
  const last = t.update(log("esp8266-failed-config.log"), 3000, "failed");
  assert.equal(last.phase, "config");
  assert.equal(last.errorLine, "Couldn't find ID 'inexistant'. Please check you have defined an ID with that name in your configuration.");
});

await test("Pondération, durées, MD5 du flash", () => {
  assert.equal(bp.weightedProgress("config", 0), 0);
  assert.equal(bp.weightedProgress("done", 0), 100);
  assert.ok(bp.weightedProgress("compile", 0.5) > bp.weightedProgress("toolchain", 1));
  assert.equal(Math.round(bp.weightedProgress("write", 0.5, bp.FLASH_PHASES)), 50);
  assert.equal(bp.formatDuration(42), "42 s");
  assert.equal(bp.formatDuration(305), "5 min 05 s");
  assert.equal(bp.formatDuration(null), "—");
  for (const n of [0, 55, 64, 100000]) {
    const b = randomBytes(n);
    assert.equal(md5Hex(new Uint8Array(b)), createHash("md5").update(b).digest("hex"));
  }
});

console.log(`\n${passed} test(s) réussi(s)${process.exitCode ? " — des échecs." : "."}`);
