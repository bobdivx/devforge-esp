import type { FlashFreqValues, FlashModeValues } from "esptool-js";
import { SERIAL_FILTERS } from "./esp-drivers";
import { dallasPack, heardDallas, portalName, type SketchInput } from "./esp32-sketch";
import { t } from "../i18n";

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
    throw new Error(t("esp32Flash.firmware_flash_incomplete"));
  }
  return body;
}

function imageFor(chip: string): FlashImage {
  const family = familyOf(chip);
  if (family === "ESP8266") {
    return {
      url: "/firmware/esp8266/manifest.json",
      missing:
        t("esp32Flash.no_esp8266_binary_server_download"),
      flashMode: "dout",
      flashFreq: "40m",
      family,
    };
  }
  if (family === "ESP32") {
    return {
      url: "/firmware/manifest.json",
      missing: t("esp32Flash.firmware_flash_can_t_found"),
      flashMode: "dio",
      flashFreq: "80m",
      family,
    };
  }
  throw new Error(
    t("esp32Flash.board_detected_direct_usb_flashing", { chip, chip2: chip }),
  );
}

/** Lit la famille de puce (ESP32 / ESP8266) via une sync esptool courte. */
export async function detectEspChip(): Promise<DetectedEspChip> {
  const nav = navigator as Navigator & SerialNavigator;
  if (!nav.serial) {
    return { ok: false, message: t("esp32Flash.use_chrome_edge_detect_board") };
  }
  let port: DfespSerialPort;
  try {
    const known = (await nav.serial.getPorts?.()) ?? [];
    port = known.length === 1 ? known[0]! : await nav.serial.requestPort({ filters: SERIAL_FILTERS });
  } catch (err) {
    if (err instanceof DOMException && err.name === "NotFoundError") {
      return { ok: false, message: t("common.no_serial_port_selected_check") };
    }
    return { ok: false, message: err instanceof Error ? err.message : t("common.detection_failed") };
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
        message: t("esp32Flash.board_detected_but_usb_flashing", { name }),
      };
    }
    return { ok: true, family, name };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : t("esp32Flash.couldn_t_identify_board_hold"),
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
    : new Error(t("esp32Flash.couldn_t_reopen_usb_port"));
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
    throw new Error(t("esp32Flash.direct_flashing_works_chrome_edge"));
  }
  onStatus(t("esp32Flash.choose_board_usb_port"));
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
    onStatus(t("common.connecting_board"));
    await loader.main("default_reset");
    const chip = normalizeChip(loader.chip.CHIP_NAME);
    const family = familyOf(chip);
    if (family !== expectedChip) {
      throw new Error(
        t("esp32Flash.you_picked_but_plugged_board", { expectedChip, chip }),
      );
    }
    const image = imageFor(chip);
    onStatus(t("esp32Flash.board_reading_firmware", { chip }));
    const manifest = await readManifest(image.url, image.missing);
    flashMode = asFlashMode(manifest.flashMode, image.flashMode);
    flashFreq = asFlashFreq(manifest.flashFreq, image.flashFreq);
    const fileArray = [];
    for (const part of manifest.parts) {
      const response = await fetch(part.url);
      if (!response.ok) throw new Error(t("esp32Flash.firmware_flash_can_t_found"));
      fileArray.push({ data: new Uint8Array(await response.arrayBuffer()), address: part.address });
    }
    onStatus(t("esp32Flash.writing_firmware", { family: image.family }));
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
        onStatus(t("esp32Flash.writing", { pct }));
      },
    });
    onStatus(t("esp32Flash.rebooting_board"));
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
  onStatus(t("esp32Flash.starting_board"));
  const bootLog = await waitBoot(port, bootTimeout);
  onStatus(t("esp32Flash.sending_settings"));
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
          ? t("esp32Flash.firmware_ok_board_starting_if")
          : t("esp32Flash.firmware_ok_open_wi_fi", { p0: portalName(input.deviceKey) }),
      );
      return heardDallas(result.text);
    }
    const hint = serialAckErr(result.text)
      ? t("esp32Flash.board_got_command_but_refused")
      : t("esp32Flash.firmware_written_board_didn_t");
    onStatus(hint);
    return heardDallas(result.text);
  }
  const heard = heardDallas(result.text);
  if (heard.length) {
    const noun = heard.length > 1 ? t("esp32Flash.probes_found") : t("esp32Flash.probe_found");
    onStatus(t("esp32Flash.bus", { length: heard.length, noun }));
  } else if (input.wifiSsid) {
    onStatus(t("esp32Flash.board_joining_given_wi_fi"));
  } else {
    onStatus(t("esp32Flash.board_opens_network_set_name", { p0: portalName(input.deviceKey) }));
  }
  return heard;
}

/** Interroge une carte déjà flashée, branchée en USB. Ne change pas ses réglages. */
export async function probeUsbDevice(): Promise<string> {
  const nav = navigator as Navigator & SerialNavigator;
  if (!nav.serial) {
    throw new Error(t("esp32Flash.usb_isn_t_possible_here"));
  }
  let port: DfespSerialPort;
  try {
    port = await nav.serial.requestPort({ filters: SERIAL_FILTERS });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/not allowed|permissions policy|serial/i.test(message)) {
      throw new Error(t("esp32Flash.browser_blocks_usb_that_normal"));
    }
    throw err instanceof Error ? err : new Error(t("esp32Flash.usb_port_refused"));
  }
  await openSerial(port, 115200);
  const encoder = new TextEncoder();
  const writer = port.writable?.getWriter();
  if (!writer) {
    await port.close().catch(() => undefined);
    throw new Error(t("esp32Flash.usb_port_unreadable"));
  }
  await writer.write(encoder.encode("DFESP status\n"));
  writer.releaseLock();
  const text = await waitBoot(port, 4000);
  await port.close().catch(() => undefined);
  const state = text.match(/DFESP STATE \{.*\}/);
  if (state) return state[0].replace("DFESP STATE ", "");
  if (/DFESP ready|DFESP boot|DFESP pret/i.test(text)) return text.trim().slice(-400);
  throw new Error(t("esp32Flash.board_didn_t_answer_keep"));
}
