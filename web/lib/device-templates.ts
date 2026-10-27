/**
 * Modèles d'affichage par type de périphérique (onglets Live et Données de la fiche ESPHome).
 *
 * Chaque entrée du registre TEMPLATES décrit une CLASSE de périphérique : comment la reconnaître
 * (plateformes ESPHome du YAML normalisé par esphome-model.ts, domaine, device_class, unité, nom)
 * et quel rendu utiliser. Un appareil peut combiner plusieurs modèles (radar + climat…) : chaque
 * entité va au premier modèle qui la revendique, dans l'ordre du registre ; le reste va au rendu
 * générique (une tuile par entité).
 *
 * Ajouter un type = ajouter UNE entrée ici (voir README, « Modèles d'affichage »).
 *
 * Les entités de santé (RSSI, IP, uptime, version, compteurs d'octets/trames, entity_category
 * diagnostic/config) ne vont jamais dans Live : section « Santé » repliée. Les entités du mode
 * diagnostic (lectures GPIO, auto-détection UART : « Diag … ») ne s'affichent que dans Dépannage.
 */

export interface TemplateEntity {
  key: number;
  domain: string;
  objectId: string;
  name: string;
  unit?: string;
  deviceClass?: string;
  category?: string;
  disabled?: boolean;
}

/** Rendus disponibles (implémentés dans web/islands/DeviceTemplates.tsx). */
export type TemplateView = "blanket" | "radar" | "gauges" | "toggles" | "light" | "cover" | "binary" | "level" | "tiles";

export interface DeviceTemplate {
  id: string;
  /** Clé i18n du titre de section (web/i18n fr + en). */
  titleKey: string;
  view: TemplateView;
  /** Plateformes ESPHome (YAML) qui activent ce modèle même avant la première mesure. */
  platforms?: string[];
  /** Le modèle ne s'applique que si l'appareil a l'une de ces plateformes (ex. radar). */
  requiresPlatform?: boolean;
  /** L'entité appartient-elle à ce modèle ? */
  match: (e: TemplateEntity, ctx: MatchContext) => boolean;
  /** Héros de la page : rendu en premier, pleine largeur. */
  hero?: boolean;
  /** Onglet Données : graphes pour ces entités seulement (par défaut : tous les capteurs du modèle). */
  chart?: (e: TemplateEntity) => boolean;
}

export interface MatchContext {
  platforms: Set<string>;
}

const text = (e: TemplateEntity) =>
  `${e.objectId} ${e.name}`
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const unit = (e: TemplateEntity) => String(e.unit || "").trim();
const dc = (e: TemplateEntity) => String(e.deviceClass || "").toLowerCase();
const isSensor = (e: TemplateEntity) => e.domain === "sensor";

const RADAR_PLATFORMS = ["ld2450", "ld2451", "ld2410", "ld2412", "ld2420", "at581x", "seeed_mr24hpc1", "seeed_mr60bha2"];

/** Matelas chauffant (pont BLE matelas365) : chauffe, niveaux, durées par zone, commandes. */
const BLANKET_WORDS = /\b(chauffe|niveau|duree|matelas|assainissement|eteindre|securite|coupure|heat|heating|level|duration|blanket|mattress|sanitize|sanitise|turn off|safety|cut ?off)\b/;

/** Rôle d'une entité du matelas dans la page « Matelas chauffant » (noms FR ou EN, anciens firmwares compris). */
export type BlanketRole =
  | "heat"
  | "level_set"
  | "duration_set"
  | "level_real"
  | "duration_real"
  | "safety_timer"
  | "connected"
  | "error_flag"
  | "error_code"
  | "address"
  | "detection"
  | "safety"
  | "off_all"
  | "sanitize"
  | "forget"
  | "ble_link"
  | "link_state"
  | "rssi"
  | "ble_error"
  | "ble_test"
  | "ble_test_result"
  | "other";

