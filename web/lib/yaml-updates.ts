/**
 * Mises à jour automatiques des blocs YAML générés par DevForge (générique, par composant versionné).
 *
 * Chaque modèle (TEMPLATES dans yaml-templates.ts) déclare une version ; le YAML d'un appareil porte
 * `# devforge: <id> v<N>` (absent = v1). Quand le modèle évolue, `pendingUpdates` calcule le YAML mis
 * à jour par FUSION : on n'ajoute que les clés manquantes, sans toucher aux broches, noms, débits ni
 * réglages déjà présents. Le résultat est enregistré comme nouvelle version (historique), puis
 * compilé et envoyé en OTA depuis la fiche.
 */
import { appendListItem, ensureLoggerDebug, ensureLoggerQuiet, rootSection } from "./esphome-components";
import { TEMPLATES, markedVersion, setMarker, type TemplateInfo } from "./yaml-templates";
import { LD2451_CONTROL_IDS, LD2451_MAX_TARGETS, TARGET_SENSOR_FIELDS, ld2451ControlItems, parseLd2451Settings, targetDirectionLines, targetFieldLines, targetSensorLines } from "./ld2451-yaml";

// ─── Lecture / écriture textuelle d'éléments de liste (préserve commentaires et tags) ───────────

export interface TextItem {
  /** Lignes [start, end[ de l'élément dans le texte. */
  start: number;
  end: number;
  /** Indentation des clés de l'élément (« - id: x » à 2 → clés à 4). */
  keyIndent: number;
}

const splitLines = (text: string) => String(text ?? "").replace(/\r\n/g, "\n").split("\n");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Éléments d'une section racine (liste « - … » ou dictionnaire unique). */
export function sectionItems(text: string, domain: string): TextItem[] {
  const sec = rootSection(text, domain);
  if (!sec) return [];
  const ls = splitLines(text);
  const body: number[] = [];
  for (let i = sec.start + 1; i < sec.end; i++) body.push(i);
  const dashes = body.filter((i) => /^\s*-\s/.test(ls[i]));
  if (!dashes.length) {
    const first = body.find((i) => ls[i].trim() && !ls[i].trim().startsWith("#"));
    if (first == null) return [];
    return [{ start: sec.start + 1, end: sec.end, keyIndent: ls[first].match(/^(\s*)/)?.[1].length ?? 2 }];
  }
  const indent = Math.min(...dashes.map((i) => ls[i].match(/^(\s*)/)?.[1].length ?? 0));
  const starts = dashes.filter((i) => (ls[i].match(/^(\s*)/)?.[1].length ?? 0) === indent);
  return starts.map((s, k) => ({ start: s, end: starts[k + 1] ?? sec.end, keyIndent: indent + 2 }));
}

function itemLine(ls: string[], item: TextItem, i: number): string {
  return i === item.start ? ls[i].replace(/^(\s*)-\s/, (_m, sp: string) => `${sp}  `) : ls[i];
}

