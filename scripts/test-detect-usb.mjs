#!/usr/bin/env node
/**
 * Détection après flash : IP donnée vérifiée par l'API native (sans clé), cache d'échec court,
 * journal de démarrage USB lu et résumé (Wi‑Fi, secours, plantage, boucle).
 */
import assert from "node:assert/strict";
import { identifyEsphomeAt, discoverEsphomeDevice, forgetDiscovery } from "./esphome-discover.mjs";
import { sanitizeSetupMeta } from "./turso-store.mjs";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

// IP vue dans la box : même nom → ok ; autre carte, port fermé, sans nom → codes distincts
const hello = (name) => async () => ({ encrypted: true, name, mac: "5C013B66DBD8" });
assert.deepEqual(await identifyEsphomeAt("10.1.0.251", "dfesp-matelas365", { probePort: async (ip) => ip, hello: hello("dfesp-matelas365") }), { ok: true, code: "ok", name: "dfesp-matelas365" });
assert.equal((await identifyEsphomeAt("10.1.0.60", "dfesp-matelas365", { probePort: async (ip) => ip, hello: hello("dfesp-radar51") })).code, "other");
assert.equal((await identifyEsphomeAt("10.1.0.9", "dfesp-matelas365", { probePort: async () => null, hello: hello("x") })).code, "closed");
assert.equal((await identifyEsphomeAt("10.1.0.9", "dfesp-matelas365", { probePort: async (ip) => ip, hello: async () => ({ encrypted: false, name: "" }) })).code, "noname");

// Échec mis en cache peu de temps : la carte qui démarre après un flash est trouvée au passage suivant
forgetDiscovery();
let up = false;
const env = { DFESP_LAN_SUBNETS: "10.1.0.0/24" };
const probe = async (ip) => (up && ip === "10.1.0.251" ? ip : null);
const first = await discoverEsphomeDevice("dfesp-matelas365", { env, interfaces: {}, probePort: probe, hello: hello("dfesp-matelas365") });
assert.equal(first.ip, "");
assert.deepEqual(first.subnets, ["10.1.0"]);
up = true;
const cached = await discoverEsphomeDevice("dfesp-matelas365", { env, interfaces: {}, probePort: probe, hello: hello("dfesp-matelas365") });
assert.equal(cached.cached, true, "échec récent en cache");
await new Promise((r) => setTimeout(r, 8100));
const later = await discoverEsphomeDevice("dfesp-matelas365", { env, interfaces: {}, probePort: probe, hello: hello("dfesp-matelas365") });
assert.equal(later.ip, "10.1.0.251", "trouvée moins de 10 s plus tard");

// Méta « ble » (puce + adresse du matelas) conservée et nettoyée
assert.deepEqual(sanitizeSetupMeta({ ble: { chip: "esp32s3", mac: "a4:c1:38:00:11:22" } }).ble, { chip: "esp32s3", mac: "A4:C1:38:00:11:22" });
assert.deepEqual(sanitizeSetupMeta({ ble: { chip: "bad", mac: "<x>" } }).ble, { chip: "esp32", mac: "" });

// Journal USB
const { analyzeBootLog, cleanSerialText } = await loadWebLib("usb-boot-log");
assert.equal(cleanSerialText("\x1b[0;32m[I][wifi:1732]: Connected\x1b[0m\r\n"), "[I][wifi:1732]: Connected\n");
const ok = analyzeBootLog("rst:0x1 (POWERON_RESET)\n[I][wifi:1732]: Connected\n[C][wifi:1392]:   IP Address: 10.1.0.251\n[D][api:323]: Accept 10.1.0.2\n");
assert.deepEqual(ok.findings, ["wifi_connected", "api_client"]);
assert.equal(ok.ip, "10.1.0.251");
const ap = analyzeBootLog("rst:0x1\n[W][wifi:875]: Disconnected ssid='Maison' bssid=[redacted] reason='Auth Expired'\n[I][wifi:930]: Starting fallback AP\n[C][wifi:1076]: Setting up AP:\n  AP SSID: 'matelas365 Setup'\n  IP Address: 192.168.4.1\n");

assert.ok(ap.findings.includes("fallback_ap") && !ap.findings.includes("wifi_connected"));
assert.equal(ap.apName, "matelas365 Setup");
assert.equal(ap.ip, "", "192.168.4.1 = Wi‑Fi de secours, pas l'IP de la box");
const loop = analyzeBootLog("rst:0xc (SW_CPU_RESET)\nGuru Meditation Error: Core 1 panic'ed\nrst:0xc (SW_CPU_RESET)\n");
assert.ok(loop.findings.includes("boot_loop") && loop.findings.includes("crash"));
assert.deepEqual(analyzeBootLog("").findings, ["no_output"]);
assert.ok(analyzeBootLog("Brownout detector was triggered\nrst:0xf").findings.includes("brownout"));

console.log("detect-usb : OK");
