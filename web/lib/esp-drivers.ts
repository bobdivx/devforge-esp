export type HostOs = "windows" | "mac" | "linux" | "android" | "ios" | "unknown";

export type DriverChip = "cp210x" | "ch340" | "ftdi" | "espressif" | "prolific" | "unknown";

export interface DriverPackage {
  chip: DriverChip;
  name: string;
  blurb: string;
  /** Liens d’installateur officiels — le navigateur ne peut pas installer lui-même. */
  links: Partial<Record<HostOs, { label: string; href: string }>>;
}

export interface SerialProbeOk {
  ok: true;
  chip: DriverChip;
  name: string;
  vendorId: number;
  productId?: number;
}

export interface SerialProbeFail {
  ok: false;
  reason: "unsupported" | "secure-context" | "cancelled" | "none" | "error";
  message: string;
}

export type SerialProbeResult = SerialProbeOk | SerialProbeFail;

const VENDOR_MAP: Array<{ vendorId: number; chip: DriverChip; name: string }> = [
  { vendorId: 0x10c4, chip: "cp210x", name: "Silicon Labs CP210x" },
  { vendorId: 0x1a86, chip: "ch340", name: "WCH CH340 / CH9102" },
  { vendorId: 0x0403, chip: "ftdi", name: "FTDI" },
  { vendorId: 0x303a, chip: "espressif", name: "Espressif USB natif" },
  { vendorId: 0x067b, chip: "prolific", name: "Prolific" },
  { vendorId: 0x1b4f, chip: "unknown", name: "SparkFun" },
  { vendorId: 0x2341, chip: "unknown", name: "Arduino" },
  { vendorId: 0x239a, chip: "unknown", name: "Adafruit" },
];

export const SERIAL_FILTERS = VENDOR_MAP.map((item) => ({ usbVendorId: item.vendorId }));

export const DRIVER_PACKAGES: DriverPackage[] = [
  {
    chip: "cp210x",
    name: "Silicon Labs CP210x",
    blurb: "Courant sur beaucoup d’ESP32 DevKit.",
    links: {
      windows: {
        label: "Installer CP210x (Windows)",
        href: "https://www.silabs.com/documents/public/software/CP210x_Windows_Drivers.zip",
      },
      mac: {
        label: "Installer CP210x (macOS)",
        href: "https://www.silabs.com/developers/usb-to-uart-bridge-vcp-drivers",
      },
      linux: {
        label: "Module noyau cp210x (souvent déjà présent)",
        href: "https://www.silabs.com/developers/usb-to-uart-bridge-vcp-drivers",
      },
    },
  },
  {
    chip: "ch340",
    name: "WCH CH340 / CH9102",
    blurb: "Très fréquent sur NodeMCU / clones économiques.",
    links: {
      windows: {
        label: "Télécharger CH341SER (Windows)",
        href: "https://www.wch-ic.com/downloads/CH341SER_EXE.html",
      },
      mac: {
        label: "Télécharger CH34x (macOS)",
        href: "https://www.wch-ic.com/downloads/CH341SER_MAC_ZIP.html",
      },
      linux: {
        label: "Module ch341 (souvent déjà présent)",
        href: "https://www.wch-ic.com/downloads/CH341SER_LINUX_ZIP.html",
      },
    },
  },
  {
    chip: "ftdi",
    name: "FTDI VCP",
    blurb: "Certaines cartes de développement haut de gamme.",
    links: {
      windows: { label: "Drivers FTDI (Windows)", href: "https://ftdichip.com/drivers/vcp-drivers/" },
      mac: { label: "Drivers FTDI (macOS)", href: "https://ftdichip.com/drivers/vcp-drivers/" },
      linux: { label: "Module ftdi_sio", href: "https://ftdichip.com/drivers/vcp-drivers/" },
    },
  },
  {
    chip: "espressif",
    name: "USB Espressif (S2 / S3 / C3…)",
    blurb: "USB intégré : en général aucun driver à installer.",
    links: {
      windows: {
        label: "Si besoin : USB driver Espressif",
        href: "https://dl.espressif.com/dl/idf-driver/idf-driver-esp32-usb-jtag-2021.zip",
      },
      mac: {
        label: "Souvent rien à installer sur macOS",
        href: "https://docs.espressif.com/projects/esp-idf/en/latest/esp32s3/get-started/establish-serial-connection.html",
      },
      linux: {
        label: "Règles udev Espressif",
        href: "https://docs.espressif.com/projects/esp-idf/en/latest/esp32/get-started/establish-serial-connection.html",
      },
    },
  },
];

