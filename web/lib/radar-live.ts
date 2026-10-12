/**
 * Vue radar en direct (LD2451 et tout radar exposant distance / angle / vitesse par cible) :
 * repérage des entités de l'API native, cibles courantes, passages, histogramme des vitesses et
 * heatmap des positions sur l'heure (historique borné du flux SSE). Fonctions pures, testées par
 * scripts/test-radar-live.mjs ; le rendu animé est dans web/islands/RadarScope.tsx.
 */

/** Demi-ouverture du cône dessiné (LD2451 : environ ±60°, angles observés jusqu'à ±69°). */
export const FOV_DEG = 60;
export const DEFAULT_RANGE_M = 100;
export const SPEED_BINS = [0, 5, 10, 20, 30, 50] as const;

export interface RadarEntity {
  key: number;
  domain: string;
  objectId: string;
  name: string;
  deviceClass?: string;
  disabled?: boolean;
  /** Unité déclarée par la carte (LD2451 : m, km/h ; LD2450 : mm, mm/s). */
  unit?: string;
}
type Value = number | boolean | string | { on: boolean; brightness: number | null } | { position: number | null; operation: number } | null;
export interface RadarState {
  entities: RadarEntity[];
  values: Record<number, { value: Value; at: number } | undefined>;
  history: Record<number, [number, number][] | undefined>;
}

export type Field = "distance" | "speed" | "angle" | "x" | "y" | "dir";
export interface RadarEntities {
  /** Emplacements de cibles 1…N (index 0 = cible 1). */
  slots: Partial<Record<Field, RadarEntity>>[];
  range?: RadarEntity;
  presence?: RadarEntity;
  approaching?: RadarEntity;
  count?: RadarEntity;
  enabled?: RadarEntity;
}

const norm = (e: RadarEntity) =>
  `${e.objectId} ${e.name}`
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const FIELD_WORDS: [Field, RegExp][] = [
  ["distance", /^(distance)$/],
  ["speed", /^(vitesse|speed)$/],
  ["angle", /^(angle)$/],
  ["x", /^x$/],
  ["y", /^y$/],
  ["dir", /^(sens|direction)$/],
];

/** Repère les entités radar ; null si la carte n'expose ni distance ni angle de cible. */
export function radarEntities(entities: RadarEntity[]): RadarEntities | null {
  const slots: Partial<Record<Field, RadarEntity>>[] = [];
  for (const e of entities) {
    if (e.domain !== "sensor" && e.domain !== "text_sensor") continue;
    const m = norm(e).match(/\b(?:cible|target)\s?(\d)\s(distance|vitesse|speed|angle|x|y|sens|direction)\b/);
    if (!m) continue;
    const field = FIELD_WORDS.find(([, re]) => re.test(m[2]))?.[0];
    if (!field || (field === "dir") !== (e.domain === "text_sensor")) continue;
    const i = Number(m[1]) - 1;
    if (i < 0 || i > 9) continue;
    (slots[i] ||= {})[field] ??= e;
  }
  // Repli : une seule cible sans numéro (« Distance cible », « radar_angle »…).
  if (!slots.some((s) => (s?.distance && s?.angle) || (s?.x && s?.y))) {
    const find = (re: RegExp) => entities.find((e) => e.domain === "sensor" && re.test(norm(e)));
    const distance = find(/distance/);
    const angle = find(/angle/);
    if (!distance || !angle) return null;
    slots.length = 0;
    slots[0] = { distance, angle, speed: find(/vitesse|speed/) };
  }
  const dense = Array.from({ length: slots.length }, (_, i) => slots[i] || {}).filter((s, i) => i === 0 || (s.distance && s.angle) || (s.x && s.y));
  const byName = (domain: string, re: RegExp) => entities.find((e) => e.domain === domain && re.test(norm(e)));
  return {
    slots: dense,
    range: byName("number", /portee max|max distance|distance max/),
    presence: entities.find((e) => e.domain === "binary_sensor" && (e.deviceClass === "presence" || /presence/.test(norm(e))) && !/approche/.test(norm(e))),
    approaching: byName("binary_sensor", /approche|approaching/),
    count: byName("sensor", /^cibles\b(?! (?:immobiles|mobiles))|target count|\bcibles ld245[01]\b/),
    enabled: byName("switch", /detection activee|detection enabled/),
  };
}

