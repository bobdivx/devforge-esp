import type { FlashFreqValues, FlashModeValues } from "esptool-js";
import { SERIAL_FILTERS } from "./esp-drivers";
import { dallasPack, heardDallas, portalName, type SketchInput } from "./esp32-sketch";

export interface FlashPart {
  url: string;
  address: number;
}

export interface FlashManifest {
  chip: string;
  flashMode?: string;
  flashFreq?: string;
  parts: FlashPart[];
}

interface DfespSerialPort {
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
  setSignals?: (signals: { dataTerminalReady?: boolean; requestToSend?: boolean }) => Promise<void>;
}

interface SerialNavigator {
  serial?: {
    getPorts?: () => Promise<DfespSerialPort[]>;
    requestPort: (options?: {
      filters?: Array<{ usbVendorId: number; usbProductId?: number }>;
    }) => Promise<DfespSerialPort>;
  };
}

type ChipFamily = "ESP32" | "ESP8266";

export type DetectedEspChip =
  | { ok: true; family: ChipFamily; name: string }
  | { ok: false; message: string };

interface FlashImage {
  url: string;
  missing: string;
  flashMode: FlashModeValues;
  flashFreq: FlashFreqValues;
  family: ChipFamily;
}

const FLASH_MODES = new Set<FlashModeValues>(["keep", "dio", "qio", "dout", "qout"]);
const FLASH_FREQS = new Set<FlashFreqValues>([
  "keep",
  "80m",
  "60m",
  "48m",
  "40m",
  "30m",
  "26m",
  "24m",
  "20m",
  "16m",
  "15m",
  "12m",
]);

function asFlashMode(value: string | undefined, fallback: FlashModeValues): FlashModeValues {
  return value && FLASH_MODES.has(value as FlashModeValues) ? (value as FlashModeValues) : fallback;
}

function asFlashFreq(value: string | undefined, fallback: FlashFreqValues): FlashFreqValues {
  return value && FLASH_FREQS.has(value as FlashFreqValues) ? (value as FlashFreqValues) : fallback;
}

const terminal = {
  clean() {},
  writeLine() {},
  write() {},
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/** Harmonise les noms renvoyés par esptool-js (ex. ESP8266EX). */
function normalizeChip(name: string): string {
  const raw = String(name || "").trim().toUpperCase();
  if (raw === "ESP8266" || raw === "ESP8266EX" || raw.startsWith("ESP8266")) return "ESP8266";
  if (raw === "ESP32" || raw.startsWith("ESP32-") || raw.startsWith("ESP32_")) return raw.replace(/_/g, "-");
  return String(name || "").trim();
}

function familyOf(chip: string): ChipFamily | null {
  const normalized = normalizeChip(chip);
  if (normalized === "ESP8266") return "ESP8266";
  if (normalized === "ESP32") return "ESP32";
  return null;
}

/** Boot / ACK série : DFESP (cible) et alias Vigie pour anciennes cartes. */
function serialReady(text: string): boolean {
  return (
    /DFESP pret/i.test(text) ||
    /DFESP ready/i.test(text) ||
    /Vigie pret/i.test(text) ||
    /DFESP OK/i.test(text) ||
    /VIGIE OK/i.test(text) ||
    /Portail\s+DFESP/i.test(text) ||
    /Portail\s+Vigie/i.test(text)
  );
}

function serialBootOk(text: string): boolean {
  return (
    /DFESP pret/i.test(text) ||
    /DFESP ready/i.test(text) ||
    /Vigie pret/i.test(text) ||
    /DFESP boot/i.test(text) ||
    /Vigie boot/i.test(text) ||
    /Portail\s+DFESP/i.test(text) ||
    /Portail\s+Vigie/i.test(text)
  );
}

function serialAckOk(text: string): boolean {
  return text.includes("DFESP OK") || text.includes("VIGIE OK");
}

function serialAckErr(text: string): boolean {
  return /DFESP ERR/i.test(text) || /VIGIE ERR/i.test(text);
}

async function readManifest(url: string, missing: string): Promise<FlashManifest> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(missing);
  const body = (await response.json()) as FlashManifest;
  if (!Array.isArray(body.parts) || body.parts.length === 0) {
    throw new Error("Le programme à flasher est incomplet.");
  }
  return body;
}

