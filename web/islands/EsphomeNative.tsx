/** @jsxImportSource preact */
/**
 * Onglets Live, Données, Logs et Réglages générés depuis les entités de l'API native ESPHome
 * (flux SSE /api/devices/:id/esphome/stream). Aucun code propre à un périphérique : une tuile
 * par entité, un graphe par capteur numérique, des commandes pour switch/light/number/select/
 * button. Seule « vue riche » optionnelle : le plan radar animé (RadarScope), si des entités
 * distance + angle de cible existent.
 */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Activity, Power, RefreshCw, ToggleLeft } from "lucide-preact";
import { apiJson } from "../lib/spaces";
import { RadarScope } from "./RadarScope";
import { t, tServer, intlLocale, formatFixed, formatNumber } from "../i18n";
import { blanketRole, isHealth, isTroubleshootOnly } from "../lib/device-templates";

export interface NativeEntity {
  key: number;
  domain: string;
  objectId: string;
  name: string;
  unit: string;
  decimals: number | null;
  deviceClass: string;
  category: string;
  min: number | null;
  max: number | null;
  step: number | null;
  options: string[];
  numeric: boolean;
  disabled?: boolean;
}
export type Value = number | boolean | string | { on: boolean; brightness: number | null } | { position: number | null; operation: number } | null;
interface LogLine {
  at: number;
  level: string;
  message: string;
}
export interface NativeState {
  status: string;
  error: string;
  ip: string;
  /** Code stable (ex. « no-address ») et nom ESPHome cherché : message traduit côté navigateur. */
  code?: string;
  name?: string;
  info: { name: string; friendlyName: string; model: string; esphomeVersion: string; mac: string } | null;
  entities: NativeEntity[];
  values: Record<number, { value: Value; at: number }>;
  history: Record<number, [number, number][]>;
  logs: LogLine[];
}

const MAX_POINTS = 720;
const WINDOW_MS = 60 * 60 * 1000;
const MAX_LOGS = 300;
const EMPTY: NativeState = { status: "connexion", error: "", ip: "", info: null, entities: [], values: {}, history: {}, logs: [] };

/** Abonnement SSE unique pour la fiche : l'état est borné (fenêtre d'1 h, 720 points, 300 logs). */
export function useEsphomeStream(deviceId: string, enabled: boolean) {
  const [state, setState] = useState<NativeState>(EMPTY);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const es = new EventSource(`/api/devices/${encodeURIComponent(deviceId)}/esphome/stream`, { withCredentials: true });
    const on = (name: string, fn: (data: any) => void) => es.addEventListener(name, (ev) => fn(JSON.parse((ev as MessageEvent).data)));
    on("snapshot", (s) =>
      setState({ status: s.status, error: s.error, code: s.code || "", ip: s.ip, info: s.info, entities: s.entities, values: s.states, history: s.history, logs: s.logs }),
    );
    on("status", (s) => {
      setState((p) => ({ ...p, status: s.status, error: s.error || "", code: s.code || "", name: s.name || p.name || "" }));
      if (s.status === "sans-adresse") es.close();
    });
    on("info", (info) => setState((p) => ({ ...p, info })));
    // La carte s'est reconnectée (OTA, redémarrage) : entités et historiques de l'ancien firmware effacés.
    on("reset", () => setState((p) => ({ ...p, entities: [], values: {}, history: {} })));
    on("entity", (e: NativeEntity) => setState((p) => (p.entities.some((x) => x.key === e.key) ? p : { ...p, entities: [...p.entities, e] })));
    on("state", ({ key, value, at }) =>
      setState((p) => {
        const values = { ...p.values, [key]: { value, at } };
        const domain = p.entities.find((e) => e.key === key)?.domain;
        const point = domain === "sensor" && typeof value === "number" ? value : domain === "binary_sensor" && typeof value === "boolean" ? Number(value) : null;
        if (point == null) return { ...p, values };
        const h = [...(p.history[key] || []), [at, point] as [number, number]].filter(([t]) => at - t <= WINDOW_MS).slice(-MAX_POINTS);
        return { ...p, values, history: { ...p.history, [key]: h } };
      }),
    );
    on("log", (line: LogLine) => setState((p) => ({ ...p, logs: [...p.logs, line].slice(-MAX_LOGS) })));
    es.onerror = () => setState((p) => (p.status === "sans-adresse" ? p : { ...p, status: "reconnexion" }));
    return () => es.close();
  }, [deviceId, enabled, attempt]);
  async function command(key: number, value?: unknown, brightness?: number) {
    await apiJson(`/api/devices/${encodeURIComponent(deviceId)}/esphome/command`, { method: "POST", body: JSON.stringify({ key, value, brightness }) });
  }
  return { state, command, retry: () => setAttempt((n) => n + 1) };
}

