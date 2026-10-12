/** @jsxImportSource preact */
/**
 * Onglets Live et Données d'une carte ESPHome, rendus par MODÈLES D'AFFICHAGE (web/lib/device-templates.ts) :
 * le registre range chaque entité dans une classe (radar, climat, air, énergie, interrupteur, lumière,
 * volet, binaire, niveau, générique) ; ce fichier fournit un rendu par « view ». Les entités de santé
 * sont repliées dans « Santé », celles du mode diagnostic restent dans Dépannage.
 */
import { useMemo, useState } from "preact/hooks";
import { ChevronDown, ChevronUp, Square } from "lucide-preact";
import { t } from "../i18n";
import { planDevice, gaugeRange, gaugeTone, type DeviceTemplate, type TemplateView } from "../lib/device-templates";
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

function renderView(view: TemplateView, entities: NativeEntity[], state: NativeState, command: Command) {
  switch (view) {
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

export function TemplatedLive({ state, command, platforms }: { state: NativeState; command: Command; platforms: string[] }) {
  const plan = usePlan(state, platforms);
  const empty = !plan.sections.some((s) => s.entities.length);
  return (
    <div class="flex min-w-0 flex-col gap-5" data-testid="native-tiles">
      {plan.sections.map(({ template, entities }) => (
        <Section key={template.id} tpl={template}>
          {renderView(template.view, entities as NativeEntity[], state, command)}
        </Section>
      ))}
      {empty && state.status === "prêt" ? <p class="text-sm text-base-content/60">{t("esphomeNative.board_exposes_no_entities")}</p> : null}
      <Health entities={plan.health as NativeEntity[]} state={state} />
    </div>
  );
}

export function TemplatedData({ state, platforms }: { state: NativeState; platforms: string[] }) {
  const plan = usePlan(state, platforms);
  const groups = plan.sections
    .map(({ template, entities }) => ({ template, sensors: (entities as NativeEntity[]).filter((e) => e.domain === "sensor" && (template.chart ? template.chart(e) : true)) }))
    .filter((g) => g.sensors.length);
  return (
    <div class="flex min-w-0 flex-col gap-5" data-testid="native-charts">
      {groups.map(({ template, sensors }) => (
        <Section key={template.id} tpl={template}>
          <div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {sensors.map((e) => (
              <SensorChart key={e.key} e={e} points={state.history[e.key] || []} />
            ))}
          </div>
        </Section>
      ))}
      {!groups.length ? <p class="text-sm text-base-content/60">{t("esphomeNative.no_numeric_sensor_board")}</p> : null}
    </div>
  );
}
