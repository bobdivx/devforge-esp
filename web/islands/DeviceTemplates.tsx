/** @jsxImportSource preact */
/**
 * Onglets Live et Données d'une carte ESPHome, rendus par MODÈLES D'AFFICHAGE (web/lib/device-templates.ts) :
 * le registre range chaque entité dans une classe (radar, climat, air, énergie, interrupteur, lumière,
 * volet, binaire, niveau, générique) ; ce fichier fournit un rendu par « view ». Les entités de santé
 * sont repliées dans « Santé », celles du mode diagnostic restent dans Dépannage.
 */
import { useMemo, useState } from "preact/hooks";
import { ChevronDown, ChevronUp, Square, TriangleAlert } from "lucide-preact";
import { t } from "../i18n";
import { planDevice, gaugeRange, gaugeTone, firmwareMismatch, blanketZone, type DeviceTemplate, type TemplateView } from "../lib/device-templates";
import { useCompileAndOta, type OtaDevice } from "../lib/use-compile-ota";
import { OtaProgress } from "./OtaRunner";
import { EmptyState } from "../components/EmptyState";
import { RadarScope } from "./RadarScope";
import { Control, EntityTile, SensorChart, Spark, formatValue, type NativeEntity, type NativeState, type Value } from "./EsphomeNative";

type Command = (key: number, value?: unknown, brightness?: number) => Promise<void>;

function usePlan(state: NativeState, platforms: string[]) {
  return useMemo(() => planDevice(state.entities as NativeEntity[], platforms), [state.entities, platforms.join(",")]);
}

const TONE = { ok: "#0b6b60", warn: "#d97706", bad: "#dc2626" } as const;

function Section({ tpl, children, wide }: { tpl: DeviceTemplate; children: preact.ComponentChildren; wide?: boolean }) {
  return (
    <section class={`flex min-w-0 flex-col gap-2 ${wide ? "" : ""}`} data-template={tpl.id}>
      <p class="page-kicker">{t(tpl.titleKey as any)}</p>
      {children}
    </section>
  );
}

const Grid = ({ children }: { children: preact.ComponentChildren }) => <div class="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-3">{children}</div>;

/** Jauge en arc (climat, air, énergie) : valeur en grand, unité qui se replie, sparkline. */
function GaugeTile({ e, state }: { e: NativeEntity; state: NativeState }) {
  const v = state.values[e.key]?.value;
  const range = gaugeRange(e);
  const n = typeof v === "number" ? v : null;
  const frac = n != null && range ? Math.max(0, Math.min(1, (n - range[0]) / (range[1] - range[0]))) : null;
  const tone = n != null ? TONE[gaugeTone(e, n)] : TONE.ok;
  const R = 34;
  const arc = Math.PI * R;
  return (
    <div class="surface tile flex min-w-0 flex-col items-center gap-1 p-4 text-center" data-entity={e.objectId}>
      <p class="tile-name w-full text-sm font-semibold text-base-content/70">{e.name}</p>
      {frac != null ? (
        <svg viewBox="0 0 80 46" class="h-auto w-full max-w-[9rem]" aria-hidden="true">
          <path d={`M 6 40 A ${R} ${R} 0 0 1 74 40`} fill="none" stroke="currentColor" stroke-opacity="0.12" stroke-width="7" stroke-linecap="round" />
          <path d={`M 6 40 A ${R} ${R} 0 0 1 74 40`} fill="none" stroke={tone} stroke-width="7" stroke-linecap="round" stroke-dasharray={`${arc * frac} ${arc}`} style={{ transition: "stroke-dasharray .6s ease" }} />
        </svg>
      ) : null}
      <p class="tile-value font-display font-bold" style={{ color: tone }}>
        {formatValue(e, v)}
      </p>
      <div class="w-full">
        <Spark points={(state.history[e.key] || []).slice(-60)} />
      </div>
    </div>
  );
}

