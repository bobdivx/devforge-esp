#!/usr/bin/env node
/** Base injoignable (réseau/DNS) : 503 + message clair (pas de 500 brut), puis reprise dès que la base répond. */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";

process.env.TURSO_DATABASE_URL = "http://127.0.0.1:9"; // port fermé → « fetch failed » comme en prod
process.env.TURSO_AUTH_TOKEN = "local-test";
process.env.DFESP_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.DFESP_NO_COMPILER_BOOT = "1";
process.env.DFESP_SKIP_CATALOG_SEED = "1";
process.env.DFESP_LAN_SCAN = "0";
const errors = [];
const origError = console.error;
console.error = (...a) => errors.push(a);

const { handleTursoRequest } = await import("./turso-api.mjs");
const store = await import("./turso-store.mjs");

async function call(method, url, body) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { method, url, headers: { host: "local", ...(body ? { "content-type": "application/json" } : {}) } });
  const out = { status: 0, headers: {}, text: "" };
  const res = {
    statusCode: 200,
    setHeader(n, v) { out.headers[n.toLowerCase()] = v; },
    end(t) { out.status = this.statusCode; out.text = String(t ?? ""); },
    write() {},
  };
  await handleTursoRequest(req, res);
  return { ...out, json: JSON.parse(out.text || "{}") };
}

for (const [m, u, b] of [["GET", "/api/health"], ["GET", "/api/setup"], ["GET", "/api/session"], ["POST", "/api/auth/login", { email: "a@b.c", password: "x" }]]) {
  const r = await call(m, u, b);
  assert.equal(r.status, 503, `${u} → 503`);
  assert.equal(r.json.code, "db-unavailable");
  assert.match(r.json.error, /^Base indisponible : réessayez, ou contactez l’administrateur\.$/);
}
assert.ok(errors.some((a) => String(a[0]).includes("base injoignable")), "journal serveur explicite");

// Reprise : la migration échouée n'est pas gardée en cache.
store.__resetDbForTests?.();
process.env.TURSO_DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), "dfesp-dbu-")), "t.db")}`;
store.__resetDbForTests();
const ok = await call("GET", "/api/setup");
assert.equal(ok.status, 200, "reprise après retour de la base");
console.error = origError;
console.log("✅ base injoignable → 503 « Base indisponible », reprise automatique");
process.exit(0);
