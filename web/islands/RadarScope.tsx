/** @jsxImportSource preact */
/**
 * Plan radar animé (onglet Live, et tuile réduite dans la flotte) : éventail qui suit le cône du
 * LD2451 (±60°, jusqu'à la portée configurée), anneaux gradués, balayage léger, cibles lissées
 * avec traînée, flèche de vitesse et libellé « 12 m · 18 km/h ↗ », couleur selon le sens.
 * En plus (vue complète) : passages de l'heure, histogramme des vitesses, heatmap des positions
 * et « Comment lire ces données ». prefers-reduced-motion : ni balayage, ni transitions, ni pulsation.
 * Données : entités de l'API native (web/lib/radar-live.ts), aucun code propre à une carte.
 */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  FOV_DEG,
  currentTargets,
  fanPoint,
  heatmap,
  passageCounts,
  passages,
  radarEntities,
  rangeOf,
  speedHistogram,
  targetLabel,
  type RadarEntities,
  type RadarState,
  type RadarTarget,
} from "../lib/radar-live";
import { t } from "../i18n";

const W = 400;
const H = 236;
const OX = 200;
const OY = 222;
const R = 200;
const TRAIL_MS = 6000;
const COLORS = { approche: "#ea580c", eloigne: "#0284c7", none: "#64748b" } as const;
const colorOf = (t: Pick<RadarTarget, "dir">) => (t.dir ? COLORS[t.dir] : COLORS.none);

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof matchMedia === "undefined") return;
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

interface Track {
  sx: number;
  sy: number;
  trail: { x: number; y: number; at: number }[];
  lastAt: number;
}

/** Lissage (moyenne exponentielle) + traînée des dernières secondes, par emplacement de cible. */
function useTracks(targets: RadarTarget[]) {
  const tracks = useRef(new Map<number, Track>());
  const [, setTick] = useState(0);
  const sig = targets.map((t) => `${t.slot}:${t.at}:${t.x}:${t.y}`).join("|");
  useEffect(() => {
    const now = Date.now();
    for (const t of targets) {
      const tr = tracks.current.get(t.slot);
      if (!tr || now - tr.lastAt > TRAIL_MS) {
        tracks.current.set(t.slot, { sx: t.x, sy: t.y, trail: [{ x: t.x, y: t.y, at: now }], lastAt: now });
        continue;
      }
      // Lissage : 60 % de la nouvelle mesure (le radar a une résolution de 1 m et 1°).
      tr.sx += (t.x - tr.sx) * 0.6;
      tr.sy += (t.y - tr.sy) * 0.6;
      tr.trail = [...tr.trail.filter((p) => now - p.at <= TRAIL_MS), { x: tr.sx, y: tr.sy, at: now }].slice(-24);
      tr.lastAt = now;
    }
    for (const slot of [...tracks.current.keys()]) if (!targets.some((t) => t.slot === slot)) tracks.current.get(slot)!.trail = tracks.current.get(slot)!.trail.filter((p) => now - p.at <= TRAIL_MS);
  }, [sig]);
  // Estompe la traînée : un rendu par demi-seconde tant qu'il en reste.
  useEffect(() => {
    const id = setInterval(() => {
      if ([...tracks.current.values()].some((t) => t.trail.length > 1 && Date.now() - t.trail[0].at < TRAIL_MS + 1000)) setTick((n) => n + 1);
    }, 500);
    return () => clearInterval(id);
  }, []);
  return tracks.current;
}

/** Point SVG à `r` unités du radar et `a` degrés (0° droit devant, négatif à gauche). */
const polar = (r: number, a: number): [number, number] => [OX + r * Math.sin((a * Math.PI) / 180), OY - r * Math.cos((a * Math.PI) / 180)];

const toSvg = (x: number, y: number, range: number): [number, number] => {
  const d = Math.hypot(x, y);
  return fanPoint(d, (Math.atan2(x, y) * 180) / Math.PI, range, OX, OY, R);
};

