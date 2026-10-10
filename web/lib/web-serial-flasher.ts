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
    throw new Error("Web Serial API non supportée dans ce navigateur");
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
    log("Demande d'accès au port série...");
    progress("connecting", 0, "Connexion au port série...");

    const port = await navigator.serial.requestPort({
      filters: [
        { usbVendorId: 0x10c4, usbProductId: 0xea60 }, // Silicon Labs CP210x
        { usbVendorId: 0x1a86, usbProductId: 0x7523 }, // CH340
        { usbVendorId: 0x0403, usbProductId: 0x6001 }, // FTDI
      ],
    });

    log("Port série ouvert");

    // Ouvrir le port
    await port.open({ baudRate });
    log(`Port configuré à ${baudRate} bauds`);

    // Importer esptool-js dynamiquement
    log("Chargement d'esptool-js...");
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
    progress("connecting", 10, "Connexion à l'ESP32...");
    const chip = await loader.main();
    log(`Détecté : ${chip}`);

    // Effacer la flash
    progress("erasing", 20, "Effacement de la flash...");
    await loader.eraseFlash();
    log("Flash effacée");

    // Écrire le firmware à l'adresse 0x1000 (bootloader + app)
    progress("writing", 40, "Écriture du firmware...");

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
        progress("writing", percent, `Écriture : ${written} / ${total} octets`);
      },
    });

    log("Firmware écrit avec succès");

    // Hard reset
    progress("done", 100, "Flash terminé ! Redémarrage de l'ESP32...");
    await loader.hardReset();

    log("ESP32 redémarré");

    // Fermer le port
    await port.close();
    log("Port série fermé");

    progress("done", 100, "Flash réussi !");
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    log(`Erreur : ${msg}`);
    progress("error", 0, `Erreur : ${msg}`);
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
    throw new Error("Web Serial API non supportée");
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
