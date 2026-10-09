import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { loadDotEnv } from "./load-dotenv.mjs";

loadDotEnv();

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mode = process.argv[2] === "preview" ? "preview" : "dev";
const children = [];
let stopping = false;

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try {
      child.kill("SIGTERM");
    } catch {
      /* already gone */
    }
  }
  setTimeout(() => process.exit(code), 80);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

function track(child) {
  children.push(child);
  child.on("error", (err) => {
    console.error(err);
    shutdown(1);
  });
  return child;
}

async function healthy() {
  try {
    const res = await fetch("http://127.0.0.1:8787/api/health", {
      signal: AbortSignal.timeout(1000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureApi() {
  if (await healthy()) return;
  const child = track(
    spawn("cargo", ["run", "--quiet", "--manifest-path", "backend/Cargo.toml"], {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        PORT: "8787",
        DFESP_MQTT_PORT: process.env.DFESP_MQTT_PORT || "1883",
      },
    }),
  );
  for (let i = 0; i < 240; i++) {
    if (await healthy()) return;
    if (child.exitCode != null) break;
    await delay(500);
  }
  console.warn("Broker lab Rust indisponible — poursuite avec Astro/Turso uniquement.");
}

await ensureApi();

try {
  const { startFirmwareBuild, firmwareStatus } = await import("./firmware-job.mjs");
  const fw = firmwareStatus();
  if (fw.stale) {
    console.log("Sketch plus récent que le binaire — compilation firmware lancée.");
    startFirmwareBuild();
  }
} catch (err) {
  console.warn("Compilation firmware non lancée:", err instanceof Error ? err.message : err);
}


const astroArgs =
  mode === "preview"
    ? ["preview", "--host", "127.0.0.1", "--port", "8081"]
    : ["dev", "--host", "0.0.0.0", "--port", "8080"];

const astroEntry = resolve(root, "node_modules/astro/bin/astro.mjs");
const astro = track(
  spawn(process.execPath, [astroEntry, ...astroArgs], {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  }),
);

astro.on("exit", (code) => shutdown(code ?? 0));
