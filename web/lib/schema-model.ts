/**
 * Schéma de câblage générique dérivé du modèle ESPHome (aucune connaissance par périphérique) :
 * un module par composant matériel (hub + ses entités), des broches typées par protocole
 * (I²C, UART croisé, 1-Wire + pull-up, SPI, GPIO, analogique, PWM, relais) et des bus partagés.
 */
import type { BoardKind } from "./esp-wiring";
import type { WireRole } from "./esp-components";
import { BOARD_VARIANTS, type BoardPad, type BoardVariantId } from "./esp-boards";
import type { Bus, BusKind, EsphomeModel, ModelComponent, PinRef } from "./esphome-model";
import { overlayFor } from "./esphome-components";

export type ModuleKind = "i2c" | "uart" | "spi" | "one_wire" | "gpio_in" | "relay" | "analog" | "pwm" | "led_strip" | "i2s" | "generic";

export interface SchemaPin {
  /** Étiquette côté module (VCC, GND, SDA, TX…). */
  label: string;
  role: WireRole;
  /** GPIO de l'ESP relié (null : rail d'alimentation ou broche non résolue). */
  gpio: number | null;
  /** Rail : 3V3 / 5V / GND pour les alimentations. */
  rail?: "3V3" | "5V" | "GND";
  /** Bus partagé (clé) : les modules du même bus partagent le fil. */
  bus?: string;
  /** Étiquette de réseau quand le fil ne va pas à l'ESP (extenseur, broche inconnue). */
  net?: string;
  inverted?: boolean;
  /** Clé YAML d'origine (pin, tx_pin, dout_pin…). */
  key?: string;
}

export interface SchemaModule {
  id: string;
  title: string;
  platform: string;
  /** Domaines ESPHome exposés (sensor, binary_sensor…), lisibles sous le titre. */
  domains: string[];
  entities: string[];
  kind: ModuleKind;
  voltage: "3V3" | "5V";
  pins: SchemaPin[];
  address?: string;
  pullup?: boolean;
  /** Fiche maison (silhouette détaillée) si elle existe pour cette plateforme. */
  overlayId?: string;
}

export interface SchemaBus {
  key: string;
  kind: BusKind;
  label: string;
  lines: { role: WireRole; label: string; gpio: number | null }[];
}

export interface SchemaGraph {
  family: BoardKind;
  chipLabel: string;
  /** Carte réelle (sérigraphie) si toutes les broches y sont sorties ; sinon carte générique. */
  variant: BoardVariantId | null;
  modules: SchemaModule[];
  buses: SchemaBus[];
  gpios: number[];
}

const NO_HARDWARE = new Set(["template", "wifi_signal", "wifi_info", "uptime", "status", "restart", "version", "homeassistant", "copy", "internal_temperature", "safe_mode", "factory_reset", "shutdown", "debug", "total_daily_energy", "integration", "combination", "duty_time", "sntp", "homeassistant_time", "http_request", "esp32_ble_tracker", "ble_client", "bluetooth_proxy", "partition", "monochromatic_light", "tuya"]);
const FIVE_VOLT = /ld24|relay|hc-?sr04|ultrasonic|pms|mhz19|neopixel|ws28|led_strip|servo|sim800|jsn|a02yyuw/i;

function busKey(kind: BusKind, id: string | null) {
  return `${kind}:${id ?? "0"}`;
}