export function formatValue(e: NativeEntity, v: Value | undefined): string {
  if (v == null) return "—";
  if (typeof v === "number") return `${e.decimals != null ? formatFixed(v, Math.max(0, Math.min(4, e.decimals))) : formatNumber(Math.round(v * 100) / 100)}${e.unit ? ` ${e.unit}` : ""}`;
  if (typeof v === "boolean") return e.domain === "binary_sensor" ? (v ? t("esphomeNative.detected") : t("esphomeNative.nothing")) : v ? t("common.on") : t("common.off");
  if (typeof v === "object" && "position" in v) return v.position != null ? `${Math.round(v.position * 100)} %` : "—";
  if (typeof v === "object") return v.on ? t("esphomeNative.on_brightness", { p0: v.brightness != null ? ` · ${Math.round(v.brightness * 100)} %` : "" }) : t("esphomeNative.off");
  return String(v);
}

const STATUS_FR: Record<string, string> = {
  connexion: t("common.connecting_board"),
  connecté: t("esphomeNative.connected_reading_entities"),
  prêt: t("esphomeNative.live"),
  déconnecté: t("esphomeNative.board_disconnected_retrying"),
  reconnexion: t("esphomeNative.stream_interrupted_reconnecting"),
  "sans-adresse": t("esphomeNative.unknown_address"),
  recherche: t("esphomeNative.searching_network"),
};

/** Détail d'erreur dans la langue de l'interface (code connu, sinon traduction du message serveur). */
const ERR_CODE: Record<string, string> = {
  disconnected: "esphomeNative.err_disconnected",
  timeout: "esphomeNative.err_timeout",
  unreachable: "esphomeNative.err_unreachable",
  refused: "esphomeNative.err_refused",
  "bad-key": "esphomeNative.err_bad_key",
  "native-error": "esphomeNative.err_generic",
};
export function nativeErrorText(state: { code?: string; error?: string; name?: string }): string {
  if (state.code === "no-address") return t("esphomeNative.no_address_detail", { name: state.name || "?" });
  if (state.code && ERR_CODE[state.code]) return t(ERR_CODE[state.code] as any);
  // Jamais de message brut de socket Node à l'écran.
  if (/write after end|EPIPE|ECONNRESET|ERR_STREAM/i.test(state.error || "")) return t("esphomeNative.err_disconnected");
  return tServer(state.error);
}

