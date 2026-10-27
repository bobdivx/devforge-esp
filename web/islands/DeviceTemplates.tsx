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
import { planDevice, gaugeRange, gaugeTone, firmwareMismatch, blanketZone, blanketRole, blanketMismatch, blanketRadio, type BlanketRole, type DeviceTemplate, type TemplateView } from "../lib/device-templates";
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

/** Interrupteur / nombre : état local « occupé » + erreur lisible, partagé par la page matelas. */
function useRun(command: Command) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async (key: number, value?: unknown) => {
    setBusy(true);
    setErr("");
    try {
      await command(key, value);
    } catch (x) {
      setErr(x instanceof Error ? x.message : t("common.command_refused"));
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, run };
}

const numOf = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const onOf = (v: unknown): boolean => (typeof v === "object" && v && "on" in v ? Boolean((v as { on: boolean }).on) : v === true);

/** Consigne en − valeur + (pas de grande tuile vide), avec le curseur en dessous. */
function Stepper({ e, state, command, label }: { e: NativeEntity; state: NativeState; command: Command; label: string }) {
  const { busy, err, run } = useRun(command);
  const v = numOf(state.values[e.key]?.value);
  const min = e.min ?? 0;
  const max = e.max ?? 10;
  const step = e.step || 1;
  const cur = v ?? min;
  const set = (n: number) => void run(e.key, Math.max(min, Math.min(max, n)));
  return (
    <div class="flex min-w-0 flex-col gap-1" data-entity={e.objectId}>
      <div class="flex items-center justify-between gap-2">
        <span class="text-sm font-medium text-base-content/70">{label}</span>
        <div class="flex items-center gap-1">
          <button type="button" class="btn btn-circle btn-sm" disabled={busy || cur <= min} aria-label={t("deviceTemplates.blanket_less", { name: e.name })} onClick={() => set(cur - step)}>
            −
          </button>
          <span class="min-w-[3.5rem] text-center font-display text-lg font-bold" data-testid="blanket-set-value">
            {formatValue(e, v)}
          </span>
          <button type="button" class="btn btn-circle btn-sm" disabled={busy || cur >= max} aria-label={t("deviceTemplates.blanket_more", { name: e.name })} onClick={() => set(cur + step)}>
            +
          </button>
        </div>
      </div>
      <input type="range" class="range range-xs range-primary" min={min} max={max} step={step} value={cur} disabled={busy} aria-label={e.name} onChange={(ev) => set(Number((ev.currentTarget as HTMLInputElement).value))} />
      {err ? <p class="text-xs text-error">{err}</p> : null}
    </div>
  );
}

