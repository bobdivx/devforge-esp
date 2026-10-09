/**
 * Compilation firmware DevForgeESP.
 * Installe arduino-cli si besoin, compile ESP32 + ESP8266, publie les bins.
 * Un seul job à la fois. Statut : .firmware-build/status.json
 */
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sketch = resolve(root, "firmware/dfesp/dfesp.ino");
const outDir = resolve(root, "public/firmware");
const buildDir = resolve(root, ".firmware-build");
const statusPath = resolve(buildDir, "status.json");
const toolsDir = resolve(root, ".tools");
const logPath = resolve(buildDir, "build.log");

const ESP32_INDEX = "https://espressif.github.io/arduino-esp32/package_esp32_index.json";
const ESP8266_INDEX = "https://arduino.esp8266.com/stable/package_esp8266com_index.json";

let child = null;

function readStatus() {
  try {
    return JSON.parse(readFileSync(statusPath, "utf8"));
  } catch {
    return { state: "idle", log: "" };
  }
}

function writeStatus(patch) {
  mkdirSync(buildDir, { recursive: true });
  const next = { ...readStatus(), ...patch, at: new Date().toISOString() };
  writeFileSync(statusPath, JSON.stringify(next, null, 2));
  return next;
}

export function firmwareStatus() {
  const status = readStatus();
  const bin = resolve(outDir, "dfesp.bin");
  return {
    ...status,
    running: child != null && child.exitCode == null,
    binReady: existsSync(bin),
    binMtime: existsSync(bin) ? statSync(bin).mtime.toISOString() : null,
    sketchMtime: existsSync(sketch) ? statSync(sketch).mtime.toISOString() : null,
    stale: existsSync(sketch) && (!existsSync(bin) || statSync(sketch).mtimeMs > statSync(bin).mtimeMs),
  };
}

function sketchVersion() {
  try {
    const text = readFileSync(sketch, "utf8");
    const match = text.match(/DFESP_FW_VERSION = "([^"]+)"/);
    return match?.[1] || "1.0.0";
  } catch {
    return "1.0.0";
  }
}

function cliPath() {
  if (process.env.ARDUINO_CLI && existsSync(process.env.ARDUINO_CLI)) return process.env.ARDUINO_CLI;
  const local = resolve(toolsDir, process.platform === "win32" ? "arduino-cli.exe" : "arduino-cli");
  if (existsSync(local)) return local;
  const found = spawnSync("arduino-cli", ["version"], { encoding: "utf8" });
  if (found.status === 0) return "arduino-cli";
  return local;
}

async function ensureCli() {
  const cli = cliPath();
  if (existsSync(cli) || cli === "arduino-cli") {
    const probe = spawnSync(cli, ["version"], { encoding: "utf8" });
    if (probe.status === 0) return cli;
  }
  mkdirSync(toolsDir, { recursive: true });
  const arch = process.arch === "arm64" ? "ARM64" : "64bit";
  const os = process.platform === "darwin" ? "macOS" : process.platform === "win32" ? "Windows" : "Linux";
  const url = `https://downloads.arduino.cc/arduino-cli/arduino-cli_latest_${os}_${arch}.tar.gz`;
  writeStatus({ state: "install", step: "Téléchargement d’arduino-cli" });
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`arduino-cli introuvable (${res.status})`);
  const archive = resolve(toolsDir, "arduino-cli.tgz");
  await pipeline(res.body, createWriteStream(archive));
  spawnSync("tar", ["-xzf", archive, "-C", toolsDir], { stdio: "inherit" });
  return cliPath();
}

function run(cli, args, log) {
  log.write(`\n> ${cli} ${args.join(" ")}\n`);
  const result = spawnSync(cli, args, { encoding: "utf8" });
  if (result.stdout) log.write(result.stdout);
  if (result.stderr) log.write(result.stderr);
  if (result.status !== 0) throw new Error(args.join(" ") + " a échoué");
}

async function compileNow() {
  mkdirSync(buildDir, { recursive: true });
  mkdirSync(resolve(outDir, "esp8266"), { recursive: true });
  const log = createWriteStream(logPath, { flags: "w" });
  try {
    const cli = await ensureCli();
    writeStatus({ state: "install", step: "Index et cœurs ESP" });
    try { run(cli, ["config", "init"], log); } catch { /* déjà initialisé */ }
    try { run(cli, ["config", "add", "board_manager.additional_urls", ESP32_INDEX], log); } catch { /* déjà présent */ }
    try { run(cli, ["config", "add", "board_manager.additional_urls", ESP8266_INDEX], log); } catch { /* déjà présent */ }
    run(cli, ["core", "update-index"], log);
    run(cli, ["core", "install", "esp32:esp32"], log);
    run(cli, ["core", "install", "esp8266:esp8266"], log);
    run(cli, ["lib", "install", "PubSubClient"], log);
    run(cli, ["lib", "install", "OneWire"], log);
    run(cli, ["lib", "install", "DallasTemperature"], log);

    writeStatus({ state: "compile", step: "ESP32" });
    run(cli, ["compile", "--fqbn", "esp32:esp32:esp32", "--output-dir", resolve(buildDir, "esp32"), resolve(root, "firmware/dfesp")], log);
    writeStatus({ state: "compile", step: "ESP8266" });
    run(cli, ["compile", "--fqbn", "esp8266:esp8266:generic", "--output-dir", resolve(buildDir, "esp8266"), resolve(root, "firmware/dfesp")], log);

    const esp32Bin = resolve(buildDir, "esp32/dfesp.ino.bin");
    const esp8266Bin = resolve(buildDir, "esp8266/dfesp.ino.bin");
    if (!existsSync(esp32Bin)) throw new Error("Binaire ESP32 absent");
    const { copyFileSync } = await import("node:fs");
    copyFileSync(esp32Bin, resolve(outDir, "dfesp.bin"));
    if (existsSync(esp8266Bin)) copyFileSync(esp8266Bin, resolve(outDir, "esp8266/dfesp.bin"));

    const version = sketchVersion();
    writeFileSync(
      resolve(outDir, "manifest.json"),
      JSON.stringify(
        {
          chip: "ESP32",
          version,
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
          version,
          flashMode: "dout",
          flashFreq: "40m",
          parts: [{ url: "/firmware/esp8266/dfesp.bin", address: 0 }],
        },
        null,
        2,
      ),
    );
    writeStatus({ state: "done", step: "Bins publiés", version, error: "" });
    return firmwareStatus();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    writeStatus({ state: "error", step: "Échec", error: message });
    throw err;
  } finally {
    log.end();
  }
}

export function startFirmwareBuild({ force = false } = {}) {
  const status = firmwareStatus();
  if (status.running) return { ...status, started: false };
  if (!force && !status.stale && status.binReady && status.state === "done") return { ...status, started: false };
  writeStatus({ state: "queued", step: "Compilation demandée", error: "" });
  child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--run"], {
    cwd: root,
    stdio: "ignore",
    detached: true,
    env: process.env,
  });
  child.unref();
  child.on("exit", () => {
    child = null;
  });
  return { ...firmwareStatus(), started: true };
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked && process.argv.includes("--run")) {
  compileNow()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
