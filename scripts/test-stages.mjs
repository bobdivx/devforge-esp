#!/usr/bin/env node
/**
 * Prod / Lab : le compteur de l'accueil (GET /api/dashboard) et les listes /prod et /lab
 * (GET /api/devices + GET /api/projects filtrés par web/lib/stages.ts) concordent toujours.
 * Base SQLite jetable, aucun compte réel.
 */
process.env.DFESP_LAN_SCAN = "0";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";

const dir = mkdtempSync(join(tmpdir(), "dfesp-stages-"));
process.env.TURSO_DATABASE_URL = `file:${join(dir, "test.db")}`;
process.env.TURSO_AUTH_TOKEN = "local-test";
process.env.DFESP_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.DFESP_NO_COMPILER_BOOT = "1";
process.env.DFESP_SKIP_CATALOG_SEED = "1";
delete process.env.DEMO_SEED;

const { handleTursoRequest } = await import("./turso-api.mjs");
const identity = await import("./turso-identity.mjs");
const store = await import("./turso-store.mjs");
const { loadWebLib } = await import("./test-lib/load-web-lib.mjs");
const stages = await loadWebLib("stages");
const fleet = await loadWebLib("fleet");

async function call(method, url, { cookie, body } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.method = method;
  req.url = url;
  req.headers = { host: "local", ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) };
  let text = "";
  const res = {
    statusCode: 200,
    headersSent: false,
    setHeader() {},
    getHeader() {},
    writeHead(status) {
      this.statusCode = status;
    },
    write(chunk) {
      text += String(chunk);
    },
    end(chunk = "") {
      text += String(chunk);
      this.headersSent = true;
    },
  };
  await handleTursoRequest(req, res);
  return { status: res.statusCode, json: JSON.parse(text || "null") };
}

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

await test("Règle partagée : stage du projet, sans projet (ou projet inconnu) → Lab", () => {
  const projects = [{ id: "prj-lab", stage: "lab" }, { id: "p1", stage: "production" }];
  assert.equal(stages.stageOfDevice({ projectId: "p1" }, projects), "production");
  assert.equal(stages.stageOfDevice({ projectId: "prj-lab" }, projects), "lab");
  assert.equal(stages.stageOfDevice({ projectId: null }, projects), "lab");
  assert.equal(stages.stageOfDevice({ projectId: "disparu" }, projects), "lab");
  assert.deepEqual(stages.normalizeProjectList({ projects }), projects);
  assert.deepEqual(stages.normalizeProjectList(projects), projects);
  assert.deepEqual(stages.normalizeProjectList(null), []);
});

await store.ensureTurso();
const admin = await identity.createFirstAdmin({ name: "Admin test", email: "admin-stages@example.test", password: "motdepasse-admin-1" });
const cookie = `dfesp_session=${admin.token || admin}`;

await test("Accueil, /prod et /lab : mêmes appareils, mêmes compteurs", async () => {
  // radar51 au lab (créé sans stage, comme avant), un appareil en production, un au lab, un hors ligne.
  const radar = (await call("POST", "/api/devices", { cookie, body: { name: "radar51", profile: "radar", chip: "esp32" } })).json;
  const prod = (await call("POST", "/api/devices", { cookie, body: { name: "Prise salon", profile: "custom", chip: "esp8266", stage: "production" } })).json;
  const lab = (await call("POST", "/api/devices", { cookie, body: { name: "Essai", profile: "custom", chip: "esp32", stage: "lab" } })).json;
  assert.equal(radar.projectId, "prj-lab");
  assert.equal(lab.projectId, "prj-lab");
  assert.ok(prod.projectId && prod.projectId !== "prj-lab");
  // radar51 en ligne par heartbeat (comme en prod : « Lab 1/1, 1 en ligne »).
  const token = (await call("GET", `/api/devices/${radar.id}/desk`, { cookie })).json.deviceToken;
  const hb = await call("POST", `/api/devices/${radar.id}/heartbeat`, { body: { token, ip: "10.1.0.60" } });
  assert.equal(hb.status, 200);

  const dash = (await call("GET", "/api/dashboard", { cookie })).json;
  const devices = fleet.normalizeDeviceList((await call("GET", "/api/devices", { cookie })).json);
  const projects = stages.normalizeProjectList((await call("GET", "/api/projects", { cookie })).json);
  for (const stage of ["production", "lab"]) {
    const list = stages.devicesInStage(devices, projects, stage);
    const summary = stages.stageSummary(devices, projects, stage);
    const counter = dash[stage];
    assert.equal(list.length, counter.total, `${stage} : liste ${list.length} ≠ compteur ${counter.total}`);
    assert.equal(summary.online, counter.online, `${stage} : en ligne`);
    assert.equal(summary.offline, counter.offline, `${stage} : hors ligne`);
    assert.deepEqual(list.map((d) => d.id).sort(), counter.devices.map((d) => d.id).sort());
  }
  assert.equal(dash.lab.total, 2);
  assert.equal(dash.lab.online, 1);
  assert.equal(dash.production.total, 1);
  assert.ok(stages.devicesInStage(devices, projects, "lab").some((d) => d.name === "radar51"));
});

console.log(`\n${passed} test(s) réussi(s)${process.exitCode ? " — des échecs" : ""}.`);
process.exit(process.exitCode || 0);