export function blanketRole(e: TemplateEntity): BlanketRole {
  const s = text(e);
  const set = /\b(consigne|setpoint|target)\b/.test(s);
  switch (e.domain) {
    case "switch":
      if (/\b(connexion ble|ble connection|ble link)\b/.test(s)) return "ble_link";
      return /\b(chauffe|heat|heating)\b/.test(s) ? "heat" : "other";
    case "number":
      if (/\b(niveau|level)\b/.test(s)) return "level_set";
      if (/\b(duree|duration)\b/.test(s)) return "duration_set";
      return "other";
    case "sensor":
      if (/\b(code erreur|error code)\b/.test(s)) return "error_code";
      if (/\b(coupure|cut ?off|safety)\b/.test(s)) return "safety_timer";
      if (/\b(signal bluetooth du matelas|mattress bluetooth signal|signal du matelas|mattress signal)\b/.test(s)) return "rssi";
      if (/\b(octet|byte|signal|rssi)\b/.test(s)) return "other";
      if (!set && /\b(niveau actuel|current level|actual level|niveau reel|real level)\b/.test(s)) return "level_real";
      if (!set && /\b(duree|duration)\b/.test(s)) return "duration_real";
      return "other";
    case "binary_sensor":
      if (/\b(erreur|error|fault)\b/.test(s)) return "error_flag";
      if (/\b(connecte|connected|connection|connexion)\b/.test(s)) return "connected";
      return "other";
    case "text_sensor":
      if (/\b(test bluetooth seul|bluetooth only test)\b/.test(s)) return "ble_test_result";
      if (/\b(erreur bluetooth|bluetooth error)\b/.test(s)) return "ble_error";
      if (/\b(lien|link)\b/.test(s)) return "link_state";
      if (/\b(securite|safety)\b/.test(s)) return "safety";
      if (/\b(adresse|address)\b/.test(s) && !/\b(ip)\b/.test(s)) return "address";
      if (/\b(detection|discovery)\b/.test(s)) return "detection";
      return "other";
    case "button":
      if (/\b(test bluetooth seul|bluetooth only test)\b/.test(s)) return "ble_test";
      if (/\b(eteindre|turn off|all off|off)\b/.test(s)) return "off_all";
      if (/\b(assainissement|sanitize|sanitise)\b/.test(s)) return "sanitize";
      if (/\b(oublier|forget)\b/.test(s)) return "forget";
      return "other";
    default:
      return "other";
  }
}

/**
 * Consigne ≠ état réel du matelas ? Seulement quand les deux sont connus et que la zone chauffe
 * (éteinte, le matelas peut garder son dernier niveau : pas d'écart à signaler).
 */
export function blanketMismatch(set: unknown, real: unknown, heating: boolean): boolean {
  return heating && typeof set === "number" && typeof real === "number" && Number.isFinite(set) && Number.isFinite(real) && Math.round(set) !== Math.round(real);
}

/** Zone d'une entité du matelas : gauche (ou zone unique), droite, sinon commandes générales. */
export function blanketZone(e: TemplateEntity): "left" | "right" | "controls" {
  const s = text(e);
  if (/\b(gauche|left)\b/.test(s)) return "left";
  if (/\b(droite|right)\b/.test(s)) return "right";
  return "controls";
}

