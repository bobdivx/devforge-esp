/**
 * Sélection de composants de l'assistant : un nouvel appareil part de RIEN (ni usage, ni composant,
 * ni MQTT : ESPHome passe par l'API native). Les bus (1-Wire, I²C, UART) ne sont jamais des
 * périphériques à part : ils suivent les composants qui les utilisent (générés dans le YAML) et
 * sont rappelés en petit sur la carte du composant.
 */
import { componentById } from "./esp-components";

/** Sélection d'un nouvel appareil : vide. */
export const NEW_DEVICE_SETUP = Object.freeze({ purposeId: "", componentIds: [] as string[] });

const BUS_OF: Record<string, string> = { onewire: "onewire_bus", i2c: "i2c_bus", uart: "uart_bus" };
const BUS_IDS = new Set(Object.values(BUS_OF));

export function isBusId(id: string): boolean {
  return BUS_IDS.has(id);
}

/** Wi-Fi, MQTT et bus : jamais affichés comme cartes de périphérique. */
export function isInfraId(id: string): boolean {
  return id === "wifi" || id === "mqtt" || isBusId(id);
}

export function peripheralIds(ids: string[]): string[] {
  return ids.filter((id) => !isInfraId(id));
}

/** Bus requis par un composant (ids « *_bus »). */
export function busesOf(id: string): string[] {
  const component = componentById(id);
  if (!component || component.category === "bus") return [];
  return component.buses.map((bus) => BUS_OF[bus]).filter(Boolean);
}

/**
 * Normalise une sélection : périphériques gardés dans l'ordre, MQTT retiré, bus recalculés
 * (ajoutés pour les composants qui en ont besoin, retirés quand plus personne ne les utilise).
 * Un bus choisi seul (sans composant) n'est pas conservé.
 */
export function syncBuses(ids: string[]): string[] {
  const peripherals = [...new Set(peripheralIds(ids))];
  const buses = new Set(peripherals.flatMap(busesOf));
  const out = peripherals.length ? ["wifi"] : [];
  return [...out, ...peripherals, ...[...buses].sort()];
}

/** Mention du bus sur la carte d'un composant : « 1-Wire · GPIO4 », « I²C · SDA 21 / SCL 22 », « UART · RX 16 / TX 17 ». */
export function busNote(id: string, pins: Record<string, number | undefined>): string {
  const bus = busesOf(id)[0];
  const gpio = (key: string) => (pins[key] != null ? String(pins[key]) : "?");
  if (bus === "onewire_bus") return `1-Wire · GPIO${gpio("onewire.data")}`;
  if (bus === "i2c_bus") return `I²C · SDA ${gpio("i2c.sda")} / SCL ${gpio("i2c.scl")}`;
  if (bus === "uart_bus") return `UART · RX ${gpio(`${id}.rx`)} / TX ${gpio(`${id}.tx`)}`;
  return "";
}

/** Nom court de carte pour l'en-tête (le titre complet passe en infobulle). */
export function shortBoardTitle(title: string): string {
  return title.split(" · ")[0] || title;
}
