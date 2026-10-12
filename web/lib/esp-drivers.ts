import { t } from "../i18n";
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
  { vendorId: 0x303a, chip: "espressif", name: t("espDrivers.espressif_native_usb") },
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
    blurb: t("espDrivers.common_many_esp32_devkits"),
    links: {
      windows: {
        label: t("espDrivers.install_cp210x_windows"),
        href: "https://www.silabs.com/documents/public/software/CP210x_Windows_Drivers.zip",
      },
      mac: {
        label: t("espDrivers.install_cp210x_macos"),
        href: "https://www.silabs.com/developers/usb-to-uart-bridge-vcp-drivers",
      },
      linux: {
        label: t("espDrivers.cp210x_kernel_module_often_already"),
        href: "https://www.silabs.com/developers/usb-to-uart-bridge-vcp-drivers",
      },
    },
  },
  {
    chip: "ch340",
    name: "WCH CH340 / CH9102",
    blurb: t("espDrivers.very_common_nodemcu_budget_clones"),
    links: {
      windows: {
        label: t("espDrivers.download_ch341ser_windows"),
        href: "https://www.wch-ic.com/downloads/CH341SER_EXE.html",
      },
      mac: {
        label: t("espDrivers.download_ch34x_macos"),
        href: "https://www.wch-ic.com/downloads/CH341SER_MAC_ZIP.html",
      },
      linux: {
        label: t("espDrivers.ch341_module_often_already_there"),
        href: "https://www.wch-ic.com/downloads/CH341SER_LINUX_ZIP.html",
      },
    },
  },
  {
    chip: "ftdi",
    name: "FTDI VCP",
    blurb: t("espDrivers.some_high_end_dev_boards"),
    links: {
      windows: { label: t("espDrivers.ftdi_drivers_windows"), href: "https://ftdichip.com/drivers/vcp-drivers/" },
      mac: { label: t("espDrivers.ftdi_drivers_macos"), href: "https://ftdichip.com/drivers/vcp-drivers/" },
      linux: { label: t("espDrivers.ftdi_sio_module"), href: "https://ftdichip.com/drivers/vcp-drivers/" },
    },
  },
  {
    chip: "espressif",
    name: "USB Espressif (S2 / S3 / C3…)",
    blurb: t("espDrivers.built_usb_usually_no_driver"),
    links: {
      windows: {
        label: t("espDrivers.if_needed_espressif_usb_driver"),
        href: "https://dl.espressif.com/dl/idf-driver/idf-driver-esp32-usb-jtag-2021.zip",
      },
      mac: {
        label: t("espDrivers.usually_nothing_install_macos"),
        href: "https://docs.espressif.com/projects/esp-idf/en/latest/esp32s3/get-started/establish-serial-connection.html",
      },
      linux: {
        label: t("espDrivers.espressif_udev_rules"),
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
      return t("espDrivers.this_computer");
  }
}

export function chipFromVendor(vendorId?: number): { chip: DriverChip; name: string } {
  if (vendorId == null) return { chip: "unknown", name: t("espDrivers.usb_serial_port") };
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
    return { ok: false, reason: "unsupported", message: t("espDrivers.can_t_open_outside_browser") };
  }
  if (!window.isSecureContext) {
    return {
      ok: false,
      reason: "secure-context",
      message: t("espDrivers.usb_flashing_needs_secure_page"),
    };
  }
  const serial = (navigator as Navigator & { serial?: unknown }).serial;
  if (!serial) {
    return {
      ok: false,
      reason: "unsupported",
      message: t("espDrivers.use_chrome_edge_computer_usb"),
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
          t("espDrivers.no_serial_port_recognized_plug"),
      };
    }
    return {
      ok: false,
      reason: "error",
      message: err instanceof Error ? err.message : t("espDrivers.couldn_t_check_port"),
    };
  }
}

export function driverHint(chip: DriverChip, os: HostOs): string {
  if (chip === "espressif") {
    return t("espDrivers.espressif_usb_detected_usually_nothing");
  }
  if (os === "linux") {
    return t("espDrivers.linux_driver_often_already_kernel");
  }
  if (os === "mac" && chip === "ch340") {
    return t("espDrivers.macos_ch340_often_needs_wch");
  }
  if (os === "windows") {
    return t("espDrivers.windows_install_driver_then_plug");
  }
  return t("espDrivers.install_matching_driver_plug_board");
}