function imageFor(chip: string): FlashImage {
  const family = familyOf(chip);
  if (family === "ESP8266") {
    return {
      url: "/firmware/esp8266/manifest.json",
      missing:
        "Pas de binaire ESP8266 sur le serveur. Téléchargez le programme Arduino et flashez une carte ESP8266 depuis l'IDE (broche 4, MQTT en 1883).",
      flashMode: "dout",
      flashFreq: "40m",
      family,
    };
  }
  if (family === "ESP32") {
    return {
      url: "/firmware/manifest.json",
      missing: "Le programme à flasher est introuvable.",
      flashMode: "dio",
      flashFreq: "80m",
      family,
    };
  }
  throw new Error(
    `Carte ${chip} détectée. Le flash USB direct couvre l'ESP32 et l'ESP8266. Pour ${chip}, téléchargez le programme Arduino et choisissez cette carte dans l'IDE.`,
  );
}

/** Lit la famille de puce (ESP32 / ESP8266) via une sync esptool courte. */
export async function detectEspChip(): Promise<DetectedEspChip> {
  const nav = navigator as Navigator & SerialNavigator;
  if (!nav.serial) {
    return { ok: false, message: "Utilisez Chrome ou Edge pour détecter la carte en USB." };
  }
  let port: DfespSerialPort;
  try {
    const known = (await nav.serial.getPorts?.()) ?? [];
    port = known.length === 1 ? known[0]! : await nav.serial.requestPort({ filters: SERIAL_FILTERS });
  } catch (err) {
    if (err instanceof DOMException && err.name === "NotFoundError") {
      return { ok: false, message: "Aucun port série choisi. Vérifiez le driver USB, puis réessayez." };
    }
    return { ok: false, message: err instanceof Error ? err.message : "Détection impossible." };
  }

  const { ESPLoader, Transport } = await import("esptool-js");
  const transport = new Transport(port as never, false);
  const loader = new ESPLoader({
    transport,
    baudrate: 115200,
    romBaudrate: 115200,
    terminal,
  });
  try {
    await loader.main("default_reset");
    const name = normalizeChip(loader.chip.CHIP_NAME);
    const family = familyOf(name);
    if (!family) {
      return {
        ok: false,
        message: `Carte ${name} détectée, mais le flash USB couvre seulement ESP32 et ESP8266.`,
      };
    }
    return { ok: true, family, name };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Impossible d’identifier la carte. Maintenez BOOT si besoin, puis réessayez.",
    };
  } finally {
    await transport.disconnect().catch(() => undefined);
  }
}

async function openSerial(port: DfespSerialPort, baudRate: number, attempts = 4): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      await port.open({ baudRate });
      // Lâche DTR/RTS : sinon beaucoup d’ESP8266 restent en reset ou rebootent en boucle.
      if (port.setSignals) {
        await port.setSignals({ dataTerminalReady: false, requestToSend: false }).catch(() => undefined);
      }
      return;
    } catch (err) {
      lastError = err;
      await sleep(400 + attempt * 300);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Impossible de rouvrir le port USB après le flash.");
}

/** Attend le message de boot du firmware (ou expire). */
async function waitBoot(port: DfespSerialPort, timeoutMs: number): Promise<string> {
  const reader = port.readable?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let pending = reader.read();
  const started = Date.now();
  try {
    while (Date.now() - started < timeoutMs) {
      const result = await Promise.race([
        pending.then((value: ReadableStreamReadResult<Uint8Array>) => ({ kind: "read" as const, value })),
        sleep(200).then(() => ({ kind: "wait" as const, value: null })),
      ]);
      if (result.kind === "read") {
        if (result.value?.value) text += decoder.decode(result.value.value, { stream: true });
        if (result.value?.done) break;
        pending = reader.read();
      }
      if (serialReady(text)) break;
    }
    return text;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* flux déjà relâché */
    }
  }
}

