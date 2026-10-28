/**
 * YAML ESPHome de DIAGNOSTIC, généré temporairement à partir du YAML normal d'un appareil
 * (versionné à part : table device_diagnostic_yamls, jamais dans l'historique normal).
 *
 * Ajouts, sans toucher à wifi / api / ota (pour pouvoir revenir au YAML normal en OTA) :
 * - `i2c: scan: true` sur chaque bus déclaré (adresses listées dans les logs au démarrage) ;
 * - pour chaque bus 1-Wire, un text_sensor « Diag 1-Wire <bus> » qui liste les adresses trouvées ;
 * - pour l'UART étudié : deux UART en réception seule, une sur chaque broche (aucune broche pilotée,
 *   donc aucun conflit si les fils sont croisés à l'envers), `debug: direction: BOTH`, et une
 *   auto-détection qui fait tourner les débits (9600, 115200, 256000) en comptant octets et
 *   en-têtes de trame par combinaison → text_sensor « Diag UART » ;
 * - pour chaque broche libre sûre (hors flash, strapping, entrée seule, UART0 selon le moteur de
 *   broches) : binary_sensor GPIO en lecture sans pull + compteur de transitions (lambda) →
 *   text_sensor « Diag activité GPIO » (transitions des 2 dernières secondes) ;
 * - `debug:` (mémoire, temps de boucle, cause du redémarrage), uptime et signal Wi-Fi.
 *
 * Fonctions de correction du YAML normal (dépannage) : inversion RX/TX, débit, adresse I²C.
 */
import { appendListItem, ensureLoggerDebug, ensureRoot, removeComponent, rootSection } from "./esphome-components";
import { parseEsphomeYaml, usedGpios, type Bus, type EsphomeModel, type ModelComponent } from "./esphome-model";
import { chipOf } from "./pin-engine";
import { appendToItem, itemValue, sectionItems, type TextItem } from "./yaml-updates";
import { t as tr } from "../i18n";

export const DIAG_MARK = "# DevForge : YAML de DIAGNOSTIC temporaire";
export const UART_TEST_BAUDS = [9600, 115200, 256000];

/** Débit attendu par plateforme (documentation des modules). */
export const EXPECTED_BAUD: Record<string, number> = {
  ld2451: 115200,
  ld2450: 256000,
  ld2410: 256000,
  ld2412: 256000,
  ld2420: 115200,
  mhz19: 9600,
  pmsx003: 9600,
  sds011: 9600,
  gps: 9600,
  senseair: 9600,
  cse7766: 4800,
  hlk_fm22x: 115200,
};

/** En-têtes de trame spontanées reconnues (hex) par plateforme ; sinon toutes. */
export const FRAME_HEADERS: Record<string, string[]> = {
  ld2451: ["F4F3F2F1", "FDFCFBFA"],
  ld2410: ["F4F3F2F1", "FDFCFBFA"],
  ld2412: ["F4F3F2F1", "FDFCFBFA"],
  ld2420: ["F4F3F2F1", "FDFCFBFA"],
  ld2450: ["AAFF0300", "FDFCFBFA"],
  pmsx003: ["424D"],
  sds011: ["AAC0"],
  mhz19: ["FF86"],
  gps: ["2447"],
};
/** Modules qui émettent seuls (sans requête) : l'écoute seule + rotation des débits a un sens. */
export const STREAMING = new Set(["ld2451", "ld2410", "ld2412", "ld2420", "ld2450", "pmsx003", "sds011", "gps"]);
const ALL_HEADERS = ["F4F3F2F1", "FDFCFBFA", "AAFF0300", "424D", "AAC0"];

export interface UartProbe {
  busId: string | null;
  rx: number;
  tx: number;
  baud: number;
  bauds: number[];
  /** Plateformes consommatrices retirées pendant le diagnostic (ld2451…). */
  consumers: string[];
  headers: string[];
}

export interface DiagnosticPlan {
  yaml: string;
  gpios: number[];
  uart: UartProbe | null;
  oneWire: string[];
  i2cBuses: number;
  notes: string[];
}

const q = (s: string) => JSON.stringify(s);
const lines = (t: string) => String(t ?? "").replace(/\r\n/g, "\n").split("\n");

