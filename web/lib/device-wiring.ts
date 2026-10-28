/**
 * Composants et broches d'un appareil pour l'onglet Schéma de la fiche.
 * Ordre : métadonnées du wizard (componentIds + pins) → firmware (2.x-ld2451…) → YAML enregistré → profil.
 */
import { componentById, type EspComponent } from "./esp-components";
import type { BoardKind } from "./esp-wiring";
import { t } from "../i18n";

export type WiringSource = "meta" | "firmware" | "yaml" | "profile";

export interface DeviceWiringInput {
  profile?: string | null;
  fwVersion?: string | null;
  componentIds?: string[] | null;
  pins?: Record<string, unknown> | null;
  esphomeYaml?: string | null;
  yaml?: string | null;
  bus?: { bus: string }[];
}

export interface DeviceWiring {
  componentIds: string[];
  pins: Record<string, number>;
  source: WiringSource | null;
}

const BASE = new Set(["wifi", "mqtt"]);
const BUS_ONLY = new Set(["uart_bus", "i2c_bus", "onewire_bus"]);
const UART_IDS = new Set(["hlk_ld2450", "hlk_ld2451", "hlk_ld2412", "mhz19", "pms5003", "uart_bus"]);
const I2C_IDS = new Set(["bme280", "aht20", "sht3x", "bmp280", "bh1750", "scd40", "ssd1306", "i2c_bus"]);
const ONEWIRE_IDS = new Set(["ds18b20", "onewire_bus"]);

function numbers(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!value || typeof value !== "object") return out;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const n = Number(v);
    if (Number.isFinite(n)) out[k] = n;
  }
  return out;
}

function hasPeripheral(ids: string[]): boolean {
  return ids.some((id) => !BASE.has(id));
}

/** Lecture sommaire d'un YAML ESPHome (plateformes connues + broches UART / I²C / OneWire). */
export function wiringFromYaml(yaml: string): DeviceWiring | null {
  if (!yaml.trim()) return null;
  const ids = new Set<string>();
  const pins: Record<string, number> = {};
  const gpio = (re: RegExp) => {
    const m = yaml.match(re);
    return m ? Number(m[1]) : undefined;
  };
  const platform = (name: string) => new RegExp(`platform:\\s*${name}\\b`).test(yaml);
  if (/^ld2450:/m.test(yaml) || platform("ld2450")) {
    ids.add(/ld2451/i.test(yaml) ? "hlk_ld2451" : "hlk_ld2450");
  }
  if (/^ld2451:/m.test(yaml)) ids.add("hlk_ld2451");
  if (/^ld2412:/m.test(yaml) || platform("ld2412")) ids.add("hlk_ld2412");
  if (platform("dallas_temp") || /^dallas:/m.test(yaml)) ids.add("ds18b20");
  if (platform("bme280_i2c") || platform("bme280")) ids.add("bme280");
  if (platform("bmp280_i2c") || platform("bmp280")) ids.add("bmp280");
  if (platform("aht10")) ids.add("aht20");
  if (platform("sht3xd")) ids.add("sht3x");
  if (platform("bh1750")) ids.add("bh1750");
  if (platform("scd4x")) ids.add("scd40");
  if (platform("dht")) ids.add("dht22");
  if (platform("mhz19")) ids.add("mhz19");
  if (platform("pmsx003")) ids.add("pms5003");
  if (platform("hx711")) ids.add("hx711");
  const uartId = [...ids].find((id) => UART_IDS.has(id));
  const rx = gpio(/rx_pin:\s*GPIO(\d+)/);
  const tx = gpio(/tx_pin:\s*GPIO(\d+)/);
  if (uartId && rx != null) pins[`${uartId}.rx`] = rx;
  if (uartId && tx != null) pins[`${uartId}.tx`] = tx;
  const sda = gpio(/sda:\s*GPIO(\d+)/);
  const scl = gpio(/scl:\s*GPIO(\d+)/);
  if (sda != null) pins["i2c.sda"] = sda;
  if (scl != null) pins["i2c.scl"] = scl;
  const ow = gpio(/one_wire:[\s\S]*?pin:\s*GPIO(\d+)/);
  if (ow != null) pins["onewire.data"] = ow;
  if (!ids.size) return null;
  return { componentIds: ["wifi", "mqtt", ...ids], pins, source: "yaml" };
}

