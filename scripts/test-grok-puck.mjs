#!/usr/bin/env node
/**
 * Grok Puck : manifeste esp-web-tools (ESP32-S3 seulement) et résolution des fichiers
 * à côté du manifeste. Le flash USB lui-même reste dans le navigateur.
 */
import assert from "node:assert/strict";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

const { isEsp32S3, parseFlashManifest, resolveManifestAsset } = await loadWebLib("esphome-flash");
const { grokPuckManifestUrl, DEFAULT_GROK_PUCK_MANIFEST, formatGrokPuckFirmwareLabel, shortGitSha } = await loadWebLib("grok-puck");
const {
  PUCK_ROTATION_DEFAULT,
  isPuckRotation,
  puckRotationOrDefault,
  formatPuckSet,
  formatPuckGet,
  parsePuckReply,
} = await loadWebLib("puck-settings");

assert.equal(isEsp32S3("ESP32-S3"), true);
assert.equal(isEsp32S3("ESP32S3"), true);
assert.equal(isEsp32S3("esp32-s3"), true);
assert.equal(isEsp32S3("ESP32"), false, "ESP32 classique refusé");
assert.equal(isEsp32S3("ESP32-C3"), false);
assert.equal(isEsp32S3("ESP8266"), false);
assert.equal(isEsp32S3(""), false);

const page = "https://devforge-esp.jeser.app/installer/grok-puck";
assert.equal(
  resolveManifestAsset("/firmware/grok-puck/amoled-1.75/manifest.json", "firmware.factory.bin", page),
  "/firmware/grok-puck/amoled-1.75/firmware.factory.bin",
);
assert.equal(
  resolveManifestAsset("/firmware/grok-puck/amoled-1.75/manifest.json", "/firmware/autre.bin", page),
  "/firmware/autre.bin",
);
assert.equal(
  resolveManifestAsset("https://cdn.example/fw/manifest.json", "firmware.factory.bin", page),
  "https://cdn.example/fw/firmware.factory.bin",
);
assert.equal(
  resolveManifestAsset("/firmware/grok-puck/amoled-1.75/manifest.json", "https://cdn.example/firmware.factory.bin", page),
  "https://cdn.example/firmware.factory.bin",
);

const parsed = parseFlashManifest(
  {
    name: "Grok Puck",
    version: "0.3.0",
    git: "fcb39bdffd96",
    published_at: "2026-11-20T15:52:59Z",
    new_install_prompt_erase: true,
    builds: [{ chipFamily: "ESP32-S3", parts: [{ path: "firmware.factory.bin", offset: 0 }] }],
  },
  "/firmware/grok-puck/amoled-1.75/manifest.json",
  page,
);
assert.equal(parsed.name, "Grok Puck");
assert.equal(parsed.version, "0.3.0");
assert.equal(parsed.git, "fcb39bdffd96");
assert.equal(parsed.publishedAt, "2026-11-20T15:52:59Z");
assert.equal(parsed.newInstallPromptErase, true);
assert.equal(parsed.chipFamily, "ESP32-S3");
assert.deepEqual(parsed.parts, [{ path: "/firmware/grok-puck/amoled-1.75/firmware.factory.bin", offset: 0 }]);

assert.throws(
  () =>
    parseFlashManifest(
      { builds: [{ chipFamily: "ESP32", parts: [{ path: "a.bin", offset: 0 }] }] },
      "/m.json",
      page,
    ),
  /ESP32-S3/,
);
assert.throws(() => parseFlashManifest({ builds: [] }, "/m.json", page), /Manifeste/);

// Image versionnée + sha256 (0.3.2) : chemin et empreinte conservés, empreinte malformée refusée.
const sha = "a".repeat(64);
const versioned = parseFlashManifest(
  { version: "0.3.2", builds: [{ chipFamily: "ESP32-S3", parts: [{ path: "grok-puck-0.3.2-abcdef1-aaaaaaaa.factory.bin", offset: 0, sha256: sha.toUpperCase() }] }] },
  "/firmware/grok-puck/amoled-1.75/manifest.json",
  page,
);
assert.deepEqual(versioned.parts, [
  { path: "/firmware/grok-puck/amoled-1.75/grok-puck-0.3.2-abcdef1-aaaaaaaa.factory.bin", offset: 0, sha256: sha },
]);
assert.throws(
  () => parseFlashManifest({ builds: [{ chipFamily: "ESP32-S3", parts: [{ path: "a.bin", offset: 0, sha256: "zz" }] }] }, "/m.json", page),
  /Manifeste/,
);
assert.throws(
  () => parseFlashManifest({ builds: [{ chipFamily: "ESP32-S3", parts: [{ path: "", offset: 0 }] }] }, "/m.json", page),
  /Manifeste/,
);

assert.equal(grokPuckManifestUrl(), DEFAULT_GROK_PUCK_MANIFEST);
assert.equal(grokPuckManifestUrl("  https://exemple.tld/manifest.json  "), "https://exemple.tld/manifest.json");
assert.equal(DEFAULT_GROK_PUCK_MANIFEST, "/firmware/grok-puck/amoled-1.75/manifest.json");

assert.equal(PUCK_ROTATION_DEFAULT, 0);
assert.equal(puckRotationOrDefault(undefined), 0);
assert.equal(puckRotationOrDefault(45), 0);
assert.equal(puckRotationOrDefault(270), 270);
assert.equal(puckRotationOrDefault(0), 0);
assert.equal(isPuckRotation(90), true);
assert.equal(isPuckRotation(45), false);
assert.equal(formatPuckGet(), "PUCK GET\n");
assert.equal(formatPuckSet({ rotation: 90 }), "PUCK SET rotation=90\n");
assert.deepEqual(parsePuckReply("I (123) main: boot"), { type: "ignore" });
assert.deepEqual(parsePuckReply("PUCK CFG rotation=270"), { type: "cfg", rotation: 270 });
assert.deepEqual(parsePuckReply("PUCK OK restart=1"), { type: "ok", restart: true });
assert.deepEqual(parsePuckReply("PUCK OK restart=0"), { type: "ok", restart: false });
assert.deepEqual(parsePuckReply("PUCK PONG"), { type: "pong" });
assert.deepEqual(parsePuckReply("PUCK ERR forbidden"), { type: "err", code: "forbidden" });
assert.deepEqual(parsePuckReply("PUCK ERR invalid_rotation"), { type: "err", code: "invalid_rotation" });

assert.equal(shortGitSha("fcb39bdffd96242132cadd5e76de7795f21bf5a3"), "fcb39bd");
assert.equal(shortGitSha("FCBO"), "FCBO");
assert.equal(formatGrokPuckFirmwareLabel({ version: "0.3.0", git: "fcb39bdffd96" }), "Firmware 0.3.0 (fcb39bd)");
assert.equal(formatGrokPuckFirmwareLabel({ version: "0.3.0" }), "Firmware 0.3.0");
assert.equal(formatGrokPuckFirmwareLabel({ version: "b809e95" }), "Firmware b809e95");

console.log("Grok Puck : manifeste ESP32-S3, numéro de version, URL des fichiers et protocole PUCK (défaut 0°) OK.");