/** Remplace (ou ajoute) `key: value` dans les éléments d'une section qui satisfont `match`. */
export function setItemKey(text: string, domain: string, match: (t: string, it: TextItem, index: number) => boolean, key: string, value: string): string {
  let t = text;
  const count = sectionItems(t, domain).length;
  for (let k = 0; k < count; k++) {
    const it = sectionItems(t, domain)[k];
    if (!match(t, it, k)) continue;
    const ls = lines(t);
    const re = new RegExp(`^(\\s*(?:-\\s+)?)${key}:.*$`);
    let done = false;
    for (let i = it.start; i < it.end; i++) {
      const lead = i === it.start ? ls[i].replace(/^(\s*)-\s/, (_m, sp: string) => `${sp}  `) : ls[i];
      if (new RegExp(`^ {${it.keyIndent}}${key}:`).test(lead)) {
        ls[i] = ls[i].replace(re, `$1${key}: ${value}`);
        done = true;
        break;
      }
    }
    t = done ? ls.join("\n") : appendToItem(t, it, [`${" ".repeat(it.keyIndent)}${key}: ${value}`]);
  }
  return t;
}

/** Bus UART étudié : celui demandé, sinon le premier avec RX et TX. */
export function pickUart(model: EsphomeModel, busId?: string | null): { bus: Bus; index: number } | null {
  const uarts = model.buses.filter((b) => b.kind === "uart");
  const index = busId ? uarts.findIndex((b) => b.id === busId) : uarts.findIndex((b) => b.rx?.gpio != null && b.tx?.gpio != null);
  return index >= 0 ? { bus: uarts[index], index } : null;
}

/** Composants qui consomment ce bus UART (hub + entités rattachées). */
export function uartConsumers(model: EsphomeModel, bus: Bus): ModelComponent[] {
  const single = model.buses.filter((b) => b.kind === "uart").length === 1;
  const hubs = model.components.filter((c) => c.bus?.kind === "uart" && (c.bus.id === bus.id || (!c.bus.id && single)));
  const ids = new Set(hubs.map((c) => c.id).filter(Boolean) as string[]);
  const platforms = new Set(hubs.filter((c) => c.domain === "component").map((c) => c.platform));
  const children = model.components.filter((c) => !hubs.includes(c) && ((c.parent && ids.has(c.parent)) || (!c.parent && c.domain !== "component" && platforms.has(c.platform))));
  return [...hubs, ...children];
}

/** Broches libres sûres pour la lecture : ni flash, ni strapping, ni entrée seule, ni UART0, ni déjà utilisées. */
export function safeFreePins(model: EsphomeModel, exclude: number[] = [], text = ""): number[] {
  const chip = chipOf(model);
  // Broches citées ailleurs (status_led, blocs non modélisés…) : exclues par prudence.
  const literal = [...text.matchAll(/\b(?:GPIO|number:\s*|pin:\s*)(\d{1,2})(?!\d)/g)].map((m) => Number(m[1]));
  // Ethernet RMII (LAN8720…) : broches câblées en dur par l'ESP-IDF.
  const rmii = chip.id === "ESP32" && /^ethernet:/m.test(text) && !/^\s+type:\s*(W5500|DM9051|ENC28J60)/im.test(text) ? [0, 19, 21, 22, 25, 26, 27] : [];
  const used = new Set([...usedGpios(model).keys(), ...exclude, ...literal, ...rmii]);
  const bad = new Set([...chip.flash, ...chip.strapping, ...chip.inputOnly, ...chip.uart0]);
  const all = [...new Set([...chip.preferred, ...Object.values(chip.defaults)])].sort((a, b) => a - b);
  return all.filter((g) => !bad.has(g) && !used.has(g) && !(chip.id === "ESP8266" && g === 17));
}

function headerCheck(headers: string[]): string {
  const parts = headers.map((h) => {
    const bytes = h.match(/../g) || [];
    const off = 4 - bytes.length;
    return `(${bytes.map((b, i) => `l[${off + i}] == 0x${b}`).join(" && ")})`;
  });
  return parts.join(" || ") || "false";
}

