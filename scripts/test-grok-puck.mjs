#!/usr/bin/env node
/**
 * Grok Puck : manifeste esp-web-tools (ESP32-S3 seulement) et résolution des fichiers
 * à côté du manifeste. Le flash USB lui-même reste dans le navigateur.
 */
import assert from "node:assert/strict";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

const { isEsp32S3, parseFlashManifest, resolveManifestAsset } = await loadWebLib("esphome-flash");
const { grokPuckManifestUrl, DEFAULT_GROK_PUCK_MANIFEST } = await loadWebLib("grok-puck");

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
    version: "3b97014",
    new_install_prompt_erase: true,
    builds: [{ chipFamily: "ESP32-S3", parts: [{ path: "firmware.factory.bin", offset: 0 }] }],
  },
  "/firmware/grok-puck/amoled-1.75/manifest.json",
  page,
);
assert.equal(parsed.name, "Grok Puck");
assert.equal(parsed.version, "3b97014");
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
assert.throws(
  () => parseFlashManifest({ builds: [{ chipFamily: "ESP32-S3", parts: [{ path: "", offset: 0 }] }] }, "/m.json", page),
  /Manifeste/,
);

assert.equal(grokPuckManifestUrl(), DEFAULT_GROK_PUCK_MANIFEST);
assert.equal(grokPuckManifestUrl("  https://exemple.tld/manifest.json  "), "https://exemple.tld/manifest.json");
assert.equal(DEFAULT_GROK_PUCK_MANIFEST, "/firmware/grok-puck/amoled-1.75/manifest.json");

console.log("Grok Puck : manifeste ESP32-S3 et URL des fichiers OK.");
