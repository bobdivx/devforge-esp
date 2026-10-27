/**
 * Lecture du journal de démarrage d'une carte ESPHome par USB (Web Serial, 115200 bauds).
 * Lecture seule : on ne fait que redémarrer la carte (broche EN via RTS, BOOT relâché) pour
 * capter son démarrage, puis on écoute. Rien n'est écrit sur la carte.
 */
import { SERIAL_FILTERS } from "./esp-drivers";

interface LogPort {
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  setSignals?: (signals: {
    dataTerminalReady?: boolean;
    requestToSend?: boolean;
  }) => Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retire les couleurs ANSI d'ESPHome et normalise les fins de ligne. */
export function cleanSerialText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return String(text || "")
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(/\r\n?/g, "\n");
}

export type BootFinding =
  | "boot_loop"
  | "crash"
  | "brownout"
  | "wifi_connected"
  | "wifi_failed"
  | "fallback_ap"
  | "api_client"
  | "no_output";

/** Ce que le journal montre, du plus grave au plus rassurant (lignes ESPHome et ROM ESP32). */
export function analyzeBootLog(raw: string): {
  findings: BootFinding[];
  ip: string;
  apName: string;
} {
  const text = cleanSerialText(raw);
  const findings: BootFinding[] = [];
  if (!text.trim()) return { findings: ["no_output"], ip: "", apName: "" };
  const boots = (text.match(/rst:0x[0-9a-f]+/gi) || []).length;
  if (boots >= 2) findings.push("boot_loop");
  if (
    /Guru Meditation|abort\(\) was called|Backtrace:|panic|Task watchdog got triggered/i.test(
      text,
    )
  )
    findings.push("crash");
  if (/Brownout detector was triggered/i.test(text)) findings.push("brownout");
  // IP du réseau (192.168.4.1 = adresse du Wi‑Fi de secours de la carte, pas celle de la box).
  const ip =
    [...text.matchAll(/IP Address:\s*(\d+\.\d+\.\d+\.\d+)/gi)]
      .map((m) => m[1])
      .filter((a) => a !== "192.168.4.1" && a !== "0.0.0.0")
      .pop() || "";
  if (ip || /WiFi Connected|\[wifi[^\]]*\]: Connected/i.test(text))
    findings.push("wifi_connected");
  if (
    /reason='(Auth|Handshake|No AP|Network not found|4-Way)|Can't connect; rebooting|Connection lost; reconnecting/i.test(
      text,
    )
  )
    findings.push("wifi_failed");
  const apName =
    (text.match(/Starting fallback AP[\s\S]{0,200}?SSID:\s*'([^']+)'/i) ||
      text.match(/AP SSID:\s*'([^']+)'/i) ||
      [])[1] || "";
  if (/Starting fallback AP|Setting up AP/i.test(text))
    findings.push("fallback_ap");
  if (/\[api[^\]]*\]: .*(connected|Accept)/i.test(text))
    findings.push("api_client");
  return { findings, ip, apName };
}

/**
 * Ouvre le port choisi, redémarre la carte et lit son journal pendant `seconds`.
 * `onText` reçoit le texte nettoyé au fil de l'eau. Arrêt possible par `signal`.
 */
export async function readUsbBootLog({
  seconds = 25,
  onText,
  signal,
}: {
  seconds?: number;
  onText?: (text: string) => void;
  signal?: AbortSignal;
} = {}): Promise<string> {
  const nav = navigator as Navigator & {
    serial?: {
      requestPort: (o?: {
        filters?: Array<{ usbVendorId: number; usbProductId?: number }>;
      }) => Promise<LogPort>;
    };
  };
  if (!nav.serial) throw new Error("no-serial");
  const port = await nav.serial.requestPort({ filters: SERIAL_FILTERS });
  await port.open({ baudRate: 115200 });
  let text = "";
  const reader = port.readable?.getReader();
  try {
    // Redémarrage normal : BOOT (DTR) relâché, EN (RTS) tiré puis relâché.
    if (port.setSignals) {
      await port
        .setSignals({ dataTerminalReady: false, requestToSend: true })
        .catch(() => undefined);
      await sleep(120);
      await port
        .setSignals({ dataTerminalReady: false, requestToSend: false })
        .catch(() => undefined);
    }
    if (!reader) return "";
    const decoder = new TextDecoder();
    const end = Date.now() + seconds * 1000;
    let pending = reader.read();
    while (Date.now() < end && !signal?.aborted) {
      const result = await Promise.race([
        pending.then((value) => ({ value })),
        sleep(250).then(() => null),
      ]);
      if (!result) continue;
      if (result.value.value) {
        text += decoder.decode(result.value.value, { stream: true });
        onText?.(cleanSerialText(text));
      }
      if (result.value.done) break;
      pending = reader.read();
    }
    return cleanSerialText(text);
  } finally {
    await reader?.cancel().catch(() => undefined);
    try {
      reader?.releaseLock();
    } catch {
      /* déjà relâché */
    }
    await port.close().catch(() => undefined);
  }
}