function StatusCell({ label, value, tone, testid, mono }: { label: string; value: string; tone?: "ok" | "warn" | "bad" | "idle"; testid?: string; mono?: boolean }) {
  const dot = tone === "ok" ? "bg-success" : tone === "warn" ? "bg-warning" : tone === "bad" ? "bg-error" : "bg-base-300";
  return (
    <div class="flex min-w-0 items-start gap-2 rounded-xl bg-base-200/60 p-3" data-testid={testid}>
      <span class={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
      <span class="min-w-0">
        <span class="block text-xs font-semibold uppercase tracking-wide text-base-content/55">{label}</span>
        <span class={`block break-words text-sm font-semibold ${mono ? "font-mono" : ""}`}>{value}</span>
      </span>
    </div>
  );
}

/**
 * Page « Matelas chauffant » : bandeau d'état, une grande carte par côté (consigne à gauche,
 * état réel remonté par le matelas à droite, écart signalé), actions, puis un pli « Diagnostic »
 * (capteurs bruts + santé de la carte). `extra` : entités de santé/diagnostic de l'appareil.
 */
function BlanketView({ entities, extra = [], state, command }: { entities: NativeEntity[]; extra?: NativeEntity[]; state: NativeState; command: Command }) {
  const all = [...entities, ...extra];
  const used = new Set<number>();
  const pick = (role: BlanketRole, zone?: "left" | "right") => {
    const e = all.find((x) => blanketRole(x) === role && (!zone || blanketZone(x) === zone));
    if (e) used.add(e.key);
    return e;
  };
  const val = (e?: NativeEntity) => (e ? state.values[e.key]?.value : undefined);
  const connected = pick("connected");
  const linkState = pick("link_state");
  const rssiE = pick("rssi");
  const bleErr = pick("ble_error");
  const bleLink = pick("ble_link");
  const errorFlag = pick("error_flag");
  const errorCode = pick("error_code");
  const address = pick("address");
  const detection = pick("detection");
  const safety = pick("safety");
  const offAll = pick("off_all");
  const sanitize = pick("sanitize");
  const forget = pick("forget");
  const bleTest = pick("ble_test");
  const bleTestResult = pick("ble_test_result");
  const bleTestText = String(val(bleTestResult) ?? "").trim();
  const typeEntity = all.find((x) => /\b(type de nappe|mattress type|type)\b/i.test(x.name) && x.domain === "text_sensor");
  const single = /\b(1 zone|single)\b/i.test(String(val(typeEntity) ?? ""));
  const double = /\b(2 zones|double)\b/i.test(String(val(typeEntity) ?? ""));
  const link = val(connected) === true;
  const code = numOf(val(errorCode));
  const inError = val(errorFlag) === true || (code != null && code !== 0);
  const safetyText = String(val(safety) ?? "");
  const cut = /^(coupure|cut)/i.test(safetyText);
  const pending = /(attente|pending)/i.test(safetyText);
  const sides = (["left", "right"] as const)
    .filter((zone) => !(single && zone === "right"))
    .map((zone) => ({
      zone,
      heat: pick("heat", zone),
      levelSet: pick("level_set", zone),
      durationSet: pick("duration_set", zone),
      levelReal: pick("level_real", zone),
      durationReal: pick("duration_real", zone),
      timer: pick("safety_timer", zone),
    }))
    .filter((s) => s.heat || s.levelSet || s.levelReal);
  if (single) all.filter((x) => blanketZone(x) === "right").forEach((x) => used.add(x.key));
  const diag = all.filter((e) => !used.has(e.key) && e !== typeEntity);
  if (typeEntity) diag.unshift(typeEntity);
  const actions = useRun(command);
  // Interrupteur « Connexion BLE » explicitement éteint (ancien firmware : état jamais publié, lu comme éteint).
  const linkOff = !link && bleLink != null && val(bleLink) === false;
  // Radio : capteurs du firmware récent, sinon journaux (anciens firmwares : « RSSI -94 », « rsn 0x3e », « status=133 »).
  const radio = blanketRadio({ rssi: val(rssiE), error: val(bleErr), logs: state.logs, mac: val(address) });
  const errCode = [radio.reason, radio.status != null ? String(radio.status) : null].filter(Boolean).join(" / ");
  const errKey =
    radio.reason === "0x3e" || radio.status === 133
      ? "deviceTemplates.blanket_err_conn_failed"
      : radio.reason === "0x08"
        ? "deviceTemplates.blanket_err_timeout"
        : radio.reason === "0x13"
          ? "deviceTemplates.blanket_err_peer_closed"
          : radio.reason === "0x16"
            ? "deviceTemplates.blanket_err_local_closed"
            : "deviceTemplates.blanket_err_other";
  return (
    <div class="flex min-w-0 flex-col gap-4" data-view="blanket">
      <div class="surface tile grid min-w-0 grid-cols-1 gap-2 p-3 min-[420px]:grid-cols-2 lg:grid-cols-3" data-testid="blanket-status" role="status">
        <StatusCell label={t("deviceTemplates.blanket_ble")} value={link ? t("deviceTemplates.blanket_ble_on") : String(val(linkState) || (connected ? t("deviceTemplates.blanket_ble_off") : "—"))} tone={link ? "ok" : "warn"} testid="blanket-ble" />
        <StatusCell label={t("deviceTemplates.blanket_detection")} value={String(val(detection) ?? "—")} tone={link ? "ok" : "idle"} />
        <StatusCell label={t("deviceTemplates.blanket_address")} value={String(val(address) ?? "—")} mono />
        <StatusCell label={t("deviceTemplates.blanket_signal")} value={radio.rssi != null ? `${radio.rssi} dBm` : "—"} tone={radio.rssi == null ? "idle" : radio.weak ? "warn" : "ok"} testid="blanket-rssi" />
        <StatusCell label={t("deviceTemplates.blanket_error")} value={inError ? t("deviceTemplates.blanket_error_code", { code: code ?? "?" }) : t("deviceTemplates.blanket_error_none")} tone={inError ? "bad" : "ok"} testid="blanket-error" />
        <StatusCell label={t("deviceTemplates.blanket_safety")} value={safetyText || "—"} tone={cut ? "bad" : pending ? "warn" : safetyText ? "ok" : "idle"} testid="blanket-safety" />
        {bleTestText && bleTestText !== "unknown" ? (
          <p class="text-sm min-[420px]:col-span-2 lg:col-span-3" data-testid="blanket-ble-test-result">
            {t("deviceTemplates.blanket_ble_test_result", { text: bleTestText })}
          </p>
        ) : null}
        {!link && connected ? (
          <div class="flex min-w-0 flex-col gap-2 rounded-xl border border-warning/40 p-3 min-[420px]:col-span-2 lg:col-span-3" data-testid="blanket-link-help">
            {linkOff ? <p class="text-sm font-semibold">{t("deviceTemplates.blanket_link_off")}</p> : null}
            {radio.weak ? (
              <p class="text-sm font-semibold" data-testid="blanket-weak-signal">
                {t("deviceTemplates.blanket_weak_signal", { rssi: radio.rssi ?? "?" })}
              </p>
            ) : null}
            {errCode ? (
              <p class="text-sm text-base-content/75" data-testid="blanket-ble-error">
                {t("deviceTemplates.blanket_last_ble_error", { text: t(errKey, { code: errCode }) })}
              </p>
            ) : null}
            <p class="text-sm text-base-content/75">{t("deviceTemplates.blanket_one_client")}</p>
            {bleTest ? (
              <div class="flex min-w-0 flex-col gap-1" data-testid="blanket-ble-test">
                <button type="button" class="btn btn-outline min-h-11 w-full rounded-2xl sm:w-fit" disabled={actions.busy} data-entity={bleTest.objectId} onClick={() => void actions.run(bleTest.key)}>
                  {t("deviceTemplates.blanket_ble_test")}
                </button>
                <p class="text-xs text-base-content/65">{t("deviceTemplates.blanket_ble_test_hint")}</p>
              </div>
            ) : null}
            {linkOff && bleLink ? (
              <button type="button" class="btn btn-primary min-h-11 w-full rounded-2xl sm:w-fit" disabled={actions.busy} data-testid="blanket-link-on" onClick={() => void actions.run(bleLink.key, true)}>
                {t("deviceTemplates.blanket_link_on")}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div class="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
        {sides.map((s) => {
          const on = onOf(val(s.heat));
          const levelSet = numOf(val(s.levelSet));
          const levelReal = numOf(val(s.levelReal));
          const mismatch = blanketMismatch(levelSet, levelReal, on);
          const timer = numOf(val(s.timer));
          const title = single ? t("deviceTemplates.blanket_single") : s.zone === "left" ? (double ? t("deviceTemplates.blanket_left_side") : t("deviceTemplates.blanket_left")) : t("deviceTemplates.blanket_right");
          return (
            <section key={s.zone} class={`surface tile flex min-w-0 flex-col gap-4 p-4 ${on ? "ring-2 ring-amber-300/70" : ""}`} data-zone={s.zone} data-testid={`blanket-side-${s.zone}`}>
              <div class="flex flex-wrap items-center justify-between gap-3">
                <h3 class="font-display text-lg font-bold">{title}</h3>
                {s.heat ? <HeatSwitch e={s.heat} on={on} command={command} /> : null}
              </div>
              <div class="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                <div class="flex min-w-0 flex-col gap-3">
                  <p class="text-xs font-semibold uppercase tracking-wide text-base-content/55">{t("deviceTemplates.blanket_setpoint")}</p>
                  {s.levelSet ? <Stepper e={s.levelSet} state={state} command={command} label={t("deviceTemplates.blanket_level")} /> : null}
                  {s.durationSet ? <Stepper e={s.durationSet} state={state} command={command} label={t("deviceTemplates.blanket_duration")} /> : null}
                </div>
                <div class="flex min-w-0 flex-col gap-2 rounded-xl bg-base-200/60 p-3" data-testid={`blanket-real-${s.zone}`}>
                  <p class="text-xs font-semibold uppercase tracking-wide text-base-content/55">{t("deviceTemplates.blanket_real")}</p>
                  {!link && connected ? <p class="text-sm text-base-content/65">{t("deviceTemplates.blanket_unknown")}</p> : null}
                  <dl class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
                    <dt class="text-base-content/65">{t("deviceTemplates.blanket_heating")}</dt>
                    <dd class="font-semibold">{link || !connected ? (on ? t("deviceTemplates.blanket_heating_on") : t("deviceTemplates.blanket_heating_off")) : "—"}</dd>
                    {s.levelReal ? (
                      <>
                        <dt class="text-base-content/65">{t("deviceTemplates.blanket_real_level")}</dt>
                        <dd class="font-mono font-semibold" data-entity={s.levelReal.objectId}>{levelReal != null ? String(levelReal) : "—"}</dd>
                      </>
                    ) : null}
                    {s.durationReal ? (
                      <>
                        <dt class="text-base-content/65">{t("deviceTemplates.blanket_real_duration")}</dt>
                        <dd class="font-mono" data-entity={s.durationReal.objectId}>{formatValue(s.durationReal, numOf(val(s.durationReal)))}</dd>
                      </>
                    ) : null}
                    {s.timer ? (
                      <>
                        <dt class="text-base-content/65">{t("deviceTemplates.blanket_cutoff")}</dt>
                        <dd class="font-mono" data-entity={s.timer.objectId}>{timer != null ? formatValue(s.timer, timer) : "—"}</dd>
                      </>
                    ) : null}
                  </dl>
                  {mismatch ? (
                    <p class="flex items-center gap-1.5 rounded-lg bg-warning/15 px-2 py-1 text-sm font-semibold text-warning" data-testid="blanket-mismatch">
                      <TriangleAlert class="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                      {t("deviceTemplates.blanket_mismatch", { set: levelSet ?? "?", real: levelReal ?? "?" })}
                    </p>
                  ) : on && levelReal != null ? (
                    <p class="text-sm text-success">{t("deviceTemplates.blanket_in_sync")}</p>
                  ) : null}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {offAll || sanitize || forget ? (
        <div class="flex min-w-0 flex-col gap-2">
          <p class="text-sm font-semibold text-base-content/70">{t("deviceTemplates.blanket_actions")}</p>
          <div class="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 lg:grid-cols-3" data-testid="blanket-actions">
            {offAll ? (
              <button type="button" class="btn btn-error min-h-12 rounded-2xl" disabled={actions.busy} data-entity={offAll.objectId} onClick={() => void actions.run(offAll.key)}>
                {t("deviceTemplates.blanket_off_all")}
              </button>
            ) : null}
            {sanitize ? (
              <button type="button" class="btn btn-outline min-h-12 rounded-2xl" disabled={actions.busy} data-entity={sanitize.objectId} onClick={() => confirm(t("deviceTemplates.blanket_confirm_sanitize")) && void actions.run(sanitize.key)}>
                {t("deviceTemplates.blanket_sanitize")}
              </button>
            ) : null}
            {forget ? (
              <button type="button" class="btn btn-ghost min-h-12 rounded-2xl" disabled={actions.busy} data-entity={forget.objectId} onClick={() => confirm(t("deviceTemplates.blanket_confirm_forget")) && void actions.run(forget.key)}>
                {t("deviceTemplates.blanket_forget")}
              </button>
            ) : null}
          </div>
          {actions.err ? <p class="text-sm text-error">{actions.err}</p> : null}
        </div>
      ) : null}

      {diag.length ? (
        <details class="surface p-3 text-sm" data-testid="blanket-diagnostic">
          <summary class="cursor-pointer font-semibold text-base-content/70">{t("deviceTemplates.blanket_diagnostic", { n: diag.length })}</summary>
          <dl class="mt-2 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1 break-words">
            {diag.map((e) => (
              <>
                <dt class="text-base-content/55">{e.name}</dt>
                <dd class="min-w-0 font-mono" data-entity={e.objectId}>{formatValue(e, state.values[e.key]?.value)}</dd>
              </>
            ))}
          </dl>
        </details>
      ) : null}
    </div>
  );
}

function HeatSwitch({ e, on, command }: { e: NativeEntity; on: boolean; command: Command }) {
  const { busy, err, run } = useRun(command);
  return (
    <div class="flex flex-col items-end gap-1" data-entity={e.objectId}>
      <label class="flex cursor-pointer items-center gap-2 text-sm font-semibold">
        {on ? t("deviceTemplates.blanket_heating_on") : t("deviceTemplates.blanket_heating_off")}
        <input type="checkbox" class="toggle toggle-warning toggle-lg" checked={on} disabled={busy} aria-label={e.name} onChange={() => void run(e.key, !on)} />
      </label>
      {err ? <p class="text-xs text-error">{err}</p> : null}
    </div>
  );
}

function renderView(view: TemplateView, entities: NativeEntity[], state: NativeState, command: Command, extra: NativeEntity[] = []) {
  switch (view) {
    case "blanket":
      return <BlanketView entities={entities} extra={extra} state={state} command={command} />;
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
  // Matelas : la santé de la carte rejoint le pli « Diagnostic » de la page (un seul pli).
  const blanket = plan.sections.some((s) => s.template.view === "blanket" && s.entities.length);
  return (
    <div class="flex min-w-0 flex-col gap-5" data-testid="native-tiles">
      <FirmwareMismatch state={state} fw={fw} />
      {plan.sections.map(({ template, entities }) => (
        <Section key={template.id} tpl={template}>
          {renderView(template.view, entities as NativeEntity[], state, command, template.view === "blanket" ? (plan.health as NativeEntity[]) : [])}
        </Section>
      ))}
      {empty && state.status === "prêt" ? <EmptyState illustration="devices" title={t("deviceTemplates.empty_title")} description={emptyCause(state, plan)} /> : null}
      {blanket ? null : <Health entities={plan.health as NativeEntity[]} state={state} />}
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