export function detectHostOs(ua = typeof navigator !== "undefined" ? navigator.userAgent : ""): HostOs {
  const value = ua || "";
  if (/Android/i.test(value)) return "android";
  if (/iPhone|iPad|iPod/i.test(value)) return "ios";
  if (/Windows/i.test(value)) return "windows";
  if (/Mac OS X|Macintosh/i.test(value)) return "mac";
  if (/Linux|X11/i.test(value)) return "linux";
  return "unknown";
}

export function osLabel(os: HostOs): string {
  switch (os) {
    case "windows":
      return "Windows";
    case "mac":
      return "macOS";
    case "linux":
      return "Linux";
    case "android":
      return "Android";
    case "ios":
      return "iOS";
    default:
      return "cet ordinateur";
  }
}

export function chipFromVendor(vendorId?: number): { chip: DriverChip; name: string } {
  if (vendorId == null) return { chip: "unknown", name: "Port série USB" };
  const found = VENDOR_MAP.find((item) => item.vendorId === vendorId);
  return found ? { chip: found.chip, name: found.name } : { chip: "unknown", name: `USB 0x${vendorId.toString(16)}` };
}

export function packagesForOs(os: HostOs): Array<DriverPackage & { link?: { label: string; href: string } }> {
  const key: HostOs = os === "android" || os === "ios" || os === "unknown" ? "windows" : os;
  return DRIVER_PACKAGES.map((pack) => ({
    ...pack,
    link: pack.links[key] || pack.links.windows,
  }));
}

export function serialSupported(): { ok: true } | SerialProbeFail {
  if (typeof window === "undefined") {
    return { ok: false, reason: "unsupported", message: "Ouverture impossible hors navigateur." };
  }
  if (!window.isSecureContext) {
    return {
      ok: false,
      reason: "secure-context",
      message: "Le flash USB demande une page sécurisée (HTTPS).",
    };
  }
  const serial = (navigator as Navigator & { serial?: unknown }).serial;
  if (!serial) {
    return {
      ok: false,
      reason: "unsupported",
      message: "Utilisez Chrome ou Edge sur un ordinateur pour le flash USB.",
    };
  }
  return { ok: true };
}

interface BrowserSerialPort {
  getInfo: () => { usbVendorId?: number; usbProductId?: number };
}

interface BrowserSerial {
  getPorts: () => Promise<BrowserSerialPort[]>;
  requestPort: (options?: { filters?: Array<{ usbVendorId: number }> }) => Promise<BrowserSerialPort>;
}

function readPort(port: BrowserSerialPort): SerialProbeOk {
  const info = port.getInfo();
  const mapped = chipFromVendor(info.usbVendorId);
  return {
    ok: true,
    chip: mapped.chip,
    name: mapped.name,
    vendorId: info.usbVendorId ?? 0,
    productId: info.usbProductId,
  };
}

/** Vérifie un port déjà autorisé, sinon ouvre le sélecteur Chrome. */
export async function probeSerialPort(): Promise<SerialProbeResult> {
  const support = serialSupported();
  if (!support.ok) return support;
  const serial = (navigator as Navigator & { serial: BrowserSerial }).serial;
  try {
    const known = await serial.getPorts();
    if (known.length === 1) return readPort(known[0]);
    if (known.length > 1) {
      // Plusieurs ports déjà autorisés : on laisse l’opérateur choisir.
      const port = await serial.requestPort({ filters: SERIAL_FILTERS });
      return readPort(port);
    }
    const port = await serial.requestPort({ filters: SERIAL_FILTERS });
    return readPort(port);
  } catch (err) {
    if (err instanceof DOMException && err.name === "NotFoundError") {
      return {
        ok: false,
        reason: "cancelled",
        message:
          "Aucun port série reconnu. Branchez la carte, installez le driver USB si besoin, puis réessayez.",
      };
    }
    return {
      ok: false,
      reason: "error",
      message: err instanceof Error ? err.message : "Vérification du port impossible.",
    };
  }
}

export function driverHint(chip: DriverChip, os: HostOs): string {
  if (chip === "espressif") {
    return "USB Espressif détecté : en général rien à installer.";
  }
  if (os === "linux") {
    return "Sous Linux le driver est souvent déjà dans le noyau. Si le port manque, vérifiez les règles udev et le groupe dialout.";
  }
  if (os === "mac" && chip === "ch340") {
    return "Sur macOS, le CH340 demande souvent l’installateur WCH, puis un redémarrage.";
  }
  if (os === "windows") {
    return "Sous Windows, installez le driver puis rebranchez l’USB avant de revérifier.";
  }
  return "Installez le driver correspondant, rebranchez la carte, puis revérifiez.";
}