export interface RadarTarget {
  slot: number;
  distance: number;
  angle: number;
  speed: number;
  /** Repère du radar : x vers la droite (angle positif), y droit devant, en mètres. */
  x: number;
  y: number;
  dir: "approche" | "eloigne" | null;
  at: number;
}

const num = (s: RadarState, e?: RadarEntity) => {
  const v = e ? s.values[e.key]?.value : null;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

/** Facteur vers les unités de la vue (mètres, km/h) d'après l'unité déclarée par l'entité. */
export function unitFactor(e?: RadarEntity): number {
  const u = String(e?.unit || "").trim().toLowerCase();
  if (u === "mm") return 0.001;
  if (u === "cm") return 0.01;
  if (u === "km") return 1000;
  if (u === "mm/s") return 0.0036;
  if (u === "cm/s") return 0.036;
  if (u === "m/s") return 3.6;
  return 1;
}

/** Valeur convertie (m, km/h) ; série d'historique convertie de même. */
const val = (s: RadarState, e?: RadarEntity) => {
  const v = num(s, e);
  return v == null ? null : v * unitFactor(e);
};
export function seriesOf(s: RadarState, e?: RadarEntity): [number, number][] | undefined {
  const pts = e ? s.history[e.key] : undefined;
  const f = unitFactor(e);
  return pts && f !== 1 ? pts.map(([t, v]) => [t, v * f] as [number, number]) : pts;
}

export function dirOf(text: unknown): RadarTarget["dir"] {
  const t = String(text ?? "").toLowerCase();
  if (t.startsWith("approch")) return "approche";
  if (t.includes("loign") || t === "away") return "eloigne";
  return null;
}

/**
 * Cibles présentes maintenant. Distance + angle (LD2451), ou X/Y (LD2450 : mm, cible absente = 0/0) ;
 * tout est ramené en mètres et km/h selon l'unité de chaque entité.
 */
export function currentTargets(s: RadarState, ents: RadarEntities): RadarTarget[] {
  const out: RadarTarget[] = [];
  ents.slots.forEach((slot, i) => {
    const x0 = val(s, slot.x);
    const y0 = val(s, slot.y);
    let d = val(s, slot.distance);
    let a = num(s, slot.angle);
    if ((d == null || a == null) && x0 != null && y0 != null) {
      d = Math.hypot(x0, y0);
      a = (Math.atan2(x0, y0) * 180) / Math.PI;
    }
    if (d == null || a == null || d <= 0) return;
    // LD2450 : X = Y = 0 quand l'emplacement est vide, même si la distance garde une valeur.
    if (slot.x && slot.y && x0 === 0 && y0 === 0) return;
    const rad = (a * Math.PI) / 180;
    const dir = slot.dir ? dirOf(s.values[slot.dir.key]?.value) : i === 0 && ents.approaching && s.values[ents.approaching.key]?.value === true ? "approche" : null;
    const ref = slot.distance || slot.x || slot.y;
    out.push({
      slot: i,
      distance: d,
      angle: a,
      speed: Math.abs(val(s, slot.speed) ?? 0),
      x: x0 ?? d * Math.sin(rad),
      y: y0 ?? d * Math.cos(rad),
      dir,
      at: (ref && s.values[ref.key]?.at) || 0,
    });
  });
  return out;
}

/** Portée courte par défaut des radars en millimètres (LD2450 : 6 m). */
export const SHORT_RANGE_M = 6;

export function rangeOf(s: RadarState, ents: RadarEntities | null): number {
  const r = ents?.range ? val(s, ents.range) : null;
  if (r && r > 0) return r;
  const ref = ents?.slots[0]?.distance || ents?.slots[0]?.x;
  return ref && unitFactor(ref) < 0.1 ? SHORT_RANGE_M : DEFAULT_RANGE_M;
}

/** Jointure « échantillon-maintien » de séries (même cible) : un échantillon à chaque nouveau point si toutes sont fraîches. */
export function joinSeries(series: ([number, number][] | undefined)[], maxAgeMs: number): { at: number; v: number[] }[] {
  if (series.some((x) => !x?.length)) return [];
  const events = series.flatMap((pts, k) => pts!.map(([t, v]) => ({ t, v, k }))).sort((a, b) => a.t - b.t || a.k - b.k);
  const last: { t: number; v: number }[] = series.map(() => ({ t: -Infinity, v: NaN }));
  const out: { at: number; v: number[] }[] = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    last[e.k] = { t: e.t, v: e.v };
    // Points simultanés (même lot de publication) : un seul échantillon, après le dernier.
    if (i + 1 < events.length && events[i + 1].t - e.t < 50) continue;
    if (last.every((l) => e.t - l.t <= maxAgeMs)) out.push({ at: e.t, v: last.map((l) => l.v) });
  }
  return out;
}

