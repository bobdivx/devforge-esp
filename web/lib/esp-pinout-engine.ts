/**
 * Moteur d'allocation automatique des broches
 * Détecte les conflits et suggère des pinouts optimaux
 */

import {
  type ComponentTemplate,
  COMPONENTS_CATALOG,
  ESP32_DEFAULT_PINS,
  ESP8266_DEFAULT_PINS,
} from "./esp-components-catalog";
import { t } from "../i18n";

export interface PinAssignment {
  componentId: string;
  componentName: string;
  pins: Record<string, number>; // Ex. { "data": 4, "clk": 5 }
}

export interface PinConflict {
  pin: number;
  components: string[]; // IDs des composants en conflit
  reason: string;
}

export interface PinoutSuggestion {
  valid: boolean;
  assignments: PinAssignment[];
  conflicts: PinConflict[];
  warnings: string[];
}

type BoardType = "esp32" | "esp8266";

/**
 * Obtenir les broches par défaut selon la carte
 */
function getDefaultPins(board: BoardType) {
  return board === "esp32" ? ESP32_DEFAULT_PINS : ESP8266_DEFAULT_PINS;
}

/**
 * Vérifier si une broche est utilisable
 */
function isPinUsable(pin: number, board: BoardType): boolean {
  const defaults = getDefaultPins(board);
  return !defaults.avoid.includes(pin) && !defaults.input_only.includes(pin);
}

/**
 * Allouer automatiquement les broches pour une liste de composants
 */
export function autoAllocatePins(
  componentIds: string[],
  board: BoardType = "esp32",
): PinoutSuggestion {
  const components = componentIds
    .map((id) => COMPONENTS_CATALOG.find((c) => c.id === id))
    .filter((c): c is ComponentTemplate => c !== undefined);

  if (components.length === 0) {
    return {
      valid: false,
      assignments: [],
      conflicts: [],
      warnings: [t("espPinoutEngine.no_component_selected")],
    };
  }

  const defaults = getDefaultPins(board);
  const usedPins = new Set<number>();
  const assignments: PinAssignment[] = [];
  const conflicts: PinConflict[] = [];
  const warnings: string[] = [];

  // Réserver les broches I2C, SPI, UART si nécessaires
  const needsI2C = components.some((c) => c.protocol === "i2c");
  const needsSPI = components.some((c) => c.protocol === "spi");
  const needsUART = components.some((c) => c.protocol === "uart");

  if (needsI2C) {
    usedPins.add(defaults.i2c.sda);
    usedPins.add(defaults.i2c.scl);
  }

  if (needsSPI) {
    usedPins.add(defaults.spi.clk);
    usedPins.add(defaults.spi.miso);
    usedPins.add(defaults.spi.mosi);
  }

  if (needsUART) {
    usedPins.add(defaults.uart.tx);
    usedPins.add(defaults.uart.rx);
  }

  // Allouer les composants I2C/SPI/UART d'abord (broches fixes)
  for (const component of components) {
    if (component.protocol === "i2c") {
      assignments.push({
        componentId: component.id,
        componentName: component.name,
        pins: {
          sda: defaults.i2c.sda,
          scl: defaults.i2c.scl,
        },
      });
    } else if (component.protocol === "spi") {
      const cs = findAvailablePin(defaults.available_digital, usedPins);
      if (cs === null) {
        conflicts.push({
          pin: -1,
          components: [component.id],
          reason: t("espPinoutEngine.no_cs_pin_available_spi"),
        });
        continue;
      }
      usedPins.add(cs);
      assignments.push({
        componentId: component.id,
        componentName: component.name,
        pins: {
          clk: defaults.spi.clk,
          miso: defaults.spi.miso,
          mosi: defaults.spi.mosi,
          cs,
        },
      });
    } else if (component.protocol === "uart") {
      assignments.push({
        componentId: component.id,
        componentName: component.name,
        pins: {
          tx: defaults.uart.tx,
          rx: defaults.uart.rx,
        },
      });
    }
  }

  // Allouer les composants digital/analog/pwm/1-wire
  for (const component of components) {
    if (["i2c", "spi", "uart"].includes(component.protocol || "")) {
      continue; // Déjà traité
    }

    const pinCount = component.pins.count;
    const allocatedPins: Record<string, number> = {};

    for (let i = 0; i < pinCount; i++) {
      const pin = findAvailablePin(defaults.available_digital, usedPins);
      if (pin === null) {
        conflicts.push({
          pin: -1,
          components: [component.id],
          reason: t("espPinoutEngine.not_enough_pins_available_need", { pinCount }),
        });
        break;
      }
      usedPins.add(pin);
      
      // Noms des broches selon le type
      const pinName = pinCount === 1 ? "data" : `pin${i + 1}`;
      allocatedPins[pinName] = pin;
    }

    if (Object.keys(allocatedPins).length === pinCount) {
      assignments.push({
        componentId: component.id,
        componentName: component.name,
        pins: allocatedPins,
      });
    }
  }

  // Vérifier les conflits de courant
  const totalCurrent = components.reduce((sum, c) => sum + c.currentMa, 0);
  if (totalCurrent > 500) {
    warnings.push(
      t("espPinoutEngine.total_current_ma_external_power", { totalCurrent }),
    );
  }

  // Vérifier les incompatibilités de tension
  const has5V = components.some((c) => c.voltage === "5V");
  const has3V3 = components.some((c) => c.voltage === "3.3V");
  if (has5V && has3V3 && board === "esp8266") {
    warnings.push(
      t("espPinoutEngine.mix_5v_3_3v_components"),
    );
  }

  return {
    valid: conflicts.length === 0,
    assignments,
    conflicts,
    warnings,
  };
}

