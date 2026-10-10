/** Fiche YAML style ESPHome : une description unique du périphérique. */

export interface YamlDevice {
  deviceKey: string;
  name: string;
  chip: string;
  profile: string;
  mqttHost: string | null;
  topic: string;
  cmdTopic: string;
  localUrl: string;
  deviceToken: string;
  wifi: { ssid?: string } | null;
  gpioMap: Record<string, unknown> | null;
  bus: { bus: string; address: string; label: string }[];
}

function yamlString(value: string): string {
  if (/[:#{}[\],&*!|>'"%@`]/.test(value) || value.trim() !== value || value === "") return JSON.stringify(value);
  return value;
}

function sensorLines(profile: string): string[] {
  if (profile === "radar" || profile === "radar2450") {
    return [
      "sensor:",
      `  - platform: ${profile === "radar2450" ? "hlk_ld2450" : "hlk_ld2451"}`,
      "    id: radar",
      "    name: Cibles",
      "    update_interval: 1s",
    ];
  }
  if (profile === "temperature" || profile === "climate") {
    return [
      "sensor:",
      "  - platform: dallas",
      "    id: sonde",
      "    name: Température",
      "    unit_of_measurement: °C",
      "    update_interval: 15s",
    ];
  }
  if (profile === "air") return ["sensor:", "  - platform: bme280", "    id: air", "    name: Air"];
  if (profile === "actuator") return ["switch:", "  - platform: gpio", "    id: sortie", "    name: Sortie", "    pin: 4"];
  return ["sensor:", "  - platform: template", "    id: etat", "    name: État"];
}

export function manifestYaml(device: YamlDevice): string {
  const board = device.chip.toLowerCase().includes("8266") ? "esp8266" : "esp32";
  const bus = device.bus.length
    ? [
        "bus:",
        ...device.bus.map(
          (node) =>
            `  - { bus: ${node.bus}, address: ${yamlString(node.address)}, name: ${yamlString(node.label || node.address)} }`,
        ),
      ]
    : ["bus: []"];
  const gpio =
    device.gpioMap && Object.keys(device.gpioMap).length
      ? [
          "gpio:",
          ...Object.entries(device.gpioMap).map(
            ([key, value]) => `  ${key}: ${typeof value === "string" ? yamlString(value) : JSON.stringify(value)}`,
          ),
        ]
      : ["gpio: {}"];
  return [
    "# DevForgeESP — fiche périphérique",
    "# Même rôle qu’un YAML ESPHome : une source unique pour carte, réseau, MQTT et capteurs.",
    "# Appliquer met à jour la fiche. Le firmware lit ces champs au prochain flash USB.",
    "",
    "dfesp:",
    `  name: ${yamlString(device.deviceKey)}`,
    `  friendly_name: ${yamlString(device.name)}`,
    "",
    `${board}:`,
    board === "esp32" ? "  board: esp32dev" : "  board: esp01_1m",
    "",
    "wifi:",
    `  ssid: ${yamlString(device.wifi?.ssid || "")}`,
    "  # password: renseigné au flash, jamais stocké ici",
    "",
    "mqtt:",
    `  broker: ${yamlString(device.mqttHost || "")}`,
    `  topic_prefix: dfesp/device/${device.deviceKey}`,
    `  telemetry: ${yamlString(device.topic)}`,
    `  command: ${yamlString(device.cmdTopic)}`,
    "",
    "api:",
    `  local_url: ${yamlString(device.localUrl || "")}`,
    `  token: ${yamlString(device.deviceToken || "")}`,
    "",
    ...sensorLines(device.profile),
    "",
    ...bus,
    "",
    ...gpio,
    "",
  ].join("\n");
}

function field(text: string, key: string): string | null {
  const match = text.match(new RegExp(`^\\s*${key}:\\s*(.+)$`, "m"));
  if (!match) return null;
  const raw = match[1].trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    try {
      return JSON.parse(raw.startsWith("'") ? `"${raw.slice(1, -1)}"` : raw);
    } catch {
      return raw.slice(1, -1);
    }
  }
  return raw;
}

/** Relit les champs connus d’une fiche YAML. */
export function fieldsFromYaml(text: string): { name?: string; localUrl?: string; mqttHost?: string } {
  const friendly = field(text, "friendly_name");
  const local = field(text, "local_url");
  const broker = field(text, "broker");
  const patch: { name?: string; localUrl?: string; mqttHost?: string } = {};
  if (friendly) patch.name = friendly;
  if (local != null) patch.localUrl = local;
  if (broker) patch.mqttHost = broker;
  return patch;
}
