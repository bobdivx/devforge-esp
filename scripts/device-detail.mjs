import { currentDeviceYaml } from "./device-yaml.mjs";
import { db, ensureDeviceToken, ensureTurso, findDeviceRow, listBusNodes, listTelemetry } from "./turso-store.mjs";

function parseJson(value, fallback) {
  if (value == null || value === "") return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return fallback;
  }
}

/** Fiche appareil pour la page à onglets : journal, câblage, YAML, jeton. */
export async function readDeviceDesk(id) {
  await ensureTurso();
  const row = await findDeviceRow(id);
  if (!row) {
    const error = new Error("Appareil introuvable.");
    error.status = 404;
    throw error;
  }
  await ensureDeviceToken(row);
  const fresh = (await findDeviceRow(row.id)) || row;
  const meta = parseJson(fresh.meta, {});
  const items = await listTelemetry(fresh.id, { limit: 200 });
  const bus = await listBusNodes(fresh.id);
  const wifi = parseJson(fresh.wifi, null);
  if (wifi && typeof wifi === "object") delete wifi.password;
  const yamlCurrent = await currentDeviceYaml(String(fresh.id)).catch(() => null);
  const lastSeen = fresh.last_seen_at ? String(fresh.last_seen_at) : null;
  const transport = await deviceTransport(fresh);
  return {
    transport,
    id: String(fresh.id),
    deviceKey: String(fresh.device_key),
    name: String(fresh.name),
    projectId: fresh.project_id ? String(fresh.project_id) : null,
    chip: String(fresh.chip || ""),
    fwVersion: String(fresh.fw_version || ""),
    profile: String(fresh.profile || "generic"),
    online: Number(fresh.online) !== 0,
    alerting: Boolean(meta.alerting || meta.alert),
    lastSeenAt: lastSeen,
    topic: `dfesp/device/${fresh.device_key}/telemetry`,
    cmdTopic: `dfesp/device/${fresh.device_key}/cmd`,
    latestFirmware: String(meta.fw || ""),
    items,
    bus,
    mqttHost: fresh.mqtt_host ? String(fresh.mqtt_host) : null,
    gpioMap: parseJson(fresh.gpio_map, null),
    wifi,
    yaml: typeof meta.yaml === "string" ? meta.yaml : "",
    notes: typeof meta.notes === "string" ? meta.notes : "",
    localUrl: typeof meta.localUrl === "string" ? meta.localUrl : "",
    deviceToken: typeof meta.deviceToken === "string" ? meta.deviceToken : "",
    localUrlAuto: meta.localUrlAuto === true,
    ip: typeof meta.ip === "string" ? meta.ip : null,
    ipSeenAt: typeof meta.ipSeenAt === "string" ? meta.ipSeenAt : null,
    heartbeatAt: typeof meta.heartbeatAt === "string" ? meta.heartbeatAt : null,
    rssi: Number.isFinite(Number(meta.rssi)) ? Number(meta.rssi) : null,
    // Configuration du wizard (schéma, réouverture)
    migratedToEsphome: meta.migratedToEsphome || null,
    wifiId: typeof meta.wifiId === "string" ? meta.wifiId : null,
    purposeId: typeof meta.purposeId === "string" ? meta.purposeId : null,
    componentIds: Array.isArray(meta.componentIds) ? meta.componentIds.map(String) : null,
    pins: meta.pins && typeof meta.pins === "object" ? meta.pins : null,
    board: typeof meta.board === "string" ? meta.board : null,
    esphomeYaml: yamlCurrent?.yaml || (typeof meta.esphomeYaml === "string" ? meta.esphomeYaml : ""),
    yamlVersion: yamlCurrent?.version ?? null,
    yamlSource: yamlCurrent?.source ?? null,
    yamlUpdatedAt: yamlCurrent?.createdAt ?? null,
  };
}

/**
 * Chemin de communication : « esphome » (API native, onglets générés depuis les entités) dès
 * qu'un YAML a été compilé pour l'appareil (secrets API) ou que le firmware est ESPHome ;
 * sinon « dfesp » (firmware maison, MQTT + relais HTTP), gardé pour les anciens appareils.
 */
export async function deviceTransport(row) {
  const fw = String(row.fw_version || "");
  const meta = parseJson(row.meta, {});
  if (meta.migratedToEsphome) return "esphome";
  if (/esphome/i.test(fw)) return "esphome";
  if (meta.firmware === "esphome" || meta.firmware === "dfesp") return meta.firmware;
  // Firmware maison connu (ex. 2.2.0-ld2451) : on garde MQTT + relais tant qu'il n'est pas migré.
  if (/^\d+\.\d+\.\d+/.test(fw)) return "dfesp";
  // Pas encore de firmware : ESPHome par défaut, sauf si la carte n'a qu'un historique MQTT maison.
  return "esphome";
}