/** Retire les éléments de liste (toutes sections racines) dont le texte appelle `id(<id>)` pour l'un des `ids`. */
export function removeItemsReferencing(text: string, ids: string[]): string {
  if (!ids.length) return text;
  const re = new RegExp(`\\bid\\((${ids.map((i) => i.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\)`);
  let t = text;
  const roots = [...new Set(t.split("\n").map((l) => l.match(/^([a-z_][a-z0-9_]*):/)?.[1]).filter(Boolean) as string[])];
  for (const key of roots) {
    const items = sectionItems(t, key);
    if (items.length < 1) continue;
    const ls = t.split("\n");
    for (let k = items.length - 1; k >= 0; k--) {
      const it = items[k];
      if (!/^\s*-\s/.test(ls[it.start])) continue;
      if (re.test(ls.slice(it.start, it.end).join("\n"))) t = removeComponent(t, { domain: key, platform: key, index: k });
    }
  }
  return t;
}

export interface DiagnosticOptions {
  /** Bus UART à étudier (id) ; null pour aucun. Par défaut le premier UART. */
  uartBus?: string | null;
  /** Sonder les broches libres sûres (par défaut oui). */
  freePins?: boolean;
  /** Version du YAML normal de base (pour l'en-tête). */
  baseVersion?: number | null;
}