/**
 * Trouver une broche disponible
 */
function findAvailablePin(
  available: number[],
  used: Set<number>,
): number | null {
  for (const pin of available) {
    if (!used.has(pin)) {
      return pin;
    }
  }
  return null;
}

/**
 * Détecter les conflits dans un pinout manuel
 */
export function detectConflicts(
  assignments: PinAssignment[],
  board: BoardType = "esp32",
): PinConflict[] {
  const pinUsage = new Map<number, string[]>();
  const conflicts: PinConflict[] = [];

  // Compter les usages
  for (const assignment of assignments) {
    for (const [_name, pin] of Object.entries(assignment.pins)) {
      if (!pinUsage.has(pin)) {
        pinUsage.set(pin, []);
      }
      pinUsage.get(pin)!.push(assignment.componentId);
    }
  }

  // Détecter les conflits
  for (const [pin, components] of pinUsage.entries()) {
    if (components.length > 1) {
      conflicts.push({
        pin,
        components,
        reason: t("espPinoutEngine.pin_gpio_used_by_several", { pin }),
      });
    }

    // Vérifier les broches interdites
    if (!isPinUsable(pin, board)) {
      conflicts.push({
        pin,
        components,
        reason: t("espPinoutEngine.gpio_reserved_input_only_pin", { pin }),
      });
    }
  }

  return conflicts;
}

/**
 * Suggérer des composants en fonction d'une fonctionnalité
 */
export function suggestComponentsForCapability(
  capability: string,
): ComponentTemplate[] {
  return COMPONENTS_CATALOG.filter((c) =>
    c.capabilities.some((cap) => cap === capability),
  );
}

/**
 * Suggérer une carte en fonction des composants
 */
export function suggestBoard(componentIds: string[]): BoardType {
  const components = componentIds
    .map((id) => COMPONENTS_CATALOG.find((c) => c.id === id))
    .filter((c): c is ComponentTemplate => c !== undefined);

  // Si tous les composants sont compatibles ESP8266, suggérer ESP8266 (moins cher)
  const allCompatibleESP8266 = components.every((c) =>
    c.boards.includes("esp8266"),
  );

  if (allCompatibleESP8266 && components.length <= 3) {
    return "esp8266";
  }

  // Sinon ESP32 (plus puissant, plus de broches)
  return "esp32";
}
