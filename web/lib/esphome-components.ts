/**
 * Référentiel des composants ESPHome (data/esphome-components.json, généré depuis le dépôt officiel
 * esphome/esphome par scripts/build-esphome-components.py) + insertion / retrait de blocs YAML.
 * Les fiches maison (esp-components.ts) ne sont qu'une surcouche : silhouette, conseils, défauts.
 */
import { componentById, type EspComponent } from "./esp-components";
import { parseEsphomeYaml, usedGpios, type EsphomeModel, type ModelComponent } from "./esphome-model";
import { chipOf, pinWarnings, roleOfPinKey, suggestPins, type PinRole } from "./pin-engine";
import { t } from "../i18n";

export type RefBus = "uart" | "i2c" | "spi" | "one_wire" | "i2s_audio" | "modbus" | "canbus" | "remote_receiver" | "remote_transmitter";

export interface RefParam {
  key: string;
  required: boolean;
  default?: string | number | boolean;
}

export interface RefPlatform {
  bus: RefBus[];
  pinKeys: { key: string; required: boolean }[];
  params: RefParam[];
  doc: string | null;
  subEntities?: string[];
  hub?: string;
}

export interface RefComponent {
  name: string;
  kind: "domain" | "component";
  domains: string[];
  platforms: Record<string, RefPlatform>;
  bus: RefBus[];
  pinKeys: { key: string; required: boolean }[];
  params: RefParam[];
  multiConf: boolean;
  doc: string | null;
  subEntities?: string[];
  /** Entrée ajoutée par DevForge (composant externe), absente d'ESPHome. */
  external?: { source: string };
}

export interface Reference {
  source: string;
  license: string;
  esphomeVersion: string;
  generatedAt: string;
  count: number;
  components: RefComponent[];
}

/** Composant externe DevForge : LD2451 (pas de composant natif ESPHome). */
export const DEVFORGE_EXTERNAL: RefComponent[] = [
  {
    name: "ld2451",
    kind: "component",
    domains: ["sensor", "binary_sensor", "text_sensor"],
    platforms: {
      sensor: { bus: ["uart"], pinKeys: [], params: [], doc: null, subEntities: ["target_count", "target_1", "bytes_received", "frames_valid", "frames_invalid"], hub: "ld2451" },
      binary_sensor: { bus: ["uart"], pinKeys: [], params: [], doc: null, subEntities: ["has_target", "has_approaching_target"], hub: "ld2451" },
      text_sensor: { bus: ["uart"], pinKeys: [], params: [], doc: null, subEntities: ["last_bytes", "radar_config"], hub: "ld2451" },
    },
    bus: ["uart"],
    pinKeys: [],
    params: [
      { key: "presence_profile", required: false, default: true },
      { key: "max_distance", required: false, default: 100 },
      { key: "direction", required: false, default: "both" },
      { key: "min_speed", required: false, default: 0 },
    ],
    multiConf: true,
    doc: "https://github.com/bobdivx/devforge-esp/tree/main/components/ld2451",
    external: { source: "devforge://components" },
  },
];

/** Surcouche maison : plateforme ESPHome → fiche DevForge (silhouette, conseils, broches par défaut). */
export const OVERLAY_BY_PLATFORM: Record<string, string> = {
  dallas_temp: "ds18b20",
  dht: "dht22",
  bme280_i2c: "bme280",
  aht10: "aht20",
  sht3xd: "sht3x",
  bmp280_i2c: "bmp280",
  bh1750: "bh1750",
  scd4x: "scd40",
  ld2450: "hlk_ld2450",
  ld2451: "hlk_ld2451",
  ld2412: "hlk_ld2412",
  mhz19: "mhz19",
  pmsx003: "pms5003",
  hx711: "hx711",
  adc: "adc",
  servo: "servo",
  ssd1306_i2c: "ssd1306",
  neopixelbus: "ws2812",
  esp32_rmt_led_strip: "ws2812",
};