async function sendConfig(port: DfespSerialPort, line: string, timeoutMs: number): Promise<{ ok: boolean; text: string }> {
  const writer = port.writable?.getWriter();
  const reader = port.readable?.getReader();
  if (!writer || !reader) return { ok: false, text: "" };
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let text = "";
  let pending = reader.read();
  let nextWrite = Date.now() + 400;
  let okAt = 0;
  const started = Date.now();
  try {
    while (Date.now() < (okAt ? okAt + 6000 : started + timeoutMs)) {
      if (!okAt && Date.now() >= nextWrite) {
        await writer.write(encoder.encode(line));
        nextWrite = Date.now() + 900;
      }
      const result = await Promise.race([
        pending.then((value: ReadableStreamReadResult<Uint8Array>) => ({ kind: "read" as const, value })),
        sleep(250).then(() => ({ kind: "wait" as const, value: null })),
      ]);
      if (result.kind === "read") {
        if (result.value?.value) text += decoder.decode(result.value.value, { stream: true });
        if (result.value?.done) break;
        pending = reader.read();
      }
      if (!okAt && serialAckOk(text)) okAt = Date.now();
    }
    return { ok: okAt > 0, text };
  } finally {
    writer.releaseLock();
    try {
      reader.releaseLock();
    } catch {
      /* le flux peut déjà être relâché */
    }
  }
}

export async function flashEsp32(
  input: SketchInput,
  onStatus: (text: string) => void,
  prepare?: () => Promise<void>,
  expectedChip: ChipFamily = "ESP32",
): Promise<string[]> {
  const nav = navigator as Navigator & SerialNavigator;
  if (!nav.serial) {
    throw new Error("Le flash direct fonctionne dans Chrome ou Edge, avec la carte branchée en USB.");
  }
  onStatus("Choisissez le port USB de la carte.");
  // Filtres USB-UART : évite de proposer casques Bluetooth et autres ports bloqués.
  const port = await nav.serial.requestPort({ filters: SERIAL_FILTERS });
  if (prepare) await prepare();
  const { ESPLoader, Transport } = await import("esptool-js");
  const transport = new Transport(port as never, false);
  const loader = new ESPLoader({
    transport,
    baudrate: 115200,
    romBaudrate: 115200,
    terminal,
  });
  let flashMode: FlashModeValues = "dio";
  let flashFreq: FlashFreqValues = "80m";
  try {
    onStatus("Connexion à la carte…");
    await loader.main("default_reset");
    const chip = normalizeChip(loader.chip.CHIP_NAME);
    const family = familyOf(chip);
    if (family !== expectedChip) {
      throw new Error(
        `Vous avez choisi ${expectedChip}, la carte branchée est ${chip}. Sélectionnez le bon type, puis flashez à nouveau.`,
      );
    }
    const image = imageFor(chip);
    onStatus(`Carte ${chip}. Lecture du programme…`);
    const manifest = await readManifest(image.url, image.missing);
    flashMode = asFlashMode(manifest.flashMode, image.flashMode);
    flashFreq = asFlashFreq(manifest.flashFreq, image.flashFreq);
    const fileArray = [];
    for (const part of manifest.parts) {
      const response = await fetch(part.url);
      if (!response.ok) throw new Error("Le programme à flasher est introuvable.");
      fileArray.push({ data: new Uint8Array(await response.arrayBuffer()), address: part.address });
    }
    onStatus(`Écriture du programme ${image.family}…`);
    await loader.writeFlash({
      fileArray,
      flashMode,
      flashFreq,
      flashSize: image.family === "ESP8266" ? "4MB" : "keep",
      eraseAll: false,
      // Compression ROM moins fiable sur ESP8266 via Web Serial.
      compress: image.family !== "ESP8266",
      reportProgress(fileIndex, written, total) {
        const ratio = total > 0 ? written / total : 1;
        const pct = Math.min(99, Math.round(((fileIndex + ratio) / fileArray.length) * 100));
        onStatus(`Écriture… ${pct} %`);
      },
    });
    onStatus("Redémarrage de la carte…");
    await loader.after("hard_reset");
  } finally {
    await transport.disconnect().catch(() => undefined);
  }

  // ESP8266 : ouverture USB = reset DTR, et le 1er boot Preferences/LittleFS peut être long.
  const bootWait = expectedChip === "ESP8266" ? 2500 : 1800;
  const bootTimeout = expectedChip === "ESP8266" ? 25000 : 8000;
  const configTimeout = expectedChip === "ESP8266" ? 28000 : 16000;
  await sleep(bootWait);
  await openSerial(port, 115200);
  onStatus("Démarrage de la carte…");
  const bootLog = await waitBoot(port, bootTimeout);
  onStatus("Envoi des réglages…");
  const line = `DFESP ${JSON.stringify({
    id: input.deviceKey,
    mqtt: input.mqttHost || "127.0.0.1",
    port: input.mqttPort,
    gpio: input.gpio,
    period: input.periodSec,
    bench: input.bench,
    ssid: input.wifiSsid,
    pass: input.wifiPassword,
    dallas: dallasPack(input.dallas ?? []),
    // Jeton (commandes MQTT + heartbeat HTTPS) et serveur à joindre pour le heartbeat.
    ...(input.deviceToken ? { device_token: input.deviceToken } : {}),
    ...(typeof location !== "undefined" && /^https?:/.test(location.origin) ? { api: location.origin } : {}),
  })}\n`;
  let result = { ok: false, text: bootLog };
  try {
    result = await sendConfig(port, line, configTimeout);
    result = { ...result, text: `${bootLog}${result.text}` };
    if (!result.ok) {
      await sleep(expectedChip === "ESP8266" ? 2000 : 1200);
      const retry = await sendConfig(port, line, expectedChip === "ESP8266" ? 20000 : 12000);
      result = { ok: retry.ok, text: `${result.text}${retry.text}` };
    }
  } finally {
    await port.close().catch(() => undefined);
  }
  const bootOk = serialBootOk(result.text);
  if (!result.ok) {
    if (bootOk) {
      // Flash + firmware OK : le portail Wi‑Fi tourne. La config série a pu rater (reset USB).
      onStatus(
        input.wifiSsid
          ? "Programme OK. La carte démarre ; si elle n’a pas le Wi‑Fi, ouvrez son réseau provisoire."
          : `Programme OK. Ouvrez le Wi‑Fi ${portalName(input.deviceKey)} pour nom, emplacement et réseau.`,
      );
      return heardDallas(result.text);
    }
    const hint = serialAckErr(result.text)
      ? "La carte a reçu la commande mais a refusé les réglages."
      : "Programme écrit. La carte n’a pas confirmé les réglages (reset USB fréquent).";
    onStatus(hint);
    return heardDallas(result.text);
  }
  const heard = heardDallas(result.text);
  if (heard.length) {
    const noun = heard.length > 1 ? "sondes trouvées" : "sonde trouvée";
    onStatus(`${heard.length} ${noun} sur le bus.`);
  } else if (input.wifiSsid) {
    onStatus("La carte rejoint le Wi-Fi indiqué. Les sondes branchées s'annoncent toutes seules.");
  } else {
    onStatus(`La carte ouvre le réseau ${portalName(input.deviceKey)}. Configurez nom, emplacement et Wi‑Fi sur le téléphone.`);
  }
  return heard;
}

