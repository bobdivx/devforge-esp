import { db, deviceJournal, ensureTurso } from "./turso-store.mjs";

function parseJson(value, fallback) {
  if (value == null || value === "") return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return fallback;
  }
}

/** Fiche appareil pour la page à onglets : journal, câblage, YAML. */
export async function readDeviceDesk(id) {
  await ensureTurso();
  const journal = await deviceJournal(id);
  const extra = await db().execute({
    sql: "SELECT meta, gpio_map, wifi, mqtt_host FROM devices WHERE id = ?",
    args: [journal.id],
  });
  const row = extra.rows[0] || {};
  const meta = parseJson(row.meta, {});
  const wifi = parseJson(row.wifi, null);
  if (wifi && typeof wifi === "object") delete wifi.password;
  return {
    ...journal,
    mqttHost: row.mqtt_host ? String(row.mqtt_host) : null,
    gpioMap: parseJson(row.gpio_map, null),
    wifi,
    yaml: typeof meta.yaml === "string" ? meta.yaml : "",
    notes: typeof meta.notes === "string" ? meta.notes : "",
  };
}