/** Fiche maison pour un composant du YAML (gpio dépend du domaine : relais, bouton, LED). */
export function overlayFor(platform: string, domain = ""): EspComponent | null {
  if (platform === "gpio") {
    if (domain === "switch") return componentById("relay") || null;
    if (domain === "binary_sensor") return componentById("gpio_button") || null;
    if (domain === "output" || domain === "light") return componentById("led_gpio") || null;
  }
  const id = OVERLAY_BY_PLATFORM[platform];
  return id ? componentById(id) || null : null;
}

let cache: Promise<Reference> | null = null;

/** Charge le référentiel (servi par GET /api/esphome/reference). */
export function loadReference(fetcher: (url: string) => Promise<Response> = (u) => fetch(u, { credentials: "same-origin" })): Promise<Reference> {
  cache ??= fetcher("/api/esphome/reference")
    .then((r) => {
      if (!r.ok) throw new Error(t("esphomeComponents.esphome_reference_unavailable", { status: r.status }));
      return r.json() as Promise<Reference>;
    })
    .then((ref) => withExternal(ref))
    .catch((err) => {
      cache = null;
      throw err;
    });
  return cache;
}

export function withExternal(ref: Reference): Reference {
  const names = new Set(ref.components.map((c) => c.name));
  return { ...ref, components: [...ref.components, ...DEVFORGE_EXTERNAL.filter((c) => !names.has(c.name))] };
}

/** Entrées « choisissables » : une par (composant, domaine) ; les composants sans domaine (hubs) aussi. */
export interface RefChoice {
  key: string;
  name: string;
  domain: string | null;
  bus: RefBus[];
  pinKeys: { key: string; required: boolean }[];
  doc: string | null;
  component: RefComponent;
  overlay: EspComponent | null;
}

const NOT_PICKABLE = new Set(["template", "copy", "homeassistant", "version", "uptime", "wifi_signal", "wifi_info", "status", "restart", "safe_mode", "factory_reset", "shutdown", "debug", "internal_temperature", "combination", "total_daily_energy", "integration", "duty_time", "lvgl", "mqtt_subscribe", "api", "logger", "ota", "web_server", "captive_portal", "esphome"]);

export function choices(ref: Reference): RefChoice[] {
  const out: RefChoice[] = [];
  for (const c of ref.components) {
    if (c.kind === "domain" || NOT_PICKABLE.has(c.name)) continue;
    const domains = Object.keys(c.platforms);
    if (!domains.length) {
      // Hub ou composant racine sans plateforme : seulement s'il touche du matériel.
      if (!c.bus.length && !c.pinKeys.length) continue;
      out.push({ key: c.name, name: c.name, domain: null, bus: c.bus, pinKeys: c.pinKeys, doc: c.doc, component: c, overlay: overlayFor(c.name) });
      continue;
    }
    for (const d of domains) {
      const p = c.platforms[d];
      const touchesHw = p.bus.length || p.pinKeys.length || c.bus.length || c.pinKeys.length;
      if (!touchesHw) continue;
      out.push({ key: `${c.name}/${d}`, name: c.name, domain: d, bus: [...new Set([...c.bus, ...p.bus])] as RefBus[], pinKeys: p.pinKeys, doc: p.doc || c.doc, component: c, overlay: overlayFor(c.name, d) });
    }
  }
  return out.sort((a, b) => Number(Boolean(b.overlay)) - Number(Boolean(a.overlay)) || a.name.localeCompare(b.name));
}

export function searchChoices(list: RefChoice[], q: string, filters: { bus?: string; domain?: string } = {}): RefChoice[] {
  const query = q.trim().toLowerCase();
  return list.filter((c) => {
    if (filters.bus && filters.bus !== "gpio" && !c.bus.includes(filters.bus as RefBus)) return false;
    if (filters.bus === "gpio" && (c.bus.length || !c.pinKeys.length)) return false;
    if (filters.domain && c.domain !== filters.domain) return false;
    if (!query) return true;
    return c.name.includes(query) || (c.domain || "").includes(query) || (c.overlay?.name || "").toLowerCase().includes(query) || (c.overlay?.summary || "").toLowerCase().includes(query);
  });
}

// ─── Édition textuelle du YAML (préserve commentaires et tags) ──────────────────────────────

function lines(text: string) {
  return String(text ?? "").replace(/\r\n/g, "\n").split("\n");
}