function ToggleTile({ e, state, command }: { e: NativeEntity; state: NativeState; command: Command }) {
  const v = state.values[e.key]?.value;
  const on = typeof v === "object" && v && "on" in v ? v.on : Boolean(v);
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      class={`surface tile flex min-h-[6.5rem] min-w-0 flex-col items-start justify-between gap-2 p-4 text-left transition ${on ? "ring-2 ring-teal/50 bg-teal-soft" : ""}`}
      disabled={busy}
      aria-pressed={on}
      data-entity={e.objectId}
      onClick={async () => {
        setBusy(true);
        try {
          await command(e.key, !on);
        } finally {
          setBusy(false);
        }
      }}
    >
      <span class="tile-name font-semibold">{e.name}</span>
      <span class="flex items-center gap-2">
        <input type="checkbox" class="toggle toggle-primary toggle-lg pointer-events-none" checked={on} tabIndex={-1} aria-hidden="true" />
        <span class="text-sm text-base-content/70">{on ? t("common.on") : t("common.off")}</span>
      </span>
    </button>
  );
}

function LightTile({ e, state, command }: { e: NativeEntity; state: NativeState; command: Command }) {
  const v = state.values[e.key]?.value;
  const on = typeof v === "object" && v && "on" in v ? v.on : false;
  return (
    <div class={`surface tile flex min-w-0 flex-col gap-2 p-4 ${on ? "ring-2 ring-amber-300/60" : ""}`} data-entity={e.objectId}>
      <p class="tile-name font-semibold">{e.name}</p>
      <Control e={e} v={v} command={command} />
    </div>
  );
}

function CoverTile({ e, state, command }: { e: NativeEntity; state: NativeState; command: Command }) {
  const v = state.values[e.key]?.value as Value;
  const pos = typeof v === "object" && v && "position" in v ? v.position : null;
  return (
    <div class="surface tile flex min-w-0 flex-col gap-3 p-4" data-entity={e.objectId}>
      <p class="tile-name font-semibold">{e.name}</p>
      <div class="h-2 w-full overflow-hidden rounded-full bg-base-300/60">
        <div class="h-full rounded-full bg-teal transition-all duration-500" style={{ width: `${Math.round((pos ?? 0) * 100)}%` }} />
      </div>
      <p class="text-sm text-base-content/70">{pos != null ? t("deviceTemplates.open_pct", { p: Math.round(pos * 100) }) : "—"}</p>
      <div class="flex flex-wrap gap-2">
        <button class="btn btn-sm rounded-xl" type="button" onClick={() => void command(e.key, "open")} aria-label={t("deviceTemplates.cover_open")}>
          <ChevronUp size={16} aria-hidden="true" /> {t("deviceTemplates.cover_open")}
        </button>
        <button class="btn btn-sm rounded-xl" type="button" onClick={() => void command(e.key, "stop")} aria-label={t("deviceTemplates.cover_stop")}>
          <Square size={14} aria-hidden="true" />
        </button>
        <button class="btn btn-sm rounded-xl" type="button" onClick={() => void command(e.key, "close")} aria-label={t("deviceTemplates.cover_close")}>
          <ChevronDown size={16} aria-hidden="true" /> {t("deviceTemplates.cover_close")}
        </button>
      </div>
    </div>
  );
}

/** Texte d'un binaire selon sa classe : ouvert/fermé, détecté/rien, marche/arrêt. */
function binaryText(e: NativeEntity, on: boolean): string {
  const c = (e.deviceClass || "").toLowerCase();
  if (["door", "window", "opening", "garage_door", "lock"].includes(c)) return on ? t("deviceTemplates.open") : t("deviceTemplates.closed");
  if (["motion", "occupancy", "presence", "moving", "vibration", "sound", "smoke", "gas", "moisture"].includes(c)) return on ? t("esphomeNative.detected") : t("esphomeNative.nothing");
  return on ? t("common.on") : t("common.off");
}

function BinaryChip({ e, state }: { e: NativeEntity; state: NativeState }) {
  const on = state.values[e.key]?.value === true;
  return (
    <div class={`surface tile flex min-w-0 items-center gap-3 p-3 ${on ? "ring-2 ring-teal/40" : ""}`} data-entity={e.objectId}>
      <span class={`h-3 w-3 shrink-0 rounded-full ${on ? "animate-pulse bg-success" : "bg-base-300"}`} aria-hidden="true" />
      <span class="min-w-0 flex-1">
        <span class="tile-name block text-sm font-semibold">{e.name}</span>
        <span class="block text-sm text-base-content/65">{binaryText(e, on)}</span>
      </span>
    </div>
  );
}