export function NativeStatus({ state, onRetry, onDetect, onSettings }: { state: NativeState; onRetry: () => void; onDetect?: () => void; onSettings?: () => void }) {
  const live = state.status === "prêt";
  return (
    <div class="surface flex flex-wrap items-center justify-between gap-2 p-3" data-testid="native-status">
      <p class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
        <span class={`h-2.5 w-2.5 shrink-0 rounded-full ${live ? "animate-pulse bg-success" : state.status === "sans-adresse" ? "bg-error" : "bg-warning"}`} />
        <span class="font-semibold [overflow-wrap:normal]">{t("esphomeNative.esphome_native_api")} {STATUS_FR[state.status] || state.status}</span>
        {state.ip ? <span class="whitespace-nowrap text-base-content/55">{state.ip}:6053</span> : null}
        {state.info ? <span class="text-base-content/55">· {state.info.friendlyName || state.info.name} · ESPHome {state.info.esphomeVersion}</span> : null}
      </p>
      {(state.error || state.code) && !live ? (
        <p class="w-full text-sm text-error">
          {nativeErrorText(state)}
          {state.code === "no-address" && onSettings ? (
            <>
              {" "}
              <button class="link link-primary" type="button" onClick={onSettings} data-testid="native-set-ip">
                {t("esphomeNative.set_ip_in_settings")}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {!live ? (
        <div class="flex gap-2">
          {state.status === "sans-adresse" && onDetect ? (
            <button class="btn btn-primary btn-sm rounded-xl" type="button" onClick={onDetect}>
              {t("common.detect_automatically")}
            </button>
          ) : null}
          <button class="btn btn-ghost btn-sm rounded-xl" type="button" onClick={onRetry}>
            <RefreshCw size={14} aria-hidden="true" /> {t("common.try_again")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function Spark({ points }: { points: [number, number][] }) {
  if (points.length < 2) return null;
  const vals = points.map((p) => p[1]);
  const min = Math.min(...vals);
  const range = Math.max(...vals) - min || 1;
  const d = points.map((p, i) => `${(i / (points.length - 1)) * 100},${28 - ((p[1] - min) / range) * 24}`).join(" ");
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" class="mt-2 h-8 w-full text-teal" aria-hidden="true">
      <polyline points={d} fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke" />
    </svg>
  );
}

/** Commande générique d'une entité (switch, light, number, select, button). */
export function Control({ e, v, command }: { e: NativeEntity; v: Value | undefined; command: (key: number, value?: unknown, brightness?: number) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async (value?: unknown, brightness?: number) => {
    setBusy(true);
    setErr("");
    try {
      await command(e.key, value, brightness);
    } catch (x) {
      setErr(x instanceof Error ? x.message : t("common.command_refused"));
    } finally {
      setBusy(false);
    }
  };
  let ctl = null;
  if (e.domain === "switch" || e.domain === "light") {
    const on = typeof v === "object" && v && "on" in v ? v.on : Boolean(v);
    ctl = (
      <div class="flex flex-col gap-2">
        <label class="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" class="toggle toggle-primary" checked={on} disabled={busy} onChange={() => void run(!on)} aria-label={e.name} />
          {on ? t("common.on") : t("common.off")}
        </label>
        {e.domain === "light" && typeof v === "object" && v && "brightness" in v && v.brightness != null ? (
          <input
            type="range"
            class="range range-sm"
            min="0"
            max="100"
            value={Math.round(v.brightness * 100)}
            aria-label={t("esphomeNative.brightness", { name: e.name })}
            onChange={(ev) => void run(true, Number((ev.currentTarget as HTMLInputElement).value) / 100)}
          />
        ) : null}
      </div>
    );
  } else if (e.domain === "number") {
    const n = typeof v === "number" ? v : e.min ?? 0;
    ctl = (
      <div class="flex items-center gap-2">
        <input
          type="range"
          class="range range-sm flex-1"
          min={e.min ?? 0}
          max={e.max ?? 100}
          step={e.step ?? 1}
          value={n}
          disabled={busy}
          aria-label={e.name}
          onChange={(ev) => void run(Number((ev.currentTarget as HTMLInputElement).value))}
        />
        <span class="w-16 text-right font-mono text-sm">{formatValue(e, n)}</span>
      </div>
    );
  } else if (e.domain === "select") {
    ctl = (
      <select class="select select-bordered select-sm rounded-xl" value={String(v ?? "")} disabled={busy} aria-label={e.name} onChange={(ev) => void run((ev.currentTarget as HTMLSelectElement).value)}>
        {e.options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  } else if (e.domain === "button") {
    ctl = (
      <button class="btn btn-primary btn-sm w-fit rounded-xl" type="button" disabled={busy} onClick={() => void run()}>
        <Power size={14} aria-hidden="true" /> {busy ? "…" : t("esphomeNative.press")}
      </button>
    );
  }
  return (
    <>
      {ctl}
      {err ? <p class="text-xs text-error">{err}</p> : null}
    </>
  );
}

const CONTROL = new Set(["switch", "light", "number", "select", "button"]);
const DOMAIN_FR: Record<string, string> = {
  sensor: t("esphomeNative.sensor"),
  binary_sensor: t("esphomeNative.binary_sensor"),
  text_sensor: t("esphomeNative.text_2"),
  switch: t("esphomeNative.switch"),
  light: t("common.light"),
  number: t("esphomeNative.number"),
  select: t("esphomeNative.select"),
  button: t("common.button"),
};

export function EntityTile({ e, state, command }: { e: NativeEntity; state: NativeState; command: (key: number, value?: unknown, brightness?: number) => Promise<void> }) {
  const v = state.values[e.key]?.value;
  const active = typeof v === "boolean" ? v : typeof v === "object" && v && "on" in v ? v.on : false;
  return (
    <div class={`surface tile flex min-h-[7.5rem] min-w-0 flex-col gap-1 p-4 ${active ? "ring-2 ring-teal/40" : ""}`} data-entity={e.objectId}>
      <p class="flex min-w-0 items-center gap-2 text-xs font-semibold uppercase tracking-wide text-base-content/50">
        {CONTROL.has(e.domain) ? <ToggleLeft size={14} aria-hidden="true" /> : <Activity size={14} aria-hidden="true" />}
        {DOMAIN_FR[e.domain] || e.domain}
        {e.category === "diagnostic" ? " · diagnostic" : ""}
      </p>
      <p class="tile-name font-semibold">{e.name}</p>
      {e.domain === "button" ? null : <p class="tile-value font-display font-bold">{formatValue(e, v)}</p>}
      {CONTROL.has(e.domain) ? <Control e={e} v={v} command={command} /> : null}
      {e.domain === "sensor" ? <Spark points={(state.history[e.key] || []).slice(-60)} /> : null}
    </div>
  );
}

export function EsphomeLive({ state, command }: { state: NativeState; command: (key: number, value?: unknown, brightness?: number) => Promise<void> }) {
  const main = state.entities.filter((e) => e.category !== "config" && !e.disabled);
  return (
    <div class="flex flex-col gap-3">
      <RadarScope state={state} />
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="native-tiles">
        {main.map((e) => (
          <EntityTile key={e.key} e={e} state={state} command={command} />
        ))}
      </div>
      {!main.length && state.status === "prêt" ? <p class="text-sm text-base-content/60">{t("esphomeNative.board_exposes_no_entities")}</p> : null}
    </div>
  );
}

/** Graphe à hauteur fixe (280 px bureau, 220 px mobile), SVG pur : aucune boucle de redimensionnement. */
export function SensorChart({ e, points }: { e: NativeEntity; points: [number, number][] }) {
  const W = 600;
  const H = 200;
  const vals = points.map((p) => p[1]);
  const min = vals.length ? Math.min(...vals) : 0;
  const max = vals.length ? Math.max(...vals) : 1;
  const range = max - min || 1;
  const t0 = points[0]?.[0] || 0;
  const t1 = points[points.length - 1]?.[0] || 1;
  const span = t1 - t0 || 1;
  const d = points.map(([t, v], i) => `${i ? "L" : "M"} ${40 + ((t - t0) / span) * (W - 50)} ${10 + (1 - (v - min) / range) * (H - 40)}`).join(" ");
  const fmt = (v: number) => formatValue(e, v);
  return (
    <section class="surface p-4">
      <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/45">
        {t("esphomeNative.points_last_hour_at_most", { name: e.name, p1: e.unit ? ` (${e.unit})` : "", length: points.length })}
      </p>
      <div class="h-[220px] md:h-[280px]">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" class="h-full w-full" role="img" aria-label={`Graphe ${e.name}`}>
          <line x1="40" y1={H - 30} x2={W - 10} y2={H - 30} stroke="currentColor" stroke-opacity="0.15" />
          <line x1="40" y1="10" x2="40" y2={H - 30} stroke="currentColor" stroke-opacity="0.15" />
          {points.length > 1 ? <path d={d} fill="none" stroke="#0b6b60" stroke-width="2" vector-effect="non-scaling-stroke" /> : null}
        </svg>
      </div>
      <p class="mt-1 flex justify-between text-xs text-base-content/55">
        <span>min {vals.length ? fmt(min) : "—"}</span>
        <span>{t("esphomeNative.latest")} {vals.length ? fmt(vals[vals.length - 1]) : "—"}</span>
        <span>max {vals.length ? fmt(max) : "—"}</span>
      </p>
    </section>
  );
}

export function EsphomeData({ state }: { state: NativeState }) {
  const sensors = state.entities.filter((e) => e.domain === "sensor" && !e.disabled);
  return (
    <div class="grid gap-3 lg:grid-cols-2" data-testid="native-charts">
      {sensors.map((e) => (
        <SensorChart key={e.key} e={e} points={state.history[e.key] || []} />
      ))}
      {!sensors.length ? <p class="text-sm text-base-content/60">{t("esphomeNative.no_numeric_sensor_board")}</p> : null}
    </div>
  );
}

const LEVEL_CLASS: Record<string, string> = { E: "text-error", W: "text-warning", I: "text-success", D: "text-info", V: "text-base-content/50", VV: "text-base-content/40", C: "text-base-content/70" };

export function EsphomeLogs({ state }: { state: NativeState }) {
  const box = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [state.logs.length, follow]);
  return (
    <div class="surface flex flex-col gap-2 p-3">
      <label class="flex items-center gap-2 text-sm">
        <input type="checkbox" class="toggle toggle-sm" checked={follow} onChange={() => setFollow(!follow)} /> {t("esphomeNative.follow_new_logs")}
      </label>
      <div ref={box} class="h-[420px] overflow-y-auto rounded-xl bg-[#0f172a] p-3 font-mono text-xs leading-relaxed text-slate-100" data-testid="native-logs">
        {state.logs.map((l, i) => (
          <div key={i}>
            <span class="text-slate-400">{new Date(l.at).toLocaleTimeString(intlLocale())}</span> <span class={LEVEL_CLASS[l.level] || ""}>{l.message}</span>
          </div>
        ))}
        {!state.logs.length ? <p class="text-slate-400">{t("esphomeNative.waiting_logs_from_board")}</p> : null}
      </div>
    </div>
  );
}

/** Réglages de la carte : entités de configuration + commandes (sans code par composant). */
export function EsphomeSettings({ state, command }: { state: NativeState; command: (key: number, value?: unknown, brightness?: number) => Promise<void> }) {
  // Matelas chauffant : ses consignes vivent dans la page Live dédiée, pas dans cette grille.
  const blanket = useMemo(() => state.entities.some((e) => blanketRole(e) === "heat") && state.entities.some((e) => blanketRole(e) === "level_set"), [state.entities]);
  const list = useMemo(
    () => state.entities.filter((e) => CONTROL.has(e.domain) && (e.category === "config" || e.domain === "number" || e.domain === "select") && !(blanket && ["level_set", "duration_set"].includes(blanketRole(e)))),
    [state.entities, blanket],
  );
  const diag = state.entities.filter((e) => (e.category === "diagnostic" || isHealth(e)) && !isTroubleshootOnly(e));
  return (
    <section class="flex flex-col gap-3">
      <p class="page-kicker">{t("esphomeNative.board_settings_native_api")}</p>
      {blanket ? (
        <p class="surface p-3 text-sm text-base-content/70" data-testid="blanket-settings-hint">
          {t("deviceTemplates.blanket_settings_hint")}
        </p>
      ) : null}
      <div class="grid gap-3 sm:grid-cols-2" data-testid="native-settings">
        {list.map((e) => (
          <EntityTile key={e.key} e={e} state={state} command={command} />
        ))}
      </div>
      {!list.length ? <p class="text-sm text-base-content/60">{t("esphomeNative.no_settings_exposed_by_board")}</p> : null}
      {diag.length || state.info ? (
        <details class="surface p-4 text-sm" data-testid="native-health">
          <summary class="cursor-pointer font-semibold">{t("deviceTemplates.health", { n: diag.length })}</summary>
          <dl class="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 break-words">
            {state.info ? (
              <>
                <dt class="text-base-content/55">{t("esphomeNative.model")}</dt>
                <dd>{state.info.model}</dd>
                <dt class="text-base-content/55">MAC</dt>
                <dd class="font-mono">{state.info.mac}</dd>
              </>
            ) : null}
            {diag.map((e) => (
              <>
                <dt class="text-base-content/55">{e.name}</dt>
                <dd>{formatValue(e, state.values[e.key]?.value)}</dd>
              </>
            ))}
          </dl>
        </details>
      ) : null}
    </section>
  );
}