/** Génère le YAML de diagnostic à partir du YAML normal. */
export function generateDiagnosticYaml(normal: string, options: DiagnosticOptions = {}): DiagnosticPlan {
  let t = String(normal ?? "").replace(/\r\n/g, "\n").replace(/\s+$/, "") + "\n";
  const notes: string[] = [];
  let model = parseEsphomeYaml(t);
  const esp8266 = model.platform === "esp8266";
  const globals: string[] = [];
  const intervals: string[] = [];
  const textSensors: string[] = [];
  const binarySensors: string[] = [];
  const sensors: string[] = [];

  // UART : réception seule sur les deux broches, consommateurs retirés le temps du diagnostic.
  let uart: UartProbe | null = null;
  const picked = options.uartBus === null ? null : pickUart(model, options.uartBus);
  const pickedConsumers = picked ? uartConsumers(model, picked.bus) : [];
  const streaming = pickedConsumers.length > 0 && pickedConsumers.every((c) => STREAMING.has(c.platform));
  if (picked && streaming && picked.bus.rx?.gpio != null && picked.bus.tx?.gpio != null) {
    const { bus } = picked;
    const rxG = picked.bus.rx.gpio;
    const txG = picked.bus.tx.gpio;
    const consumers = uartConsumers(model, bus);
    const platforms = [...new Set(consumers.map((c) => c.platform))];
    // Entités d'abord puis hubs, par index décroissant dans chaque liste : les index restent valides.
    const order = [...consumers].sort((x, y) => Number(x.domain === "component") - Number(y.domain === "component") || x.domain.localeCompare(y.domain) || y.index - x.index);
    for (const victim of order) t = removeComponent(t, victim);
    // Entités template qui pilotent un hub retiré (ex. réglages LD2451 v3 : id(radar).set_…) : retirées aussi.
    t = removeItemsReferencing(t, consumers.filter((c) => c.domain === "component" && c.id).map((c) => c.id as string));
    for (const p of platforms) t = t.replace(new RegExp(`^# devforge: ${p} v\\d+\\n`, "m"), "");
    model = parseEsphomeYaml(t);
    const busIndex = model.buses.filter((b) => b.kind === "uart").findIndex((b) => b.id === bus.id && b.rx?.gpio === bus.rx?.gpio);
    if (busIndex >= 0) t = removeComponent(t, { domain: "uart", platform: "uart", index: busIndex });
    const configured = bus.baud || 115200;
    const bauds = [configured, ...UART_TEST_BAUDS.filter((b) => b !== configured)];
    const headerPlatform = platforms.find((p) => FRAME_HEADERS[p]);
    const headers = headerPlatform ? FRAME_HEADERS[headerPlatform] : ALL_HEADERS;
    uart = { busId: bus.id, rx: rxG, tx: txG, baud: configured, bauds, consumers: platforms, headers };
    const pins = [rxG, txG];
    pins.forEach((gpio, i) => {
      t = appendListItem(t, "uart", [
        `  - id: diag_uart_${i ? "b" : "a"}`,
        `    rx_pin: GPIO${gpio}`,
        `    baud_rate: ${configured}`,
        "    rx_buffer_size: 1024",
        "    debug:",
        "      direction: BOTH",
        "      after:",
        "        bytes: 64",
        "        timeout: 100ms",
      ]);
    });
    globals.push(
      "  - id: diag_uart_stats",
      `    type: ${q(`std::array<uint32_t, ${pins.length * bauds.length * 2}>`)}`,
      "  - id: diag_uart_step",
      "    type: int",
      "    initial_value: '0'",
      "  - id: diag_uart_since",
      "    type: uint32_t",
      "    initial_value: '0'",
    );
    const B = bauds.join(", ");
    intervals.push(
      "  # Auto-détection UART : un débit toutes les 4 s, octets et en-têtes de trame comptés par broche.",
      "  - interval: 20ms",
      "    then:",
      "      - lambda: |-",
      `          static const uint32_t BAUDS[${bauds.length}] = {${B}};`,
      "          static uint8_t last[2][4] = {{0}};",
      "          uart::UARTComponent *u[2] = {id(diag_uart_a), id(diag_uart_b)};",
      "          const uint32_t now = millis();",
      "          int step = id(diag_uart_step);",
      "          if (now - id(diag_uart_since) > 4000) {",
      `            step = (step + 1) % ${bauds.length};`,
      "            id(diag_uart_step) = step;",
      "            id(diag_uart_since) = now;",
      "            for (auto *x : u) {",
      "              x->set_baud_rate(BAUDS[step]);",
      "              x->load_settings(false);",
      "              uint8_t b;",
      "              while (x->available()) x->read_byte(&b);",
      "            }",
      "            return;",
      "          }",
      "          const bool settle = now - id(diag_uart_since) < 300;",
      "          auto &s = id(diag_uart_stats);",
      "          for (int p = 0; p < 2; p++) {",
      "            uint8_t b;",
      "            while (u[p]->available() && u[p]->read_byte(&b)) {",
      "              if (settle) continue;",
      `              const int k = (p * ${bauds.length} + step) * 2;`,
      "              s[k]++;",
      "              uint8_t *l = last[p];",
      "              l[0] = l[1]; l[1] = l[2]; l[2] = l[3]; l[3] = b;",
      `              if (${headerCheck(headers)}) s[k + 1]++;`,
      "            }",
      "          }",
    );
    textSensors.push(
      "  - platform: template",
      `    name: ${q("Diag UART")}`,
      "    id: diag_uart",
      "    update_interval: 2s",
      "    entity_category: diagnostic",
      "    lambda: |-",
      `          static const uint32_t BAUDS[${bauds.length}] = {${B}};`,
      `          const int PINS[2] = {${pins.join(", ")}};`,
      "          static uint32_t prev[2] = {0, 0};",
      "          auto &s = id(diag_uart_stats);",
      "          std::string out;",
      "          char buf[48];",
      "          for (int p = 0; p < 2; p++) {",
      "            uint32_t total = 0;",
      `            for (int k = 0; k < ${bauds.length}; k++) {`,
      `              const int i = (p * ${bauds.length} + k) * 2;`,
      "              total += s[i];",
      "              snprintf(buf, sizeof(buf), \"%s%d@%u=%u/%u\", out.empty() ? \"\" : \";\", PINS[p], (unsigned) BAUDS[k], (unsigned) s[i], (unsigned) s[i + 1]);",
      "              out += buf;",
      "            }",
      "            snprintf(buf, sizeof(buf), \";r%d=%u\", PINS[p], (unsigned) (total - prev[p]));",
      "            out += buf;",
      "            prev[p] = total;",
      "          }",
      "          snprintf(buf, sizeof(buf), \";test=%u\", (unsigned) BAUDS[id(diag_uart_step)]);",
      "          out += buf;",
      "          return out;",
    );
    notes.push(
      tr("diagnosticYaml.uart_removed_during_diagnostic_receive", { p0: bus.id ?? "", p1: platforms.join(", ") || tr("common.peripheral"), rxG, txG, p4: bauds.join(" / ") }),
    );
    if (esp8266 && bauds.includes(256000)) notes.push("ESP8266 : UART logicielle, 256000 bauds peu fiable.");
  } else if (picked && options.uartBus !== null) {
    notes.push(
      !pickedConsumers.length
        ? tr("diagnosticYaml.uart_no_peripheral_declared_debug", { p0: picked.bus.id ?? "" })
        : !streaming
          ? tr("diagnosticYaml.uart_only_talks_response_request", { p0: picked.bus.id ?? "", p1: [...new Set(pickedConsumers.map((c) => c.platform))].join(", ") })
          : tr("diagnosticYaml.uart_without_numbered_rx_tx_2"),
    );
  }

  // Autres UART (conservés) : debug BOTH + compteurs d'octets reçus / envoyés.
  const uartCount = sectionItems(t, "uart").length;
  for (let k = 0; k < uartCount; k++) {
    const it = sectionItems(t, "uart")[k];
    const id = itemValue(t, it, "id");
    if (id === "diag_uart_a" || id === "diag_uart_b" || itemValue(t, it, "debug") != null) continue;
    const pad = " ".repeat(it.keyIndent);
    const tag = id || `uart${k}`;
    const g = `diag_bytes_${k}`;
    t = appendToItem(t, it, [
      `${pad}debug:`,
      `${pad}  direction: BOTH`,
      `${pad}  after:`,
      `${pad}    bytes: 64`,
      `${pad}    timeout: 100ms`,
      `${pad}  sequence:`,
      `${pad}    - lambda: |-`,
      `${pad}        UARTDebug::log_hex(direction, bytes, ' ');`,
      `${pad}        id(${g})[direction == uart::UART_DIRECTION_RX ? 0 : 1] += bytes.size();`,
    ]);
    globals.push(`  - id: ${g}`, `    type: ${q("std::array<uint32_t, 2>")}`);
    sensors.push(
      "  - platform: template",
      `    name: ${q(`Diag UART ${tag} octets reçus`)}`,
      `    lambda: return id(${g})[0];`,
      "    update_interval: 2s",
      "    state_class: total_increasing",
      "    entity_category: diagnostic",
      "  - platform: template",
      `    name: ${q(`Diag UART ${tag} octets envoyés`)}`,
      `    lambda: return id(${g})[1];`,
      "    update_interval: 2s",
      "    state_class: total_increasing",
      "    entity_category: diagnostic",
    );
  }

  // I²C : scan au démarrage (adresses listées dans les logs, rejouées à la connexion).
  model = parseEsphomeYaml(t);
  const i2cBuses = sectionItems(t, "i2c").length;
  if (i2cBuses) t = setItemKey(t, "i2c", () => true, "scan", "true");

  // 1-Wire : adresses trouvées sur chaque bus.
  const oneWire: string[] = [];
  const owCount = sectionItems(t, "one_wire").length;
  for (let k = 0; k < owCount; k++) {
    const it = sectionItems(t, "one_wire")[k];
    let id = itemValue(t, it, "id");
    if (!id) {
      id = `diag_ow_${k}`;
      t = appendToItem(t, it, [`${" ".repeat(it.keyIndent)}id: ${id}`]);
    }
    oneWire.push(id);
    textSensors.push(
      "  - platform: template",
      `    name: ${q(`Diag 1-Wire ${id}`)}`,
      "    update_interval: 10s",
      "    entity_category: diagnostic",
      "    lambda: |-",
      "          std::string out;",
      "          char b[20];",
      `          for (auto a : id(${id})->get_devices()) {`,
      "            snprintf(b, sizeof(b), \"%s%016llX\", out.empty() ? \"\" : \" \", (unsigned long long) a);",
      "            out += b;",
      "          }",
      "          return out.empty() ? std::string(\"aucune\") : out;",
    );
  }

  // Broches libres sûres : lecture sans pull et compteur de transitions.
  const gpios = options.freePins === false ? [] : safeFreePins(parseEsphomeYaml(t), uart ? [uart.rx, uart.tx] : [], normal);
  if (gpios.length) {
    globals.push("  - id: diag_edges", `    type: ${q(`std::array<uint32_t, ${gpios.length}>`)}`);
    gpios.forEach((g, i) => {
      binarySensors.push(
        "  - platform: gpio",
        `    name: ${q(`Diag GPIO${g}`)}`,
        `    id: diag_gpio_${g}`,
        "    entity_category: diagnostic",
        "    pin:",
        `      number: GPIO${g}`,
        "      mode:",
        "        input: true",
        "    use_interrupt: false",
        "    on_state:",
        `      - lambda: id(diag_edges)[${i}]++;`,
      );
    });
    textSensors.push(
      "  - platform: template",
      `    name: ${q("Diag activité GPIO")}`,
      "    id: diag_gpio_activity",
      "    update_interval: 2s",
      "    entity_category: diagnostic",
      "    lambda: |-",
      `          const int PINS[${gpios.length}] = {${gpios.join(", ")}};`,
      `          static uint32_t prev[${gpios.length}] = {0};`,
      "          auto &e = id(diag_edges);",
      "          std::string out;",
      "          char buf[16];",
      `          for (int i = 0; i < ${gpios.length}; i++) {`,
      "            snprintf(buf, sizeof(buf), \"%s%d:%u\", i ? \" \" : \"\", PINS[i], (unsigned) (e[i] - prev[i]));",
      "            out += buf;",
      "            prev[i] = e[i];",
      "          }",
      "          return out;",
    );
  }

  // État de la carte.
  if (!rootSection(t, "debug")) t = ensureRoot(t, "debug", ["  update_interval: 5s"]);
  sensors.push(
    "  - platform: debug",
    "    free:",
    `      name: ${q("Diag mémoire libre")}`,
    "    loop_time:",
    `      name: ${q("Diag temps de boucle")}`,
    "  - platform: uptime",
    `    name: ${q("Diag uptime")}`,
    "    update_interval: 10s",
  );
  if (!rootSection(t, "ethernet") && rootSection(t, "wifi") && !/platform: wifi_signal/.test(t)) sensors.push("  - platform: wifi_signal", `    name: ${q("Diag signal Wi-Fi")}`, "    update_interval: 10s");
  textSensors.push("  - platform: debug", "    reset_reason:", `      name: ${q("Diag cause du redémarrage")}`, "    device:", `      name: ${q("Diag carte")}`);

  t = ensureLoggerDebug(t);
  // Plus de deux UART en plus des logs série : libère l'UART0 (les logs restent visibles par l'API).
  if (uart && !esp8266 && sectionItems(t, "uart").length > 2) t = setItemKey(t, "logger", () => true, "baud_rate", "0");
  for (const [domain, block] of [["globals", globals], ["binary_sensor", binarySensors], ["sensor", sensors], ["text_sensor", textSensors], ["interval", intervals]] as const) {
    if (!block.length) continue;
    // Un seul appendListItem par bloc : les éléments sont déjà indentés en liste.
    t = appendListItem(t, domain, [...block]);
  }
  const head = `${DIAG_MARK}${options.baseVersion ? ` (base : version ${options.baseVersion})` : ""}.\n# Revenir au YAML normal depuis l'onglet Dépannage de la fiche.\n`;
  return { yaml: head + t.replace(/\n{3,}/g, "\n\n"), gpios, uart, oneWire, i2cBuses, notes };
}

