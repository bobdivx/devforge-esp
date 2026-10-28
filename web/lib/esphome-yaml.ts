/**
 * Générateur YAML ESPHome à partir de la carte, des composants et des GPIO choisis dans le wizard.
 * Les secrets (Wi-Fi, API, OTA, jeton appareil) restent des `!secret` : le serveur écrit
 * secrets.yaml au moment de la compilation (scripts/esphome-compiler.mjs).
 */
import { componentById } from "./esp-components";
import type { BoardKind } from "./esp-wiring";
import { markerLine } from "./yaml-templates";
import { QUIET_LOG_TAGS } from "./esphome-components";
import { LD2451_MAX_TARGETS, ld2451ControlItems, targetDirectionLines, targetSensorLines } from "./ld2451-yaml";
import { t } from "../i18n";
import { generateMatelas365Yaml, type Matelas365Chip } from "./matelas365-yaml";

/** Secrets fournis par le serveur dans secrets.yaml. */
/** Dépôt qui publie les composants externes (components/ld2451). */
/**
 * Référence neutre aux composants maison (components/ld2451…). Elle n'est jamais envoyée telle
 * quelle à ESPHome : le compilateur la traduit en `type: local` vers le dossier embarqué dans
 * l'image Docker (/app/esphome-components), et l'export zip vers `./components`.
 * Aucune dépendance à GitHub (dépôt privé, installations hors ligne).
 */
export const DEVFORGE_COMPONENTS_SOURCE = "devforge://components";