function fanPath(r: number, from = -FOV_DEG, to = FOV_DEG) {
  const [x1, y1] = polar(r, from);
  const [x2, y2] = polar(r, to);
  return `M ${OX} ${OY} L ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2} Z`;
}

function cellPath(r0: number, r1: number, a0: number, a1: number) {
  const p = (r: number, a: number) => polar(r, a);
  const [ax, ay] = p(r1, a0);
  const [bx, by] = p(r1, a1);
  const [cx, cy] = p(r0, a1);
  const [dx, dy] = p(r0, a0);
  return `M ${ax} ${ay} A ${r1} ${r1} 0 0 1 ${bx} ${by} L ${cx} ${cy} A ${r0} ${r0} 0 0 0 ${dx} ${dy} Z`;
}

const STYLE = `
.rs-sweep{transform-box:view-box;transform-origin:${OX}px ${OY}px;animation:rs-sweep 5s ease-in-out infinite alternate}
@keyframes rs-sweep{from{transform:rotate(-${FOV_DEG}deg)}to{transform:rotate(${FOV_DEG}deg)}}
.rs-pulse{transform-box:fill-box;transform-origin:center;animation:rs-pulse 1.6s ease-out infinite}
@keyframes rs-pulse{from{opacity:.55;transform:scale(1)}to{opacity:0;transform:scale(2.6)}}
.rs-label{font-size:11px;font-weight:600;paint-order:stroke;stroke:var(--color-base-100,#fff);stroke-width:3px;stroke-linejoin:round}
.rs-ring{font-size:9px}
@media (max-width:640px){.rs-label{font-size:15px}.rs-ring{font-size:12px}}
@media (prefers-reduced-motion:reduce){.rs-sweep,.rs-pulse{animation:none;display:none}.rs-move{transition:none!important}}
`;