/** Le registre : l'ordre compte (premier qui revendique une entité l'emporte). */
export const TEMPLATES: DeviceTemplate[] = [
  {
    id: "heated_blanket",
    titleKey: "deviceTemplates.heated_blanket",
    view: "blanket",
    platforms: ["ble_client"],
    requiresPlatform: true,
    match: (e) => ["switch", "number", "button", "sensor", "binary_sensor", "text_sensor"].includes(e.domain) && BLANKET_WORDS.test(text(e)),
    chart: (e) => isSensor(e) && /\b(niveau actuel|current level|duree|duration)\b/.test(text(e)) && !/consigne|setpoint/.test(text(e)),
  },
  {
    id: "radar",
    titleKey: "deviceTemplates.radar",
    view: "radar",
    hero: true,
    platforms: RADAR_PLATFORMS,
    requiresPlatform: true,
    match: (e, ctx) => {
      const s = text(e);
      if (/\bld24\d\d\b/.test(s) || /\b(cible|target)s?\b/.test(s)) return true;
      // Présence / mouvement d'un appareil radar (sans nom de puce dans l'entité).
      return e.domain === "binary_sensor" && ["occupancy", "presence", "motion"].includes(dc(e)) && [...ctx.platforms].some((p) => RADAR_PLATFORMS.includes(p));
    },
    chart: (e) => isSensor(e) && /\b(cibles|targets?|target count)\b/.test(text(e)) && !/\b(cible|target) ?\d\b/.test(text(e)),
  },
  {
    id: "climate",
    titleKey: "deviceTemplates.climate",
    view: "gauges",
    match: (e) => e.domain === "climate" || (isSensor(e) && (["temperature", "humidity", "pressure", "atmospheric_pressure", "dew_point"].includes(dc(e)) || ["°C", "°F", "hPa", "mbar", "Pa"].includes(unit(e)) || (unit(e) === "%" && /humid/.test(text(e))))),
  },
  {
    id: "air",
    titleKey: "deviceTemplates.air",
    view: "gauges",
    match: (e) => isSensor(e) && (["carbon_dioxide", "carbon_monoxide", "pm1", "pm25", "pm10", "volatile_organic_compounds", "volatile_organic_compounds_parts", "aqi", "nitrogen_dioxide", "ozone"].includes(dc(e)) || ["ppm", "ppb", "µg/m³", "μg/m³", "ug/m3"].includes(unit(e)) || /\b(co2|tvoc|voc|cov|pm ?2 ?5|pm ?10|pm ?1)\b/.test(text(e))),
  },
  {
    id: "energy",
    titleKey: "deviceTemplates.energy",
    view: "gauges",
    match: (e) => isSensor(e) && (["power", "energy", "voltage", "current", "apparent_power", "reactive_power", "power_factor", "frequency"].includes(dc(e)) || ["W", "kW", "Wh", "kWh", "V", "A", "mA", "VA", "var", "Hz"].includes(unit(e))),
  },
  { id: "light", titleKey: "deviceTemplates.light", view: "light", match: (e) => e.domain === "light" },
  { id: "switch", titleKey: "deviceTemplates.switch", view: "toggles", match: (e) => e.domain === "switch" || e.domain === "fan" || e.domain === "lock" },
  { id: "cover", titleKey: "deviceTemplates.cover", view: "cover", match: (e) => e.domain === "cover" || e.domain === "valve" },
  { id: "binary", titleKey: "deviceTemplates.binary", view: "binary", match: (e) => e.domain === "binary_sensor" },
  {
    id: "level",
    titleKey: "deviceTemplates.level",
    view: "level",
    match: (e) => isSensor(e) && (["distance", "volume", "water", "moisture", "battery"].includes(dc(e)) || /\b(niveau|level|cuve|tank|reservoir)\b/.test(text(e)) || ["mm", "cm", "m", "L"].includes(unit(e))),
  },
];

/** Rendu générique de repli : une tuile par entité. */
export const GENERIC_TEMPLATE: DeviceTemplate = { id: "generic", titleKey: "deviceTemplates.generic", view: "tiles", match: () => true };

/** Entités du mode diagnostic (GPIO, auto-détection UART…) : uniquement dans Dépannage. */
export function isTroubleshootOnly(e: TemplateEntity): boolean {
  const s = text(e);
  return /^diag\b/.test(s) || /^diag /.test(String(e.name || "").toLowerCase());
}

/** Entités de santé : jamais dans Live (section « Santé » repliée). */
export function isHealth(e: TemplateEntity): boolean {
  if (e.category === "diagnostic" || e.category === "config") return true;
  const s = text(e);
  if (["signal_strength"].includes(dc(e)) || unit(e) === "dBm") return true;
  return /\b(signal wi ?fi|wifi signal|rssi|adresse ip|ip address|ssid|bssid|mac|uptime|version|esphome version|redemarrage|restart reason|reset reason|memoire libre|free heap|heap|temps de boucle|loop time|octets recus|bytes received|trames (in)?valides|frames (in)?valid|derniers octets|last bytes|reglage radar|radar config)\b/.test(s);
}

