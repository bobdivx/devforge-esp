import { t } from "../i18n";
/**
 * Lecture de la liste des appareils et calcul de l'état « en ligne » côté page Appareils.
 *
 * Côté serveur (scripts/turso-store.mjs → deviceJson), `online` vaut vrai si l'appareil a publié
 * sur MQTT depuis moins de 45 s, si last_seen_at date de moins de 45 s (MQTT ou heartbeat HTTPS
 * POST /api/devices/:id/heartbeat), ou si la colonne online est encore à 1 (mise à jour toutes les 5 s).
 * On y ajoute une marge : vu (last_seen, heartbeat ou IP remontée) depuis moins de 2 min.
 */

export const RECENT_MS = 2 * 60 * 1000;

export interface FleetDevice {
  id: string;
  deviceKey: string;
  name: string;
  projectId?: string | null;
  chip?: string;
  fwVersion?: string;
  profile?: string;
  online?: boolean;
  alerting?: boolean;
  lastSeenAt?: string | null;
  ip?: string | null;
  ipSeenAt?: string | null;
  heartbeatAt?: string | null;
  onlineVia?: string | null;
  meta?: Record<string, unknown> | null;
}

/** GET /api/devices renvoie un tableau ; on accepte aussi l'ancienne forme { devices: [...] }. */
export function normalizeDeviceList<T = FleetDevice>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object" && Array.isArray((data as { devices?: unknown }).devices)) {
    return (data as { devices: T[] }).devices;
  }
  return [];
}

function recent(iso: string | null | undefined, now: number): boolean {
  if (!iso) return false;
  const at = Date.parse(iso);
  return Number.isFinite(at) && now - at < RECENT_MS && now - at > -60_000;
}

export type Presence = "mqtt" | "heartbeat" | "ip" | "recent" | null;

/** Canal par lequel l'appareil est considéré en ligne (null = hors ligne). */
export function presenceOf(device: FleetDevice, now = Date.now()): Presence {
  if (device.onlineVia === "mqtt") return "mqtt";
  if (device.onlineVia === "heartbeat" || recent(device.heartbeatAt, now)) return "heartbeat";
  if (device.ip && recent(device.ipSeenAt, now)) return "ip";
  if (device.online || recent(device.lastSeenAt, now)) return "recent";
  return null;
}

export function isDeviceOnline(device: FleetDevice, now = Date.now()): boolean {
  return presenceOf(device, now) !== null;
}

export function presenceLabel(presence: Presence): string {
  if (presence === "mqtt") return "MQTT";
  if (presence === "heartbeat") return "Heartbeat";
  if (presence === "ip") return t("fleet.local_ip");
  if (presence === "recent") return t("common.seen_recently");
  return t("fleet.offline");
}

export function fleetStats(devices: FleetDevice[], now = Date.now()) {
  const online = devices.filter((d) => isDeviceOnline(d, now)).length;
  return { total: devices.length, online, offline: devices.length - online };
}
