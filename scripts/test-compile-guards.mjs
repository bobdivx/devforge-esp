#!/usr/bin/env node
/**
 * Garde-fous de compilation : verrou périmé repris, job orphelin au démarrage, watchdog,
 * file d'attente (attente visible, annulation, un seul job par appareil), arrêt gracieux.
 * Base SQLite et volume PlatformIO jetables, faux binaire ESPHome.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir, hostname } from "node:os";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";

const dir = mkdtempSync(join(tmpdir(), "dfesp-guards-"));
const fake = join(dir, "fake-esphome.mjs");
// Faux ESPHome : une ligne, puis silence (FAKE_SILENT) ou une ligne par seconde.
writeFileSync(
  fake,
  `#!/usr/bin/env node
console.error("INFO ESPHome fake");
if (!process.env.FAKE_SILENT) setInterval(() => console.error("INFO tick"), 300);
setTimeout(() => process.exit(1), 60000);
`,
);
chmodSync(fake, 0o755);
Object.assign(process.env, {
  TURSO_DATABASE_URL: `file:${join(dir, "test.db")}`,
  TURSO_AUTH_TOKEN: "local-test",
  DFESP_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  DFESP_NO_COMPILER_BOOT: "1",
  DFESP_SKIP_CATALOG_SEED: "1",
  PLATFORMIO_CORE_DIR: join(dir, "pio"),
  DFESP_ESPHOME_WORK_DIR: join(dir, "builds"),
  DFESP_ESPHOME_ARTIFACTS_DIR: join(dir, "art"),
  ESPHOME_BIN: fake,
  ESPHOME_WATCHDOG_MS: "1500",
  DFESP_QUEUE_POLL_MS: "200",
});
delete process.env.DEMO_SEED;

const lockLib = await import("./compile-lock.mjs");
const store = await import("./turso-store.mjs");
const compiler = await import("./esphome-compiler.mjs");
const db = store.db;
const LOCK = compiler.LOCK_PATH;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const YAML = "esphome:\n  name: test\nesp32:\n  board: esp32dev\nwifi:\n  ssid: !secret wifi_ssid\n  password: !secret wifi_password\n";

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
const job = async (id) => (await db().execute({ sql: "SELECT * FROM esphome_compile_jobs WHERE id = ?", args: [id] })).rows[0];
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("délai dépassé");
    await sleep(100);
  }
}
const lockJson = (o) => JSON.stringify({ host: "autre-conteneur", pid: 12345, jobId: "job-ancien", deviceId: null, acquiredAt: new Date().toISOString(), refreshedAt: new Date().toISOString(), ...o });

await store.ensureTurso();

await test("Verrou : périmé (45 s, autre conteneur) repris avec un log ; vivant respecté", async () => {
  const path = join(dir, "l1", ".compile.lock");
  const logs = [];
  await lockLib.tryAcquireLock(path, { jobId: "x" }); // crée le dossier
  writeFileSync(path, lockJson({ refreshedAt: new Date(Date.now() - 60_000).toISOString() }));
  const taken = await lockLib.tryAcquireLock(path, { jobId: "job-a" }, (m) => logs.push(m));
  assert.equal(taken.ok, true);
  assert.match(logs[0], /abandonné \(non rafraîchi depuis 6\d s/);
  assert.equal((await lockLib.readLock(path)).jobId, "job-a");
  assert.equal(await lockLib.refreshLock(path, { jobId: "job-a" }), true);
  writeFileSync(path, lockJson({}));
  const busy = await lockLib.tryAcquireLock(path, { jobId: "job-b" });
  assert.equal(busy.ok, false);
  assert.equal(busy.holder.jobId, "job-ancien");
  assert.equal(await lockLib.releaseLock(path, { jobId: "job-b" }), false, "on ne libère pas le verrou d'un autre");
  // Même machine, processus disparu : abandonné tout de suite.
  writeFileSync(path, lockJson({ host: hostname(), pid: 999999 }));
  assert.match(lockLib.staleReason(await lockLib.readLock(path)), /processus 999999 disparu/);
  // Ancien format « PID\\nISO » d'avant la correction (celui laissé en prod) : repris s'il est vieux.
  writeFileSync(path, `1\n${new Date(Date.now() - 3_600_000).toISOString()}\n`);
  assert.equal((await lockLib.tryAcquireLock(path, { jobId: "job-c" }, () => {})).ok, true);
});

await test("Démarrage : jobs « en cours » d'une autre instance → échec « Interrompu par une mise à jour »", async () => {
  const now = new Date().toISOString();
  const old = new Date(Date.now() - 600_000).toISOString();
  for (const [id, status, instance, created] of [
    ["job-orphelin-1", "compiling", "ancien:1", old],
    ["job-orphelin-2", "pending", null, old],
    ["job-fini", "success", "ancien:1", old],
  ]) {
    await db().execute({ sql: "INSERT INTO esphome_compile_jobs (id, yaml_content, chip, status, progress, created_at, instance) VALUES (?, '', 'esp32', ?, 20, ?, ?)", args: [id, status, created, instance] });
  }
  mkdirSync(dirname(LOCK), { recursive: true });
  writeFileSync(LOCK, `1\n${old}\n`); // verrou de l'ancien conteneur
  const cleaned = await compiler.cleanupOrphanJobs();
  assert.equal(cleaned, 2);
  assert.equal((await job("job-orphelin-1")).status, "failed");
  assert.equal((await job("job-orphelin-1")).error, compiler.INTERRUPTED);
  assert.equal((await job("job-orphelin-2")).error, compiler.INTERRUPTED);
  assert.equal((await job("job-fini")).status, "success");
  assert.equal(existsSync(LOCK), false, "verrou abandonné supprimé au démarrage");
  const h = await compiler.compilerHealth();
  assert.equal(h.orphansCleaned, 2);
  assert.equal(h.staleLockTaken, true);
  void now;
});

await test("Watchdog : aucune sortie pendant le délai → processus tué, échec « Bloqué », verrou libéré", async () => {
  process.env.FAKE_SILENT = "1";
  const { id } = await compiler.createCompileJob({ yamlContent: YAML, chip: "esp32" });
  const row = await until(async () => {
    const r = await job(id);
    return r.status === "failed" ? r : null;
  }, 10000);
  delete process.env.FAKE_SILENT;
  assert.match(String(row.error), /^Bloqué \(aucune sortie depuis/);
  await until(async () => !existsSync(LOCK));
  assert.equal((await compiler.compilerHealth()).active, 0);
});

await test("File d'attente : attente visible (appareil, depuis), Annuler, puis un seul job par appareil", async () => {
  await db().execute({ sql: "INSERT INTO devices (id, device_key, name, created_at) VALUES ('dev-radar', 'dfesp-radar51', 'radar51', ?)", args: [new Date().toISOString()] });
  // Une compilation vivante d'un autre conteneur (rafraîchie) tient le verrou.
  const hold = () => writeFileSync(LOCK, lockJson({ deviceId: "dev-radar", acquiredAt: new Date(Date.now() - 42_000).toISOString() }));
  hold();
  const keep = setInterval(hold, 1000);
  try {
    const { id } = await compiler.createCompileJob({ yamlContent: YAML, chip: "esp32" });
    const waiting = await until(async () => {
      const r = await job(id);
      return r.wait_json ? JSON.parse(String(r.wait_json)) : null;
    });
    assert.equal((await job(id)).status, "pending");
    assert.equal(waiting.holderDeviceName, "radar51");
    assert.ok(waiting.holderSinceSec >= 40);
    const status = await compiler.compileStatus();
    assert.equal(status.lock.held, true);
    assert.ok(status.queue.some((j) => j.id === id && j.waiting));
    assert.equal(await compiler.cancelCompileJob(id), true);
    await until(async () => (await job(id)).status === "failed");
    assert.equal((await job(id)).error, "Annulé");

    // Relancer pour le même appareil annule le précédent.
    const a = await compiler.createCompileJob({ yamlContent: YAML, chip: "esp32", deviceId: "dev-radar" });
    await until(async () => (await job(a.id)).wait_json);
    const b = await compiler.createCompileJob({ yamlContent: YAML, chip: "esp32", deviceId: "dev-radar" });
    await until(async () => (await job(a.id)).status === "failed");
    assert.equal((await job(a.id)).error, "Remplacé par une nouvelle compilation");
    assert.equal((await job(b.id)).status, "pending");
    await compiler.cancelCompileJob(b.id);
  } finally {
    clearInterval(keep);
  }
  await sleep(500);
  await compiler.unlockCompilations();
  assert.equal(existsSync(LOCK), false);
});

await test("Arrêt gracieux (SIGTERM) : compilation arrêtée, « Interrompu par une mise à jour », verrou libéré", async () => {
  const { id } = await compiler.createCompileJob({ yamlContent: YAML, chip: "esp32" });
  await until(async () => (await job(id)).status === "compiling");
  await sleep(300);
  assert.equal(existsSync(LOCK), true);
  const stopped = await compiler.shutdownCompiler(undefined, 6000);
  assert.equal(stopped, 1);
  const row = await job(id);
  assert.equal(row.status, "failed");
  assert.equal(row.error, compiler.INTERRUPTED);
  assert.equal(existsSync(LOCK), false);
});

console.log(`\n${passed} test(s) réussi(s)${process.exitCode ? " — des échecs" : ""}.`);
process.exit(process.exitCode || 0);