/** Firmware maison : la variante est dans la version (ex. 2.2.0-ld2451 → LD2451 sur RX16 / TX17). */
export function wiringFromFirmware(fw: string): DeviceWiring | null {
  const v = String(fw || "").toLowerCase();
  if (/ld2451/.test(v)) return { componentIds: ["wifi", "mqtt", "hlk_ld2451"], pins: { "hlk_ld2451.rx": 16, "hlk_ld2451.tx": 17 }, source: "firmware" };
  if (/ld2450/.test(v)) return { componentIds: ["wifi", "mqtt", "hlk_ld2450"], pins: { "hlk_ld2450.rx": 16, "hlk_ld2450.tx": 17 }, source: "firmware" };
  return null;
}

function wiringFromProfile(profile: string, bus: { bus: string }[] = []): DeviceWiring | null {
  const ids = new Set<string>(["wifi", "mqtt"]);
  if (profile === "temperature" || bus.some((n) => n.bus === "dallas")) ids.add("ds18b20");
  if (profile === "multi_sensor" || profile === "climate") ids.add("bme280");
  if (profile === "air") ids.add("scd40");
  if (profile === "actuator") ids.add("relay");
  if (profile === "radar2450") ids.add("hlk_ld2450");
  if (profile === "radar") ids.add("hlk_ld2451");
  const list = [...ids];
  return hasPeripheral(list) ? { componentIds: list, pins: {}, source: "profile" } : null;
}

export function deviceWiring(input: DeviceWiringInput): DeviceWiring {
  const stored = Array.isArray(input.componentIds) ? input.componentIds.filter((id) => typeof id === "string") : [];
  if (hasPeripheral(stored)) return { componentIds: stored, pins: numbers(input.pins), source: "meta" };
  return (
    wiringFromFirmware(input.fwVersion || "") ||
    wiringFromYaml(input.esphomeYaml || "") ||
    wiringFromYaml(input.yaml || "") ||
    wiringFromProfile(input.profile || "", input.bus) || { componentIds: stored.length ? stored : ["wifi", "mqtt"], pins: {}, source: null }
  );
}

/** Pin enregistrée pour un fil (convention du wizard : `${id}.rx` = broche ESP qui reçoit). */
function pinFor(componentId: string, role: string, pins: Record<string, number>): number | undefined {
  if (UART_IDS.has(componentId)) {
    if (componentId === "uart_bus") return pins[`uart_bus.${role}`];
    // Fil « tx » du module → RX de l'ESP ; fil « rx » du module → TX de l'ESP.
    if (role === "tx") return pins[`${componentId}.rx`];
    if (role === "rx") return pins[`${componentId}.tx`];
  }
  if (I2C_IDS.has(componentId) && (role === "sda" || role === "scl")) return pins[`i2c.${role}`];
  if (ONEWIRE_IDS.has(componentId) && role === "data") return pins["onewire.data"];
  if (componentId === "hx711") return role === "data" ? pins["hx711.dout"] : role === "signal" ? pins["hx711.clk"] : undefined;
  return pins[`${componentId}.${role}`];
}

/** Composants à dessiner, avec les GPIO enregistrés (copies : le catalogue n'est pas modifié). */
export function wiredComponents(componentIds: string[], board: BoardKind, pins: Record<string, number> = {}): EspComponent[] {
  const ids = componentIds.filter((id, i, all) => all.indexOf(id) === i && !BASE.has(id));
  const hasConsumer = (set: Set<string>) => ids.some((id) => set.has(id) && !BUS_ONLY.has(id));
  const keep = ids.filter((id) => {
    if (id === "uart_bus") return !hasConsumer(UART_IDS);
    if (id === "i2c_bus") return !hasConsumer(I2C_IDS);
    if (id === "onewire_bus") return !hasConsumer(ONEWIRE_IDS);
    return true;
  });
  return keep
    .map((id) => componentById(id))
    .filter((c): c is EspComponent => Boolean(c))
    .map((component) => ({
      ...component,
      wires: component.wires.map((wire) => {
        const gpio = pinFor(component.id, wire.role, pins);
        if (gpio == null) return wire;
        return board === "ESP8266" ? { ...wire, gpioEsp8266: gpio } : { ...wire, gpioEsp32: gpio };
      }),
    }));
}

export const WIRING_SOURCE_LABEL: Record<WiringSource, string> = {
  meta: t("deviceWiring.wiring_saved_by_wizard"),
  firmware: t("deviceWiring.inferred_from_firmware_no_wiring"),
  yaml: t("deviceWiring.inferred_from_saved_yaml"),
  profile: t("deviceWiring.inferred_from_device_profile_confirm"),
};