function LevelTile({ e, state }: { e: NativeEntity; state: NativeState }) {
  const v = state.values[e.key]?.value;
  const hist = (state.history[e.key] || []).map((p) => p[1]);
  const range = gaugeRange(e) || [0, Math.max(1, ...hist, typeof v === "number" ? v : 0)];
  const frac = typeof v === "number" ? Math.max(0, Math.min(1, (v - range[0]) / (range[1] - range[0] || 1))) : 0;
  return (
    <div class="surface tile flex min-w-0 flex-col gap-2 p-4" data-entity={e.objectId}>
      <p class="tile-name font-semibold">{e.name}</p>
      <p class="tile-value font-display font-bold">{formatValue(e, v)}</p>
      <div class="h-3 w-full overflow-hidden rounded-full bg-base-300/60">
        <div class="h-full rounded-full bg-teal transition-all duration-500" style={{ width: `${Math.round(frac * 100)}%` }} />
      </div>
    </div>
  );
}

const PER_TARGET = /\b(cible|target) ?\d\b/;
const norm = (e: NativeEntity) => `${e.objectId} ${e.name}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ");

/** Radar : plan animé en héros, puis présence / nombre de cibles ; les mesures par cible sont dans le plan. */
function RadarView({ entities, state }: { entities: NativeEntity[]; state: NativeState }) {
  const stats = entities.filter((e) => !PER_TARGET.test(norm(e)));
  return (
    <div class="flex min-w-0 flex-col gap-3">
      <RadarScope state={state} />
      {stats.length ? (
        <Grid>
          {stats.map((e) =>
            e.domain === "binary_sensor" ? <BinaryChip key={e.key} e={e} state={state} /> : <StatTile key={e.key} e={e} state={state} />,
          )}
        </Grid>
      ) : null}
    </div>
  );
}

function StatTile({ e, state }: { e: NativeEntity; state: NativeState }) {
  return (
    <div class="surface tile flex min-w-0 items-baseline justify-between gap-3 p-3" data-entity={e.objectId}>
      <span class="tile-name min-w-0 text-sm font-semibold text-base-content/70">{e.name}</span>
      <span class="tile-value shrink-0 font-display font-bold">{formatValue(e, state.values[e.key]?.value)}</span>
    </div>
  );
}

/** Matelas chauffant : une carte par zone (chauffe, niveau, durée, mesures), puis les commandes. */
function BlanketView({ entities, state, command }: { entities: NativeEntity[]; state: NativeState; command: Command }) {
  const zones = (["left", "right"] as const)
    .map((zone) => ({ zone, list: entities.filter((e) => blanketZone(e) === zone) }))
    .filter((z) => z.list.length);
  const controls = entities.filter((e) => blanketZone(e) === "controls");
  return (
    <div class="flex min-w-0 flex-col gap-3" data-view="blanket">
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        {zones.map(({ zone, list }) => {
          const heat = list.find((e) => e.domain === "switch");
          const v = heat ? state.values[heat.key]?.value : undefined;
          const on = typeof v === "object" && v && "on" in v ? v.on : Boolean(v);
          return (
            <div key={zone} class={`surface tile flex min-w-0 flex-col gap-3 p-4 ${on ? "ring-2 ring-amber-300/60" : ""}`} data-zone={zone}>
              <p class="tile-name font-semibold">{zone === "left" ? t("deviceTemplates.blanket_left") : t("deviceTemplates.blanket_right")}</p>
              {heat ? (
                <div class="flex flex-wrap items-center justify-between gap-2" data-entity={heat.objectId}>
                  <span class="text-sm font-medium">{heat.name}</span>
                  <Control e={heat} v={v as Value} command={command} />
                </div>
              ) : null}
              {list
                .filter((e) => e.domain === "number")
                .map((e) => (
                  <div key={e.key} class="flex min-w-0 flex-col gap-1" data-entity={e.objectId}>
                    <span class="text-sm text-base-content/70">{e.name}</span>
                    <Control e={e} v={state.values[e.key]?.value as Value} command={command} />
                  </div>
                ))}
              <dl class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
                {list
                  .filter((e) => e.domain === "sensor")
                  .map((e) => (
                    <>
                      <dt class="min-w-0 text-base-content/60">{e.name}</dt>
                      <dd class="font-mono" data-entity={e.objectId}>{formatValue(e, state.values[e.key]?.value)}</dd>
                    </>
                  ))}
              </dl>
            </div>
          );
        })}
      </div>
      {controls.length ? (
        <>
          <p class="text-sm font-semibold text-base-content/70">{t("deviceTemplates.blanket_controls")}</p>
          <Grid>
            {controls.map((e) => (e.domain === "binary_sensor" ? <BinaryChip key={e.key} e={e} state={state} /> : <EntityTile key={e.key} e={e} state={state} command={command} />))}
          </Grid>
        </>
      ) : null}
    </div>
  );
}

function renderView(view: TemplateView, entities: NativeEntity[], state: NativeState, command: Command) {
  switch (view) {
    case "blanket":
      return <BlanketView entities={entities} state={state} command={command} />;
    case "radar":
      return <RadarView entities={entities} state={state} />;
    case "gauges":
      return <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">{entities.map((e) => (e.domain === "sensor" ? <GaugeTile key={e.key} e={e} state={state} /> : <EntityTile key={e.key} e={e} state={state} command={command} />))}</div>;
    case "toggles":
      return <Grid>{entities.map((e) => <ToggleTile key={e.key} e={e} state={state} command={command} />)}</Grid>;
    case "light":
      return <Grid>{entities.map((e) => <LightTile key={e.key} e={e} state={state} command={command} />)}</Grid>;
    case "cover":
      return <Grid>{entities.map((e) => <CoverTile key={e.key} e={e} state={state} command={command} />)}</Grid>;
    case "binary":
      return <Grid>{entities.map((e) => <BinaryChip key={e.key} e={e} state={state} />)}</Grid>;
    case "level":
      return <Grid>{entities.map((e) => <LevelTile key={e.key} e={e} state={state} />)}</Grid>;
    default:
      return <Grid>{entities.map((e) => <EntityTile key={e.key} e={e} state={state} command={command} />)}</Grid>;
  }
}

/** Santé de la carte (RSSI, IP, uptime…) : repliée, jamais au premier plan. */
function Health({ entities, state }: { entities: NativeEntity[]; state: NativeState }) {
  if (!entities.length) return null;
  return (
    <details class="surface p-3 text-sm" data-testid="native-health">
      <summary class="cursor-pointer font-semibold text-base-content/70">{t("deviceTemplates.health", { n: entities.length })}</summary>
      <dl class="mt-2 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1 break-words">
        {entities.map((e) => (
          <>
            <dt class="text-base-content/55">{e.name}</dt>
            <dd class="min-w-0 font-mono">{formatValue(e, state.values[e.key]?.value)}</dd>
          </>
        ))}
      </dl>
    </details>
  );
}

/** Contexte firmware : YAML enregistré (version, noms d'entités attendus) et appareil pour l'OTA. */
export interface FirmwareContext {
  device: OtaDevice;
  yaml: string;
  version: number | null;
  expected: string[];
}

/** Firmware en place ≠ YAML enregistré (ex. mode diagnostic) : état clair + installation OTA. */
export function FirmwareMismatch({ state, fw }: { state: NativeState; fw?: FirmwareContext }) {
  const ota = useCompileAndOta(fw?.device || { id: "", chip: "", ip: "" });
  const kind = fw && state.status === "prêt" ? firmwareMismatch(state.entities as NativeEntity[], fw.expected) : null;
  if (!kind || !fw) return null;
  const v = fw.version ?? "?";
  return (
    <div class="surface flex flex-col gap-3 border border-warning/40 p-4" data-testid="firmware-mismatch" role="status">
      <p class="flex items-center gap-2 font-semibold">
        <TriangleAlert class="h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
        {kind === "diagnostic" ? t("deviceTemplates.fw_diagnostic_title") : t("deviceTemplates.fw_outdated_title")}
      </p>
      <p class="text-sm text-base-content/70">{kind === "diagnostic" ? t("deviceTemplates.fw_diagnostic_detail", { v }) : t("deviceTemplates.fw_outdated_detail", { v })}</p>
      <button class="btn btn-primary min-h-11 w-full rounded-2xl sm:w-fit" type="button" disabled={ota.busy || ota.phase === "done"} onClick={() => void ota.run(fw.yaml)} data-testid="install-saved-yaml">
        {ota.busy ? t("yamlUpdateBanner.progress") : t("deviceTemplates.fw_install", { v })}
      </button>
      <OtaProgress phase={ota.phase} progress={ota.progress} message={ota.message} error={ota.error} logs={ota.logs} />
    </div>
  );
}

export function TemplatedLive({ state, command, platforms, fw }: { state: NativeState; command: Command; platforms: string[]; fw?: FirmwareContext }) {
  const plan = usePlan(state, platforms);
  const empty = !plan.sections.some((s) => s.entities.length);
  return (
    <div class="flex min-w-0 flex-col gap-5" data-testid="native-tiles">
      <FirmwareMismatch state={state} fw={fw} />
      {plan.sections.map(({ template, entities }) => (
        <Section key={template.id} tpl={template}>
          {renderView(template.view, entities as NativeEntity[], state, command)}
        </Section>
      ))}
      {empty && state.status === "prêt" ? <EmptyState illustration="devices" title={t("deviceTemplates.empty_title")} description={emptyCause(state, plan)} /> : null}
      <Health entities={plan.health as NativeEntity[]} state={state} />
    </div>
  );
}

/** Phrase précise sur la cause d'un onglet vide. */
function emptyCause(state: NativeState, plan: { health: unknown[]; troubleshoot: unknown[] }, data = false): string {
  if (state.status !== "prêt") return t("deviceTemplates.empty_not_connected");
  if (!state.entities.length) return t("deviceTemplates.empty_no_entities");
  if (plan.troubleshoot.length) return t("deviceTemplates.empty_only_diag");
  if (plan.health.length) return t("deviceTemplates.empty_only_health");
  return data ? t("deviceTemplates.empty_no_history") : t("deviceTemplates.empty_no_entities");
}

const factor = (e: NativeEntity) => ({ mm: 0.001, cm: 0.01, "mm/s": 0.0036, "cm/s": 0.036, "m/s": 3.6 } as Record<string, number>)[(e.unit || "").trim()] ?? 1;
const metric = (e: NativeEntity): NativeEntity => {
  const u = (e.unit || "").trim();
  if (u === "mm" || u === "cm") return { ...e, unit: "m", decimals: 2 };
  if (/\/s$/.test(u)) return { ...e, unit: "km/h", decimals: 1 };
  return e;
};
const scaled = (e: NativeEntity, pts: [number, number][]) => pts.map(([t, v]) => [t, v * factor(e)] as [number, number]);

/** Frise de présence sur l'heure (binaire 0/1). */
function PresenceStrip({ e, points }: { e: NativeEntity; points: [number, number][] }) {
  const now = Date.now();
  const t0 = now - 3600_000;
  const segs: [number, number][] = [];
  points.forEach(([t, v], i) => {
    if (!v) return;
    const end = points[i + 1]?.[0] ?? now;
    segs.push([Math.max(t, t0), end]);
  });
  const x = (t: number) => ((t - t0) / 3600_000) * 100;
  return (
    <div class="flex min-w-0 flex-col gap-1" data-entity={e.objectId}>
      <p class="tile-name text-sm font-semibold">{e.name}</p>
      <svg viewBox="0 0 100 10" preserveAspectRatio="none" class="h-6 w-full rounded-lg bg-base-200" role="img" aria-label={e.name}>
        {segs.map(([a, b], i) => (
          <rect key={i} x={x(a)} y="0" width={Math.max(0.4, x(b) - x(a))} height="10" fill="#0b6b60" />
        ))}
      </svg>
      <p class="flex justify-between text-xs text-base-content/55">
        <span>−60 min</span>
        <span>{t("deviceTemplates.now")}</span>
      </p>
    </div>
  );
}

const TARGET_N = /\b(?:cible|target) ?(\d)\b/;
const COLORS = ["#0b6b60", "#ea580c", "#2563eb", "#9333ea", "#ca8a04"];

/** Trajectoires X/Y (m) de chaque cible sur l'heure, vues de dessus (radar en bas au centre). */
function XYTrail({ entities, state }: { entities: NativeEntity[]; state: NativeState }) {
  const byN = new Map<string, { x?: NativeEntity; y?: NativeEntity }>();
  for (const e of entities) {
    const n = TARGET_N.exec(norm(e))?.[1];
    if (!n || e.domain !== "sensor") continue;
    const s = norm(e);
    const slot = byN.get(n) || {};
    if (/\bx\b/.test(s)) slot.x = e;
    else if (/\by\b/.test(s)) slot.y = e;
    byN.set(n, slot);
  }
  const trails = [...byN].flatMap(([n, { x, y }]) => {
    if (!x || !y) return [];
    const xs = scaled(x, state.history[x.key] || []);
    const ys = scaled(y, state.history[y.key] || []);
    const pts = xs.map(([t, xv]) => [xv, ys.reduce((best, p) => (Math.abs(p[0] - t) < Math.abs(best[0] - t) ? p : best), ys[0] || [t, 0])[1]] as [number, number]).filter(([a, b]) => a !== 0 || b !== 0);
    return pts.length ? [{ n, pts }] : [];
  });
  if (!trails.length) return null;
  const R = Math.max(1, ...trails.flatMap((tr) => tr.pts.map(([a, b]) => Math.max(Math.abs(a), b)))) * 1.1;
  const W = 200;
  const H = 110;
  const px = (a: number) => W / 2 + (a / R) * (W / 2 - 6);
  const py = (b: number) => H - 4 - (b / R) * (H - 10);
  return (
    <section class="surface flex min-w-0 flex-col gap-2 p-4" data-testid="radar-xy">
      <p class="text-xs font-semibold uppercase tracking-wide text-base-content/45">{t("deviceTemplates.xy_title", { r: R.toFixed(1) })}</p>
      <svg viewBox={`0 0 ${W} ${H}`} class="h-auto w-full" role="img" aria-label={t("deviceTemplates.xy_title", { r: R.toFixed(1) })}>
        <line x1={W / 2} y1="4" x2={W / 2} y2={H - 4} stroke="currentColor" stroke-opacity="0.12" />
        <line x1="4" y1={H - 4} x2={W - 4} y2={H - 4} stroke="currentColor" stroke-opacity="0.12" />
        {trails.map((tr, i) => (
          <g key={tr.n} fill={COLORS[i % COLORS.length]}>
            {tr.pts.map(([a, b], j) => (
              <circle key={j} cx={px(a)} cy={py(b)} r="1.4" fill-opacity={0.25 + (0.75 * j) / tr.pts.length} />
            ))}
          </g>
        ))}
        <circle cx={W / 2} cy={H - 4} r="2.5" fill="currentColor" />
      </svg>
      <p class="flex flex-wrap gap-3 text-xs text-base-content/60">
        {trails.map((tr, i) => (
          <span key={tr.n} class="inline-flex items-center gap-1">
            <span class="h-2 w-2 rounded-full" style={{ background: COLORS[i % COLORS.length] }} /> {t("deviceTemplates.target_n", { n: tr.n })}
          </span>
        ))}
      </p>
    </section>
  );
}

/** Données d'un radar : frise de présence, nombre de cibles, distance par cible active, trajectoires X/Y en m. */
function RadarData({ entities, state }: { entities: NativeEntity[]; state: NativeState }) {
  const binaries = entities.filter((e) => e.domain === "binary_sensor");
  const counts = entities.filter((e) => e.domain === "sensor" && !TARGET_N.test(norm(e)));
  const active = (e: NativeEntity) => (state.history[e.key] || []).some((p) => p[1] !== 0);
  const distances = entities.filter((e) => e.domain === "sensor" && TARGET_N.test(norm(e)) && /\b(distance|dist)\b/.test(norm(e)) && active(e));
  return (
    <div class="flex min-w-0 flex-col gap-3">
      {binaries.length ? (
        <section class="surface flex min-w-0 flex-col gap-3 p-4">
          {binaries.map((e) => (
            <PresenceStrip key={e.key} e={e} points={state.history[e.key] || []} />
          ))}
        </section>
      ) : null}
      <div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {counts.map((e) => (
          <SensorChart key={e.key} e={e} points={state.history[e.key] || []} />
        ))}
        {distances.map((e) => (
          <SensorChart key={e.key} e={metric(e)} points={scaled(e, state.history[e.key] || [])} />
        ))}
      </div>
      <XYTrail entities={entities} state={state} />
    </div>
  );
}

export function TemplatedData({ state, platforms, fw }: { state: NativeState; platforms: string[]; fw?: FirmwareContext }) {
  const plan = usePlan(state, platforms);
  const groups = plan.sections
    .map(({ template, entities }) => ({ template, entities: entities as NativeEntity[], sensors: (entities as NativeEntity[]).filter((e) => e.domain === "sensor") }))
    .filter((g) => (g.template.view === "radar" ? g.entities.length : g.sensors.length));
  return (
    <div class="flex min-w-0 flex-col gap-5" data-testid="native-charts">
      <FirmwareMismatch state={state} fw={fw} />
      {groups.map(({ template, entities, sensors }) => (
        <Section key={template.id} tpl={template}>
          {template.view === "radar" ? (
            <RadarData entities={entities} state={state} />
          ) : (
            <div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {sensors.map((e) => (
                <SensorChart key={e.key} e={metric(e)} points={scaled(e, state.history[e.key] || [])} />
              ))}
            </div>
          )}
        </Section>
      ))}
      {!groups.length ? <EmptyState illustration="search" title={t("deviceTemplates.empty_data_title")} description={emptyCause(state, plan, true)} /> : null}
    </div>
  );
}

/** Après un renommage : friendly_name mis à jour dans le YAML → OTA pour que Home Assistant suive. */
export function RenameOta({ fw, name }: { fw?: FirmwareContext; name: string }) {
  const ota = useCompileAndOta(fw?.device || { id: "", chip: "", ip: "" });
  if (!fw) return null;
  return (
    <div class="surface flex flex-col gap-3 border border-info/40 p-4" data-testid="rename-ota" role="status">
      <p class="text-sm">{t("deviceNaming.renamed_ota", { p0: name })}</p>
      {fw.device.ip ? (
        <button class="btn btn-primary min-h-11 w-full rounded-2xl sm:w-fit" type="button" disabled={ota.busy || ota.phase === "done"} onClick={() => void ota.run(fw.yaml)}>
          {ota.busy ? t("yamlUpdateBanner.progress") : t("deviceNaming.install_ota")}
        </button>
      ) : null}
      <OtaProgress phase={ota.phase} progress={ota.progress} message={ota.message} error={ota.error} logs={ota.logs} />
    </div>
  );
}

/** Appareil au nom générique (« Mon ESP ») : suggestion, jamais de renommage automatique. */
export function NameBanner({ name, suggestion, busy, onApply, onOther }: { name: string; suggestion: string; busy: boolean; onApply: () => void; onOther: () => void }) {
  return (
    <div class="surface flex flex-col gap-3 border border-warning/40 p-4" data-testid="name-banner" role="status">
      <p class="flex items-center gap-2 font-semibold">
        <TriangleAlert class="h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
        {t("deviceNaming.banner_title")}
      </p>
      <p class="text-sm text-base-content/70">{t("deviceNaming.banner_body", { p0: name })}</p>
      <div class="flex flex-wrap gap-2">
        <button class="btn btn-primary min-h-11 rounded-2xl" type="button" disabled={busy} onClick={onApply}>
          {t("deviceNaming.banner_apply", { p0: suggestion })}
        </button>
        <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" onClick={onOther}>
          {t("deviceNaming.banner_other")}
        </button>
      </div>
    </div>
  );
}
