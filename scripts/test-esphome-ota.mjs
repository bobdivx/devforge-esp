/**
 * OTA ESPHome : abandon sur absence de progression (pas de durée totale), nouveaux essais,
 * coupure au-delà de 90 % vérifiée sur la carte avant d'annoncer un échec.
 */
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Faux « python » : affiche une progression puis se tait (envoi bloqué), ou progresse lentement puis réussit.
const dir = mkdtempSync(join(tmpdir(), "dfesp-ota-"));
const fake = join(dir, "python");
writeFileSync(
  fake,
  `#!/bin/sh
case "$DFESP_FAKE" in
  stall) echo "Uploading: 95%"; exec sleep 30 ;;
  slow) for p in 10 40 70 99; do echo "Uploading: $p%"; sleep 0.4; done; exit 0 ;;
  auth) echo "Error auth failed: password"; exit 1 ;;
esac
`,
);
chmodSync(fake, 0o755);
const bin = join(dir, "firmware.bin");
writeFileSync(bin, "x");
process.env.ESPHOME_PYTHON = fake;
const { flashOta, otaWithRetry, isNewFirmware, parseCompilationTime } = await import("./esphome-ota.mjs");

// 1) Envoi bloqué à 95 % : arrêt après stallMs sans progression, progression jointe à l'erreur.
process.env.DFESP_FAKE = "stall";
let err = await flashOta("10.1.0.251", bin, "", () => {}, { stallMs: 800 }).catch((e) => e);
assert.equal(err.kind, "stall");
assert.equal(err.progress, 95);
assert.match(err.message, /Envoi bloqué à 95 %/);

// 2) Envoi lent (≈ 1,6 s) mais qui progresse : jamais coupé par stallMs = 800 ms.
process.env.DFESP_FAKE = "slow";
const seen = [];
await flashOta("10.1.0.251", bin, "", (p) => seen.push(p), { stallMs: 800 });
assert.equal(seen.at(-1), 100);

// 3) Mot de passe refusé : pas de nouvel essai.
process.env.DFESP_FAKE = "auth";
err = await flashOta("10.1.0.251", bin, "", () => {}, { stallMs: 800 }).catch((e) => e);
assert.equal(err.kind, "auth");

const failAt = (progress, kind = "stall") => Object.assign(new Error(`Envoi bloqué à ${progress} %.`), { progress, kind });

// 4) Coupure à 95 % mais la carte a redémarré avec le nouveau firmware : succès, sans nouvel envoi.
{
  let sends = 0;
  const msgs = [];
  const r = await otaWithRetry({ send: async () => { sends++; throw failAt(95); }, verify: async () => true, onProgress: (p, m) => msgs.push(m), pauseMs: 1 });
  assert.deepEqual(r, { verified: true, attempts: 1 });
  assert.equal(sends, 1);
  assert.ok(msgs.some((m) => /vérification du redémarrage/.test(m)));
}
// 5) Coupure à 60 % puis réussite au 2e essai.
{
  let sends = 0;
  const msgs = [];
  const r = await otaWithRetry({ send: async () => { if (++sends === 1) throw failAt(60); }, verify: async () => { throw new Error("pas de vérif sous 90 %"); }, onProgress: (p, m) => msgs.push(m), pauseMs: 1 });
  assert.deepEqual(r, { verified: false, attempts: 2 });
  assert.ok(msgs.includes("Nouvel essai (2/3) dans 0 s…"));
}
// 6) Trois coupures à 95 %, ancien firmware toujours là : échec explicite.
{
  let sends = 0;
  err = await otaWithRetry({ send: async () => { sends++; throw failAt(95); }, verify: async () => false, pauseMs: 1 }).catch((e) => e);
  assert.equal(sends, 3);
  assert.match(err.message, /gardé l'ancien firmware après 3 essais/);
}
// 7) Mot de passe refusé : un seul essai.
{
  let sends = 0;
  err = await otaWithRetry({ send: async () => { sends++; throw failAt(5, "auth"); }, pauseMs: 1 }).catch((e) => e);
  assert.equal(sends, 1);
}

// Date de compilation lue sur la carte
assert.equal(parseCompilationTime("2026-10-27 14:20:11 +0100"), Date.parse("2026-10-27T13:20:11Z"));
assert.equal(parseCompilationTime("Oct 27 2026, 13:20:11"), Date.parse("2026-10-27T13:20:11Z"));
assert.ok(Number.isNaN(parseCompilationTime("")));
// Nouveau firmware : date différente d'avant l'envoi ; sinon postérieure au début de la compilation.
assert.equal(isNewFirmware({ compilationTime: "2026-10-27 14:20:11 +0100" }, "2026-10-27 11:02:00 +0100", ""), true);
assert.equal(isNewFirmware({ compilationTime: "2026-10-27 11:02:00 +0100" }, "2026-10-27 11:02:00 +0100", ""), false);
assert.equal(isNewFirmware({ compilationTime: "2026-10-27 14:20:11 +0100" }, "", "2026-10-27T13:18:00.000Z"), true);
assert.equal(isNewFirmware({ compilationTime: "2026-10-27 11:02:00 +0100" }, "", "2026-10-27T13:18:00.000Z"), false);
assert.equal(isNewFirmware(null, "", "2026-10-27T13:18:00.000Z"), false);

console.log("esphome-ota : OK");