function roleOf(key: string, domain: string, platform: string): { role: WireRole; label: string } {
  const k = key.replace(/\[\d+\]/g, "").split(".").pop() || key;
  if (k === "sda") return { role: "sda", label: "SDA" };
  if (k === "scl") return { role: "scl", label: "SCL" };
  if (k === "tx_pin") return { role: "rx", label: "RX" };
  if (k === "rx_pin") return { role: "tx", label: "TX" };
  if (k === "cs_pin") return { role: "cs", label: "CS" };
  if (platform === "adc") return { role: "signal", label: "AOUT" };
  if (/ledc|pwm/.test(platform)) return { role: "pwm", label: "PWM" };
  if (domain === "switch" && platform === "gpio") return { role: "signal", label: "IN" };
  if (domain === "binary_sensor") return { role: "signal", label: "OUT" };
  if (/neopixel|rmt_led|fastled|ws28/.test(platform) && k === "pin") return { role: "data", label: "DIN" };
  if (k === "pin") return { role: domain === "sensor" || domain === "one_wire" ? "data" : "signal", label: domain === "sensor" ? "DATA" : "SIG" };
  return { role: "signal", label: k.replace(/_pin$/, "").replace(/^pin_/, "").toUpperCase() };
}

function pinFrom(ref: PinRef, domain: string, platform: string): SchemaPin {
  const { role, label } = roleOf(ref.key, domain, platform);
  return {
    label,
    role,
    gpio: ref.gpio,
    key: ref.key,
    inverted: ref.inverted,
    net: ref.expander ? `${ref.expander} #${ref.raw}` : ref.gpio == null ? ref.raw : undefined,
  };
}

function busPins(bus: Bus, key: string): SchemaPin[] {
  if (bus.kind === "i2c") {
    return [
      { label: "SDA", role: "sda", gpio: bus.sda?.gpio ?? null, bus: key, net: bus.sda && bus.sda.gpio == null ? bus.sda.raw : undefined },
      { label: "SCL", role: "scl", gpio: bus.scl?.gpio ?? null, bus: key, net: bus.scl && bus.scl.gpio == null ? bus.scl.raw : undefined },
    ];
  }
  if (bus.kind === "uart") {
    // Croisement : TX du module → RX de l'ESP, RX du module ← TX de l'ESP.
    const out: SchemaPin[] = [];
    if (bus.rx) out.push({ label: "TX", role: "tx", gpio: bus.rx.gpio, bus: key, key: "rx_pin", inverted: bus.rx.inverted });
    if (bus.tx) out.push({ label: "RX", role: "rx", gpio: bus.tx.gpio, bus: key, key: "tx_pin", inverted: bus.tx.inverted });
    return out;
  }
  if (bus.kind === "spi") {
    const out: SchemaPin[] = [];
    if (bus.clk) out.push({ label: "SCK", role: "signal", gpio: bus.clk.gpio, bus: key });
    if (bus.mosi) out.push({ label: "MOSI", role: "data", gpio: bus.mosi.gpio, bus: key });
    if (bus.miso) out.push({ label: "MISO", role: "data", gpio: bus.miso.gpio, bus: key });
    return out;
  }
  if (bus.kind === "one_wire") return [{ label: "DATA", role: "data", gpio: bus.pin?.gpio ?? null, bus: key }];
  return bus.pins.map((p) => ({ label: p.key.replace(/_pin$/, "").toUpperCase(), role: "signal" as WireRole, gpio: p.gpio, bus: key }));
}

function kindOf(root: ModelComponent, members: ModelComponent[], bus: Bus | null): ModuleKind {
  if (bus?.kind === "i2c" || bus?.kind === "uart" || bus?.kind === "spi" || bus?.kind === "one_wire") return bus.kind;
  if (bus?.kind === "i2s") return "i2s";
  const plats = members.map((m) => m.platform).join(" ");
  if (/neopixel|rmt_led|fastled|ws28|led_strip/.test(plats)) return "led_strip";
  if (members.some((m) => m.platform === "adc")) return "analog";
  if (/ledc|pwm|slow_pwm/.test(plats)) return "pwm";
  if (members.some((m) => m.domain === "switch" && m.platform === "gpio")) return "relay";
  if (members.some((m) => m.domain === "binary_sensor" && m.platform === "gpio")) return "gpio_in";
  return "generic";
}