export interface Passage {
  start: number;
  end: number;
  dir: "approche" | "eloigne" | null;
  maxSpeed: number;
  minDistance: number;
}

/**
 * Passages de la cible 1 sur la fenêtre. Un passage se termine quand :
 *  - plus aucune mesure pendant `gapMs` (cible perdue : maintien du composant écoulé) ;
 *  - la distance fait un saut impossible pour la vitesse mesurée (autre cible reprise en cible 1) ;
 *  - la distance repart en sens inverse de plus de 3 m (une cible arrive pendant qu'une autre part).
 * Sens d'après l'évolution de la distance (≥ 2 m), vitesse max sur le passage.
 */
export function passages(s: RadarState, ents: RadarEntities, now: number, windowMs = 3600_000, gapMs = 6500): Passage[] {
  const slot = ents.slots[0];
  const dist = seriesOf(s, slot?.distance) || [];
  const speed = (seriesOf(s, slot?.speed) || []).map(([t, v]) => [t, Math.abs(v)] as [number, number]);
  const pts = dist.filter(([t]) => now - t <= windowMs);
  const speedAt = (t: number) => {
    let v = 0;
    for (const [ts, x] of speed) {
      if (ts > t + 500) break;
      if (t - ts <= 3000) v = Math.max(v, x);
    }
    return v;
  };
  const out: Passage[] = [];
  const close = (seg: [number, number][]) => {
    if (!seg.length) return;
    const start = seg[0][0];
    const end = seg[seg.length - 1][0];
    const delta = seg[seg.length - 1][1] - seg[0][1];
    const sp = speed.filter(([t]) => t >= start - 500 && t <= end + 500).map(([, v]) => v);
    out.push({ start, end, dir: Math.abs(delta) >= 2 ? (delta < 0 ? "approche" : "eloigne") : null, maxSpeed: sp.length ? Math.max(...sp) : 0, minDistance: Math.min(...seg.map(([, v]) => v)) });
  };
  let cur: [number, number][] = [];
  for (const p of pts) {
    const last = cur[cur.length - 1];
    if (last) {
      const dt = (p[0] - last[0]) / 1000;
      // Saut : plus que la vitesse mesurée (ou 30 km/h) ne permet, plus 6 m de marge (résolution, angle).
      const reach = (Math.max(speedAt(p[0]), 30) / 3.6) * dt + 6;
      if (p[0] - last[0] > gapMs || Math.abs(p[1] - last[1]) > reach) {
        close(cur);
        cur = [];
      } else {
        // Retournement : la distance repart de plus de 3 m depuis son extrême dans le sens établi.
        const first = cur[0][1];
        const ds = cur.map(([, v]) => v);
        const trend = last[1] - first <= -2 ? -1 : last[1] - first >= 2 ? 1 : 0;
        const ext = trend < 0 ? Math.min(...ds) : trend > 0 ? Math.max(...ds) : null;
        if (ext != null && (trend < 0 ? p[1] - ext > 3 : ext - p[1] > 3)) {
          const at = ds.lastIndexOf(ext);
          close(cur.slice(0, at + 1));
          cur = cur.slice(at + 1);
        }
      }
    }
    cur.push(p);
  }
  close(cur);
  return out;
}

