/**
 * Pinouts fidèles (silkscreen) pour schémas de câblage.
 * ESP32-DevKitC / DevKit V1 · NodeMCU ESP8266 (labels D0–D8).
 */
import type { BoardKind } from "./esp-wiring";
import type { WireRole } from "./esp-components";

export type RailKind = "3v3" | "5v" | "gnd" | "gpio";

export interface BoardPad {
  /** Identifiant stable (ex. gpio4, 3v3, gnd1). */
  id: string;
  /** Libellé silkscreen. */
  silk: string;
  side: "left" | "right";
  /** Index 0 = haut du connecteur. */
  row: number;
  rail: RailKind;
  /** Numéro GPIO si applicable. */
  gpio?: number;
}

/** ESP32 DevKit V1 — vue dessus, USB en bas. */
export const ESP32_DEVKIT_PADS: BoardPad[] = [
  // Colonne gauche (haut → bas)
  { id: "3v3", silk: "3V3", side: "left", row: 0, rail: "3v3" },
  { id: "en", silk: "EN", side: "left", row: 1, rail: "gpio" },
  { id: "gpio36", silk: "VP", side: "left", row: 2, rail: "gpio", gpio: 36 },
  { id: "gpio39", silk: "VN", side: "left", row: 3, rail: "gpio", gpio: 39 },
  { id: "gpio34", silk: "34", side: "left", row: 4, rail: "gpio", gpio: 34 },
  { id: "gpio35", silk: "35", side: "left", row: 5, rail: "gpio", gpio: 35 },
  { id: "gpio32", silk: "32", side: "left", row: 6, rail: "gpio", gpio: 32 },
  { id: "gpio33", silk: "33", side: "left", row: 7, rail: "gpio", gpio: 33 },
  { id: "gpio25", silk: "25", side: "left", row: 8, rail: "gpio", gpio: 25 },
  { id: "gpio26", silk: "26", side: "left", row: 9, rail: "gpio", gpio: 26 },
  { id: "gpio27", silk: "27", side: "left", row: 10, rail: "gpio", gpio: 27 },
  { id: "gpio14", silk: "14", side: "left", row: 11, rail: "gpio", gpio: 14 },
  { id: "gpio12", silk: "12", side: "left", row: 12, rail: "gpio", gpio: 12 },
  { id: "gnd_l", silk: "GND", side: "left", row: 13, rail: "gnd" },
  { id: "gpio13", silk: "13", side: "left", row: 14, rail: "gpio", gpio: 13 },
  // Colonne droite (haut → bas) — USB bas
  { id: "vin", silk: "VIN", side: "right", row: 0, rail: "5v" },
  { id: "gnd_r0", silk: "GND", side: "right", row: 1, rail: "gnd" },
  { id: "gpio23", silk: "23", side: "right", row: 2, rail: "gpio", gpio: 23 },
  { id: "gpio22", silk: "22", side: "right", row: 3, rail: "gpio", gpio: 22 },
  { id: "gpio1", silk: "TX", side: "right", row: 4, rail: "gpio", gpio: 1 },
  { id: "gpio3", silk: "RX", side: "right", row: 5, rail: "gpio", gpio: 3 },
  { id: "gpio21", silk: "21", side: "right", row: 6, rail: "gpio", gpio: 21 },
  { id: "gnd_r1", silk: "GND", side: "right", row: 7, rail: "gnd" },
  { id: "gpio19", silk: "19", side: "right", row: 8, rail: "gpio", gpio: 19 },
  { id: "gpio18", silk: "18", side: "right", row: 9, rail: "gpio", gpio: 18 },
  { id: "gpio5", silk: "5", side: "right", row: 10, rail: "gpio", gpio: 5 },
  { id: "gpio17", silk: "17", side: "right", row: 11, rail: "gpio", gpio: 17 },
  { id: "gpio16", silk: "16", side: "right", row: 12, rail: "gpio", gpio: 16 },
  { id: "gpio4", silk: "4", side: "right", row: 13, rail: "gpio", gpio: 4 },
  { id: "gpio0", silk: "0", side: "right", row: 14, rail: "gpio", gpio: 0 },
  { id: "gpio2", silk: "2", side: "right", row: 15, rail: "gpio", gpio: 2 },
  { id: "gpio15", silk: "15", side: "right", row: 16, rail: "gpio", gpio: 15 },
  { id: "gnd_r2", silk: "GND", side: "right", row: 17, rail: "gnd" },
];

