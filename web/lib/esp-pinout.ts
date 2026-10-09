/**
 * Pinouts fidèles (silkscreen) pour schémas de câblage.
 * La carte physique se choisit (30 broches ≠ 38 broches) : voir esp-boards.
 */
import { resolveVariant, type BoardVariantId } from "./esp-boards";
import type { BoardKind } from "./esp-wiring";
import type { WireRole } from "./esp-components";

export type { BoardPad, RailKind } from "./esp-boards";
import type { BoardPad } from "./esp-boards";

export type BoardRef = BoardKind | BoardVariantId;

export function padsForBoard(board: BoardRef): BoardPad[] {
  return resolveVariant(board).pads;
}

export function findGpioPad(board: BoardRef, gpio: number): BoardPad | undefined {
  return padsForBoard(board).find((p) => p.gpio === gpio);
}

export function findRailPad(board: BoardRef, rail: "3v3" | "5v" | "gnd"): BoardPad | undefined {
  return padsForBoard(board).find((p) => p.rail === rail);
}

/** Rôle fil → pad carte. */
export function resolvePadForRole(
  board: BoardRef,
  role: WireRole,
  gpio?: number,
): BoardPad | undefined {
  if (role === "vcc") return findRailPad(board, "3v3");
  if (role === "gnd") return findRailPad(board, "gnd");
  if (gpio != null) return findGpioPad(board, gpio);
  return undefined;
}

/** Alim 5V explicite (label contient 5V / Vin). */
export function resolvePowerPad(board: BoardRef, label: string): BoardPad | undefined {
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

export function layoutMetrics(board: BoardRef): LayoutMetrics {
  const variant = resolveVariant(board);
  const pads = variant.pads;
  const maxRow = Math.max(...pads.map((p) => p.row));
  const compact = variant.family === "ESP8266";
  const rowPitch = compact ? 18 : 14;
  const boardY = 28;
  const firstRowY = boardY + 28;
  const boardH = firstRowY - boardY + maxRow * rowPitch + 36;
  const boardW = compact ? 160 : 172;
  return {
    boardX: 48,
    boardY,
    boardW,
    boardH,
    rowPitch,
    padW: 16,
    padH: 10,
    leftPadX: 48 - 8,
    rightPadX: 48 + boardW - 8,
    firstRowY,
    usbW: 52,
    usbH: 16,
  };
}

export function padCenter(board: BoardRef, pad: BoardPad): { x: number; y: number } {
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