export function passageCounts(list: Passage[]) {
  return {
    approche: list.filter((p) => p.dir === "approche").length,
    eloigne: list.filter((p) => p.dir === "eloigne").length,
    autre: list.filter((p) => p.dir == null).length,
  };
}

/** Histogramme des vitesses max par passage (km/h), tranches SPEED_BINS (la dernière est ouverte). */
export function speedHistogram(list: Passage[], bins: readonly number[] = SPEED_BINS): { label: string; count: number }[] {
  return bins.map((lo, i) => {
    const hi = bins[i + 1];
    return {
      label: hi == null ? `${lo}+` : `${lo}–${hi}`,
      count: list.filter((p) => p.maxSpeed >= lo && (hi == null || p.maxSpeed < hi)).length,
    };
  });
}

export interface Heatmap {
  angleBins: number;
  distBins: number;
  range: number;
  cells: number[][]; // [distance][angle]
  max: number;
  samples: number;
}

/** Heatmap polaire des positions (toutes cibles) sur la fenêtre : angle −FOV…+FOV × distance 0…portée. */
export function heatmap(s: RadarState, ents: RadarEntities, range: number, now: number, windowMs = 3600_000, angleBins = 12, distBins = 10): Heatmap {
  const cells = Array.from({ length: distBins }, () => new Array<number>(angleBins).fill(0));
  let samples = 0;
  const recent = (pts?: [number, number][]) => pts?.filter(([t]) => now - t <= windowMs);
  for (const slot of ents.slots) {
    let pts: { at: number; d: number; a: number }[] = [];
    if (slot.distance && slot.angle) {
      pts = joinSeries([recent(seriesOf(s, slot.distance)), recent(s.history[slot.angle.key])], 8000).map((p) => ({ at: p.at, d: p.v[0], a: p.v[1] }));
    } else if (slot.x && slot.y) {
      pts = joinSeries([recent(seriesOf(s, slot.x)), recent(seriesOf(s, slot.y))], 8000).map((p) => ({ at: p.at, d: Math.hypot(p.v[0], p.v[1]), a: (Math.atan2(p.v[0], p.v[1]) * 180) / Math.PI }));
    }
    for (const p of pts) {
      if (!(p.d > 0)) continue;
      const ai = Math.min(angleBins - 1, Math.max(0, Math.floor(((p.a + FOV_DEG) / (2 * FOV_DEG)) * angleBins)));
      const di = Math.min(distBins - 1, Math.max(0, Math.floor((p.d / range) * distBins)));
      cells[di][ai]++;
      samples++;
    }
  }
  return { angleBins, distBins, range, cells, max: Math.max(0, ...cells.flat()), samples };
}

const formatDecimal = (v: number) => (Math.round(v * 10) / 10).toString();

/** Libellé court d'une cible : « 12 m · 18 km/h ↗ » (↗ s'éloigne, ↙ approche). */
export function targetLabel(t: RadarTarget): string {
  const arrow = t.dir === "eloigne" ? " ↗" : t.dir === "approche" ? " ↙" : "";
  return `${t.distance < 10 ? formatDecimal(t.distance) : Math.round(t.distance)} m · ${Math.round(t.speed)} km/h${arrow}`;
}

/** Position SVG d'un point (distance m, angle °) dans un éventail d'origine (ox, oy) et de rayon r. */
export function fanPoint(distance: number, angle: number, range: number, ox: number, oy: number, r: number): [number, number] {
  const rr = (Math.min(distance, range * 1.05) / range) * r;
  const rad = (angle * Math.PI) / 180;
  return [ox + rr * Math.sin(rad), oy - rr * Math.cos(rad)];
}