/** NodeMCU ESP8266 — labels D0–D8. */
export const ESP8266_NODEMCU_PADS: BoardPad[] = [
  // Gauche
  { id: "3v3", silk: "3V", side: "left", row: 0, rail: "3v3" },
  { id: "gnd_l", silk: "G", side: "left", row: 1, rail: "gnd" },
  { id: "gpio16", silk: "D0", side: "left", row: 2, rail: "gpio", gpio: 16 },
  { id: "gpio5", silk: "D1", side: "left", row: 3, rail: "gpio", gpio: 5 },
  { id: "gpio4", silk: "D2", side: "left", row: 4, rail: "gpio", gpio: 4 },
  { id: "gpio0", silk: "D3", side: "left", row: 5, rail: "gpio", gpio: 0 },
  { id: "gpio2", silk: "D4", side: "left", row: 6, rail: "gpio", gpio: 2 },
  { id: "gnd_l2", silk: "G", side: "left", row: 7, rail: "gnd" },
  { id: "adc", silk: "A0", side: "left", row: 8, rail: "gpio", gpio: 17 },
  // Droite
  { id: "vin", silk: "Vin", side: "right", row: 0, rail: "5v" },
  { id: "gnd_r", silk: "G", side: "right", row: 1, rail: "gnd" },
  { id: "gpio14", silk: "D5", side: "right", row: 2, rail: "gpio", gpio: 14 },
  { id: "gpio12", silk: "D6", side: "right", row: 3, rail: "gpio", gpio: 12 },
  { id: "gpio13", silk: "D7", side: "right", row: 4, rail: "gpio", gpio: 13 },
  { id: "gpio15", silk: "D8", side: "right", row: 5, rail: "gpio", gpio: 15 },
  { id: "gpio3", silk: "RX", side: "right", row: 6, rail: "gpio", gpio: 3 },
  { id: "gpio1", silk: "TX", side: "right", row: 7, rail: "gpio", gpio: 1 },
];

export function padsForBoard(board: BoardKind): BoardPad[] {
  return board === "ESP8266" ? ESP8266_NODEMCU_PADS : ESP32_DEVKIT_PADS;
}

export function findGpioPad(board: BoardKind, gpio: number): BoardPad | undefined {
  return padsForBoard(board).find((p) => p.gpio === gpio);
}

export function findRailPad(board: BoardKind, rail: "3v3" | "5v" | "gnd"): BoardPad | undefined {
  return padsForBoard(board).find((p) => p.rail === rail);
}

/** Rôle fil → pad carte. */
export function resolvePadForRole(
  board: BoardKind,
  role: WireRole,
  gpio?: number,
): BoardPad | undefined {
  if (role === "vcc") {
    // Modules 5V (MH-Z19, PMS, servo) → VIN ; sinon 3V3
    return findRailPad(board, "3v3");
  }
  if (role === "gnd") return findRailPad(board, "gnd");
  if (gpio != null) return findGpioPad(board, gpio);
  return undefined;
}

/** Alim 5V explicite (label contient 5V / Vin). */
export function resolvePowerPad(board: BoardKind, label: string): BoardPad | undefined {
  if (/5\s*v|vin/i.test(label)) return findRailPad(board, "5v");
  if (/3\s*v|vdd|vcc/i.test(label)) return findRailPad(board, "3v3");
  return findRailPad(board, "3v3");
}

export interface LayoutMetrics {
  boardX: number;
  boardY: number;
  boardW: number;
  boardH: number;
  rowPitch: number;
  padW: number;
  padH: number;
  leftPadX: number;
  rightPadX: number;
  firstRowY: number;
  usbW: number;
  usbH: number;
}

export function layoutMetrics(board: BoardKind): LayoutMetrics {
  const pads = padsForBoard(board);
  const maxRow = Math.max(...pads.map((p) => p.row));
  const rowPitch = board === "ESP8266" ? 18 : 14;
  const boardY = 28;
  const firstRowY = boardY + 28;
  const boardH = firstRowY - boardY + maxRow * rowPitch + 36;
  return {
    boardX: 48,
    boardY,
    boardW: board === "ESP8266" ? 160 : 172,
    boardH,
    rowPitch,
    padW: 16,
    padH: 10,
    leftPadX: 48 - 8,
    rightPadX: 48 + (board === "ESP8266" ? 160 : 172) - 8,
    firstRowY,
    usbW: 52,
    usbH: 16,
  };
}

export function padCenter(board: BoardKind, pad: BoardPad): { x: number; y: number } {
  const m = layoutMetrics(board);
  const y = m.firstRowY + pad.row * m.rowPitch + m.padH / 2;
  if (pad.side === "left") return { x: m.leftPadX + m.padW / 2, y };
  return { x: m.rightPadX + m.padW / 2, y };
}

export const WIRE_COLORS: Record<WireRole, string> = {
  vcc: "#c2410c",
  gnd: "#1e293b",
  data: "#0d6e63",
  sda: "#0284c7",
  scl: "#7c3aed",
  tx: "#b45309",
  rx: "#0f766e",
  signal: "#0d6e63",
  pwm: "#be123c",
  cs: "#64748b",
};
