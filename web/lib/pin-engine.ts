/**
 * Moteur de broches générique (ESP32, ESP32-S3, ESP32-C3, ESP8266) : suggère des GPIO libres
 * selon le rôle et signale les contraintes (entrée seule, strapping, flash, ADC2 + Wi-Fi, UART0).
 */
import type { EsphomeModel } from "./esphome-model";
import { usedGpios } from "./esphome-model";
import { t } from "../i18n";

export type PinRole = "output" | "input" | "analog" | "pwm" | "sda" | "scl" | "uart_tx" | "uart_rx" | "onewire" | "spi_clk" | "spi_mosi" | "spi_miso" | "cs" | "any";

export interface ChipProfile {
  id: "ESP32" | "ESP32S3" | "ESP32C3" | "ESP8266";
  label: string;
  /** Ordre de préférence des broches polyvalentes. */
  preferred: number[];
  inputOnly: number[];
  strapping: number[];
  flash: number[];
  uart0: number[];
  adc1: number[];
  adc2: number[];
  noPwm?: number[];
  defaults: { sda: number; scl: number; uart_rx: number; uart_tx: number; spi_clk: number; spi_mosi: number; spi_miso: number };
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

export const CHIPS: Record<ChipProfile["id"], ChipProfile> = {
  ESP32: {
    id: "ESP32",
    label: "ESP32",
    preferred: [4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33, 5, 15, 2, 12, 0],
    inputOnly: [34, 35, 36, 39],
    strapping: [0, 2, 5, 12, 15],
    flash: range(6, 11),
    uart0: [1, 3],
    adc1: range(32, 39),
    adc2: [0, 2, 4, 12, 13, 14, 15, 25, 26, 27],
    defaults: { sda: 21, scl: 22, uart_rx: 16, uart_tx: 17, spi_clk: 18, spi_mosi: 23, spi_miso: 19 },
  },
  ESP32S3: {
    id: "ESP32S3",
    label: "ESP32-S3",
    preferred: [4, 5, 6, 7, 15, 16, 17, 18, 8, 9, 10, 11, 12, 13, 14, 1, 2, 21, 38, 39, 40, 41, 42, 47, 48],
    inputOnly: [],
    strapping: [0, 3, 45, 46],
    flash: range(26, 32),
    uart0: [43, 44],
    adc1: range(1, 10),
    adc2: range(11, 20),
    defaults: { sda: 8, scl: 9, uart_rx: 18, uart_tx: 17, spi_clk: 12, spi_mosi: 11, spi_miso: 13 },
  },
  ESP32C3: {
    id: "ESP32C3",
    label: "ESP32-C3",
    preferred: [4, 5, 6, 7, 10, 3, 1, 0, 2, 8, 9],
    inputOnly: [],
    strapping: [2, 8, 9],
    flash: range(12, 17),
    uart0: [20, 21],
    adc1: range(0, 4),
    adc2: [5],
    defaults: { sda: 5, scl: 6, uart_rx: 7, uart_tx: 10, spi_clk: 4, spi_mosi: 6, spi_miso: 5 },
  },
  ESP8266: {
    id: "ESP8266",
    label: "ESP8266",
    preferred: [4, 5, 12, 13, 14, 16, 0, 2, 15],
    inputOnly: [],
    strapping: [0, 2, 15],
    flash: range(6, 11),
    uart0: [1, 3],
    adc1: [17],
    adc2: [],
    noPwm: [16],
    defaults: { sda: 4, scl: 5, uart_rx: 13, uart_tx: 15, spi_clk: 14, spi_mosi: 13, spi_miso: 12 },
  },
};

export function chipOf(model: Pick<EsphomeModel, "platform" | "variant"> | null | undefined, fallback: string = "ESP32"): ChipProfile {
  const v = String(model?.variant || (model?.platform === "esp8266" ? "ESP8266" : fallback)).toUpperCase().replace(/-/g, "");
  if (v.includes("8266")) return CHIPS.ESP8266;
  if (v.includes("S3")) return CHIPS.ESP32S3;
  if (v.includes("C3")) return CHIPS.ESP32C3;
  return CHIPS.ESP32;
}

/** Avertissements en français pour une broche et un rôle. */
export function pinWarnings(chip: ChipProfile, gpio: number, role: PinRole = "any"): string[] {
  const w: string[] = [];
  if (chip.flash.includes(gpio)) w.push(t("pinEngine.reserved_flash_memory_don_t"));
  if (chip.uart0.includes(gpio)) w.push(t("pinEngine.uart0_logs_usb_flashing"));
  if (chip.strapping.includes(gpio)) w.push(t("pinEngine.boot_strapping_pin_its_state"));
  if (chip.inputOnly.includes(gpio) && !["input", "analog", "uart_rx", "spi_miso"].includes(role)) w.push(t("pinEngine.input_only_no_output_no"));
  if (role === "analog" && !chip.adc1.includes(gpio)) w.push(chip.adc2.includes(gpio) ? t("pinEngine.adc2_unusable_while_wi_fi") : t("pinEngine.no_analog_input"));
  if (role === "pwm" && chip.noPwm?.includes(gpio)) w.push(t("pinEngine.no_pwm_pin"));
  if (chip.id === "ESP8266" && gpio === 17 && role !== "analog") w.push(t("pinEngine.a0_analog_input_only"));
  return w;
}

function candidates(chip: ChipProfile, role: PinRole): number[] {
  if (role === "analog") return [...chip.adc1];
  const base = role === "input" || role === "uart_rx" || role === "spi_miso" ? [...chip.preferred, ...chip.inputOnly] : chip.preferred;
  return base.filter((g) => !chip.flash.includes(g) && !chip.uart0.includes(g));
}

/**
 * GPIO libres classés pour un rôle : d'abord ceux sans avertissement, puis les autres.
 * `taken` complète les broches déjà utilisées par le YAML.
 */
export function suggestPins(chip: ChipProfile, role: PinRole, taken: Iterable<number> = [], count = 1): number[] {
  const used = new Set(taken);
  const defaults = chip.defaults as Record<string, number>;
  const out: number[] = [];
  const pref = defaults[role];
  const list = [...(pref != null ? [pref] : []), ...candidates(chip, role)].filter((g, i, all) => all.indexOf(g) === i && !used.has(g));
  const clean = list.filter((g) => pinWarnings(chip, g, role).length === 0);
  const rest = list.filter((g) => !clean.includes(g));
  for (const g of [...clean, ...rest]) {
    if (out.length >= count) break;
    out.push(g);
  }
  return out;
}

/** Rôle probable d'une clé de broche ESPHome. */
export function roleOfPinKey(key: string, domain = "", platform = ""): PinRole {
  const k = key.toLowerCase();
  if (k === "sda") return "sda";
  if (k === "scl") return "scl";
  if (k === "tx_pin") return "uart_tx";
  if (k === "rx_pin") return "uart_rx";
  if (k === "clk_pin" && domain === "spi") return "spi_clk";
  if (k === "mosi_pin") return "spi_mosi";
  if (k === "miso_pin") return "spi_miso";
  if (k === "cs_pin") return "cs";
  if (platform === "adc" || k.includes("adc")) return "analog";
  if (["binary_sensor", "sensor", "remote_receiver"].includes(domain) || /echo|dout|data_in|input/.test(k)) return "input";
  if (/ledc|pwm/.test(platform) || platform === "ledc" || platform === "esp8266_pwm") return "pwm";
  if (["switch", "output", "light", "remote_transmitter", "fan"].includes(domain)) return "output";
  return "any";
}

/** Conflits et avertissements d'un modèle (broche partagée hors bus, contraintes de la puce). */
export function checkModelPins(model: EsphomeModel) {
  const chip = chipOf(model);
  const conflicts: { gpio: number; users: string[] }[] = [];
  const warnings: { gpio: number; who: string; text: string }[] = [];
  for (const [gpio, users] of usedGpios(model)) {
    if (users.length > 1) conflicts.push({ gpio, users });
  }
  for (const c of model.components) {
    for (const p of c.pins) {
      if (p.gpio == null) continue;
      for (const text of pinWarnings(chip, p.gpio, roleOfPinKey(p.key, c.domain, c.platform))) warnings.push({ gpio: p.gpio, who: c.name || c.platform, text });
    }
  }
  for (const b of model.buses) {
    for (const p of b.pins) {
      if (p.gpio == null) continue;
      for (const text of pinWarnings(chip, p.gpio, roleOfPinKey(p.key, b.kind))) warnings.push({ gpio: p.gpio, who: b.kind, text });
    }
  }
  return { chip, conflicts, warnings };
}
