/**
 * Mises à jour automatiques des blocs YAML générés par DevForge (générique, par composant versionné).
 *
 * Chaque modèle (TEMPLATES dans yaml-templates.ts) déclare une version ; le YAML d'un appareil porte
 * `# devforge: <id> v<N>` (absent = v1). Quand le modèle évolue, `pendingUpdates` calcule le YAML mis
 * à jour par FUSION : on n'ajoute que les clés manquantes, sans toucher aux broches, noms, débits ni
 * réglages déjà présents. Le résultat est enregistré comme nouvelle version (historique), puis
 * compilé et envoyé en OTA depuis la fiche.
 */
import { appendListItem, ensureLoggerDebug, rootSection } from "./esphome-components";
import { TEMPLATES, markedVersion, setMarker, type TemplateInfo } from "./yaml-templates";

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
  const sensorDiag: [string, string][] = [
    ["bytes_received", "LD2451 octets reçus"],
    ["frames_valid", "LD2451 trames valides"],
    ["frames_invalid", "LD2451 trames invalides"],
  ];
  if (!sectionItems(t, "sensor").some((it) => isLd(t, it))) {
    const hub = hubs[0]?.id;
    t = appendListItem(t, "sensor", ["  - platform: ld2451", ...(hub ? [`    ld2451_id: ${hub}`] : [])]);
  }
  for (const [key, label] of sensorDiag) t = ensureKey(t, "sensor", isLd, key, (p, tt, it) => [`${p}${key}:`, `${p}  name: ${q(label + suffix(hubOf(tt, it)))}`]);

  const textDiag: [string, string][] = [
    ["last_bytes", "LD2451 derniers octets"],
    ["radar_config", "LD2451 réglage radar"],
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
  return ensureLoggerDebug(t);
}

function upgradeHeartbeat(text: string): string {
  const ls = splitLines(text);
  const http = rootSection(text, "http_request");
  if (http) {
    for (let i = http.start + 1; i < http.end; i++) if (/^ {2}timeout: 10s\s*$/.test(ls[i])) ls[i] = "  timeout: 5s";
  }
  let t = ls.join("\n");
  for (const it of sectionItems(t, "interval")) {
    const lines = splitLines(t);
    if (!lines.slice(it.start, it.end).some((l) => l.includes("X-Device-Token"))) continue;
    for (let i = it.start; i < it.end; i++) {
      if (/^\s*(-\s+)?interval: 20s\s*$/.test(lines[i])) lines[i] = lines[i].replace("20s", "30s");
    }
    t = lines.join("\n");
  }
  return t;
}

export const COMPONENT_TEMPLATES: ComponentTemplate[] = [
  { ...TEMPLATES.ld2451, present: (t) => /^ld2451:/m.test(t), upgrade: upgradeLd2451 },
  { ...TEMPLATES.heartbeat, present: (t) => /^http_request:/m.test(t) && /X-Device-Token/.test(t), upgrade: upgradeHeartbeat },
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
