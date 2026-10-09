/**
 * Cartes physiques DevForgeESP.
 *
 * La puce (ESP32 / ESP8266) se lit en USB. Le brochage du connecteur, non :
 * un WROOM-32B peut être monté en DevKit V1 30 broches ou en DevKitC 38 broches.
 * L’ordre des pastilles est donc un catalogue curaté (silkscreen), pas une
 * détection. Les capacités GPIO (ADC, strap, flash) viennent de la datasheet
 * Espressif ; l’ordre physique vient des nomenclatures de cartes courantes.
 */
import type { BoardKind } from "./esp-wiring";

export type RailKind = "3v3" | "5v" | "gnd" | "gpio";

export interface BoardPad {
  id: string;
  silk: string;
  side: "left" | "right";
  row: number;
  rail: RailKind;
  gpio?: number;
}

export type BoardVariantId =
  | "esp32-devkit-v1-30"
  | "esp32-devkitc-38"
  | "esp8266-nodemcu"
  | "esp8266-d1-mini";

export interface BoardVariant {
  id: BoardVariantId;
  family: BoardKind;
  title: string;
  subtitle: string;
  /** Modules compatibles (silkscreen module, pas la carte). */
  modules: string[];
  source: string;
  pads: BoardPad[];
}

function gpio(
  id: string,
  silk: string,
  side: "left" | "right",
  row: number,
  n: number,
): BoardPad {
  return { id, silk, side, row, rail: "gpio", gpio: n };
}

function rail(
  id: string,
  silk: string,
  side: "left" | "right",
  row: number,
  kind: RailKind,
): BoardPad {
  return { id, silk, side, row, rail: kind };
}

/**
 * ESP32 DevKit V1 / NodeMCU-32S, 30 broches, USB en bas.
 * Ordre fourni pour l’ESP32-WROOM-32B (sérigraphie Dxx / RXx / TXx).
 * Gauche haut→bas : EN…VIN. Droite haut→bas : 3V3…D23.
 */
const ESP32_DEVKIT_V1_30: BoardPad[] = [
  rail("en", "EN", "left", 0, "gpio"),
  gpio("gpio36", "VP", "left", 1, 36),
  gpio("gpio39", "VN", "left", 2, 39),
  gpio("gpio34", "D34", "left", 3, 34),
  gpio("gpio35", "D35", "left", 4, 35),
  gpio("gpio32", "D32", "left", 5, 32),
  gpio("gpio33", "D33", "left", 6, 33),
  gpio("gpio25", "D25", "left", 7, 25),
  gpio("gpio26", "D26", "left", 8, 26),
  gpio("gpio27", "D27", "left", 9, 27),
  gpio("gpio14", "D14", "left", 10, 14),
  gpio("gpio12", "D12", "left", 11, 12),
  gpio("gpio13", "D13", "left", 12, 13),
  rail("gnd_l", "GND", "left", 13, "gnd"),
  rail("vin", "VIN", "left", 14, "5v"),
  rail("3v3", "3V3", "right", 0, "3v3"),
  rail("gnd_r", "GND", "right", 1, "gnd"),
  gpio("gpio15", "D15", "right", 2, 15),
  gpio("gpio2", "D2", "right", 3, 2),
  gpio("gpio4", "D4", "right", 4, 4),
  gpio("gpio16", "RX2", "right", 5, 16),
  gpio("gpio17", "TX2", "right", 6, 17),
  gpio("gpio5", "D5", "right", 7, 5),
  gpio("gpio18", "D18", "right", 8, 18),
  gpio("gpio19", "D19", "right", 9, 19),
  gpio("gpio21", "D21", "right", 10, 21),
  gpio("gpio3", "RX0", "right", 11, 3),
  gpio("gpio1", "TX0", "right", 12, 1),
  gpio("gpio22", "D22", "right", 13, 22),
  gpio("gpio23", "D23", "right", 14, 23),
];

/** Espressif ESP32-DevKitC / clones 38 broches. GPIO0 sorti, GND multiples. */
const ESP32_DEVKITC_38: BoardPad[] = [
  rail("3v3", "3V3", "left", 0, "3v3"),
  rail("en", "EN", "left", 1, "gpio"),
  gpio("gpio36", "VP", "left", 2, 36),
  gpio("gpio39", "VN", "left", 3, 39),
  gpio("gpio34", "34", "left", 4, 34),
  gpio("gpio35", "35", "left", 5, 35),
  gpio("gpio32", "32", "left", 6, 32),
  gpio("gpio33", "33", "left", 7, 33),
  gpio("gpio25", "25", "left", 8, 25),
  gpio("gpio26", "26", "left", 9, 26),
  gpio("gpio27", "27", "left", 10, 27),
  gpio("gpio14", "14", "left", 11, 14),
  gpio("gpio12", "12", "left", 12, 12),
  rail("gnd_l", "GND", "left", 13, "gnd"),
  gpio("gpio13", "13", "left", 14, 13),
  rail("vin", "VIN", "right", 0, "5v"),
  rail("gnd_r0", "GND", "right", 1, "gnd"),
  gpio("gpio23", "23", "right", 2, 23),
  gpio("gpio22", "22", "right", 3, 22),
  gpio("gpio1", "TX", "right", 4, 1),
  gpio("gpio3", "RX", "right", 5, 3),
  gpio("gpio21", "21", "right", 6, 21),
  rail("gnd_r1", "GND", "right", 7, "gnd"),
  gpio("gpio19", "19", "right", 8, 19),
  gpio("gpio18", "18", "right", 9, 18),
  gpio("gpio5", "5", "right", 10, 5),
  gpio("gpio17", "17", "right", 11, 17),
  gpio("gpio16", "16", "right", 12, 16),
  gpio("gpio4", "4", "right", 13, 4),
  gpio("gpio0", "0", "right", 14, 0),
  gpio("gpio2", "2", "right", 15, 2),
  gpio("gpio15", "15", "right", 16, 15),
  rail("gnd_r2", "GND", "right", 17, "gnd"),
];

