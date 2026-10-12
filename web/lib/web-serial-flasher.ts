import { t } from "../i18n";
/**
 * Web Serial Flasher pour ESP32
 * Permet de flasher l'ESP32 directement depuis le navigateur via USB
 * 
 * Utilise esptool-js : https://github.com/espressif/esptool-js
 */

export interface FlashProgress {
  stage: "connecting" | "erasing" | "writing" | "verifying" | "done" | "error";
  percent: number;
  message: string;
}

export interface FlashOptions {
  baudRate?: number;
  onProgress?: (progress: FlashProgress) => void;
  onLog?: (message: string) => void;
}

/**
 * Vérifier si Web Serial est supporté
 */
export function isWebSerialSupported(): boolean {
  return "serial" in navigator;
}

/**
 * Flasher un firmware sur ESP32
 */
export async function flashESP32(
  firmwareBin: ArrayBuffer,
  options: FlashOptions = {},
): Promise<void> {
  const { baudRate = 115200, onProgress, onLog } = options;

  if (!isWebSerialSupported()) {
    throw new Error(t("webSerialFlasher.web_serial_api_not_supported_2"));
  }

  const log = (msg: string) => {
    console.log(`[WebSerial] ${msg}`);
    onLog?.(msg);
  };

  const progress = (stage: FlashProgress["stage"], percent: number, message: string) => {
    onProgress?.({ stage, percent, message });
  };

  try {
    // Demander au user de sélectionner le port série
    log(t("webSerialFlasher.requesting_serial_port_access"));
    progress("connecting", 0, t("webSerialFlasher.connecting_serial_port"));

    const port = await navigator.serial.requestPort({
      filters: [
        { usbVendorId: 0x10c4, usbProductId: 0xea60 }, // Silicon Labs CP210x
        { usbVendorId: 0x1a86, usbProductId: 0x7523 }, // CH340
        { usbVendorId: 0x0403, usbProductId: 0x6001 }, // FTDI
      ],
    });

    log(t("webSerialFlasher.serial_port_open"));

    // Ouvrir le port
    await port.open({ baudRate });
    log(t("webSerialFlasher.port_set_baud", { baudRate }));

    // Importer esptool-js dynamiquement
    log(t("webSerialFlasher.loading_esptool_js"));
    const { ESPLoader, Transport } = await import("esptool-js");

    // Créer le transport
    const transport = new Transport(port);
    const loader = new ESPLoader({
      transport,
      baudrate: baudRate,
      terminal: {
        clean: () => {},
        writeLine: (line: string) => log(line),
        write: (text: string) => log(text),
      },
    });

    // Se connecter à l'ESP32
    progress("connecting", 10, t("webSerialFlasher.connecting_esp32"));
    const chip = await loader.main();
    log(t("webSerialFlasher.detected", { chip }));

    // Effacer la flash
    progress("erasing", 20, t("webSerialFlasher.erasing_flash"));
    await loader.eraseFlash();
    log(t("webSerialFlasher.flash_erased"));

    // Écrire le firmware à l'adresse 0x1000 (bootloader + app)
    progress("writing", 40, t("webSerialFlasher.writing_firmware"));

    const fileArray = [
      {
        data: new Uint8Array(firmwareBin),
        address: 0x1000,
      },
    ];

    await loader.writeFlash({
      fileArray,
      flashSize: "keep",
      eraseAll: false,
      compress: true,
      reportProgress: (fileIndex: number, written: number, total: number) => {
        const percent = 40 + Math.round((written / total) * 40);
        progress("writing", percent, t("webSerialFlasher.writing_bytes", { written, total }));
      },
    });

    log(t("webSerialFlasher.firmware_written_successfully"));

    // Hard reset
    progress("done", 100, t("webSerialFlasher.flash_done_rebooting_esp32"));
    await loader.hardReset();

    log(t("webSerialFlasher.esp32_rebooted"));

    // Fermer le port
    await port.close();
    log(t("webSerialFlasher.serial_port_closed"));

    progress("done", 100, t("webSerialFlasher.flash_succeeded"));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    log(t("webSerialFlasher.error", { msg }));
    progress("error", 0, t("webSerialFlasher.error", { msg }));
    throw error;
  }
}

/**
 * Moniteur série simple (lecture des logs)
 */
export async function openSerialMonitor(
  onData: (data: string) => void,
  baudRate = 115200,
): Promise<() => void> {
  if (!isWebSerialSupported()) {
    throw new Error(t("webSerialFlasher.web_serial_api_not_supported"));
  }

  const port = await navigator.serial.requestPort();
  await port.open({ baudRate });

  const reader = port.readable?.getReader();
  const decoder = new TextDecoder();

  let running = true;

  const readLoop = async () => {
    if (!reader) return;

    while (running) {
      try {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          const text = decoder.decode(value, { stream: true });
          onData(text);
        }
      } catch (error) {
        console.error("Erreur lecture série:", error);
        break;
      }
    }
  };

  void readLoop();

  // Retourner fonction de fermeture
  return async () => {
    running = false;
    if (reader) {
      await reader.cancel();
      reader.releaseLock();
    }
    await port.close();
  };
}
