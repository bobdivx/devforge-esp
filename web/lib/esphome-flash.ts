/**
 * Flash USB d'un firmware ESPHome compilé (esptool-js, manifest du job) et OTA, découpés en phases
 * pour l'animation commune : connexion, effacement, écriture, vérification, redémarrage, en ligne.
 */
import { SERIAL_FILTERS } from "./esp-drivers";
import { md5Hex } from "./md5";
import { manifestUrl, runEsphomeOta } from "./use-esphome-build";
import { t, formatFixed } from "../i18n";
import { applyPuckSettingsOnPort, type PuckRotation } from "./puck-settings";

export type FlashPhaseId = "connect" | "erase" | "write" | "verify" | "reboot" | "online" | "done";

export interface FlashStep {
  phase: FlashPhaseId;
  /** 0..1 dans la phase, null = indéterminé. */
  phaseProgress: number | null;
  detail: string;
}

type Report = (step: FlashStep) => void;

interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
}

const quietTerminal = { clean() {}, writeLine() {}, write() {} };

/** « ESP32-C3 » ≈ « esp32c3 » ; « ESP32 » ne correspond qu'à l'ESP32 classique. */
export function sameChipFamily(chip: string, family: string): boolean {
  const norm = (v: string) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const c = norm(chip);
  const f = norm(family || "ESP32");
  if (/8266/.test(c) || /8266/.test(f)) return /8266/.test(c) && /8266/.test(f);
  return c === f || (f === "ESP32" && /^ESP32(D0WD|D2WD|PICO|U4WDH|S0WD)?/.test(c) && !/^ESP32(C|S|H|P)\d/.test(c));
}

/** Grok Puck : seule une puce réellement identifiée comme ESP32-S3 est acceptée. */
export function isEsp32S3(chip: string): boolean {
  return sameChipFamily(chip, "ESP32-S3");
}

/**
 * Résout `parts[].path` par rapport au manifeste (chemin relatif à côté du JSON,
 * chemin absolu du même site, ou URL déjà absolue).
 */
export function resolveManifestAsset(manifestUrl: string, assetPath: string, pageHref = "http://localhost/"): string {
  const raw = String(assetPath || "").trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;
  const page = new URL(pageHref);
  const manifest = new URL(manifestUrl, page);
  const asset = new URL(raw, raw.startsWith("/") ? manifest.origin : manifest);
  if (asset.origin === page.origin) return `${asset.pathname}${asset.search}`;
  return asset.toString();
}

export interface FlashManifestFile {
  name: string;
  version: string;
  git: string;
  publishedAt: string;
  newInstallPromptErase: boolean;
  chipFamily: string;
  /** sha256 hexadécimal optionnel par partie : vérifié avant d'écrire. */
  parts: { path: string; offset: number; sha256?: string }[];
}

/** Manifeste esp-web-tools. Refuse toute famille autre que ESP32-S3. */
export function parseFlashManifest(body: unknown, manifestUrl: string, pageHref?: string): FlashManifestFile {
  const raw = (body && typeof body === "object" ? body : {}) as {
    name?: unknown;
    version?: unknown;
    git?: unknown;
    published_at?: unknown;
    new_install_prompt_erase?: unknown;
    builds?: { chipFamily?: unknown; parts?: { path?: unknown; offset?: unknown; sha256?: unknown }[] }[];
  };
  const build = raw.builds?.[0];
  const parts = build?.parts;
  if (!Array.isArray(parts) || parts.length === 0) throw new Error(t("grokPuck.manifest_empty"));
  const chipFamily = String(build?.chipFamily || "");
  if (!isEsp32S3(chipFamily)) {
    throw new Error(t("grokPuck.manifest_chip", { chipFamily: chipFamily || "?" }));
  }
  const href = pageHref || (typeof location !== "undefined" ? location.href : "http://localhost/");
  const normalized = parts.map((part) => {
    const path = String(part?.path || "").trim();
    const offset = Number(part?.offset);
    if (!path || !Number.isInteger(offset) || offset < 0) throw new Error(t("grokPuck.manifest_invalid"));
    const sha = String(part?.sha256 ?? "").trim().toLowerCase();
    if (sha && !/^[0-9a-f]{64}$/.test(sha)) throw new Error(t("grokPuck.manifest_invalid"));
    return sha
      ? { path: resolveManifestAsset(manifestUrl, path, href), offset, sha256: sha }
      : { path: resolveManifestAsset(manifestUrl, path, href), offset };
  });
  return {
    name: String(raw.name || "Grok Puck"),
    version: String(raw.version || ""),
    git: String(raw.git || "").trim(),
    publishedAt: String(raw.published_at || "").trim(),
    newInstallPromptErase: raw.new_install_prompt_erase === true,
    chipFamily,
    parts: normalized,
  };
}

interface LoadedPart {
  data: Uint8Array;
  address: number;
}