export interface PlannedSection {
  template: DeviceTemplate;
  entities: TemplateEntity[];
}
export interface DevicePlan {
  sections: PlannedSection[];
  /** Section « Santé » (repliée). */
  health: TemplateEntity[];
  /** Ignorées hors Dépannage. */
  troubleshoot: TemplateEntity[];
}

/**
 * Répartit les entités entre les modèles. `platforms` : plateformes ESPHome du YAML (esphome-model),
 * en minuscules (ex. ["ld2450", "bme280_i2c"]).
 */
export function planDevice<E extends TemplateEntity>(entities: E[], platforms: Iterable<string> = [], registry: DeviceTemplate[] = TEMPLATES): { sections: { template: DeviceTemplate; entities: E[] }[]; health: E[]; troubleshoot: E[] } {
  const ctx: MatchContext = { platforms: new Set([...platforms].map((p) => String(p).toLowerCase())) };
  const active = registry.filter((tpl) => !tpl.requiresPlatform || (tpl.platforms || []).some((p) => ctx.platforms.has(p)) || entities.some((e) => tpl.platforms?.some((p) => text(e).includes(p))));
  const buckets = new Map<string, E[]>();
  const health: E[] = [];
  const troubleshoot: E[] = [];
  const generic: E[] = [];
  for (const e of entities) {
    if (e.disabled) continue;
    if (isTroubleshootOnly(e)) {
      troubleshoot.push(e);
      continue;
    }
    if (isHealth(e)) {
      health.push(e);
      continue;
    }
    const tpl = active.find((t) => t.match(e, ctx));
    if (!tpl) generic.push(e);
    else buckets.set(tpl.id, [...(buckets.get(tpl.id) || []), e]);
  }
  const sections = active.filter((t) => buckets.has(t.id) || (t.hero && (t.platforms || []).some((p) => ctx.platforms.has(p)))).map((template) => ({ template, entities: buckets.get(template.id) || [] }));
  sections.sort((a, b) => Number(Boolean(b.template.hero)) - Number(Boolean(a.template.hero)));
  if (generic.length) sections.push({ template: GENERIC_TEMPLATE, entities: generic });
  return { sections, health, troubleshoot };
}

/** Plage d'une jauge selon la classe (pour le remplissage de l'arc), sinon null (valeur seule). */
export function gaugeRange(e: TemplateEntity): [number, number] | null {
  switch (dc(e) || unit(e)) {
    case "temperature":
    case "°C":
      return [-10, 40];
    case "humidity":
    case "moisture":
    case "battery":
      return [0, 100];
    case "pressure":
    case "atmospheric_pressure":
    case "hPa":
      return [950, 1050];
    case "carbon_dioxide":
      return [400, 2000];
    case "pm25":
    case "pm10":
    case "pm1":
      return [0, 100];
    case "volatile_organic_compounds":
      return [0, 1000];
    case "voltage":
      return [0, 250];
    case "power_factor":
      return [0, 1];
    default:
      return unit(e) === "%" ? [0, 100] : null;
  }
}

/** Niveau de qualité pour colorer une jauge (air : bon / moyen / mauvais). */
export function gaugeTone(e: TemplateEntity, v: number): "ok" | "warn" | "bad" {
  const c = dc(e);
  if (c === "carbon_dioxide") return v < 800 ? "ok" : v < 1400 ? "warn" : "bad";
  if (c === "pm25") return v < 15 ? "ok" : v < 35 ? "warn" : "bad";
  if (c === "pm10") return v < 45 ? "ok" : v < 100 ? "warn" : "bad";
  if (c === "volatile_organic_compounds") return v < 300 ? "ok" : v < 600 ? "warn" : "bad";
  if (c === "humidity") return v < 30 || v > 70 ? "warn" : "ok";
  return "ok";
}

/** Noms d'entités déclarés dans le YAML (clés `name:` à toute profondeur des composants). */
export function expectedEntityNames(components: { name?: string | null; config?: unknown }[]): string[] {
  const out: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (!v || typeof v !== "object" || depth > 6) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k === "name" && typeof x === "string") out.push(x);
      else walk(x, depth + 1);
    }
  };
  for (const c of components) {
    if (c.name) out.push(c.name);
    walk(c.config, 0);
  }
  return [...new Set(out)];
}