/** Interroge une carte déjà flashée, branchée en USB. Ne change pas ses réglages. */
export async function probeUsbDevice(): Promise<string> {
  const nav = navigator as Navigator & SerialNavigator;
  if (!nav.serial) {
    throw new Error("USB impossible ici. Chrome sur téléphone ne parle pas au port série. Ouvre le site sur un ordinateur, Chrome ou Edge.");
  }
  let port: DfespSerialPort;
  try {
    port = await nav.serial.requestPort({ filters: SERIAL_FILTERS });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/not allowed|permissions policy|serial/i.test(message)) {
      throw new Error("Ce navigateur bloque l’USB. Sur téléphone c’est normal. Ouvre le site sur Chrome ou Edge, ordinateur, page seule.");
    }
    throw err instanceof Error ? err : new Error("Port USB refusé.");
  }
  await openSerial(port, 115200);
  const encoder = new TextEncoder();
  const writer = port.writable?.getWriter();
  if (!writer) {
    await port.close().catch(() => undefined);
    throw new Error("Port USB illisible.");
  }
  await writer.write(encoder.encode("DFESP status\n"));
  writer.releaseLock();
  const text = await waitBoot(port, 4000);
  await port.close().catch(() => undefined);
  const state = text.match(/DFESP STATE \{.*\}/);
  if (state) return state[0].replace("DFESP STATE ", "");
  if (/DFESP ready|DFESP boot|DFESP pret/i.test(text)) return text.trim().slice(-400);
  throw new Error("La carte n’a pas répondu. Laissez-la branchée, firmware 1.3 ou plus.");
}