/** Anciennes références (dépôt GitHub privé) encore présentes dans des YAML stockés. */
const LEGACY_SOURCE = /github:\/\/bobdivx\/devforge-esp(?:@[\w./-]+)?/;
const SOURCE_LINE = /^([ \t]*)(-[ \t]+)?source:[ \t]*["']?(devforge:\/\/components|github:\/\/bobdivx\/devforge-esp(?:@[\w./-]+)?)["']?[ \t]*(#.*)?$/gm;

/** Le YAML référence-t-il les composants maison (neutre ou ancienne forme GitHub) ? */
export function usesDevforgeComponents(yaml: string): boolean {
  return /devforge:\/\/components/.test(yaml) || LEGACY_SOURCE.test(yaml);
}

/** Remplace les anciennes références GitHub par la référence neutre (migration des YAML stockés). */
export function neutralizeDevforgeComponents(yaml: string): string {
  return yaml.replace(new RegExp(LEGACY_SOURCE.source, "g"), DEVFORGE_COMPONENTS_SOURCE);
}

/** Traduit la référence neutre (ou GitHub) en source locale : `type: local`, `path: <path>`. */
export function resolveDevforgeComponents(yaml: string, path: string): string {
  return yaml.replace(SOURCE_LINE, (_m, indent: string, dash: string | undefined) => {
    const child = " ".repeat(indent.length + (dash ? dash.length : 0) + 2);
    return `${indent}${dash || ""}source:\n${child}type: local\n${child}path: ${path}`;
  });
}

export const SERVER_SECRETS = ["wifi_ssid", "wifi_password", "api_encryption_key", "ota_password", "dfesp_device_token"];

export interface PinSlot {
  /** Clé stable enregistrée dans meta.pins (ex. "hlk_ld2451.rx", "i2c.sda"). */
  key: string;
  label: string;
  hint?: string;
  defaultGpio: number;
}

export interface EsphomeYamlInput {
  /** Nom convivial (friendly_name). */
  name: string;
  /** Identifiant DevForge (dfesp-…), sert au nom ESPHome. */
  deviceKey: string;
  board: BoardKind;
  componentIds: string[];
  /** GPIO choisis (clé → numéro). Les absents prennent la valeur par défaut. */
  pins?: Record<string, number>;
  /** Wi-Fi : secrets serveur, ou portail captif seul. */
  wifiMode?: "secret" | "portal";
  /** Heartbeat HTTPS vers DevForge (présence dans Appareils). */
  heartbeat?: { url: string } | null;
  /** Source des composants externes DevForge (components/ld2451…). */
  externalSource?: string;
  /** Modèle « matelas365 » (pont BLE) : puce ESP32 / C3 / S3 et adresse BLE du matelas. */
  bleChip?: Matelas365Chip;
  bleMac?: string;
}

/** UART : composants qui ouvrent un port série, avec leur débit par défaut. */
const UART_DEFAULTS: Record<string, number> = {
  hlk_ld2450: 256000,
  // LD2412 : 115200 en sortie d'usine ; 256000 demandé par défaut, 115200 proposé dans l'assistant.
  hlk_ld2412: 256000,
  // Débit vérifié sur le radar de Mathieu avec le firmware maison (et esphome-test-configs/esp32-ld2451.yaml).
  // 256000 reste proposé dans l'assistant (RADAR_BAUDS).
  hlk_ld2451: 115200,
  mhz19: 9600,
  pms5003: 9600,
  uart_bus: 9600,
};

const I2C_COMPONENTS = new Set(["bme280", "aht20", "sht3x", "bmp280", "bh1750", "scd40", "ssd1306", "i2c_bus"]);
const ONEWIRE_COMPONENTS = new Set(["ds18b20", "onewire_bus"]);
const SINGLE_PIN: Record<string, string> = {
  dht22: "data",
  gpio_button: "signal",
  pir: "signal",
  reed: "signal",
  relay: "signal",
  led_gpio: "signal",
  ws2812: "data",
  servo: "pwm",
  adc: "signal",
};

function wireGpio(componentId: string, role: string, board: BoardKind): number | undefined {
  const wire = componentById(componentId)?.wires.find((w) => w.role === role);
  if (!wire) return undefined;
  return board === "ESP8266" ? wire.gpioEsp8266 ?? wire.gpioEsp32 : wire.gpioEsp32;
}

/** Composants qui consomment un port série (uart_bus seul n'en ouvre un que s'il est seul). */
export function uartConsumers(componentIds: string[]): string[] {
  const list = componentIds.filter((id) => id in UART_DEFAULTS && id !== "uart_bus");
  if (!list.length && componentIds.includes("uart_bus")) return ["uart_bus"];
  return list;
}

export function uartBaudKey(componentId: string): string {
  return `${componentId}.baud`;
}

/** Débits proposés pour les radars HLK (sélection dans l'assistant). */
export const RADAR_BAUDS: Record<string, number[]> = {
  hlk_ld2451: [115200, 256000],
  hlk_ld2450: [256000, 115200],
  hlk_ld2412: [256000, 115200],
};

export function defaultBaud(componentId: string): number {
  return UART_DEFAULTS[componentId] ?? 9600;
}

/** Broches réglables pour la sélection (point de vue ESP : rx = broche qui reçoit). */
export function pinSlots(componentIds: string[], board: BoardKind): PinSlot[] {
  const slots: PinSlot[] = [];
  const ids = new Set(componentIds);
  if ([...ids].some((id) => ONEWIRE_COMPONENTS.has(id))) {
    slots.push({ key: "onewire.data", label: "OneWire · DATA", hint: t("esphomeYaml.4_7_k_pull_up"), defaultGpio: wireGpio("onewire_bus", "data", board) ?? 4 });
  }
  if ([...ids].some((id) => I2C_COMPONENTS.has(id))) {
    slots.push({ key: "i2c.sda", label: "I²C · SDA", defaultGpio: wireGpio("i2c_bus", "sda", board) ?? (board === "ESP8266" ? 4 : 21) });
    slots.push({ key: "i2c.scl", label: "I²C · SCL", defaultGpio: wireGpio("i2c_bus", "scl", board) ?? (board === "ESP8266" ? 5 : 22) });
  }
  for (const id of uartConsumers(componentIds)) {
    const name = componentById(id)?.name ?? id;
    // Fil « tx » du module → RX de l'ESP ; fil « rx » du module → TX de l'ESP.
    const rx = id === "uart_bus" ? wireGpio(id, "rx", board) : wireGpio(id, "tx", board);
    const tx = id === "uart_bus" ? wireGpio(id, "tx", board) : wireGpio(id, "rx", board);
    slots.push({ key: `${id}.rx`, label: `${name} · RX ESP`, hint: t("esphomeYaml.receives_module_tx"), defaultGpio: rx ?? 16 });
    slots.push({ key: `${id}.tx`, label: `${name} · TX ESP`, hint: t("esphomeYaml.goes_module_rx"), defaultGpio: tx ?? 17 });
  }
  for (const [id, role] of Object.entries(SINGLE_PIN)) {
    if (!ids.has(id)) continue;
    const name = componentById(id)?.name ?? id;
    slots.push({ key: `${id}.${role}`, label: `${name} · ${role === "pwm" ? "PWM" : "GPIO"}`, defaultGpio: wireGpio(id, role, board) ?? 4 });
  }
  if (ids.has("hx711")) {
    slots.push({ key: "hx711.dout", label: "HX711 · DT", defaultGpio: wireGpio("hx711", "data", board) ?? 32 });
    slots.push({ key: "hx711.clk", label: "HX711 · SCK", defaultGpio: wireGpio("hx711", "signal", board) ?? 33 });
  }
  return slots;
}

/** Valeurs par défaut + choix de l'utilisateur. */
export function resolvePins(componentIds: string[], board: BoardKind, chosen: Record<string, number> = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (const slot of pinSlots(componentIds, board)) {
    const value = Number(chosen[slot.key]);
    out[slot.key] = Number.isFinite(value) ? value : slot.defaultGpio;
  }
  for (const id of uartConsumers(componentIds)) {
    const key = uartBaudKey(id);
    const value = Number(chosen[key]);
    out[key] = Number.isFinite(value) && value > 0 ? value : defaultBaud(id);
  }
  return out;
}

/** Nom ESPHome valide : minuscules, chiffres, tirets, 31 caractères max. */
export function esphomeName(deviceKey: string, fallback = "devforge-esp"): string {
  const clean = String(deviceKey || "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 31)
    .replace(/-$/, "");
  return clean || fallback;
}

function q(value: string): string {
  return JSON.stringify(String(value));
}

function gpio(n: number): string {
  return `GPIO${n}`;
}

/** Génère le YAML ESPHome complet. */
export function generateEsphomeYaml(input: EsphomeYamlInput): string {
  const board = input.board;
  const ids = input.componentIds.filter((id, i, all) => all.indexOf(id) === i);
  const pins = resolvePins(ids, board, input.pins);
  const name = esphomeName(input.deviceKey);
  const friendly = (input.name || name).slice(0, 60);
  // Modèle prêt à l'emploi (pont BLE) : YAML complet dédié, pas de câblage.
  if (ids.includes("matelas365")) return generateMatelas365Yaml({ name: friendly, esphomeName: name, chip: input.bleChip, mac: input.bleMac, wifiMode: input.wifiMode });
  const lines: string[] = [];
  const push = (...items: string[]) => lines.push(...items);

  push(
    "# Généré par DevForgeESP — modifiable avant compilation.",
    "# Les !secret sont fournis par le serveur au moment de la compilation (jamais stockés ici).",
    "",
    "esphome:",
    `  name: ${name}`,
    `  friendly_name: ${q(friendly)}`,
    "",
  );
  if (board === "ESP8266") {
    push("esp8266:", "  board: d1_mini", "");
  } else {
    push("esp32:", "  board: esp32dev", "  framework:", "    type: arduino", "");
  }

  // DEBUG explicite : résumés de diagnostic des composants (ex. « ld2451: N octets, ok=, bad= »).
  push("logger:", "  level: DEBUG", "  logs:", ...QUIET_LOG_TAGS.map((tag) => `    ${tag}: INFO`), "");
  push(
    "api:",
    "  encryption:",
    "    key: !secret api_encryption_key",
    "  # Pas de redémarrage si Home Assistant n'est pas connecté",
    "  reboot_timeout: 0s",
    "",
    "ota:",
    "  - platform: esphome",
    "    password: !secret ota_password",
    "",
  );

  const apName = `${friendly}`.replace(/[^A-Za-z0-9 _-]/g, "").trim().slice(0, 23) || "DevForge";
  if (input.wifiMode === "portal") {
    push("# Portail captif : la carte ouvre son propre Wi-Fi pour choisir le réseau.", markerLine("wifi"), "wifi:", "  power_save_mode: none", "  ap:", `    ssid: ${q(`${apName} Setup`)}`, "", "captive_portal:", "");
  } else {
    push(
      markerLine("wifi"),
      "wifi:",
      "  ssid: !secret wifi_ssid",
      "  password: !secret wifi_password",
      "  # Radio toujours active : en « light » (défaut ESP32) la carte rate des paquets → indisponible dans HA.",
      "  power_save_mode: none",
      "  ap:",
      `    ssid: ${q(`${apName} Setup`)}`,
      "",
      "captive_portal:",
      "",
    );
  }
  push("web_server:", "  port: 80", "");

  const sensors: string[] = [];
  const binarySensors: string[] = [];
  const switches: string[] = [];
  const textSensors: string[] = [];
  const numbers: string[] = [];
  const selects: string[] = [];
  const buttons: string[] = [];
  const outputs: string[] = [];
  const lights: string[] = [];
  const extra: string[] = [];

  // Bus OneWire
  if (ids.some((id) => ONEWIRE_COMPONENTS.has(id))) {
    push("one_wire:", "  - platform: gpio", `    pin: ${gpio(pins["onewire.data"])}`, "");
    if (ids.includes("ds18b20")) {
      sensors.push("  - platform: dallas_temp", `    name: ${q("Température DS18B20")}`, "    update_interval: 30s");
    }
  }

  // Bus I²C
  if (ids.some((id) => I2C_COMPONENTS.has(id))) {
    push("i2c:", `  sda: ${gpio(pins["i2c.sda"])}`, `  scl: ${gpio(pins["i2c.scl"])}`, "  scan: true", "");
    if (ids.includes("bme280")) {
      sensors.push(
        "  - platform: bme280_i2c",
        "    address: 0x76",
        "    temperature:",
        `      name: ${q("Température BME280")}`,
        "    humidity:",
        `      name: ${q("Humidité BME280")}`,
        "    pressure:",
        `      name: ${q("Pression BME280")}`,
        "    update_interval: 60s",
      );
    }
    if (ids.includes("bmp280")) {
      sensors.push(
        "  - platform: bmp280_i2c",
        "    address: 0x76",
        "    temperature:",
        `      name: ${q("Température BMP280")}`,
        "    pressure:",
        `      name: ${q("Pression BMP280")}`,
        "    update_interval: 60s",
      );
    }
    if (ids.includes("aht20")) {
      sensors.push(
        "  - platform: aht10",
        "    variant: AHT20",
        "    temperature:",
        `      name: ${q("Température AHT20")}`,
        "    humidity:",
        `      name: ${q("Humidité AHT20")}`,
        "    update_interval: 60s",
      );
    }
    if (ids.includes("sht3x")) {
      sensors.push(
        "  - platform: sht3xd",
        "    temperature:",
        `      name: ${q("Température SHT3x")}`,
        "    humidity:",
        `      name: ${q("Humidité SHT3x")}`,
        "    update_interval: 60s",
      );
    }
    if (ids.includes("bh1750")) {
      sensors.push("  - platform: bh1750", `    name: ${q("Luminosité")}`, "    update_interval: 60s");
    }
    if (ids.includes("scd40")) {
      sensors.push(
        "  - platform: scd4x",
        "    co2:",
        `      name: ${q("CO₂")}`,
        "    temperature:",
        `      name: ${q("Température SCD40")}`,
        "    humidity:",
        `      name: ${q("Humidité SCD40")}`,
        "    update_interval: 60s",
      );
    }
    if (ids.includes("ssd1306")) {
      extra.push(
        "display:",
        "  - platform: ssd1306_i2c",
        `    model: ${q("SSD1306 128x64")}`,
        "    address: 0x3C",
        "    lambda: |-",
        "      it.rectangle(0, 0, it.get_width(), it.get_height());",
        "",
      );
    }
  }

  // UART (un port par module série)
  const uarts = uartConsumers(ids);
  if (uarts.length) {
    push("uart:");
    for (const id of uarts) {
      push(
        `  - id: uart_${id}`,
        `    rx_pin: ${gpio(pins[`${id}.rx`])}`,
        `    tx_pin: ${gpio(pins[`${id}.tx`])}`,
        `    baud_rate: ${pins[uartBaudKey(id)]}`,
        "    parity: NONE",
        "    stop_bits: 1",
        // Tampon assez grand pour ne rien perdre quand la boucle est occupée (requête HTTPS ~2 s).
        // LD2450 : ~300 o/s en continu, le tampon par défaut (256 o) déborde pendant le heartbeat HTTPS.
        ...(id === "hlk_ld2451" || id === "hlk_ld2450" || id === "hlk_ld2412" ? ["    rx_buffer_size: 1024"] : []),
      );
    }
    push("");
  }
  // LD2451 : pas de composant natif ESPHome → composant externe DevForge (components/ld2451).
  if (uarts.includes("hlk_ld2451")) {
    lines.splice(
      lines.indexOf("logger:"),
      0,
      "# HLK-LD2451 : composant externe DevForge (protocole HLK V1.03, profil et diagnostic UART).",
      "external_components:",
      `  - source: ${input.externalSource || DEVFORGE_COMPONENTS_SOURCE}`,
      "    components: [ld2451]",
      "",
    );
    push(
      markerLine("ld2451"),
      "ld2451:",
      "  - id: radar_hlk_ld2451",
      "    uart_id: uart_hlk_ld2451",
      "    # Profil envoyé au radar au démarrage et à chaque reconnexion (réglage usine : souvent approche seule, 5 km/h min).",
      "    max_distance: 100",
      "    direction: both",
      "    min_speed: 0",
      "    no_target_delay: 5s",
      "",
    );
    binarySensors.push(
      "  - platform: ld2451",
      "    ld2451_id: radar_hlk_ld2451",
      "    has_target:",
      `      name: ${q("Présence LD2451")}`,
      "    has_approaching_target:",
      `      name: ${q("Cible qui approche LD2451")}`,
    );
    sensors.push(
      "  - platform: ld2451",
      "    ld2451_id: radar_hlk_ld2451",
      "    target_count:",
      `      name: ${q("Cibles LD2451")}`,
      // Jusqu'à 5 cibles (distance, vitesse, angle, x/y calculés) ; 2 à 5 désactivées par défaut dans HA.
      ...Array.from({ length: LD2451_MAX_TARGETS }, (_, i) => targetSensorLines("    ", i + 1)).flat(),
      "    # Diagnostic UART (publié toutes les 10 s) : 0 octet = câblage, alimentation ou débit.",
      "    bytes_received:",
      `      name: ${q("LD2451 octets reçus")}`,
      "    frames_valid:",
      `      name: ${q("LD2451 trames valides")}`,
      "    frames_invalid:",
      `      name: ${q("LD2451 trames invalides")}`,
    );
    textSensors.push(
      "  - platform: ld2451",
      "    ld2451_id: radar_hlk_ld2451",
      ...Array.from({ length: LD2451_MAX_TARGETS }, (_, i) => targetDirectionLines("    ", i + 1)).flat(),
      "    last_bytes:",
      `      name: ${q("LD2451 derniers octets")}`,
      "    radar_config:",
      `      name: ${q("LD2451 réglage radar")}`,
    );
    // Réglages en direct depuis Home Assistant (sans recompiler).
    const controls = ld2451ControlItems("radar_hlk_ld2451");
    switches.push(...controls.switch.flat());
    numbers.push(...controls.number.flat());
    selects.push(...controls.select.flat());
    buttons.push(...controls.button.flat());
  }
  const radars = uarts.filter((id) => id === "hlk_ld2450");
  if (radars.length) {
    push("ld2450:");
    for (const id of radars) {
      push(`  - id: radar_${id}`, `    uart_id: uart_${id}`);
    }
    push("");
    for (const id of radars) {
      const label = id === "hlk_ld2450" ? "LD2450" : "LD2451";
      binarySensors.push(
        "  - platform: ld2450",
        `    ld2450_id: radar_${id}`,
        "    has_target:",
        `      name: ${q(`Présence ${label}`)}`,
        "    has_moving_target:",
        `      name: ${q(`Cible en mouvement ${label}`)}`,
        "    has_still_target:",
        `      name: ${q(`Cible immobile ${label}`)}`,
      );
      sensors.push(
        "  - platform: ld2450",
        `    ld2450_id: radar_${id}`,
        "    target_count:",
        `      name: ${q(`Cibles ${label}`)}`,
        "    still_target_count:",
        `      name: ${q(`Cibles immobiles ${label}`)}`,
        "    moving_target_count:",
        `      name: ${q(`Cibles mobiles ${label}`)}`,
        // Les 3 cibles du LD2450 (X/Y en mm, vitesse en mm/s) : la vue radar les dessine toutes.
        ...[1, 2, 3].flatMap((n) => [
          `    target_${n}:`,
          "      x:",
          `        name: ${q(`Cible ${n} X ${label}`)}`,
          "      y:",
          `        name: ${q(`Cible ${n} Y ${label}`)}`,
          "      speed:",
          `        name: ${q(`Cible ${n} vitesse ${label}`)}`,
          "      angle:",
          `        name: ${q(`Cible ${n} angle ${label}`)}`,
          "      distance:",
          `        name: ${q(`Cible ${n} distance ${label}`)}`,
        ]),
      );
    }
  }
  // LD2412 : composant officiel ESPHome (présence, mouvement, immobile, distances, énergie, réglages).
  if (uarts.includes("hlk_ld2412")) {
    const hub = "radar_hlk_ld2412";
    const ref = `    ld2412_id: ${hub}`;
    push("ld2412:", `  - id: ${hub}`, "    uart_id: uart_hlk_ld2412", "");
    binarySensors.push(
      "  - platform: ld2412",
      ref,
      "    has_target:",
      `      name: ${q("Présence LD2412")}`,
      "    has_moving_target:",
      `      name: ${q("Mouvement LD2412")}`,
      "    has_still_target:",
      `      name: ${q("Présence immobile LD2412")}`,
    );
    sensors.push(
      "  - platform: ld2412",
      ref,
      "    detection_distance:",
      `      name: ${q("Distance de détection LD2412")}`,
      "    moving_distance:",
      `      name: ${q("Distance en mouvement LD2412")}`,
      "    still_distance:",
      `      name: ${q("Distance immobile LD2412")}`,
      "    moving_energy:",
      `      name: ${q("Énergie mouvement LD2412")}`,
      "    still_energy:",
      `      name: ${q("Énergie immobile LD2412")}`,
    );
    textSensors.push("  - platform: ld2412", ref, "    version:", `      name: ${q("Firmware LD2412")}`);
    numbers.push(
      "  - platform: ld2412",
      ref,
      "    timeout:",
      `      name: ${q("Délai avant absence LD2412")}`,
      "    min_distance_gate:",
      `      name: ${q("Porte min LD2412")}`,
      "    max_distance_gate:",
      `      name: ${q("Porte max LD2412")}`,
    );
    selects.push("  - platform: ld2412", ref, "    distance_resolution:", `      name: ${q("Résolution distance LD2412")}`);
    switches.push("  - platform: ld2412", ref, "    engineering_mode:", `      name: ${q("Mode ingénieur LD2412")}`);
    buttons.push(
      "  - platform: ld2412",
      ref,
      "    query_params:",
      `      name: ${q("Relire réglages LD2412")}`,
      "    restart:",
      `      name: ${q("Redémarrer LD2412")}`,
    );
  }
  if (uarts.includes("mhz19")) {
    sensors.push(
      "  - platform: mhz19",
      "    uart_id: uart_mhz19",
      "    co2:",
      `      name: ${q("CO₂ MH-Z19")}`,
      "    temperature:",
      `      name: ${q("Température MH-Z19")}`,
      "    update_interval: 60s",
    );
  }
  if (uarts.includes("pms5003")) {
    sensors.push(
      "  - platform: pmsx003",
      "    uart_id: uart_pms5003",
      "    type: PMSX003",
      "    pm_2_5:",
      `      name: ${q("PM2.5")}`,
      "    pm_10_0:",
      `      name: ${q("PM10")}`,
    );
  }

  // GPIO simples
  if (ids.includes("dht22")) {
    sensors.push(
      "  - platform: dht",
      `    pin: ${gpio(pins["dht22.data"])}`,
      "    model: DHT22",
      "    temperature:",
      `      name: ${q("Température DHT22")}`,
      "    humidity:",
      `      name: ${q("Humidité DHT22")}`,
      "    update_interval: 60s",
    );
  }
  if (ids.includes("gpio_button")) {
    binarySensors.push(
      "  - platform: gpio",
      `    name: ${q("Bouton")}`,
      "    pin:",
      `      number: ${gpio(pins["gpio_button.signal"])}`,
      "      mode: INPUT_PULLUP",
      "      inverted: true",
    );
  }
  if (ids.includes("pir")) {
    binarySensors.push("  - platform: gpio", `    name: ${q("Mouvement")}`, "    device_class: motion", `    pin: ${gpio(pins["pir.signal"])}`);
  }
  if (ids.includes("reed")) {
    binarySensors.push(
      "  - platform: gpio",
      `    name: ${q("Contact")}`,
      "    device_class: door",
      "    pin:",
      `      number: ${gpio(pins["reed.signal"])}`,
      "      mode: INPUT_PULLUP",
    );
  }
  if (ids.includes("relay")) {
    switches.push("  - platform: gpio", `    name: ${q("Relais")}`, `    pin: ${gpio(pins["relay.signal"])}`, "    restore_mode: RESTORE_DEFAULT_OFF");
  }
  if (ids.includes("led_gpio")) {
    switches.push("  - platform: gpio", `    name: ${q("LED")}`, `    pin: ${gpio(pins["led_gpio.signal"])}`);
  }
  if (ids.includes("ws2812")) {
    lights.push(
      board === "ESP8266" ? "  - platform: neopixelbus" : "  - platform: esp32_rmt_led_strip",
      ...(board === "ESP8266" ? ["    type: GRB", "    variant: WS2812"] : ["    rgb_order: GRB", "    chipset: WS2812"]),
      `    pin: ${gpio(pins["ws2812.data"])}`,
      "    num_leds: 8",
      `    name: ${q("Ruban LED")}`,
    );
  }
  if (ids.includes("servo")) {
    outputs.push(
      board === "ESP8266" ? "  - platform: esp8266_pwm" : "  - platform: ledc",
      "    id: servo_pwm",
      `    pin: ${gpio(pins["servo.pwm"])}`,
      "    frequency: 50 Hz",
    );
    extra.push("servo:", "  - id: servo_1", "    output: servo_pwm", "");
  }
  if (ids.includes("hx711")) {
    sensors.push(
      "  - platform: hx711",
      `    name: ${q("Poids (brut)")}`,
      `    dout_pin: ${gpio(pins["hx711.dout"])}`,
      `    clk_pin: ${gpio(pins["hx711.clk"])}`,
      "    update_interval: 10s",
    );
  }
  if (ids.includes("adc")) {
    sensors.push(
      "  - platform: adc",
      `    pin: ${board === "ESP8266" ? "A0" : gpio(pins["adc.signal"])}`,
      `    name: ${q("Tension")}`,
      ...(board === "ESP8266" ? [] : ["    attenuation: auto"]),
      "    update_interval: 30s",
    );
  }

  sensors.push("  - platform: wifi_signal", `    name: ${q("Signal Wi-Fi")}`, "    update_interval: 60s");
  // Santé : uptime et cause du dernier redémarrage (watchdog, brownout…) pour le Dépannage.
  sensors.push("  - platform: uptime", `    name: ${q("Uptime")}`, "    update_interval: 60s", "    entity_category: diagnostic");
  textSensors.push("  - platform: debug", "    reset_reason:", `      name: ${q("Cause du redémarrage")}`, "      entity_category: diagnostic"); // i18n-ignore
  textSensors.push("  - platform: wifi_info", "    ip_address:", `      name: ${q("Adresse IP")}`, "      id: dfesp_ip", "    bssid:", `      name: ${q("Point d'accès Wi-Fi")}`, "      entity_category: diagnostic"); // i18n-ignore

  if (outputs.length) push("output:", ...outputs, "");
  push(...extra);
  if (binarySensors.length) push("binary_sensor:", ...binarySensors, "");
  push("debug:", "  update_interval: 600s", "");
  push("sensor:", ...sensors, "");
  if (switches.length) push("switch:", ...switches, "");
  if (lights.length) push("light:", ...lights, "");
  push("text_sensor:", ...textSensors, "");
  if (numbers.length) push("number:", ...numbers, "");
  if (selects.length) push("select:", ...selects, "");
  if (buttons.length) push("button:", ...buttons, "");

  // Plus de heartbeat HTTPS : http_request est bloquant (TLS ≈ 2 s dans la boucle principale →
  // « interval took a long time », task watchdog). La présence passe par l'API native : le serveur
  // sonde le port 6053 des cartes ESPHome (scripts/esphome-presence.mjs). `input.heartbeat` est ignoré.
  return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}

/** Validation légère côté navigateur (la vraie validation est faite par ESPHome à la compilation). */
export function validateEsphomeYaml(content: string): string[] {
  const errors: string[] = [];
  if (!content.trim()) return [t("esphomeYaml.yaml_can_t_empty")];
  const lines = content.split("\n");
  const rootKeys = new Map<string, number>();
  lines.forEach((line, index) => {
    if (/^\t/.test(line) || /^ *\t/.test(line)) errors.push(t("esphomeYaml.line_use_spaces_not_tabs", { p0: index + 1 }));
    const root = line.match(/^([A-Za-z0-9_]+):/);
    if (root) {
      if (rootKeys.has(root[1])) errors.push(t("esphomeYaml.duplicate_root_level_key_lines", { p0: root[1], p1: rootKeys.get(root[1]), p2: index + 1 }));
      else rootKeys.set(root[1], index + 1);
    }
    const code = line.replace(/(^|\s)#.*$/, "");
    const secret = code.match(/!secret\s+([A-Za-z0-9_]+)/);
    if (secret && !SERVER_SECRETS.includes(secret[1])) {
      errors.push(t("esphomeYaml.line_unknown_secret_available", { p0: index + 1, p1: secret[1], p2: SERVER_SECRETS.join(", ") }));
    }
  });
  if (!rootKeys.has("esphome")) errors.push("Section obligatoire manquante : esphome:");
  if (!["esp32", "esp8266", "rp2040", "bk72xx", "libretiny"].some((k) => rootKeys.has(k))) {
    errors.push(t("esphomeYaml.missing_platform_section_esp32_esp8266"));
  }
  if (!rootKeys.has("wifi")) errors.push("Section obligatoire manquante : wifi:");
  const nameBlock = content.match(/^esphome:\s*\n((?:[ ]+.*\n?)*)/m);
  const name = nameBlock?.[1].match(/^[ ]+name:\s*["']?([^"'\s#]+)/m)?.[1];
  if (!name) errors.push(t("esphomeYaml.esphome_name_required"));
  else if (!/^[a-z0-9-]{1,31}$/.test(name)) errors.push(t("esphomeYaml.esphome_name_lowercase_letters_digits"));
  return errors;
}

/** Plateforme déduite du YAML (pour la compilation et le manifest). */
export function chipOfYaml(content: string): "esp32" | "esp8266" {
  return /^esp8266:/m.test(content) ? "esp8266" : "esp32";
}