function Scope({ ents, state, compact, reduced }: { ents: RadarEntities; state: RadarState; compact: boolean; reduced: boolean }) {
  const range = rangeOf(state, ents);
  const targets = currentTargets(state, ents);
  const tracks = useTracks(targets);
  const enabled = ents.enabled ? state.values[ents.enabled.key]?.value !== false : true;
  const rings = [0.25, 0.5, 0.75, 1];
  const now = Date.now();
  return (
    <svg viewBox={`0 0 ${W} ${H}`} class="h-auto w-full select-none" role="img" aria-label={t("radarScope.radar_map_range_m", { length: targets.length, range })} data-testid="radar-scope">
      <defs>
        <radialGradient id="rs-bg" cx={OX} cy={OY} r={R} gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#2dd4bf" stop-opacity="0.16" />
          <stop offset="1" stop-color="#2dd4bf" stop-opacity="0.03" />
        </radialGradient>
        <linearGradient id="rs-sweep-grad" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stop-color="#14b8a6" stop-opacity="0" />
          <stop offset="1" stop-color="#14b8a6" stop-opacity="0.22" />
        </linearGradient>
        {(["approche", "eloigne", "none"] as const).map((k) => (
          <marker key={k} id={`rs-arrow-${k}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill={COLORS[k]} />
          </marker>
        ))}
      </defs>
      <path d={fanPath(R)} fill="url(#rs-bg)" stroke="#2dd4bf" stroke-opacity="0.35" />
      {rings.map((f) => (
        <g key={f}>
          <path d={`M ${polar(f * R, -FOV_DEG).join(" ")} A ${f * R} ${f * R} 0 0 1 ${polar(f * R, FOV_DEG).join(" ")}`} fill="none" stroke="#2dd4bf" stroke-opacity={f === 1 ? 0.35 : 0.18} stroke-dasharray={f === 1 ? "" : "3 4"} />
          {!compact || f === 1 ? (
            <text class="rs-ring" x={OX + 4} y={OY - f * R + 12} fill="currentColor" fill-opacity="0.55">
              {Math.round(f * range)} m
            </text>
          ) : null}
        </g>
      ))}
      {[-30, 0, 30].map((a) => (
        <line key={a} x1={OX} y1={OY} x2={polar(R, a)[0]} y2={polar(R, a)[1]} stroke="#2dd4bf" stroke-opacity="0.12" />
      ))}
      {!compact ? (
        <>
          <text class="rs-ring" x={polar(R * 0.62, -FOV_DEG)[0] - 6} y={polar(R * 0.62, -FOV_DEG)[1]} text-anchor="end" fill="currentColor" fill-opacity="0.5">
              {t("radarScope.left")}
          </text>
          <text class="rs-ring" x={polar(R * 0.62, FOV_DEG)[0] + 6} y={polar(R * 0.62, FOV_DEG)[1]} fill="currentColor" fill-opacity="0.5">
            {t("radarScope.right")}
          </text>
        </>
      ) : null}
      {enabled && !reduced ? <path class="rs-sweep" d={fanPath(R, -6, 6)} fill="url(#rs-sweep-grad)" /> : null}
      {/* Traînées */}
      {[...tracks.entries()].map(([slot, tr]) => {
        const live = targets.find((t) => t.slot === slot);
        const color = live ? colorOf(live) : COLORS.none;
        const pts = tr.trail.filter((p) => now - p.at <= TRAIL_MS);
        return pts.slice(1).map((p, i) => {
          const a = toSvg(pts[i].x, pts[i].y, range);
          const b = toSvg(p.x, p.y, range);
          return <line key={`${slot}-${i}`} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={color} stroke-width="3" stroke-linecap="round" stroke-opacity={Math.max(0.05, 0.6 * (1 - (now - p.at) / TRAIL_MS))} />;
        });
      })}
      {/* Cibles */}
      {targets.map((t) => {
        const tr = tracks.get(t.slot);
        const [px, py] = toSvg(tr?.sx ?? t.x, tr?.sy ?? t.y, range);
        const color = colorOf(t);
        const rad = (Math.atan2(tr?.sx ?? t.x, tr?.sy ?? t.y) * 180) / Math.PI;
        const ux = Math.sin((rad * Math.PI) / 180);
        const uy = -Math.cos((rad * Math.PI) / 180);
        const sign = t.dir === "approche" ? -1 : 1;
        const len = t.dir ? 10 + (Math.min(t.speed, 60) / 60) * 34 : 0;
        const labelLeft = px > OX + 60;
        return (
          <g key={t.slot} class="rs-move" style={{ transform: `translate(${px}px, ${py}px)`, transition: reduced ? "none" : "transform 0.9s linear" }} data-target={t.slot + 1}>
            {len ? <line x1="0" y1="0" x2={ux * len * sign} y2={uy * len * sign} stroke={color} stroke-width="2.5" marker-end={`url(#rs-arrow-${t.dir ?? "none"})`} /> : null}
            {!reduced ? <circle class="rs-pulse" r="6" fill={color} /> : null}
            <circle r="6" fill={color} stroke="var(--color-base-100,#fff)" stroke-width="2" />
            {!compact ? (
              <text class="rs-label" x={labelLeft ? -10 : 10} y="-9" text-anchor={labelLeft ? "end" : "start"} fill={color}>
                {targetLabel(t)}
              </text>
            ) : null}
          </g>
        );
      })}
      <circle cx={OX} cy={OY} r="5" fill="#2dd4bf" />
      {!enabled ? (
        <text x={OX} y={OY - R / 2} text-anchor="middle" class="rs-label" fill="#8fa39e">
          {t("radarScope.detection_off")}
        </text>
      ) : !targets.length ? (
        <text x={OX} y={OY - R / 2} text-anchor="middle" class="rs-ring" fill="currentColor" fill-opacity="0.45">
          {t("radarScope.no_moving_target")}
        </text>
      ) : null}
    </svg>
  );
}

function Heat({ state, ents, range }: { state: RadarState; ents: RadarEntities; range: number }) {
  const h = heatmap(state, ents, range, Date.now());
  const step = (2 * FOV_DEG) / h.angleBins;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} class="h-auto w-full" role="img" aria-label={t("radarScope.heatmap_positions_over_hour_readings", { samples: h.samples })} data-testid="radar-heatmap">
      <path d={fanPath(R)} fill="#2dd4bf" fill-opacity="0.04" stroke="#2dd4bf" stroke-opacity="0.3" />
      {h.cells.map((row, di) =>
        row.map((c, ai) =>
          c ? (
            <path key={`${di}-${ai}`} d={cellPath((di / h.distBins) * R, ((di + 1) / h.distBins) * R, -FOV_DEG + ai * step, -FOV_DEG + (ai + 1) * step)} fill="#ea580c" fill-opacity={0.12 + 0.78 * (c / (h.max || 1))}>
              <title>{t("radarScope.m", { c, p1: Math.round((di / h.distBins) * range), p2: Math.round(((di + 1) / h.distBins) * range), p3: Math.round(-FOV_DEG + ai * step), p4: Math.round(-FOV_DEG + (ai + 1) * step) })}</title>
            </path>
          ) : null,
        ),
      )}
      {[0.5, 1].map((f) => (
        <text key={f} class="rs-ring" x={OX + 4} y={OY - f * R + 12} fill="currentColor" fill-opacity="0.55">
          {Math.round(f * range)} m
        </text>
      ))}
      <circle cx={OX} cy={OY} r="4" fill="#2dd4bf" />
      {!h.samples ? (
        <text x={OX} y={OY - R / 2} text-anchor="middle" class="rs-ring" fill="currentColor" fill-opacity="0.45">
          {t("radarScope.no_readings_yet_hour")}
        </text>
      ) : null}
    </svg>
  );
}