/** Bornes [début, fin[ d'une section racine `key:` (fin = prochaine clé racine). */
export function rootSection(text: string, key: string): { start: number; end: number } | null {
  const ls = lines(text);
  const start = ls.findIndex((l) => new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:(\\s|$)`).test(l));
  if (start < 0) return null;
  let end = start + 1;
  while (end < ls.length && !/^[^\s#]/.test(ls[end])) end++;
  // Ne pas avaler les commentaires / lignes vides qui précèdent la section suivante.
  while (end - 1 > start && /^\s*(#.*)?$/.test(ls[end - 1])) end--;
  return { start, end };
}

/** Ajoute un élément de liste (lignes déjà indentées pour « - » à 2 espaces) dans la section `domain`. */
export function appendListItem(text: string, domain: string, item: string[]): string {
  const ls = lines(text);
  const sec = rootSection(text, domain);
  if (!sec) {
    while (ls.length && ls[ls.length - 1].trim() === "") ls.pop();
    return [...ls, "", `${domain}:`, ...item, ""].join("\n");
  }
  const header = ls[sec.start];
  if (/:\s*\S/.test(header.replace(/#.*/, "")) && !/:\s*$/.test(header.replace(/\s*#.*$/, ""))) {
    // `domain: !include …` ou valeur en ligne : on n'y touche pas, on ajoute une section.
    return [...ls, "", `${domain}:`, ...item, ""].join("\n");
  }
  const body = ls.slice(sec.start + 1, sec.end);
  const firstItem = body.find((l) => /^\s*-\s/.test(l));
  const indent = firstItem ? (firstItem.match(/^(\s*)-/)?.[1] ?? "  ") : "  ";
  const isMap = !firstItem && body.some((l) => /^\s+[A-Za-z_]/.test(l));
  let block = item.map((l) => (indent === "  " ? l : l.replace(/^ {2}/, indent)));
  if (isMap) {
    // Section en forme « dictionnaire » (ex. uart: tx_pin…) : on la convertit en liste.
    const converted = body.map((l, i) => (l.trim() ? (i === body.findIndex((x) => x.trim()) ? `  - ${l.trim()}` : `  ${l}`) : l));
    return [...ls.slice(0, sec.start + 1), ...converted, ...block, ...ls.slice(sec.end)].join("\n");
  }
  return [...ls.slice(0, sec.end), ...block, ...ls.slice(sec.end)].join("\n");
}

/** `logger:` au niveau DEBUG (ajoute la section ou la clé `level`, sans écraser un niveau choisi). */
export function ensureLoggerDebug(text: string): string {
  const sec = rootSection(text, "logger");
  if (!sec) return ensureRoot(text, "logger", ["  level: DEBUG"]);
  const ls = lines(text);
  if (!/^logger:\s*(#.*)?$/.test(ls[sec.start])) return text;
  if (ls.slice(sec.start + 1, sec.end).some((l) => /^\s+level:/.test(l))) return text;
  return [...ls.slice(0, sec.start + 1), "  level: DEBUG", ...ls.slice(sec.start + 1)].join("\n");
}

/**
 * Logger allégé : DEBUG pour les composants (résumés de diagnostic), mais INFO pour les publications
 * d'entités et les radars UART (LD2450 à 10 Hz × 15 capteurs = des centaines de lignes/s → boucle
 * saturée, API native et task watchdog).
 */
export const QUIET_LOG_TAGS = ["sensor", "binary_sensor", "text_sensor", "ld2450", "ld2410", "ld2412", "http_request", "http_request.idf", "http_request.arduino"];
export function ensureLoggerQuiet(text: string): string {
  let t = ensureLoggerDebug(text);
  const sec = rootSection(t, "logger");
  if (!sec) return t;
  const ls = lines(t);
  const body = ls.slice(sec.start + 1, sec.end);
  const logsAt = body.findIndex((l) => /^ {2}logs:\s*$/.test(l));
  const have = new Set(body.map((l) => /^ {4}([\w.]+):/.exec(l)?.[1]).filter(Boolean) as string[]);
  const add = QUIET_LOG_TAGS.filter((tag) => !have.has(tag)).map((tag) => `    ${tag}: INFO`);
  if (!add.length) return t;
  if (logsAt < 0) {
    let end = sec.end;
    while (end > sec.start + 1 && !ls[end - 1].trim()) end--;
    ls.splice(end, 0, "  logs:", ...add);
  } else ls.splice(sec.start + 1 + logsAt + 1, 0, ...add);
  return ls.join("\n");
}

/** Entités du composant externe LD2451 (cible 1 détaillée + diagnostic UART). */
function ld2451Entities(domain: string, name: string): string[] {
  const n = (label: string) => JSON.stringify(`${name} ${label}`);
  if (domain === "sensor") {
    // i18n-ignore — nom d'entité écrit dans le YAML du firmware (Home Assistant), pas l'interface.
    return [
      "    target_count:", `      name: ${n("cibles")}`,
      "    target_1:", "      distance:", `        name: ${n("cible 1 distance")}`, "      speed:", `        name: ${n("cible 1 vitesse")}`, "      angle:", `        name: ${n("cible 1 angle")}`, // i18n-ignore
      "    bytes_received:", `      name: ${n("octets reçus")}`, // i18n-ignore
      "    frames_valid:", `      name: ${n("trames valides")}`,
      "    frames_invalid:", `      name: ${n("trames invalides")}`, // i18n-ignore
    ];
  }
  // i18n-ignore — nom d'entité écrit dans le YAML du firmware (Home Assistant), pas l'interface.
  if (domain === "binary_sensor") return ["    has_target:", `      name: ${n("présence")}`, "    has_approaching_target:", `      name: ${n("cible qui approche")}`];
  // i18n-ignore — nom d'entité écrit dans le YAML du firmware (Home Assistant), pas l'interface.
  if (domain === "text_sensor") return ["    last_bytes:", `      name: ${n("derniers octets")}`, "    radar_config:", `      name: ${n("réglage radar")}`];
  return [];
}

/** Ajoute une section racine si elle n'existe pas encore. */
export function ensureRoot(text: string, key: string, body: string[]): string {
  if (rootSection(text, key)) return text;
  const ls = lines(text);
  while (ls.length && ls[ls.length - 1].trim() === "") ls.pop();
  return [...ls, "", `${key}:`, ...body, ""].join("\n");
}

/** Retire un composant du YAML (élément de liste du domaine, ou section racine). */
export function removeComponent(text: string, c: Pick<ModelComponent, "domain" | "platform" | "index">): string {
  const ls = lines(text);
  const key = c.domain === "component" ? c.platform : c.domain;
  const sec = rootSection(text, key);
  if (!sec) return text;
  const body = ls.slice(sec.start + 1, sec.end);
  const starts = body.map((l, i) => (/^\s*-\s/.test(l) && (l.match(/^(\s*)/)?.[1].length ?? 0) <= 4 ? i : -1)).filter((i) => i >= 0);
  if (c.domain === "component" && starts.length <= 1) {
    return [...ls.slice(0, sec.start), ...ls.slice(sec.end)].join("\n").replace(/\n{3,}/g, "\n\n");
  }
  if (!starts.length) return [...ls.slice(0, sec.start), ...ls.slice(sec.end)].join("\n").replace(/\n{3,}/g, "\n\n");
  const s = starts[c.index];
  if (s == null) return text;
  const e = starts[c.index + 1] ?? body.length;
  const remaining = [...body.slice(0, s), ...body.slice(e)];
  const kept = remaining.some((l) => /^\s*-\s/.test(l));
  const before = ls.slice(0, kept ? sec.start + 1 : sec.start);
  return [...before, ...(kept ? remaining : []), ...ls.slice(sec.end)].join("\n").replace(/\n{3,}/g, "\n\n");
}

function gpioText(model: EsphomeModel, gpio: number) {
  if (model.platform === "esp8266" && gpio === 17) return "A0";
  return `GPIO${gpio}`;
}

function slug(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 24) || "x";
}

function uniqueId(model: EsphomeModel, base: string) {
  const ids = new Set([...model.components.map((c) => c.id), ...model.buses.map((b) => b.id)].filter(Boolean));
  let id = base;
  for (let i = 2; ids.has(id); i++) id = `${base}_${i}`;
  return id;
}

export interface InsertResult {
  yaml: string;
  /** Broches proposées (clé → GPIO) pour affichage. */
  pins: Record<string, number>;
  notes: string[];
}

/**
 * Insère le bloc YAML d'un composant du référentiel, avec bus et broches libres suggérées.
 * La surcouche maison fournit un nom convivial et ses broches par défaut si elles sont libres.
 */
export function insertComponent(text: string, choice: RefChoice, label?: string): InsertResult {
  let yaml = text;
  let model = parseEsphomeYaml(yaml);
  const chip = chipOf(model);
  const taken = new Set(usedGpios(model).keys());
  const pins: Record<string, number> = {};
  const notes: string[] = [];
  const take = (role: PinRole, key: string) => {
    const [g] = suggestPins(chip, role, taken);
    if (g == null) {
      notes.push(t("esphomeComponents.no_free_pin_left", { key }));
      return null;
    }
    taken.add(g);
    pins[key] = g;
    return g;
  };
  const c = choice.component;
  const name = label || choice.overlay?.name || c.name.replace(/_/g, " ");
  const bus = choice.bus;
  const busLines: string[] = [];

  if (c.external) {
    yaml = ensureRoot(yaml, "external_components", [`  - source: ${c.external.source}`, `    components: [${c.name}]`]);
  }
  if (bus.includes("i2c")) {
    const existing = model.buses.find((b) => b.kind === "i2c");
    if (!existing) {
      const sda = take("sda", "sda");
      const scl = take("scl", "scl");
      yaml = ensureRoot(yaml, "i2c", [`  sda: ${gpioText(model, sda ?? 21)}`, `  scl: ${gpioText(model, scl ?? 22)}`, "  scan: true"]);
      notes.push(t("esphomeComponents.i_c_bus_added_sda"));
    } else if (existing.id) busLines.push(`    i2c_id: ${existing.id}`);
  }
  let uartId: string | null = null;
  if (bus.includes("uart")) {
    uartId = uniqueId(model, `uart_${slug(c.name)}`);
    const rx = take("uart_rx", "rx_pin");
    const tx = take("uart_tx", "tx_pin");
    const baud = c.name === "ld2451" ? 115200 : c.name === "ld2450" || c.name === "ld2412" ? 256000 : 9600;
    const uartLines = [`  - id: ${uartId}`, `    rx_pin: ${gpioText(model, rx ?? 16)}`, `    tx_pin: ${gpioText(model, tx ?? 17)}`, `    baud_rate: ${baud}`];
    // LD2451 : tampon large (la boucle peut être occupée ~2 s par une requête HTTPS).
    if (c.name === "ld2451" || c.name === "ld2412") uartLines.push("    rx_buffer_size: 1024");
    yaml = appendListItem(yaml, "uart", uartLines);
    notes.push(t("esphomeComponents.uart_check_baud_rate_baud", { uartId, baud }));
  }
  if (bus.includes("one_wire") && !model.buses.some((b) => b.kind === "one_wire")) {
    const g = take("onewire", "one_wire.pin");
    yaml = appendListItem(yaml, "one_wire", ["  - platform: gpio", `    pin: ${gpioText(model, g ?? 4)}`]);
    notes.push(t("esphomeComponents.1_wire_bus_added_4"));
  }
  if (bus.includes("spi") && !model.buses.some((b) => b.kind === "spi")) {
    const clk = take("spi_clk", "clk_pin");
    const mosi = take("spi_mosi", "mosi_pin");
    const miso = take("spi_miso", "miso_pin");
    yaml = ensureRoot(yaml, "spi", [`  clk_pin: ${gpioText(model, clk ?? 18)}`, `  mosi_pin: ${gpioText(model, mosi ?? 23)}`, `  miso_pin: ${gpioText(model, miso ?? 19)}`]);
  }

  model = parseEsphomeYaml(yaml);
  const platform = choice.domain ? c.platforms[choice.domain] : null;
  const hubName = platform?.hub || null;
  let hubId: string | null = null;
  if (hubName && choice.domain) {
    const hub = model.components.find((m) => m.domain === "component" && m.platform === hubName);
    if (hub) hubId = hub.id;
    else if (bus.includes("uart") || c.pinKeys.length || c.params.some((p) => p.required)) {
      hubId = uniqueId(model, slug(hubName));
      const hubLines = [`  - id: ${hubId}`];
      if (uartId) hubLines.push(`    uart_id: ${uartId}`);
      // Profil « personnes » envoyé au radar (démarrage + reconnexion).
      if (hubName === "ld2451") hubLines.push("    max_distance: 100", "    direction: both", "    min_speed: 0");
      for (const pk of c.pinKeys.filter((p) => p.required)) {
        const g = take(roleOfPinKey(pk.key), pk.key);
        if (g != null) hubLines.push(`    ${pk.key}: ${gpioText(model, g)}`);
      }
      yaml = appendListItem(yaml, hubName, hubLines);
    }
  }

  if (!choice.domain) {
    // Composant racine (hub, extenseur…)
    const id = uniqueId(model, slug(c.name));
    const item = [`  - id: ${id}`];
    if (uartId) item.push(`    uart_id: ${uartId}`);
    for (const pk of c.pinKeys.filter((p) => p.required)) {
      const g = take(roleOfPinKey(pk.key), pk.key);
      if (g != null) item.push(`    ${pk.key}: ${gpioText(model, g)}`);
    }
    // i18n-ignore — nom d'entité écrit dans le YAML du firmware (Home Assistant), pas l'interface.
    for (const p of c.params.filter((x) => x.required && x.default === undefined)) item.push(`    # ${p.key}: à compléter`);
    yaml = appendListItem(yaml, c.name, item);
    return { yaml, pins, notes };
  }

  const domain = choice.domain;
  const item = [`  - platform: ${c.name}`];
  const hasSubs = Boolean(platform?.subEntities?.length);
  const id = uniqueId(model, slug(`${c.name}_${domain}`));
  if (domain === "output" || domain === "one_wire") item.push(`    id: ${id}`);
  else if (!hasSubs) item.push(`    name: ${JSON.stringify(name)}`, `    id: ${id}`);
  if (hubId && hubName) item.push(`    ${hubName}_id: ${hubId}`);
  if (uartId && !hubName) item.push(`    uart_id: ${uartId}`);
  // Broches : défaut de la fiche maison si libre, sinon moteur générique.
  const overlayPins = (choice.overlay?.wires || []).map((w) => (chip.id === "ESP8266" ? w.gpioEsp8266 : w.gpioEsp32)).filter((g): g is number => typeof g === "number");
  for (const pk of (platform?.pinKeys || []).filter((p) => p.required || (platform?.pinKeys.length === 1))) {
    const role = roleOfPinKey(pk.key, domain, c.name);
    const fromOverlay = overlayPins.find((g) => !taken.has(g) && pinWarnings(chip, g, role).length === 0);
    let g: number | null = null;
    if (fromOverlay != null) {
      taken.add(fromOverlay);
      pins[pk.key] = fromOverlay;
      g = fromOverlay;
      overlayPins.splice(overlayPins.indexOf(fromOverlay), 1);
    } else g = take(role, pk.key);
    if (g != null) item.push(`    ${pk.key}: ${gpioText(model, g)}`);
  }
  // i18n-ignore — nom d'entité écrit dans le YAML du firmware (Home Assistant), pas l'interface.
  for (const p of (platform?.params || []).filter((x) => x.required && x.default === undefined)) item.push(`    # ${p.key}: à compléter (voir la doc)`);
  const address = platform?.params.find((p) => p.key === "address" && p.default !== undefined);
  if (address && bus.includes("i2c")) item.push(`    address: ${address.default}`);
  if (c.name === "ld2451") {
    item.push(...ld2451Entities(domain, name));
    yaml = ensureLoggerDebug(yaml);
  } else if (hasSubs) {
    for (const sub of (platform?.subEntities || []).slice(0, 3)) {
      item.push(`    ${sub}:`, `      name: ${JSON.stringify(`${name} ${sub.replace(/_/g, " ")}`)}`);
    }
  }
  yaml = appendListItem(yaml, domain, item);
  if (platform?.doc) notes.push(`Doc : ${platform.doc}`);
  return { yaml, pins, notes };
}