/** Composant « racine » (hub) d'un composant, via parent ou référence output:/id. */
function rootOf(c: ModelComponent, byId: Map<string, ModelComponent>, seen = new Set<ModelComponent>()): ModelComponent {
  if (seen.has(c)) return c;
  seen.add(c);
  let ref = c.parent;
  if (!ref && !c.pins.length) {
    for (const key of ["output", "pin_a", "sensor", "sensor_id"]) {
      const v = c.config[key];
      if (typeof v === "string" && byId.has(v)) {
        ref = v;
        break;
      }
    }
  }
  const parent = ref ? byId.get(ref) : undefined;
  return parent && parent !== c ? rootOf(parent, byId, seen) : c;
}

function chooseVariant(model: EsphomeModel, gpios: number[]): { family: BoardKind; variant: BoardVariantId | null } {
  const family: BoardKind = model.platform === "esp8266" ? "ESP8266" : "ESP32";
  const classic = model.platform === "esp8266" || (model.platform === "esp32" && (model.variant || "ESP32") === "ESP32") || model.platform === "unknown";
  if (!classic) return { family, variant: null };
  const board = (model.board || "").toLowerCase();
  const order: BoardVariantId[] =
    family === "ESP8266" ? (/d1|mini|wemos/.test(board) ? ["esp8266-d1-mini", "esp8266-nodemcu"] : ["esp8266-nodemcu", "esp8266-d1-mini"]) : ["esp32-devkit-v1-30", "esp32-devkitc-38"];
  for (const id of order) {
    const v = BOARD_VARIANTS.find((x) => x.id === id);
    const exposed = new Set(v?.pads.filter((p) => p.gpio != null).map((p) => p.gpio as number));
    if (gpios.every((g) => exposed.has(g))) return { family, variant: id };
  }
  return { family, variant: null };
}

export function schemaFromModel(model: EsphomeModel): SchemaGraph {
  const byId = new Map(model.components.filter((c) => c.id).map((c) => [c.id as string, c]));
  const groups = new Map<ModelComponent, ModelComponent[]>();
  for (const c of model.components) {
    if (NO_HARDWARE.has(c.platform) && !c.pins.length && !c.bus) continue;
    const root = rootOf(c, byId);
    groups.set(root, [...(groups.get(root) || []), c]);
  }
  const modules: SchemaModule[] = [];
  const buses: SchemaBus[] = [];
  const busOf = (c: ModelComponent) => (c.bus ? model.buses.find((b) => b.kind === c.bus!.kind && (c.bus!.id == null || b.id === c.bus!.id)) || model.buses.find((b) => b.kind === c.bus!.kind) || null : null);
  let n = 0;
  for (const [root, members] of groups) {
    const bus = busOf(root) || members.map(busOf).find(Boolean) || null;
    const ownPins = members.flatMap((m) => m.pins.map((p) => pinFrom(p, m.domain, m.platform)));
    if (!bus && !ownPins.length) continue;
    const kind = kindOf(root, members, bus);
    const overlay = overlayFor(root.platform, root.domain) || members.map((m) => overlayFor(m.platform, m.domain)).find(Boolean) || null;
    const voltage = FIVE_VOLT.test(`${root.platform} ${overlay?.id || ""} ${kind === "relay" ? "relay" : ""} ${kind === "led_strip" ? "neopixel" : ""}`) ? "5V" : "3V3";
    const key = bus ? busKey(bus.kind, bus.id) : "";
    const pins: SchemaPin[] = [
      { label: "VCC", role: "vcc", gpio: null, rail: voltage },
      { label: "GND", role: "gnd", gpio: null, rail: "GND" },
      ...(bus ? busPins(bus, key) : []),
      ...ownPins.filter((p, i, all) => all.findIndex((q) => q.key === p.key && q.gpio === p.gpio) === i),
    ];
    if (kind === "pwm" || kind === "gpio_in") pins.splice(0, 1); // LED / bouton : pas d'alim dédiée
    const entities = members.filter((m) => m.domain !== "component").map((m) => m.name || m.platform);
    const named = members.find((m) => m.name)?.name;
    modules.push({
      id: `m${n++}`,
      title: overlay?.name || (root.domain === "component" ? root.platform.toUpperCase() : root.name || named || root.platform),
      platform: root.platform,
      domains: [...new Set(members.map((m) => m.domain).filter((d) => d !== "component"))],
      entities: [...new Set(entities)].slice(0, 4),
      kind,
      voltage,
      pins,
      address: root.address || members.find((m) => m.address)?.address,
      pullup: kind === "one_wire",
      overlayId: overlay?.id,
    });
  }
  // Bus utilisés (même sans module, pour les afficher)
  for (const b of model.buses) {
    const key = busKey(b.kind, b.id);
    buses.push({ key, kind: b.kind, label: `${b.kind.toUpperCase().replace("ONE_WIRE", "1-Wire")}${b.id ? ` · ${b.id}` : ""}`, lines: busPins(b, key).map((p) => ({ role: p.role, label: p.label, gpio: p.gpio })) });
  }
  const gpios = [...new Set(modules.flatMap((m) => m.pins.map((p) => p.gpio)).filter((g): g is number => g != null))].sort((a, b) => a - b);
  const { family, variant } = chooseVariant(model, gpios);
  return { family, chipLabel: model.variant || model.platform.toUpperCase(), variant, modules, buses, gpios };
}

