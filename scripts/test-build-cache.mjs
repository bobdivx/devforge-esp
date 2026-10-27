#!/usr/bin/env node
/**
 * Cache de compilation : dossier de build stable par appareil (incrémental, sans secrets en clair),
 * préchauffage en arrière-plan qui cède toujours la place à un job utilisateur, estimation « à chaud ».
 * Base, volume et faux ESPHome jetables.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const dir = mkdtempSync(join(tmpdir(), "dfesp-cache-"));
const fake = join(dir, "fake-esphome.cjs");
// Faux ESPHome : préchauffage → 1,5 s puis succès ; FAKE_HANG → tourne sans fin ;
// sinon écrit un build complet (main.cpp avec secret, objets, binaires) puis succès.
writeFileSync(
  fake,
  `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path");
const cwd = process.cwd();
console.error("INFO Reading configuration " + process.argv[3]);
if (cwd.includes("_prewarm-")) { fs.appendFileSync(${JSON.stringify(join(dir, "prewarm-runs.txt"))}, path.basename(cwd) + "\\n"); setTimeout(() => process.exit(0), process.env.FAKE_SLOW_PREWARM ? 60000 : 1500); setInterval(() => console.error("[1/10] Building C object"), 200); }
else if (fs.existsSync(path.join(cwd, "hang"))) { setInterval(() => console.error("INFO tick"), 200); }
else {
  const b = path.join(cwd, ".esphome/build/test");
  fs.mkdirSync(path.join(b, "src"), { recursive: true }); fs.mkdirSync(path.join(b, "build/esp-idf/freertos"), { recursive: true });
  const reused = fs.existsSync(path.join(b, "build/esp-idf/freertos/tasks.c.obj"));
  fs.writeFileSync(path.join(b, "src/main.cpp"), "wifi password = motdepasse-wifi");
  fs.mkdirSync(path.join(cwd, ".esphome/storage"), { recursive: true });
  fs.writeFileSync(path.join(cwd, ".esphome/storage/config.yaml.validated.json"), "motdepasse-wifi");
  fs.writeFileSync(path.join(b, "build/esp-idf/freertos/tasks.c.obj"), "obj");
  fs.mkdirSync(path.join(b, "build/esp-idf/src/CMakeFiles/__idf_src.dir"), { recursive: true });
  fs.mkdirSync(path.join(b, "managed_components/espressif__arduino-esp32/cores/esp32"), { recursive: true });
  fs.writeFileSync(path.join(b, "managed_components/espressif__arduino-esp32/cores/esp32/main.cpp"), "arduino core");
  fs.writeFileSync(path.join(b, "build/esp-idf/src/CMakeFiles/__idf_src.dir/main.cpp.obj"), "motdepasse-wifi");
  fs.writeFileSync(path.join(b, "build/esp-idf/src/libsrc.a"), "motdepasse-wifi");
  fs.writeFileSync(path.join(b, "build/firmware.ota.bin"), "BIN-motdepasse-wifi");
  fs.writeFileSync(path.join(b, "build/firmware.elf"), "ELF");
  console.error(reused ? "INFO incremental" : "INFO full build");
  console.error("INFO Successfully compiled program.");
  process.exit(0);
}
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
  XDG_CACHE_HOME: join(dir, "pio", "cache"),
  DFESP_ESPHOME_ARTIFACTS_DIR: join(dir, "art"),
  ESPHOME_BIN: fake,
  DFESP_QUEUE_POLL_MS: "200",
  DFESP_PREWARM: "0",
});
delete process.env.DFESP_PREWARM_TARGETS;
delete process.env.DFESP_ESPHOME_WORK_DIR;
delete process.env.DFESP_ESPHOME_BUILDS_DIR;

const store = await import("./turso-store.mjs");
const c = await import("./esphome-compiler.mjs");
const db = store.db;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const YAML = "esphome:\n  name: test\nesp32:\n  board: esp32dev\n";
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
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("délai dépassé");
    await sleep(100);
  }
}
const job = async (id) => (await db().execute({ sql: "SELECT * FROM esphome_compile_jobs WHERE id = ?", args: [id] })).rows[0];
await store.ensureTurso();
await db().execute({ sql: "INSERT INTO devices (id, device_key, name, created_at) VALUES ('dev-1', 'dfesp-radar50', 'radar50', ?)", args: [new Date().toISOString()] });

await test("Caches sur le volume persistant (PLATFORMIO_CORE_DIR), clé de dossier sûre", () => {
  assert.equal(c.BUILDS_DIR, join(dir, "pio", "esphome-builds"));
  assert.equal(c.CACHE_DIR, join(dir, "pio", "cache"));
  const env = c.buildEnv();
  assert.equal(env.XDG_CACHE_HOME, c.CACHE_DIR, "outils ESP-IDF et ccache hors du conteneur");
  assert.equal(env.PLATFORMIO_CORE_DIR, join(dir, "pio"));
  assert.equal(c.buildKeyFor("3dfc85d9-61a4", "job-1"), "3dfc85d9-61a4");
  assert.equal(c.buildKeyFor("../../etc", "job-1"), ".._.._etc");
  assert.equal(c.buildKeyFor(null, "job-9"), "_job-job-9");
  assert.equal(c.buildKeyFor("anon-job-9", "job-9"), "_job-job-9");
});

await test("Dossier stable par appareil : 2e compilation incrémentale, aucun secret laissé en clair", async () => {
  const first = await c.createCompileJob({ yamlContent: YAML, chip: "esp32", deviceId: "dev-1" });
  await until(async () => (await job(first.id)).status === "success");
  const b = join(c.BUILDS_DIR, "dev-1", ".esphome/build/test");
  assert.ok(existsSync(join(b, "build/esp-idf/freertos/tasks.c.obj")), "objets du framework conservés");
  for (const f of ["src/main.cpp", "build/esp-idf/src/CMakeFiles/__idf_src.dir/main.cpp.obj", "build/esp-idf/src/libsrc.a", "build/firmware.ota.bin", "build/firmware.elf"])
    assert.equal(existsSync(join(b, f)), false, `${f} supprimé`);
  assert.ok(existsSync(join(b, "managed_components/espressif__arduino-esp32/cores/esp32/main.cpp")), "le main.cpp du cœur Arduino est conservé");
  assert.equal(existsSync(join(c.BUILDS_DIR, "dev-1", "secrets.yaml")), false);
  assert.equal(existsSync(join(c.BUILDS_DIR, "dev-1", ".esphome/storage/config.yaml.validated.json")), false, "config validée (secrets résolus) supprimée");
  assert.ok(existsSync(join(dir, "art", first.id, "firmware.bin")), "artefact copié avant nettoyage");
  const hints = await c.previousBuildHints("dev-1", "esp32");
  assert.equal(hints.incremental, true);
  assert.equal(hints.warm, true);
  assert.equal(hints.firstBuildHint, false);
  const second = await c.createCompileJob({ yamlContent: YAML, chip: "esp32", deviceId: "dev-1" });
  await until(async () => (await job(second.id)).status === "success");
  assert.match(String((await job(second.id)).logs), /incremental/);
  // Job sans appareil (catalogue) : dossier jetable.
  const anon = await c.createCompileJob({ yamlContent: YAML, chip: "esp32" });
  await until(async () => (await job(anon.id)).status === "success");
  assert.equal(existsSync(join(c.BUILDS_DIR, `_job-${anon.id}`)), false);
});

await test("Une compilation réussie marque sa puce et son framework comme prêts", async () => {
  // YAML de test sans framework : ESP32 en ESP-IDF (défaut d'ESPHome).
  assert.equal(await c.isPrewarmed("esp32:esp-idf"), true);
  assert.equal(await c.isPrewarmed("esp32:arduino"), false);
});

await test("Cibles : puce + framework d'après le YAML ou la carte choisie au flash", () => {
  assert.equal(c.targetOfDevice({ yaml: "esp32:\n  board: esp32-c3-devkitm-1\n  framework:\n    type: esp-idf\n" }).key, "esp32c3:esp-idf");
  assert.equal(c.targetOfDevice({ yaml: "esp32:\n  board: esp32dev\n  variant: esp32s3\n  framework:\n    type: arduino\n" }).key, "esp32s3:arduino");
  assert.equal(c.targetOfDevice({ yaml: "esp32:\n  board: esp32dev\n" }).key, "esp32:esp-idf");
  assert.equal(c.targetOfDevice({ yaml: "esp8266:\n  board: d1_mini\n" }).key, "esp8266:arduino");
  assert.equal(c.targetOfDevice({ board: "ESP32", chip: "esp32" }).key, "esp32:arduino", "assistant : ESP32 Arduino");
  assert.equal(c.targetOfDevice({ board: "ESP8266" }).key, "esp8266:arduino");
  assert.equal(c.targetOfDevice({}), null);
  assert.equal(c.parseTarget("esp32c3:idf").key, "esp32c3:esp-idf");
  assert.equal(c.parseTarget("esp8266:esp-idf").key, "esp8266:arduino");
  assert.equal(c.parseTarget("stm32"), null);
});

await test("Liste à préparer : appareils enregistrés (avec la raison), défaut esp32 Arduino, DFESP_PREWARM_TARGETS prioritaire", async () => {
  // dev-1 n'a ni YAML ni carte : aucun appareil exploitable → esp32 Arduino par défaut.
  assert.deepEqual(await c.computePrewarmPlan(), [{ key: "esp32:arduino", source: "default", devices: [] }]);
  const ins = (id, name, chip, meta) =>
    db().execute({ sql: "INSERT INTO devices (id, device_key, name, chip, meta, created_at) VALUES (?,?,?,?,?,?)", args: [id, `k-${id}`, name, chip, JSON.stringify(meta), new Date().toISOString()] });
  await ins("r50", "radar50", "esp32", { board: "ESP32" });
  await ins("r51", "radar51", "esp32", { esphomeYaml: "esphome:\n  name: radar51\nesp32:\n  board: esp32dev\n  framework:\n    type: arduino\n" });
  await ins("c3", "serre", "esp32", { esphomeYaml: "esp32:\n  board: esp32-c3-devkitm-1\n  framework:\n    type: esp-idf\n" });
  const plan = await c.computePrewarmPlan();
  assert.deepEqual(plan, [
    { key: "esp32:arduino", source: "devices", devices: ["radar50", "radar51"] },
    { key: "esp32c3:esp-idf", source: "devices", devices: ["serre"] },
  ]);
  process.env.DFESP_PREWARM_TARGETS = "esp32s3, esp32c3:idf";
  assert.deepEqual((await c.computePrewarmPlan()).map((p) => [p.key, p.source]), [["esp32s3:arduino", "env"], ["esp32c3:esp-idf", "env"]]);
  delete process.env.DFESP_PREWARM_TARGETS;
  // DFESP_PREWARM=0 : rien ne part.
  const st = await c.runPrewarm();
  assert.equal(st.state, "idle");
  assert.equal(await c.prewarmForDevice({ board: "ESP32-S3" }), null);
});

await test("Préchauffage : verrou de compilation, cède la place à un job utilisateur, puis reprend", async () => {
  delete process.env.DFESP_PREWARM;
  process.env.FAKE_SLOW_PREWARM = "1";
  assert.equal(await c.isPrewarmed("esp32:arduino"), false);
  await c.runPrewarm({ targets: ["esp32"] });
  await until(() => c.prewarmStatus().state === "running");
  await sleep(300);
  const lock = JSON.parse(readFileSync(c.LOCK_PATH, "utf8"));
  assert.equal(lock.jobId, "prewarm-esp32-arduino", "le préchauffage passe par le verrou existant");
  assert.equal(c.prewarmStatus().detailCode.startsWith("phase:") || c.prewarmStatus().detailCode === "preparing", true, "avancement codé (traduit côté client)");
  // Un vrai job arrive : le préchauffage s'arrête et rend le verrou tout de suite.
  mkdirSync(join(c.BUILDS_DIR, "dev-1"), { recursive: true });
  writeFileSync(join(c.BUILDS_DIR, "dev-1", "hang"), "");
  const user = await c.createCompileJob({ yamlContent: YAML.replace("board: esp32dev", "board: esp32dev\n  framework:\n    type: esp-idf"), chip: "esp32", deviceId: "dev-1" });
  await until(async () => (await job(user.id)).status === "compiling", 8000);
  assert.equal(JSON.parse(readFileSync(c.LOCK_PATH, "utf8")).jobId, user.id);
  assert.equal(c.prewarmStatus().state, "waiting", "le préchauffage attend la fin du job utilisateur");
  assert.equal(c.prewarmStatus().detailCode, "waiting");
  delete process.env.FAKE_SLOW_PREWARM;
  await c.cancelCompileJob(user.id);
  await until(async () => (await job(user.id)).status === "failed");
  await until(() => c.prewarmStatus().state === "idle", 20000);
  assert.equal(await c.isPrewarmed("esp32:arduino"), true);
  assert.equal(await c.isPrewarmed("esp32-c3"), false);
  assert.equal(c.prewarmStatus().targets["esp32:arduino"].status, "done");
  assert.equal(existsSync(c.LOCK_PATH), false, "verrou rendu");
  const runs = readFileSync(join(dir, "prewarm-runs.txt"), "utf8").trim().split("\n");
  assert.equal(runs.length, 2, "relancé une fois après la préemption");
  // Cache prêt : relancer ne fait rien (sauf « Refaire »).
  await c.runPrewarm({ targets: ["esp32"] });
  assert.equal(c.prewarmStatus().state, "idle");
  // Nouvel appareil sur une puce inconnue : préchauffage en arrière-plan pour elle seule.
  const key = await c.prewarmForDevice({ board: "ESP32-S3", name: "nouveau" });
  assert.equal(key, "esp32s3:arduino");
  await until(() => c.prewarmStatus().state === "idle", 20000);
  assert.equal(await c.isPrewarmed("esp32s3:arduino"), true);
  assert.equal(await c.prewarmForDevice({ board: "ESP32-S3" }), null, "déjà prête : rien à faire");
  // Au redémarrage, la liste est recalculée : une puce qu'aucun appareil n'utilise disparaît.
  const plan = (await c.computePrewarmPlan()).map((p) => p.key);
  assert.equal(plan.includes("esp32s3:arduino"), false);
});

await test("Préchauffage lancé juste avant une compilation (création d'appareil) : la compilation démarre quand même", async () => {
  process.env.FAKE_SLOW_PREWARM = "1";
  // Course réelle en prod : le préchauffage d'une nouvelle puce démarre, l'utilisateur clique Compiler aussitôt.
  void c.runPrewarm({ targets: ["esp32c3:esp-idf"] });
  mkdirSync(join(c.BUILDS_DIR, "dev-2"), { recursive: true });
  writeFileSync(join(c.BUILDS_DIR, "dev-2", "hang"), "");
  const user = await c.createCompileJob({ yamlContent: YAML, chip: "esp32", deviceId: "dev-2" });
  await until(async () => (await job(user.id)).status === "compiling", 8000);
  assert.equal(JSON.parse(readFileSync(c.LOCK_PATH, "utf8")).jobId, user.id, "le job utilisateur a le verrou");
  // Et si le préchauffage tient déjà le verrou, le job qui attend l'interrompt.
  assert.equal(c.isPrewarmOwner({ jobId: "prewarm-esp32-esp-idf" }), true);
  assert.equal(c.isPrewarmOwner({ jobId: user.id }), false);
  delete process.env.FAKE_SLOW_PREWARM;
  await c.cancelCompileJob(user.id);
  await until(async () => (await job(user.id)).status === "failed");
  await until(() => c.prewarmStatus().state === "idle", 20000);
  assert.equal(existsSync(c.LOCK_PATH), false, "verrou rendu");
});

await test("Estimation à chaud : la durée de référence est la plus courte récente, pas celle d'un build à froid", async () => {
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  for (const [i, dur] of [[1, 900], [2, 120], [3, 100], [4, 3]].entries()) {
    void i;
    await db().execute({
      sql: "INSERT INTO esphome_compile_jobs (id, device_id, yaml_content, chip, status, created_at, started_at, completed_at) VALUES (?, NULL, '', 'esp32c6', 'success', ?, ?, ?)",
      args: [`j-${dur[0]}`, iso(now - 5000), iso(now - dur[0] * 60000 - dur[1] * 1000), iso(now - dur[0] * 60000)],
    });
  }
  const cold = await c.previousBuildHints(null, "esp32c6");
  assert.equal(cold.warm, false);
  assert.equal(cold.previousDurationSec, 900, "à froid : le dernier build");
  writeFileSync(join(c.CACHE_DIR, "devforge-prewarm-esp32c6-esp-idf.json"), "{}");
  const warm = await c.previousBuildHints(null, "esp32c6");
  assert.equal(warm.warm, true, "ESP32-C6 préchauffé");
  assert.equal(warm.previousDurationSec, 120, "à chaud : médiane des builds plausibles (≥ 15 s)");
  const { BuildTracker } = await import("./shared/build-progress.mjs");
  const t0 = 1_000_000;
  const snap = new BuildTracker({ chip: "esp32", ...warm }, t0).update("INFO Reading configuration\nINFO Generating C++ source...\n", t0 + 30_000);
  assert.equal(snap.firstBuild, false, "pas de message « première compilation »");
  assert.ok(snap.etaSec <= 95 && snap.etaSec >= 60, `restant à chaud ≈ 90 s (reçu ${snap.etaSec})`);
});

console.log(`\n${passed} test(s) réussi(s)${process.exitCode ? " — des échecs" : ""}.`);
process.exit(process.exitCode || 0);