/** Écrit une image déjà chargée. `identify` valide la puce lue et renvoie le nom affiché. */
async function flashLoadedImage(
  port: SerialPortLike,
  fileArray: LoadedPart[],
  report: Report,
  options: { eraseAll?: boolean; identify: (detected: string) => string },
): Promise<{ chip: string }> {
  const { ESPLoader, Transport } = await import("esptool-js");
  const transport = new Transport(port as never, false);
  const loader = new ESPLoader({ transport, baudrate: 115200, romBaudrate: 115200, terminal: quietTerminal } as never);
  try {
    report({ phase: "connect", phaseProgress: 0.6, detail: t("esphomeFlash.connecting_chip_hold_boot_if") });
    await loader.main("default_reset");
    const detected = String(loader.chip?.CHIP_NAME || "");
    const chip = options.identify(detected);
    const family = /8266/.test(chip) ? "ESP8266" : "ESP32";
    report({ phase: "connect", phaseProgress: 1, detail: t("esphomeFlash.board_detected", { chip }) });

    if (options.eraseAll) {
      report({ phase: "erase", phaseProgress: null, detail: t("esphomeFlash.full_flash_erase_10_30") });
      await loader.eraseFlash();
    } else {
      report({ phase: "erase", phaseProgress: null, detail: t("esphomeFlash.erasing_areas_write") });
    }

    const totalBytes = fileArray.reduce((s, f) => s + f.data.length, 0);
    let verifying = false;
    await loader.writeFlash({
      fileArray,
      flashMode: "keep",
      flashFreq: "keep",
      flashSize: family === "ESP8266" ? "4MB" : "keep",
      eraseAll: false,
      compress: family !== "ESP8266",
      calculateMD5Hash: (image: Uint8Array) => md5Hex(image),
      reportProgress(fileIndex: number, written: number, total: number) {
        const before = fileArray.slice(0, fileIndex).reduce((s, f) => s + f.data.length, 0);
        const ratio = Math.min(1, (before + (total > 0 ? (written / total) * fileArray[fileIndex].data.length : 0)) / Math.max(1, totalBytes));
        if (ratio >= 1 && fileIndex === fileArray.length - 1) {
          verifying = true;
          report({ phase: "verify", phaseProgress: null, detail: t("esphomeFlash.flash_md5_check") });
        } else if (!verifying) {
          report({ phase: "write", phaseProgress: ratio, detail: t("esphomeFlash.writing_kb", { p0: Math.round(ratio * 100), p1: formatFixed(totalBytes / 1024, 0) }) });
        }
      },
    } as never);
    report({ phase: "verify", phaseProgress: 1, detail: t("esphomeFlash.firmware_verified") });
    report({ phase: "reboot", phaseProgress: null, detail: t("esphomeFlash.rebooting_board") });
    await loader.after("hard_reset");
    return { chip };
  } finally {
    await transport.disconnect().catch(() => undefined);
  }
}

type SerialNav = Navigator & { serial?: { requestPort(o: unknown): Promise<SerialPortLike> } };

/** Flash USB depuis le manifest du job (mêmes fichiers et offsets que esp-web-tools). */
export async function flashUsbFromJob(jobId: string, report: Report, options: { eraseAll?: boolean } = {}): Promise<{ chip: string }> {
  const nav = navigator as SerialNav;
  if (!nav.serial) throw new Error(t("esphomeFlash.usb_flashing_works_chrome_edge"));
  report({ phase: "connect", phaseProgress: null, detail: t("esphomeFlash.choose_board_usb_port") });
  const port = await nav.serial.requestPort({ filters: SERIAL_FILTERS });

  report({ phase: "connect", phaseProgress: 0.3, detail: t("esphomeFlash.reading_built_firmware") });
  const manifest = (await (await fetch(manifestUrl(jobId), { credentials: "include" })).json()) as {
    builds?: { chipFamily: string; parts: { path: string; offset: number }[] }[];
  };
  const build = manifest.builds?.[0];
  if (!build?.parts?.length) throw new Error(t("esphomeFlash.empty_flash_manifest_rebuild"));
  const fileArray: LoadedPart[] = [];
  for (const part of build.parts) {
    const response = await fetch(part.path, { credentials: "include" });
    if (!response.ok) throw new Error(t("esphomeFlash.firmware_not_found_server"));
    fileArray.push({ data: new Uint8Array(await response.arrayBuffer()), address: part.offset });
  }

  return flashLoadedImage(port, fileArray, report, {
    eraseAll: options.eraseAll,
    identify(detected) {
      const chip = detected || build.chipFamily;
      // Variante exacte (ESP32 ≠ ESP32-C3 ≠ ESP32-S3) : un firmware d'une autre puce ne démarrerait pas.
      if (!sameChipFamily(chip, build.chipFamily)) {
        throw new Error(t("esphomeFlash.board_plugged_firmware_built", { chip, chipFamily: build.chipFamily }));
      }
      return chip;
    },
  });
}

export interface FlashUsbManifestOptions {
  /** Effacement complet avant l'écriture (première installation). */
  eraseAll?: boolean;
  report?: Report;
  /** Défaut : cookies seulement vers le même site. */
  credentials?: RequestCredentials;
  /** Réglages non secrets envoyés après le flash, via le protocole PUCK. */
  settings?: { rotation: PuckRotation };
}