/** Valeur scalaire d'une clé directe de l'élément (sans guillemets), ou null. */
export function itemValue(text: string, item: TextItem, key: string): string | null {
  const ls = splitLines(text);
  const re = new RegExp(`^ {${item.keyIndent}}${esc(key)}:\\s*(.*?)\\s*(#.*)?$`);
  for (let i = item.start; i < item.end; i++) {
    const m = itemLine(ls, item, i).match(re);
    if (m) return m[1].replace(/^["']|["']$/g, "");
  }
  return null;
}

/** Ajoute des lignes à la fin de l'élément (avant les lignes vides / commentaires de fin). */
export function appendToItem(text: string, item: TextItem, added: string[]): string {
  const ls = splitLines(text);
  let at = item.end;
  while (at - 1 > item.start && /^\s*(#.*)?$/.test(ls[at - 1])) at--;
  ls.splice(at, 0, ...added);
  return ls.join("\n");
}

/** Ajoute `key: value` (ou un bloc) à chaque élément qui ne l'a pas. `make` reçoit l'indentation des clés. */
function ensureKey(text: string, domain: string, match: (t: string, it: TextItem) => boolean, key: string, make: (pad: string, t: string, it: TextItem) => string[]): string {
  let t = text;
  for (let k = 0; k < sectionItems(t, domain).length; k++) {
    const it = sectionItems(t, domain)[k];
    if (!match(t, it) || itemValue(t, it, key) != null) continue;
    t = appendToItem(t, it, make(" ".repeat(it.keyIndent), t, it));
  }
  return t;
}

/** Fin (exclue) du bloc enfant d'une clé à la ligne `at` (lignes plus indentées que `indent`). */
function childEnd(ls: string[], at: number, end: number, indent: number): number {
  let e = at + 1;
  while (e < end && (/^\s*$/.test(ls[e]) || (ls[e].match(/^(\s*)/)?.[1].length ?? 0) > indent)) e++;
  while (e - 1 > at && /^\s*(#.*)?$/.test(ls[e - 1])) e--;
  return e;
}

/**
 * Ajoute à l'élément `item` la clé imbriquée `parent:` → `child:` si elle manque.
 * `make(pad)` produit les lignes de l'enfant (pad = indentation des clés de l'élément) ;
 * `makeParent(pad)` le bloc complet si `parent:` n'existe pas encore.
 */
function ensureChild(text: string, item: TextItem, parent: string, child: string, make: (pad: string) => string[], makeParent: (pad: string) => string[]): string {
  const ls = splitLines(text);
  const pad = " ".repeat(item.keyIndent);
  const at = (() => {
    for (let i = item.start; i < item.end; i++) if (new RegExp(`^ {${item.keyIndent}}${esc(parent)}:\\s*(#.*)?$`).test(itemLine(ls, item, i))) return i;
    return -1;
  })();
  if (at < 0) return appendToItem(text, item, makeParent(pad));
  const end = childEnd(ls, at, item.end, item.keyIndent);
  const childRe = new RegExp(`^ {${item.keyIndent + 2}}${esc(child)}:`);
  if (ls.slice(at + 1, end).some((l) => childRe.test(l))) return text;
  ls.splice(end, 0, ...make(pad));
  return ls.join("\n");
}

// ─── Modèles versionnés ─────────────────────────────────────────────────────────────────────────

export interface ComponentTemplate extends TemplateInfo {
  /** Le bloc est-il présent dans ce YAML ? */
  present(text: string): boolean;
  /** Fusion idempotente vers la version courante (clés manquantes seulement). */
  upgrade(text: string): string;
}

const q = (s: string) => JSON.stringify(s);

function upgradeLd2451(text: string): string {
  let t = text;
  const isHub = () => true;
  // Profil de détection « personnes » (le firmware le renvoie au radar à chaque démarrage).
  t = ensureKey(t, "ld2451", isHub, "max_distance", (p) => [`${p}max_distance: 100`]);
  t = ensureKey(t, "ld2451", isHub, "direction", (p) => [`${p}direction: both`]);
  t = ensureKey(t, "ld2451", isHub, "min_speed", (p) => [`${p}min_speed: 0`]);
  const hubs = sectionItems(t, "ld2451").map((it) => ({ id: itemValue(t, it, "id"), uart: itemValue(t, it, "uart_id") }));
  const multi = hubs.length > 1;
  const suffix = (hubId: string | null) => (multi && hubId ? ` (${hubId})` : "");
  const hubOf = (tt: string, it: TextItem) => itemValue(tt, it, "ld2451_id") ?? hubs[0]?.id ?? null;
  const isLd = (tt: string, it: TextItem) => itemValue(tt, it, "platform") === "ld2451";

  // Capteurs de diagnostic UART.
  // i18n-ignore — nom d'entité écrit dans le YAML du firmware (Home Assistant), pas l'interface.
  const sensorDiag: [string, string][] = [
    ["bytes_received", "LD2451 octets reçus"], // i18n-ignore
    ["frames_valid", "LD2451 trames valides"],
    ["frames_invalid", "LD2451 trames invalides"], // i18n-ignore
  ];
  if (!sectionItems(t, "sensor").some((it) => isLd(t, it))) {
    const hub = hubs[0]?.id;
    t = appendListItem(t, "sensor", ["  - platform: ld2451", ...(hub ? [`    ld2451_id: ${hub}`] : [])]);
  }
  for (const [key, label] of sensorDiag) t = ensureKey(t, "sensor", isLd, key, (p, tt, it) => [`${p}${key}:`, `${p}  name: ${q(label + suffix(hubOf(tt, it)))}`]);

  const textDiag: [string, string][] = [
    // i18n-ignore — nom d'entité écrit dans le YAML du firmware (Home Assistant), pas l'interface.
    ["last_bytes", "LD2451 derniers octets"],
    ["radar_config", "LD2451 réglage radar"], // i18n-ignore
  ];
  if (!sectionItems(t, "text_sensor").some((it) => isLd(t, it))) {
    const hub = hubs[0]?.id;
    t = appendListItem(t, "text_sensor", ["  - platform: ld2451", ...(hub ? [`    ld2451_id: ${hub}`] : [])]);
  }
  for (const [key, label] of textDiag) t = ensureKey(t, "text_sensor", isLd, key, (p, tt, it) => [`${p}${key}:`, `${p}  name: ${q(label + suffix(hubOf(tt, it)))}`]);

  // Tampon UART large : rien n'est perdu quand la boucle est occupée (requête HTTPS).
  const uarts = sectionItems(t, "uart");
  const targets = new Set(hubs.map((h) => h.uart).filter(Boolean) as string[]);
  t = ensureKey(t, "uart", (tt, it) => (targets.size ? targets.has(itemValue(tt, it, "id") ?? "") : uarts.length === 1), "rx_buffer_size", (p) => [`${p}rx_buffer_size: 1024`]);

  // v3 : jusqu'à 5 cibles (distance, vitesse, angle, x/y, sens) ; cibles 2 à 5 désactivées par défaut dans HA.
  for (let n = 1; n <= LD2451_MAX_TARGETS; n++) {
    for (const [key, label] of TARGET_SENSOR_FIELDS) {
      for (let k = 0; k < sectionItems(t, "sensor").length; k++) {
        const it = sectionItems(t, "sensor")[k];
        if (!isLd(t, it)) continue;
        const sfx = suffix(hubOf(t, it));
        t = ensureChild(t, it, `target_${n}`, key, (p) => targetFieldLines(p, n, key, label, sfx), (p) => targetSensorLines(p, n, sfx));
      }
    }
    for (let k = 0; k < sectionItems(t, "text_sensor").length; k++) {
      const it = sectionItems(t, "text_sensor")[k];
      if (!isLd(t, it)) continue;
      const sfx = suffix(hubOf(t, it));
      t = ensureChild(t, it, `target_${n}`, "direction", (p) => targetDirectionLines(p, n, sfx).slice(1), (p) => targetDirectionLines(p, n, sfx));
    }
  }

  // v3 : réglages en direct depuis Home Assistant (premier radar), seulement s'ils n'existent pas déjà.
  const first = sectionItems(t, "ld2451")[0];
  if (first) {
    if (itemValue(t, first, "id") == null) t = appendToItem(t, first, [`${" ".repeat(first.keyIndent)}id: radar_ld2451`]);
    const hubItem = sectionItems(t, "ld2451")[0];
    const hubId = itemValue(t, hubItem, "id") as string;
    const settings = parseLd2451Settings((key) => itemValue(t, hubItem, key));
    const items = ld2451ControlItems(hubId, settings);
    const has = (id: string) => new RegExp(`^\\s*(-\\s+)?id:\\s*${esc(id)}\\s*$`, "m").test(t);
    const want: [keyof typeof items, string, number][] = [
      ["switch", LD2451_CONTROL_IDS.detection, 0],
      ["number", LD2451_CONTROL_IDS.noTargetDelay, 0],
      ["number", LD2451_CONTROL_IDS.maxDistance, 1],
      ["number", LD2451_CONTROL_IDS.minSpeed, 2],
      ["select", LD2451_CONTROL_IDS.direction, 0],
      ["button", LD2451_CONTROL_IDS.reapply, 0],
    ];
    for (const [domain, id, index] of want) if (!has(id)) t = appendListItem(t, domain, items[domain][index]);
  }
  return ensureLoggerDebug(t);
}

/**
 * Heartbeat v3 : supprimé. La requête HTTPS bloquante (TLS ≈ 2 s dans la boucle) provoquait
 * « interval took a long time » et des redémarrages par task watchdog ; la présence passe par l'API
 * native (sonde du port 6053 côté serveur). En même temps : logger allégé (entités et radars en INFO)
 * et capteurs de santé (uptime, cause du redémarrage) pour le Dépannage.
 */
function upgradeHeartbeat(text: string): string {
  let ls = splitLines(text);
  const drop = new Set<number>();
  const http = rootSection(ls.join("\n"), "http_request");
  if (http) for (let i = http.start; i < http.end; i++) drop.add(i);
  for (const it of sectionItems(ls.join("\n"), "interval")) {
    if (ls.slice(it.start, it.end).some((l) => l.includes("X-Device-Token"))) for (let i = it.start; i < it.end; i++) drop.add(i);
  }
  ls.forEach((l, i) => {
    if (/^# devforge: heartbeat v\d+\s*$/.test(l) || /^# Présence dans DevForge : heartbeat/.test(l)) drop.add(i);
  });
  ls = ls.filter((_, i) => !drop.has(i));
  let t = ls.join("\n");
  // Section interval vidée : on retire la clé racine orpheline.
  const iv = rootSection(t, "interval");
  if (iv && !sectionItems(t, "interval").length) {
    const l2 = splitLines(t);
    l2.splice(iv.start, iv.end - iv.start);
    t = l2.join("\n");
  }
  t = ensureLoggerQuiet(t);
  if (!/^\s*-\s*platform:\s*uptime\b/m.test(t)) t = appendListItem(t, "sensor", ["  - platform: uptime", '    name: "Uptime"', "    update_interval: 60s", "    entity_category: diagnostic"]);
  if (!/^\s*-\s*platform:\s*debug\b/m.test(t)) {
    if (!/^debug:/m.test(t)) t = `${t.trimEnd()}\n\ndebug:\n  update_interval: 600s\n`;
    t = appendListItem(t, "text_sensor", ["  - platform: debug", "    reset_reason:", '      name: "Cause du redémarrage"', "      entity_category: diagnostic"]); // i18n-ignore
  }
  return `${t.replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}

/**
 * Wi‑Fi v2 : économie d'énergie radio coupée (power_save_mode: none — par défaut « light » sur ESP32,
 * la carte rate des ARP / paquets et Home Assistant la voit indisponible) et point d'accès (BSSID)
 * publié pour repérer un roaming entre bornes.
 */
function upgradeWifi(text: string): string {
  let t = text;
  const wifi = sectionItems(t, "wifi")[0];
  if (wifi && itemValue(t, wifi, "power_save_mode") == null) t = appendToItem(t, wifi, [`${" ".repeat(wifi.keyIndent)}power_save_mode: none`]);
  if (!/^\s+bssid:/m.test(t)) {
    const info = sectionItems(t, "text_sensor").find((it) => itemValue(t, it, "platform") === "wifi_info");
    if (info) t = appendToItem(t, info, [`${" ".repeat(info.keyIndent)}bssid:`, `${" ".repeat(info.keyIndent + 2)}name: "Point d'accès Wi-Fi"`, `${" ".repeat(info.keyIndent + 2)}entity_category: diagnostic`]); // i18n-ignore
  }
  return t;
}

export const COMPONENT_TEMPLATES: ComponentTemplate[] = [
  { ...TEMPLATES.ld2451, present: (t) => /^ld2451:/m.test(t), upgrade: upgradeLd2451 },
  { ...TEMPLATES.heartbeat, present: (t) => /^http_request:/m.test(t) && /X-Device-Token/.test(t), upgrade: upgradeHeartbeat },
  { ...TEMPLATES.wifi, present: (t) => /^wifi:/m.test(t), upgrade: upgradeWifi },
];

/** Version du bloc dans ce YAML : marqueur, sinon 1 si le bloc est présent, sinon null. */
export function templateVersion(text: string, tpl: ComponentTemplate): number | null {
  if (!tpl.present(text)) return null;
  return markedVersion(text, tpl.id) ?? 1;
}

export interface PendingUpdate {
  id: string;
  label: string;
  summary: string;
  from: number;
  to: number;
  /** YAML après cette mise à jour seule (appliquée sur le YAML d'entrée). */
  next: string;
}

/** Mises à jour proposées pour ce YAML (celles qui ne changent rien d'autre que le marqueur sont ignorées). */
export function pendingUpdates(text: string, templates: ComponentTemplate[] = COMPONENT_TEMPLATES): PendingUpdate[] {
  const out: PendingUpdate[] = [];
  for (const tpl of templates) {
    const from = templateVersion(text, tpl);
    if (from == null || from >= tpl.version) continue;
    const merged = tpl.upgrade(text);
    if (merged === text) continue;
    out.push({ id: tpl.id, label: tpl.label, summary: tpl.summary, from, to: tpl.version, next: setMarker(merged, tpl.id, tpl.version) });
  }
  return out;
}

/** Applique les mises à jour demandées (toutes par défaut), dans l'ordre, et pose les marqueurs. */
export function applyUpdates(text: string, ids?: string[], templates: ComponentTemplate[] = COMPONENT_TEMPLATES): string {
  let t = text;
  for (const tpl of templates) {
    if (ids && !ids.includes(tpl.id)) continue;
    const from = templateVersion(t, tpl);
    if (from == null || from >= tpl.version) continue;
    t = setMarker(tpl.upgrade(t), tpl.id, tpl.version);
  }
  return t;
}

// ─── Aperçu du diff ─────────────────────────────────────────────────────────────────────────────

export interface DiffLine {
  kind: "same" | "add" | "del" | "gap";
  text: string;
}

/** Diff ligne à ligne (LCS), réduit aux changements avec `context` lignes autour. */
export function lineDiff(before: string, after: string, context = 2): DiffLine[] {
  const a = splitLines(before);
  const b = splitLines(after);
  const n = a.length;
  const m = b.length;
  const lcs: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const all: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      all.push({ kind: "same", text: a[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) all.push({ kind: "del", text: a[i++] });
    else all.push({ kind: "add", text: b[j++] });
  }
  while (i < n) all.push({ kind: "del", text: a[i++] });
  while (j < m) all.push({ kind: "add", text: b[j++] });
  const keep = all.map((l, k) => l.kind !== "same" || all.slice(Math.max(0, k - context), k + context + 1).some((x) => x.kind !== "same"));
  const out: DiffLine[] = [];
  all.forEach((l, k) => {
    if (keep[k]) out.push(l);
    else if (out.length && out[out.length - 1].kind !== "gap") out.push({ kind: "gap", text: "…" });
  });
  if (out.length && out[out.length - 1].kind === "gap") out.pop();
  return out;
}