const ESP8266_NODEMCU: BoardPad[] = [
  rail("3v3", "3V", "left", 0, "3v3"),
  rail("gnd_l", "G", "left", 1, "gnd"),
  gpio("gpio16", "D0", "left", 2, 16),
  gpio("gpio5", "D1", "left", 3, 5),
  gpio("gpio4", "D2", "left", 4, 4),
  gpio("gpio0", "D3", "left", 5, 0),
  gpio("gpio2", "D4", "left", 6, 2),
  rail("gnd_l2", "G", "left", 7, "gnd"),
  gpio("adc", "A0", "left", 8, 17),
  rail("vin", "Vin", "right", 0, "5v"),
  rail("gnd_r", "G", "right", 1, "gnd"),
  gpio("gpio14", "D5", "right", 2, 14),
  gpio("gpio12", "D6", "right", 3, 12),
  gpio("gpio13", "D7", "right", 4, 13),
  gpio("gpio15", "D8", "right", 5, 15),
  gpio("gpio3", "RX", "right", 6, 3),
  gpio("gpio1", "TX", "right", 7, 1),
];

/** Wemos D1 mini — USB à gauche, pastilles haut→bas. */
const ESP8266_D1_MINI: BoardPad[] = [
  rail("rst", "RST", "left", 0, "gpio"),
  gpio("adc", "A0", "left", 1, 17),
  gpio("gpio16", "D0", "left", 2, 16),
  gpio("gpio14", "D5", "left", 3, 14),
  gpio("gpio12", "D6", "left", 4, 12),
  gpio("gpio13", "D7", "left", 5, 13),
  gpio("gpio15", "D8", "left", 6, 15),
  rail("3v3", "3V3", "left", 7, "3v3"),
  gpio("gpio1", "TX", "right", 0, 1),
  gpio("gpio3", "RX", "right", 1, 3),
  gpio("gpio5", "D1", "right", 2, 5),
  gpio("gpio4", "D2", "right", 3, 4),
  gpio("gpio0", "D3", "right", 4, 0),
  gpio("gpio2", "D4", "right", 5, 2),
  rail("gnd", "GND", "right", 6, "gnd"),
  rail("vin", "5V", "right", 7, "5v"),
];

export const BOARD_VARIANTS: BoardVariant[] = [
  {
    id: "esp32-devkit-v1-30",
    family: "ESP32",
    title: "DevKit V1 · 30 broches",
    subtitle: "DOIT / NodeMCU-32S · ESP32-WROOM-32 / 32B. GPIO0 non sorti.",
    modules: ["ESP32-WROOM-32", "ESP32-WROOM-32B", "ESP32-WROOM-32D"],
    source: "Silkscreen WROOM-32B (EN, VP, D34… RX2/TX2, RX0/TX0)",
    pads: ESP32_DEVKIT_V1_30,
  },
  {
    id: "esp32-devkitc-38",
    family: "ESP32",
    title: "DevKitC · 38 broches",
    subtitle: "Espressif DevKitC et clones 38 pins. GPIO0 sorti.",
    modules: ["ESP32-WROOM-32", "ESP32-WROOM-32E", "ESP32-WROVER"],
    source: "Nomenclature DevKitC (3V3/EN à gauche, VIN à droite, USB bas)",
    pads: ESP32_DEVKITC_38,
  },
  {
    id: "esp8266-nodemcu",
    family: "ESP8266",
    title: "NodeMCU",
    subtitle: "Carte large, sérigraphie D0–D8.",
    modules: ["ESP-12E", "ESP-12F"],
    source: "NodeMCU v2/v3",
    pads: ESP8266_NODEMCU,
  },
  {
    id: "esp8266-d1-mini",
    family: "ESP8266",
    title: "D1 mini",
    subtitle: "Wemos / LOLIN D1 mini.",
    modules: ["ESP-12F"],
    source: "Wemos D1 mini",
    pads: ESP8266_D1_MINI,
  },
];

export const DEFAULT_VARIANT: Record<BoardKind, BoardVariantId> = {
  ESP32: "esp32-devkit-v1-30",
  ESP8266: "esp8266-nodemcu",
};

export function variantById(id: string | null | undefined): BoardVariant | undefined {
  return BOARD_VARIANTS.find((item) => item.id === id);
}

export function variantsFor(family: BoardKind): BoardVariant[] {
  return BOARD_VARIANTS.filter((item) => item.family === family);
}

export function resolveVariant(board: BoardKind | BoardVariantId): BoardVariant {
  const found = variantById(board);
  if (found) return found;
  const family: BoardKind = board === "ESP8266" ? "ESP8266" : "ESP32";
  return variantById(DEFAULT_VARIANT[family]) ?? BOARD_VARIANTS[0];
}

/** GPIO réellement sortis sur le connecteur (schéma + liste de broches). */
export function exposedGpios(board: BoardKind | BoardVariantId): number[] {
  return resolveVariant(board)
    .pads.filter((pad) => pad.gpio != null)
    .map((pad) => pad.gpio as number);
}
