#!/usr/bin/env node
/** Indicateur du header : polling, notifications de fin, lien de suivi, reprise au retour sur l'appareil. */
import assert from "node:assert/strict";
import { finishedSince, jobLink, lastJobLine, pollDelay, shouldResume, statusLabel } from "./shared/activity.mjs";

assert.equal(pollDelay(true, false), 3000, "3 s si un job est actif");
assert.equal(pollDelay(false, false), 30000, "30 s sinon");
assert.equal(pollDelay(true, true), null, "arrêt quand l'onglet est caché");

const prev = new Map([["a", "compiling"], ["b", "pending"], ["c", "success"], ["d", "compiling"]]);
const done = finishedSince(prev, [
  { id: "a", status: "success", deviceId: "x", deviceName: "radar51", progress: 100 },
  { id: "b", status: "failed", deviceId: null, deviceName: null, progress: 0 },
  { id: "c", status: "success", deviceId: null, deviceName: null, progress: 100 },
  { id: "d", status: "compiling", deviceId: null, deviceName: null, progress: 40 },
  { id: "e", status: "success", deviceId: null, deviceName: null, progress: 100 },
]);
assert.deepEqual(done.map((d) => [d.job.id, d.ok]), [["a", true], ["b", false]], "seules les fins observées notifient (pas au premier chargement)");

assert.equal(jobLink("dev 1"), "/appareils/flash?device=dev%201&etape=flash");
assert.equal(jobLink(null), null);
const now = Date.parse("2026-10-12T10:00:00Z");
assert.equal(shouldResume({ status: "compiling" }), true);
assert.equal(shouldResume({ status: "pending" }), true);
assert.equal(shouldResume({ status: "success" }), false, "un job terminé n'est jamais repris automatiquement");
assert.equal(shouldResume({ status: "failed" }), false, "un vieux job en échec n'est pas affiché comme un nouveau blocage");
assert.equal(shouldResume(null), false);
assert.equal(
  lastJobLine({ status: "failed", completedAt: "2026-10-12T09:17:00Z", oldVersion: true }, now),
  "Dernière compilation : échouée il y a 43 min (ancienne version de l’app)",
);
assert.equal(lastJobLine({ status: "success", completedAt: "2026-10-12T07:00:00Z" }, now), "Dernière compilation : réussie il y a 3 h");
assert.equal(statusLabel("pending"), "En attente");
assert.equal(statusLabel("failed"), "Échec");
console.log("✅ test-activity : polling, notifications, suivi et reprise");
