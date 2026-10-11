/**
 * Flash USB d'un firmware ESPHome compilé (esptool-js, manifest du job) et OTA, découpés en phases
 * pour l'animation commune : connexion, effacement, écriture, vérification, redémarrage, en ligne.
 */
import { SERIAL_FILTERS } from "./esp-drivers";
import { md5Hex } from "./md5";
import { manifestUrl, runEsphomeOta } from "./use-esphome-build";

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

/** Flash USB depuis le manifest du job (mêmes fichiers et offsets que esp-web-tools). */
export async function flashUsbFromJob(jobId: string, report: Report, options: { eraseAll?: boolean } = {}): Promise<{ chip: string }> {
  const nav = navigator as Navigator & { serial?: { requestPort(o: unknown): Promise<SerialPortLike> } };
  if (!nav.serial) throw new Error("Le flash USB fonctionne dans Chrome ou Edge, sur ordinateur.");
  report({ phase: "connect", phaseProgress: null, detail: "Choisissez le port USB de la carte" });
  const port = await nav.serial.requestPort({ filters: SERIAL_FILTERS });

  report({ phase: "connect", phaseProgress: 0.3, detail: "Lecture du firmware compilé" });
  const manifest = (await (await fetch(manifestUrl(jobId), { credentials: "include" })).json()) as {
    builds?: { chipFamily: string; parts: { path: string; offset: number }[] }[];
  };
  const build = manifest.builds?.[0];
  if (!build?.parts?.length) throw new Error("Manifest de flash vide : recompilez.");
  const fileArray: { data: Uint8Array; address: number }[] = [];
  for (const part of build.parts) {
    const response = await fetch(part.path, { credentials: "include" });
    if (!response.ok) throw new Error("Firmware introuvable sur le serveur.");
    fileArray.push({ data: new Uint8Array(await response.arrayBuffer()), address: part.offset });
  }

  const { ESPLoader, Transport } = await import("esptool-js");
  const transport = new Transport(port as never, false);
  const loader = new ESPLoader({ transport, baudrate: 115200, romBaudrate: 115200, terminal: quietTerminal } as never);
  try {
    report({ phase: "connect", phaseProgress: 0.6, detail: "Connexion à la puce (maintenez BOOT si rien ne se passe)" });
    await loader.main("default_reset");
    const chip = String(loader.chip?.CHIP_NAME || build.chipFamily);
    const family = /8266/.test(chip) ? "ESP8266" : "ESP32";
    if (family !== (build.chipFamily === "ESP8266" ? "ESP8266" : "ESP32")) {
      throw new Error(`Carte ${chip} branchée, firmware compilé pour ${build.chipFamily}.`);
    }
    report({ phase: "connect", phaseProgress: 1, detail: `Carte ${chip} détectée` });

    if (options.eraseAll) {
      report({ phase: "erase", phaseProgress: null, detail: "Effacement complet de la flash (10 à 30 s)" });
      await loader.eraseFlash();
    } else {
      report({ phase: "erase", phaseProgress: null, detail: "Effacement des zones à écrire" });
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
        const ratio = Math.min(1, (before + (total > 0 ? (written / total) * fileArray[fileIndex].data.length : 0)) / totalBytes);
        if (ratio >= 1 && fileIndex === fileArray.length - 1) {
          verifying = true;
          report({ phase: "verify", phaseProgress: null, detail: "Vérification MD5 de la flash" });
        } else if (!verifying) {
          report({ phase: "write", phaseProgress: ratio, detail: `Écriture ${Math.round(ratio * 100)} % · ${(totalBytes / 1024).toFixed(0)} Ko` });
        }
      },
    } as never);
    report({ phase: "verify", phaseProgress: 1, detail: "Firmware vérifié" });
    report({ phase: "reboot", phaseProgress: null, detail: "Redémarrage de la carte" });
    await loader.after("hard_reset");
    return { chip };
  } finally {
    await transport.disconnect().catch(() => undefined);
  }
}

/** OTA via le serveur, traduit en phases. */
export async function flashOtaFromJob(jobId: string, ip: string, report: Report): Promise<void> {
  report({ phase: "connect", phaseProgress: null, detail: `Connexion à ${ip}` });
  await runEsphomeOta(jobId, ip, (progress, message) => {
    if (progress < 5) report({ phase: "connect", phaseProgress: progress / 5, detail: message || `Connexion à ${ip}` });
    else if (progress <= 5 && /auth/i.test(message)) report({ phase: "erase", phaseProgress: null, detail: "Authentification et préparation de la flash" });
    else if (progress < 99) report({ phase: "write", phaseProgress: progress / 100, detail: `Envoi du firmware ${Math.round(progress)} %` });
    else report({ phase: "verify", phaseProgress: null, detail: "Vérification par la carte" });
  });
  report({ phase: "reboot", phaseProgress: null, detail: "La carte redémarre sur le nouveau firmware" });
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