export function isDiagnosticYaml(text: string): boolean {
  return String(text ?? "").startsWith(DIAG_MARK);
}

// ─── Corrections du YAML normal ─────────────────────────────────────────────────────────────────

function uartMatch(busId: string | null) {
  return (t: string, it: TextItem, index: number) => (busId ? itemValue(t, it, "id") === busId : index === 0);
}

/** Fixe les broches et/ou le débit d'un UART (par id, sinon le premier). */
export function setUartSettings(text: string, busId: string | null, settings: { rx?: number; tx?: number; baud?: number }): string {
  let t = text;
  const model = parseEsphomeYaml(t);
  const gpio = (n: number) => (model.platform === "esp8266" && n === 17 ? "A0" : `GPIO${n}`);
  if (settings.rx != null) t = setItemKey(t, "uart", uartMatch(busId), "rx_pin", gpio(settings.rx));
  if (settings.tx != null) t = setItemKey(t, "uart", uartMatch(busId), "tx_pin", gpio(settings.tx));
  if (settings.baud != null) t = setItemKey(t, "uart", uartMatch(busId), "baud_rate", String(settings.baud));
  return t;
}

/** Inverse rx_pin et tx_pin d'un UART. */
export function swapUartPins(text: string, busId: string | null): string {
  const bus = pickUart(parseEsphomeYaml(text), busId)?.bus;
  if (!bus?.rx || !bus.tx || bus.rx.gpio == null || bus.tx.gpio == null) throw new Error(tr("diagnosticYaml.uart_without_numbered_rx_tx"));
  return setUartSettings(text, bus.id, { rx: bus.tx.gpio, tx: bus.rx.gpio });
}

/** Adresse I²C d'un composant (domaine + index dans sa liste). */
export function setI2cAddress(text: string, c: Pick<ModelComponent, "domain" | "platform" | "index">, address: string): string {
  const domain = c.domain === "component" ? c.platform : c.domain;
  return setItemKey(text, domain, (_t, _it, k) => k === c.index, "address", address);
}
