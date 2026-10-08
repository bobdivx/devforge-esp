#!/usr/bin/env node
/**
 * Compile le sketch firmware/dfesp avec arduino-cli et copie les bins sous public/firmware.
 *
 * Prérequis : arduino-cli, cores esp32:esp32 et esp8266:esp8266, libs
 * PubSubClient, OneWire, DallasTemperature.
 *
 * Usage : npm run firmware:build
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sketch = resolve(root, "firmware/dfesp/dfesp.ino");
const outDir = resolve(root, "public/firmware");
const buildDir = resolve(root, ".firmware-build");

if (!existsSync(sketch)) {
  console.error("Sketch introuvable:", sketch);
  process.exit(1);
}

function run(cmd, args) {
  console.log(">", cmd, args.join(" "));
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const cli = process.env.ARDUINO_CLI || "arduino-cli";
mkdirSync(buildDir, { recursive: true });
mkdirSync(resolve(outDir, "esp8266"), { recursive: true });

// ESP32
run(cli, [
  "compile",
  "--fqbn",
  "esp32:esp32:esp32",
  "--output-dir",
  resolve(buildDir, "esp32"),
  resolve(root, "firmware/dfesp"),
]);

const esp32Bin = resolve(buildDir, "esp32/dfesp.ino.bin");
if (existsSync(esp32Bin)) {
  copyFileSync(esp32Bin, resolve(outDir, "dfesp.bin"));
  console.log("→ public/firmware/dfesp.bin");
} else {
  console.warn("Bin ESP32 non trouvé — conservez les bins commités.");
}

// ESP8266
run(cli, [
  "compile",
  "--fqbn",
  "esp8266:esp8266:generic",
  "--output-dir",
  resolve(buildDir, "esp8266"),
  resolve(root, "firmware/dfesp"),
]);

const esp8266Bin = resolve(buildDir, "esp8266/dfesp.ino.bin");
if (existsSync(esp8266Bin)) {
  copyFileSync(esp8266Bin, resolve(outDir, "esp8266/dfesp.bin"));
  console.log("→ public/firmware/esp8266/dfesp.bin");
}

writeFileSync(
  resolve(outDir, "manifest.json"),
  JSON.stringify(
    {
      chip: "ESP32",
      version: "1.0.0",
      flashMode: "dio",
      flashFreq: "80m",
      parts: [
        { url: "/firmware/bootloader.bin", address: 4096 },
        { url: "/firmware/partitions.bin", address: 32768 },
        { url: "/firmware/boot_app0.bin", address: 57344 },
        { url: "/firmware/dfesp.bin", address: 65536 },
      ],
    },
    null,
    2,
  ),
);

writeFileSync(
  resolve(outDir, "esp8266/manifest.json"),
  JSON.stringify(
    {
      chip: "ESP8266",
      version: "1.0.0",
      flashMode: "dout",
      flashFreq: "40m",
      parts: [{ url: "/firmware/esp8266/dfesp.bin", address: 0 }],
    },
    null,
    2,
  ),
);

console.log("Manifests à jour (v1.0.0).");