function Histogram({ bins }: { bins: { label: string; count: number }[] }) {
  const max = Math.max(1, ...bins.map((b) => b.count));
  return (
    <div class="flex h-36 items-end gap-1.5" role="img" aria-label={t("radarScope.speed_histogram", { p0: bins.map((b) => `${b.label} km/h ${b.count}`).join(", ") })} data-testid="radar-speeds">
      {bins.map((b) => (
        <div key={b.label} class="flex min-w-0 flex-1 flex-col items-center gap-1">
          <span class="text-xs font-semibold tabular-nums">{b.count || ""}</span>
          <div class="w-full rounded-t-md bg-teal/70" style={{ height: `${Math.max(b.count ? 6 : 2, (b.count / max) * 88)}px`, opacity: b.count ? 1 : 0.25 }} />
          <span class="truncate text-[11px] text-base-content/60">{b.label}</span>
        </div>
      ))}
    </div>
  );
}

/** Vue complète (onglet Live) ou tuile réduite (`compact`). Rien si la carte n'expose pas de radar. */
export function RadarScope({ state, compact = false, href }: { state: RadarState; compact?: boolean; href?: string }) {
  const ents = useMemo(() => radarEntities(state.entities), [state.entities]);
  const reduced = useReducedMotion();
  const [, setMinute] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setMinute((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  if (!ents) return null;
  const now = Date.now();
  const range = rangeOf(state, ents);
  const list = passages(state, ents, now);
  const counts = passageCounts(list);
  const targets = currentTargets(state, ents);
  const presence = ents.presence ? state.values[ents.presence.key]?.value === true : targets.length > 0;
  const style = <style>{STYLE}</style>;

  if (compact) {
    return (
      <section class="surface flex flex-col gap-2 p-3" data-testid="radar-tile">
        {style}
        <div class="flex items-center justify-between gap-2">
          <p class="whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-base-content/50">{t("radarScope.live_radar")}</p>
          <span class={`status-pill whitespace-nowrap ${presence ? "status-pill-ok" : "status-pill-neutral"}`}>{presence ? t("radarScope.targets", { n: targets.length }) : t("radarScope.nothing")}</span>
        </div>
        <Scope ents={ents} state={state} compact reduced={reduced} />
        <p class="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            <span style={{ color: COLORS.approche }}>↙ {counts.approche}</span> · <span style={{ color: COLORS.eloigne }}>↗ {counts.eloigne}</span> {t("radarScope.passes_last_hour")}
          </span>
          {href ? (
            <a class="link link-primary text-sm" href={href}>
              {t("common.open_live")}
            </a>
          ) : null}
        </p>
      </section>
    );
  }

  return (
    <section class="flex flex-col gap-3" data-testid="radar-live">
      {style}
      <div class="grid gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div class="surface flex flex-col gap-2 p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="font-semibold">{t("radarScope.live_radar_map")}</p>
            <div class="flex flex-wrap gap-1.5 text-xs">
              <span class={`status-pill ${presence ? "status-pill-ok" : "status-pill-neutral"}`}>{presence ? t("radarScope.presence") : t("radarScope.nothing")}</span>
              <span class="status-pill status-pill-neutral">
                {t("radarScope.range_m", { length: targets.length, range })}
              </span>
            </div>
          </div>
          <Scope ents={ents} state={state} compact={false} reduced={reduced} />
          <p class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-base-content/65">
            <span>
              <span class="inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: COLORS.approche }} /> {t("radarScope.approaching_2")}
            </span>
            <span>
              <span class="inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: COLORS.eloigne }} /> {t("radarScope.moving_away_2")}
            </span>
            <span>{t("radarScope.arrow_direction_speed_trail_last", { p0: TRAIL_MS / 1000 })}</span>
          </p>
        </div>
        <div class="flex flex-col gap-3">
          <div class="grid grid-cols-2 gap-3">
            <div class="surface p-4" data-testid="radar-count-approach">
              <p class="text-xs font-semibold uppercase tracking-wide text-base-content/50">{t("radarScope.approaching")}</p>
              <p class="font-display text-3xl font-bold" style={{ color: COLORS.approche }}>
                {counts.approche}
              </p>
              <p class="text-xs text-base-content/55">{t("radarScope.passes_last_hour")}</p>
            </div>
            <div class="surface p-4" data-testid="radar-count-away">
              <p class="text-xs font-semibold uppercase tracking-wide text-base-content/50">{t("radarScope.moving_away")}</p>
              <p class="font-display text-3xl font-bold" style={{ color: COLORS.eloigne }}>
                {counts.eloigne}
              </p>
              <p class="text-xs text-base-content/55">{t("radarScope.passes_last_hour")}</p>
            </div>
          </div>
          <div class="surface p-4">
            <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/50">{t("radarScope.pass_speeds_km_h_max")}</p>
            <Histogram bins={speedHistogram(list)} />
            {counts.autre ? <p class="mt-1 text-xs text-base-content/55">{counts.autre} {t("radarScope.pass_es_no_clear_direction")}</p> : null}
          </div>
        </div>
      </div>
      <div class="grid gap-3 lg:grid-cols-2">
        <div class="surface p-4">
          <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/50">{t("radarScope.heatmap_positions_over_hour")}</p>
          <Heat state={state} ents={ents} range={range} />
        </div>
        <details class="surface p-4" data-testid="radar-help">
          <summary class="cursor-pointer font-semibold">{t("radarScope.how_read_data")}</summary>
          <ul class="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-sm text-base-content/75">
            {state.entities.some((e) => /ld2451/i.test(`${e.objectId} ${e.name}`)) ? <li>{t("radarScope.ld2451_only_sees_what_moves")}</li> : null}
            <li>{t("radarScope.distance_meters_from_radar_bottom")}</li>
            <li>{t("radarScope.negative_angle_means_target_left")}</li>
            <li>{t("radarScope.orange_target_approaching_blue_moving")}</li>
            <li>{t("radarScope.pass_one_target_tracked_without")}</li>
          </ul>
        </details>
      </div>
    </section>
  );
}