const normName = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "");

/**
 * Le firmware en place correspond-il au YAML enregistré ?
 * « diagnostic » : la carte ne publie que des entités « Diag … » / santé (mode diagnostic de Dépannage) ;
 * « outdated » : moins de la moitié des entités nommées dans le YAML existent sur la carte.
 */
export function firmwareMismatch(entities: TemplateEntity[], expectedNames: string[]): "diagnostic" | "outdated" | null {
  if (!entities.length) return null;
  const live = entities.filter((e) => !e.disabled);
  const useful = live.filter((e) => !isTroubleshootOnly(e) && !isHealth(e));
  const expected = expectedNames.map(normName).filter((n) => n && !/^diag/.test(n));
  if (live.some(isTroubleshootOnly) && !useful.length && expected.length) return "diagnostic";
  if (expected.length >= 2) {
    const have = new Set(live.map((e) => normName(e.name)));
    const found = expected.filter((n) => have.has(n)).length;
    if (found / expected.length < 0.5) return "outdated";
  }
  return null;
}

/** Seuil sous lequel le signal du matelas est trop faible pour établir une connexion fiable (dBm). */
export const BLANKET_WEAK_RSSI = -85;

export interface BlanketRadio {
  /** Dernier RSSI connu du matelas (dBm), null si inconnu. */
  rssi: number | null;
  /** Dernière raison HCI de déconnexion/échec (ex. « 0x3e »), null si aucune. */
  reason: string | null;
  /** Dernier statut GATT d'ouverture en échec (ex. 133), null si aucun. */
  status: number | null;
  weak: boolean;
}

/**
 * Diagnostic radio du matelas : capteurs du firmware récent (« Signal Bluetooth du matelas »,
 * « Erreur Bluetooth ») sinon lecture des journaux (anciens firmwares : « RSSI -94 », « rsn 0x3e »,
 * « reason 0x3e », « status=133 »). Les journaux les plus récents l'emportent.
 */
export function blanketRadio(input: { rssi?: unknown; error?: unknown; logs?: { message: string }[]; mac?: unknown }): BlanketRadio {
  let rssi = typeof input.rssi === "number" && Number.isFinite(input.rssi) && input.rssi < 0 ? input.rssi : null;
  let reason: string | null = null;
  let status: number | null = null;
  const err = String(input.error ?? "");
  const er = err.match(/\b(?:rsn|reason)\s*(0x[0-9a-f]{2})/i);
  const es = err.match(/\bstatus[ =]*(\d+)/i);
  if (er && er[1].toLowerCase() !== "0x00") reason = er[1].toLowerCase();
  if (es) status = Number(es[1]);
  const fromSensor = rssi != null;
  // « Found device XX:… RSSI=… » est journalisé pour CHAQUE appareil Bluetooth vu : on ne le retient
  // que pour l'adresse du matelas, sinon le RSSI d'un appareil voisin passerait pour celui du matelas.
  const mac = String(input.mac ?? "").toUpperCase().match(/([0-9A-F]{2}:){5}[0-9A-F]{2}/)?.[0] || "";
  for (const l of input.logs || []) {
    const m = String(l.message || "");
    const r = m.match(/RSSI[ =]*(-\d{2,3})\b/);
    const ours = /Matelas365 trouvé|\(nom 'iBlanket'/i.test(m) || (/Found device/i.test(m) && mac !== "" && m.toUpperCase().includes(mac));
    if (r && !fromSensor && ours) rssi = Number(r[1]);
    const x = m.match(/\b(?:rsn|reason)\s*(0x[0-9a-f]{2})/i);
    if (x && !er && x[1].toLowerCase() !== "0x00") reason = x[1].toLowerCase();
    const y = m.match(/open error, status=(\d+)/i);
    if (y && !es) status = Number(y[1]);
  }
  return { rssi, reason, status, weak: rssi != null && rssi < BLANKET_WEAK_RSSI };
}