/** Pastilles d'une carte générique : seulement les broches utilisées + alimentations. */
export function genericPads(gpios: number[], family: BoardKind, modules?: SchemaModule[]): BoardPad[] {
  if (modules?.length) return padsByModule(gpios, family, modules);
  const pads: BoardPad[] = [
    { id: "3v3", silk: "3V3", side: "left", row: 0, rail: "3v3" },
    { id: "gnd-l", silk: "GND", side: "left", row: 1, rail: "gnd" },
    { id: "5v", silk: family === "ESP8266" ? "VIN" : "5V", side: "right", row: 0, rail: "5v" },
    { id: "gnd-r", silk: "GND", side: "right", row: 1, rail: "gnd" },
  ];
  gpios.forEach((g, i) => {
    const side = i % 2 === 0 ? "left" : "right";
    pads.push({ id: `gpio${g}`, silk: `GPIO${g}`, side, row: 2 + Math.floor(i / 2), rail: "gpio", gpio: g });
  });
  return pads;
}

/**
 * Carte générique « orientée modules » : les modules sont répartis gauche/droite en équilibrant
 * le nombre de fils, et chaque GPIO est placé du côté de son premier module, dans l'ordre des
 * modules : les fils restent courts et ne traversent pas la carte.
 */
export function padsByModule(gpios: number[], family: BoardKind, modules: SchemaModule[]): BoardPad[] {
  const load = { left: 0, right: 0 };
  const side = new Map<number, "left" | "right">();
  const order: Record<"left" | "right", number[]> = { left: [], right: [] };
  for (const m of modules) {
    const own = m.pins.map((p) => p.gpio).filter((g): g is number => g != null);
    const known = own.map((g) => side.get(g)).find(Boolean);
    const s = known || (load.left <= load.right ? "left" : "right");
    for (const g of own) {
      if (side.has(g)) continue;
      side.set(g, s);
      order[s].push(g);
    }
    load[s] += own.length + 1;
  }
  for (const g of gpios) if (!side.has(g)) order[load.left <= load.right ? "left" : "right"].push(g);
  const pads: BoardPad[] = [
    { id: "3v3", silk: "3V3", side: "left", row: 0, rail: "3v3" },
    { id: "gnd-l", silk: "GND", side: "left", row: 1, rail: "gnd" },
    { id: "5v", silk: family === "ESP8266" ? "VIN" : "5V", side: "right", row: 0, rail: "5v" },
    { id: "gnd-r", silk: "GND", side: "right", row: 1, rail: "gnd" },
  ];
  for (const s of ["left", "right"] as const) order[s].forEach((g, i) => pads.push({ id: `gpio${g}`, silk: `GPIO${g}`, side: s, row: 2 + i, rail: "gpio", gpio: g }));
  return pads;
}
