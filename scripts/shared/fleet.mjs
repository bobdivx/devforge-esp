// Généré par scripts/build-shared.mjs depuis web/lib/fleet.ts — ne pas modifier à la main.
import { t } from "./i18n/index.mjs";
/**
 * Lecture de la liste des appareils et calcul de l'état « en ligne » côté page Appareils.
 *
 * Côté serveur (scripts/turso-store.mjs → deviceJson), `online` vaut vrai si l'appareil a publié
 * sur MQTT depuis moins de 45 s, si last_seen_at date de moins de 45 s (MQTT ou heartbeat HTTPS
 * POST /api/devices/:id/heartbeat), ou si la colonne online est encore à 1 (mise à jour toutes les 5 s).
 * On y ajoute une marge : vu (last_seen, heartbeat ou IP remontée) depuis moins de 2 min.
 */
export const RECENT_MS = 2 * 60 * 1000;
/** GET /api/devices renvoie un tableau ; on accepte aussi l'ancienne forme { devices: [...] }. */
export function normalizeDeviceList(data) {
    if (Array.isArray(data))
        return data;
    if (data && typeof data === "object" && Array.isArray(data.devices)) {
        return data.devices;
    }
    return [];
}
function recent(iso, now) {
    if (!iso)
        return false;
    const at = Date.parse(iso);
    return Number.isFinite(at) && now - at < RECENT_MS && now - at > -60_000;
}
/** Canal par lequel l'appareil est considéré en ligne (null = hors ligne). */
export function presenceOf(device, now = Date.now()) {
    if (device.onlineVia === "mqtt")
        return "mqtt";
    if (device.onlineVia === "heartbeat" || recent(device.heartbeatAt, now))
        return "heartbeat";
    if (device.ip && recent(device.ipSeenAt, now))
        return "ip";
    if (device.online || recent(device.lastSeenAt, now))
        return "recent";
    return null;
}
export function isDeviceOnline(device, now = Date.now()) {
    return presenceOf(device, now) !== null;
}
export function presenceLabel(presence) {
    if (presence === "mqtt")
        return "MQTT";
    if (presence === "heartbeat")
        return "Heartbeat";
    if (presence === "ip")
        return t("fleet.local_ip");
    if (presence === "recent")
        return t("common.seen_recently");
    return t("fleet.offline");
}
export function fleetStats(devices, now = Date.now()) {
    const online = devices.filter((d) => isDeviceOnline(d, now)).length;
    return { total: devices.length, online, offline: devices.length - online };
}