export interface FlashUsbManifestResult {
  chip: string;
  version: string;
  settingsApplied?: boolean;
  settingsError?: string;
}

/** sha256 hexadécimal (Web Crypto). */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  const bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Flash USB d'une image esp-web-tools (Grok Puck : firmware.factory.bin à l'offset 0).
 * La puce détectée doit être un ESP32-S3, sinon on s'arrête avant d'écrire.
 */
export async function flashUsbFromManifest(manifestUrl: string, opts: FlashUsbManifestOptions = {}): Promise<FlashUsbManifestResult> {
  const report: Report = opts.report ?? (() => undefined);
  const nav = navigator as SerialNav;
  if (!nav.serial) throw new Error(t("grokPuck.no_serial"));
  const credentials = opts.credentials ?? "same-origin";

  report({ phase: "connect", phaseProgress: 0.2, detail: t("grokPuck.reading") });
  // no-store : jamais le manifeste ou l'image d'une publication précédente depuis le cache.
  const response = await fetch(manifestUrl, { credentials, cache: "no-store" });
  if (!response.ok) throw new Error(t("grokPuck.manifest_missing", { url: manifestUrl }));
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(t("grokPuck.manifest_invalid"));
  }
  const manifest = parseFlashManifest(body, manifestUrl);
  const fileArray: LoadedPart[] = [];
  for (const part of manifest.parts) {
    const partResponse = await fetch(part.path, { credentials, cache: "no-store" });
    if (!partResponse.ok) throw new Error(t("grokPuck.not_found", { path: part.path }));
    const data = new Uint8Array(await partResponse.arrayBuffer());
    if (part.sha256 && typeof crypto !== "undefined" && crypto.subtle) {
      const got = await sha256Hex(data);
      if (got !== part.sha256) throw new Error(t("grokPuck.sha_mismatch", { path: part.path }));
    }
    fileArray.push({ data, address: part.offset });
  }

  report({ phase: "connect", phaseProgress: null, detail: t("esphomeFlash.choose_board_usb_port") });
  const port = await nav.serial.requestPort({ filters: SERIAL_FILTERS });
  const flashed = await flashLoadedImage(port, fileArray, report, {
    eraseAll: opts.eraseAll,
    identify(detected) {
      if (!detected || !isEsp32S3(detected)) {
        throw new Error(detected ? t("grokPuck.chip_refused", { chip: detected }) : t("grokPuck.chip_unknown"));
      }
      return detected;
    },
  });
  const result: FlashUsbManifestResult = { chip: flashed.chip, version: manifest.version };
  if (opts.settings) {
    report({ phase: "reboot", phaseProgress: 0.45, detail: t("grokPuck.sending_settings") });
    try {
      const applied = await applyPuckSettingsOnPort(port, opts.settings);
      result.settingsApplied = true;
      report({
        phase: "reboot",
        phaseProgress: 1,
        detail: applied.restart ? t("grokPuck.settings_applied_restart") : t("grokPuck.settings_applied"),
      });
    } catch (err) {
      result.settingsApplied = false;
      result.settingsError = err instanceof Error ? err.message : t("grokPuck.settings_apply_failed");
      report({ phase: "reboot", phaseProgress: 1, detail: t("grokPuck.settings_apply_failed") });
    }
  }
  return result;
}

/** OTA via le serveur, traduit en phases. */
export async function flashOtaFromJob(jobId: string, ip: string, report: Report): Promise<void> {
  report({ phase: "connect", phaseProgress: null, detail: t("esphomeFlash.connecting", { ip }) });
  await runEsphomeOta(jobId, ip, (progress, message) => {
    if (progress < 5) report({ phase: "connect", phaseProgress: progress / 5, detail: message || t("esphomeFlash.connecting", { ip }) });
    else if (progress <= 5 && /auth/i.test(message)) report({ phase: "erase", phaseProgress: null, detail: t("esphomeFlash.authenticating_preparing_flash") });
    else if (progress < 99) report({ phase: "write", phaseProgress: progress / 100, detail: t("esphomeFlash.sending_firmware", { p0: Math.round(progress) }) });
    else report({ phase: "verify", phaseProgress: null, detail: t("esphomeFlash.board_verifying") });
  });
  report({ phase: "reboot", phaseProgress: null, detail: t("esphomeFlash.board_rebooting_new_firmware") });
}

/**
 * Attend que l'appareil réponde par l'API native (flux SSE du serveur, statut « prêt »).
 * Résout true si en ligne, false au bout du délai.
 */
export function waitOnline(deviceId: string, timeoutMs = 120000, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof EventSource === "undefined") return resolve(false);
    const source = new EventSource(`/api/devices/${encodeURIComponent(deviceId)}/esphome/stream`, { withCredentials: true });
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      source.close();
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    const check = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(String(ev.data || "{}")) as { status?: string };
        if (data.status === "prêt") finish(true);
      } catch {
        /* événement illisible */
      }
    };
    source.addEventListener("snapshot", check as EventListener);
    source.addEventListener("status", check as EventListener);
    signal?.addEventListener("abort", () => finish(false));
  });
}
