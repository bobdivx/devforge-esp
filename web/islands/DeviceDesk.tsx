/** @jsxImportSource preact */
import { Activity, Plus, Radio, RefreshCw, Power, Trash2 } from "lucide-preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { DEVICE_PROFILES, pinLabel, profileBlurb, type BoardKind } from "../lib/esp-wiring";
import { apiJson } from "../lib/spaces";
import { probeUsbDevice } from "../lib/esp32-flash";
import { RadarMap, pointsFromTelemetry } from "./RadarMap";
import { Banner, Loading, Locked, useGuard } from "./Spaces";
import { LiveDesk } from "./LiveDesk";
import { MigrateToEsphome } from "./MigrateToEsphome";
import { EsphomeLogs, EsphomeSettings, NativeStatus, useEsphomeStream } from "./EsphomeNative";
import { NameBanner, RenameOta, TemplatedData, TemplatedLive, type FirmwareContext } from "./DeviceTemplates";
import { baseNameFor, esphomeNodeName, isPlaceholderName, nameProblem, uniqueName } from "../lib/device-naming";
import { blanketRole, expectedEntityNames } from "../lib/device-templates";
import { YamlEditor } from "./YamlEditor";
import { YamlHistory } from "./YamlHistory";
import { YamlComponentsPanel } from "./YamlComponentsPanel";
import { parseEsphomeYaml } from "../lib/esphome-model";
import { schemaFromModel } from "../lib/schema-model";
import { ComponentWiringSchema } from "./ComponentGuide";
import { LiveTile } from "../components/LiveTile";
import { deviceWiring, wiredComponents, WIRING_SOURCE_LABEL } from "../lib/device-wiring";
import { chartSeries } from "../lib/device-chart";
import { YamlUpdateBanner } from "./YamlUpdateBanner";
import { EsphomeOtaTile } from "./EsphomeOtaTile";
import { Troubleshoot } from "./Troubleshoot";
import { HomeAssistantPanel } from "./HomeAssistantPanel";
import { t, intlLocale } from "../i18n";

interface DeskItem {
  at: string;
  kind: string;
  key: string;
  value: string | null;
  unit: string | null;
  tags?: Record<string, unknown> | null;
}

interface BusNode {
  bus: string;
  address: string;
  label: string;
}

interface Project {
  id: string;
  name: string;
  stage?: string;
}

interface Desk {
  id: string;
  deviceKey: string;
  name: string;
  projectId: string | null;
  chip: string;
  fwVersion: string;
  profile: string;
  online: boolean;
  alerting: boolean;
  lastSeenAt: string | null;
  topic: string;
  cmdTopic: string;
  latestFirmware: string;
  items: DeskItem[];
  bus: BusNode[];
  mqttHost: string | null;
  gpioMap: Record<string, unknown> | null;
  wifi: { ssid?: string } | null;
  notes: string;
  localUrl: string;
  deviceToken: string;
  localUrlAuto?: boolean;
  ip?: string | null;
  ipSeenAt?: string | null;
  heartbeatAt?: string | null;
  purposeId?: string | null;
  componentIds?: string[] | null;
  pins?: Record<string, number> | null;
  board?: string | null;
  esphomeYaml?: string;
  yamlVersion?: number | null;
  yamlSource?: string | null;
  /** « esphome » : onglets générés par l'API native ; « dfesp » : firmware maison (MQTT). */
  transport?: "esphome" | "dfesp";
  migratedToEsphome?: string | null;
  wifiId?: string | null;
}

type Tab = "live" | "donnees" | "plan" | "logs" | "reglages" | "schema" | "yaml" | "flash" | "depannage";

const TABS: { id: Tab; label: string }[] = [
  { id: "live", label: "Live" },
  { id: "donnees", label: t("deviceDesk.data") },
  { id: "plan", label: t("deviceDesk.bench") },
  { id: "logs", label: "Logs" },
  { id: "reglages", label: t("common.settings") },
  { id: "schema", label: t("common.wiring") },
  { id: "yaml", label: "YAML" },
  { id: "flash", label: "Flash" },
  { id: "depannage", label: t("common.troubleshooting") },
];

function profileLabel(id: string): string {
  return DEVICE_PROFILES.find((item) => item.id === id)?.title ?? id;
}

function boardOf(chip: string): BoardKind {
  return chip.toLowerCase().includes("8266") ? "ESP8266" : "ESP32";
}

const RESERVED = new Set(["flash", "composants", "nouveau", "fiche"]);

function browserLocation(): Location | null {
  const loc = (globalThis as { location?: Location }).location;
  return loc && typeof loc.pathname === "string" ? loc : null;
}

function resolveDeviceId(deviceId: string): string {
  if (deviceId) return deviceId;
  const loc = browserLocation();
  if (!loc) return "";
  const parts = loc.pathname.split("/").filter(Boolean);
  if ((parts[0] === "flotte" || parts[0] === "appareils") && parts[1] && !RESERVED.has(parts[1])) return decodeURIComponent(parts[1]);
  return new URLSearchParams(loc.search).get("id") || "";
}

function initialTab(): Tab {
  const loc = browserLocation();
  const value = (loc ? new URLSearchParams(loc.search).get("onglet") : "") || "live";
  return TABS.some((item) => item.id === value) ? (value as Tab) : "live";
}

function relativeSeen(value: string | null): string {
  if (!value) return t("deviceDesk.never_seen");
  const ms = Date.now() - Date.parse(value);
  if (!Number.isFinite(ms) || ms < 0) return t("common.seen_recently");
  if (ms < 60_000) return t("deviceDesk.just_now");
  if (ms < 3_600_000) return t("deviceDesk.min_ago", { p0: Math.floor(ms / 60_000) });
  if (ms < 86_400_000) return t("deviceDesk.h_ago", { p0: Math.floor(ms / 3_600_000) });
  return t("deviceDesk.d_ago", { p0: Math.floor(ms / 86_400_000) });
}

type ChartLike = { data: { labels: unknown[]; datasets: { data: unknown[] }[] }; update: (mode?: string) => void; destroy: () => void };

function SparkCanvas({ points }: { points: { at: number; value: number }[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<ChartLike | null>(null);
  const enough = points.length >= 2;

  // Création une seule fois ; destruction au démontage (Chart.js retire son ResizeObserver).
  useEffect(() => {
    if (!enough) return;
    let cancelled = false;
    void import("chart.js/auto").then(({ default: Chart }) => {
      if (cancelled || !canvasRef.current || chartRef.current) return;
      chartRef.current = new Chart(canvasRef.current, {
        type: "line",
        data: { labels: [], datasets: [{ data: [], borderColor: "#0d6e63", backgroundColor: "rgba(13, 110, 99, 0.12)", fill: true, tension: 0.35, pointRadius: 0, borderWidth: 2 }] },
        options: {
          responsive: true,
          // Le conteneur a une hauteur fixe (.device-chart) : pas de boucle de redimensionnement.
          maintainAspectRatio: false,
          animation: false,
          plugins: { legend: { display: false } },
          scales: { x: { display: false }, y: { display: true, ticks: { maxTicksLimit: 4 } } },
        },
      }) as unknown as ChartLike;
      draw();
    });
    return () => {
      cancelled = true;
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [enough]);

  function draw() {
    const chart = chartRef.current;
    if (!chart) return;
    chart.data.labels = points.map((p) => new Date(p.at).toLocaleTimeString(intlLocale()));
    chart.data.datasets[0].data = points.map((p) => p.value);
    chart.update("none");
  }

  useEffect(draw, [points]);

  if (!enough) return <p class="text-sm text-base-content/55">{t("deviceDesk.not_enough_readings_last_hour")}</p>;
  return (
    <div class="device-chart">
      <canvas ref={canvasRef} aria-hidden="true" />
    </div>
  );
}



export function DeviceDesk({ deviceId }: { deviceId: string }) {
  const id = resolveDeviceId(deviceId);
  const guard = useGuard("flotte");
  const [tab, setTab] = useState<Tab>(initialTab);
  const [desk, setDesk] = useState<Desk | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [name, setName] = useState("");
  const [localUrl, setLocalUrl] = useState("");
  const [fleet, setFleet] = useState<{ id: string; name: string; deviceKey?: string }[]>([]);
  const [renamedTo, setRenamedTo] = useState("");

  /** Brouillon du YAML ESPHome (panneau composants + éditeur), enregistré comme nouvelle version. */
  const [draftYaml, setDraftYaml] = useState<string | null>(null);

  /** Nombre de modules câblés selon le YAML (le schéma n'a pas d'autre source). */
  // Plateformes ESPHome du YAML (ld2450, bme280_i2c…) : choisissent les modèles d'affichage.
  const platforms = useMemo(() => {
    if (!desk?.esphomeYaml) return [] as string[];
    const m = parseEsphomeYaml(desk.esphomeYaml);
    return [...new Set(m.components.flatMap((c) => [c.platform, c.domain]).filter(Boolean).map((x) => String(x).toLowerCase()))];
  }, [desk?.esphomeYaml]);
  const fw = useMemo<FirmwareContext | undefined>(() => {
    if (!desk?.esphomeYaml) return undefined;
    const m = parseEsphomeYaml(desk.esphomeYaml);
    return { device: { id: desk.id, chip: desk.chip, ip: desk.ip || "", wifiId: desk.wifiId }, yaml: desk.esphomeYaml, version: desk.yamlVersion ?? null, expected: expectedEntityNames(m.components) };
  }, [desk?.id, desk?.esphomeYaml, desk?.yamlVersion, desk?.ip]);
  const placeholder = !!desk && isPlaceholderName(desk.name);
  useEffect(() => {
    if (!desk?.id) return;
    void apiJson<unknown>("/api/devices")
      .then((data) => {
        const list = (Array.isArray(data) ? data : ((data as { devices?: unknown[] })?.devices ?? [])) as { id: string; name: string; deviceKey?: string }[];
        setFleet(list.map((d) => ({ id: d.id, name: d.name, deviceKey: d.deviceKey })));
      })
      .catch(() => undefined);
  }, [desk?.id, desk?.name]);
  const suggestedName = useMemo(
    () => (desk ? uniqueName(baseNameFor({ componentIds: platforms, profile: desk.profile, board: (desk.chip || "").includes("8266") ? "ESP8266" : "ESP32" }), fleet.filter((d) => d.id !== desk.id)) : ""),
    [desk?.id, desk?.profile, desk?.chip, platforms, fleet],
  );
  const renameError = desk && name.trim() !== desk.name ? nameProblem(name, fleet, desk.id) : null;

  async function rename(next: string) {
    if (!desk) return;
    const problem = nameProblem(next, fleet, desk.id);
    if (problem) {
      setMsg(problem);
      return;
    }
    setBusy("save");
    setMsg(null);
    try {
      const saved = await apiJson<{ renamedYaml?: boolean }>(`/api/devices/${encodeURIComponent(desk.id)}`, { method: "PATCH", body: JSON.stringify({ name: next.trim() }) });
      setMsg(t("deviceDesk.name_saved"));
      setRenamedTo(saved?.renamedYaml && isEsphome ? next.trim() : "");
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : t("common.couldn_t_save"));
    } finally {
      setBusy("");
    }
  }
  const schemaModules = useMemo(() => (desk?.esphomeYaml ? schemaFromModel(parseEsphomeYaml(desk.esphomeYaml)).modules.length : 0), [desk?.esphomeYaml]);

  async function load() {
    const next = await apiJson<Desk>(`/api/devices/${encodeURIComponent(id)}/desk`);
    setDesk(next);
    setName(next.name);
    setLocalUrl(next.localUrl || "");
    setDraftYaml(null);
  }

  useEffect(() => {
    if (guard.loading || guard.denied) return;
    if (!id) {
      setError(t("deviceDesk.device_not_found"));
      return;
    }
    let stopped = false;
    void load()
      .catch((err) => {
        if (!stopped) setError(err instanceof Error ? err.message : t("deviceDesk.device_not_found"));
      });
    void apiJson<Project[]>("/api/projects")
      .then((list) => {
        if (!stopped) setProjects(list);
      })
      .catch(() => undefined);
    const timer = window.setInterval(() => {
      void load().catch(() => undefined);
    }, 8000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [guard.loading, guard.denied, id]);

  function openTab(next: Tab) {
    setTab(next);
    const loc = browserLocation();
    if (!loc) return;
    const url = new URL(loc.href);
    url.searchParams.set("onglet", next);
    history.replaceState(null, "", url);
  }

  const series = useMemo(() => chartSeries(desk?.items || []), [desk?.items]);
  const isEsphome = desk?.transport === "esphome";
  const native = useEsphomeStream(desk?.id || "", Boolean(desk && isEsphome && ["live", "donnees", "logs", "reglages", "flash"].includes(tab)));
  const wiring = useMemo(
    () =>
      desk
        ? deviceWiring({
            profile: desk.profile,
            fwVersion: desk.fwVersion,
            componentIds: desk.componentIds,
            pins: desk.pins,
            esphomeYaml: desk.esphomeYaml,
            bus: desk.bus,
          })
        : null,
    [desk?.profile, desk?.fwVersion, JSON.stringify(desk?.componentIds), JSON.stringify(desk?.pins), desk?.esphomeYaml, desk?.bus?.length],
  );
  const boardKind = boardOf(desk?.chip || "");
  const schemaComponents = useMemo(
    () => (wiring ? wiredComponents(wiring.componentIds, boardKind, wiring.pins) : []),
    [wiring, boardKind],
  );

  async function runCmd(cmd: string, extra: Record<string, unknown> = {}) {
    if (!desk) return;
    setBusy(cmd);
    setMsg(null);
    try {
      await apiJson(`/api/devices/${encodeURIComponent(desk.id)}/cmd`, {
        method: "POST",
        body: JSON.stringify({ cmd, ...extra }),
      });
      setMsg(t("deviceDesk.command_sent_device_token", { cmd }));
    } catch (err) {
      setMsg(err instanceof Error ? err.message : t("common.command_refused"));
    } finally {
      setBusy("");
    }
  }

  async function testUsb() {
    setBusy("usb");
    setMsg(null);
    try {
      setMsg(await probeUsbDevice());
    } catch (err) {
      setMsg(err instanceof Error ? err.message : t("deviceDesk.usb_test_failed"));
    } finally {
      setBusy("");
    }
  }

  async function runOta() {
    if (!desk) return;
    setBusy("ota");
    setMsg(null);
    try {
      const loc = browserLocation();
      const result = await apiJson<{ warning?: string | null; ok?: boolean }>(`/api/admin/devices/${encodeURIComponent(desk.id)}/ota`, {
        method: "POST",
        body: JSON.stringify({ origin: loc?.origin || "", chip: desk.chip }),
      });
      setMsg(result.warning || (result.ok === false ? t("deviceDesk.mqtt_broker_unavailable_ota_not") : t("deviceDesk.ota_sent_board_downloads_firmware")));
    } catch (err) {
      setMsg(err instanceof Error ? err.message : t("deviceDesk.ota_admin_only_board_offline"));
    } finally {
      setBusy("");
    }
  }

  async function saveSettings(patch: Record<string, unknown>, label: string) {
    if (!desk) return;
    setBusy("save");
    setMsg(null);
    try {
      await apiJson(`/api/devices/${encodeURIComponent(desk.id)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setMsg(label);
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : t("common.couldn_t_save"));
    } finally {
      setBusy("");
    }
  }

  async function remove() {
    if (!desk) return;
    if (!confirm(t("deviceDesk.delete", { name: desk.name }))) return;
    setBusy("delete");
    try {
      await apiJson(`/api/devices/${encodeURIComponent(desk.id)}`, { method: "DELETE" });
      browserLocation()?.assign("/appareils");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : t("common.couldn_t_delete"));
      setBusy("");
    }
  }

  if (guard.loading) return <Loading label={t("deviceDesk.opening_device")} />;
  if (guard.denied) return <Locked space="flotte" />;
  if (!desk && !error) return <Loading label={t("deviceDesk.loading_device_page")} />;

  const board = boardOf(desk?.chip || "");

  return (
    <div class="flex flex-col gap-4">
      <Banner message={error} />
      <div class="flex flex-wrap items-center justify-between gap-3">
        <a class="text-sm text-primary" href="/appareils">
          {t("deviceDesk.devices")}
        </a>
        {desk ? (
          <div class="flex flex-wrap gap-2">
            <span class={`status-pill ${desk.online || (isEsphome && native.state.status === "prêt") ? "status-pill-ok" : "status-pill-bad"}`}>
              {desk.online || (isEsphome && native.state.status === "prêt") ? t("common.online") : t("deviceDesk.offline")}
            </span>
            <span class="status-pill status-pill-neutral">{isEsphome && native.state.status === "prêt" ? t("deviceDesk.native_api_live") : relativeSeen(desk.lastSeenAt)}</span>
          </div>
        ) : null}
      </div>
      {desk && placeholder ? (
        <NameBanner
          name={desk.name}
          suggestion={suggestedName}
          busy={busy !== ""}
          onApply={() => void rename(suggestedName)}
          onOther={() => {
            setName(suggestedName);
            openTab("reglages");
          }}
        />
      ) : null}
      {renamedTo ? <RenameOta fw={fw} name={renamedTo} /> : null}
      {desk ? (
        <div>
          <h2 class="font-display text-2xl font-bold">{desk.name}</h2>
          <p class="text-sm text-base-content/60">
            {t("deviceDesk.firmware", { deviceKey: desk.deviceKey, p1: profileLabel(desk.profile), p2: desk.fwVersion || "—" })}
          </p>
        </div>
      ) : null}

      <div class="flex gap-1 overflow-x-auto" role="tablist">
        {TABS.filter((item) => !(isEsphome && item.id === "plan")).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            class={`shrink-0 rounded-xl px-3 py-2 text-sm font-medium ${tab === item.id ? "bg-teal-soft text-teal" : "text-base-content/65"}`}
            onClick={() => openTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {msg ? <p class="text-sm text-base-content/70">{msg}</p> : null}

      {desk?.esphomeYaml ? (
        <YamlUpdateBanner device={{ id: desk.id, chip: desk.chip, ip: desk.ip || native.state.ip || "", wifiId: desk.wifiId }} yaml={desk.esphomeYaml} onSaved={() => load().catch(() => undefined)} />
      ) : null}

      {desk && isEsphome && ["live", "donnees", "logs", "reglages"].includes(tab) ? (
        <NativeStatus
          state={native.state}
          onRetry={native.retry}
          onDetect={native.retry}
          onSettings={() => {
            openTab("reglages");
            setTimeout(() => (document.getElementById("device-local-address") as HTMLInputElement | null)?.focus(), 50);
          }}
        />
      ) : null}

      {desk && isEsphome && tab === "live" ? <TemplatedLive state={native.state} command={native.command} platforms={platforms} fw={fw} /> : null}
      {desk && isEsphome && tab === "donnees" ? <TemplatedData state={native.state} platforms={platforms} fw={fw} /> : null}
      {desk && isEsphome && tab === "logs" ? <EsphomeLogs state={native.state} /> : null}
      {desk && isEsphome && tab === "reglages" ? <HomeAssistantPanel deviceId={desk.id} deviceName={desk.name} /> : null}
      {desk && isEsphome && tab === "reglages" ? <EsphomeSettings state={native.state} command={native.command} /> : null}
      {desk && tab === "depannage" ? (
        isEsphome && desk.esphomeYaml ? (
          <Troubleshoot
            device={{ id: desk.id, name: desk.name, chip: desk.chip, ip: desk.ip, wifiId: desk.wifiId, esphomeYaml: desk.esphomeYaml, yamlVersion: desk.yamlVersion }}
            onYamlChanged={() => load().catch(() => undefined)}
          />
        ) : (
          <div class="surface p-5 text-sm text-base-content/70">{t("deviceDesk.live_troubleshooting_relies_esphome_nati")}</div>
        )
      ) : null}

      {desk && !isEsphome && ["live", "donnees", "reglages"].includes(tab) ? (
        <div class="surface flex flex-wrap items-center justify-between gap-2 p-3 text-sm" data-testid="migrate-banner">
          <span>{t("deviceDesk.home_made_firmware_mqtt_these")}</span>
          <button class="btn btn-primary btn-sm rounded-xl" type="button" onClick={() => openTab("flash")}>
            {t("common.migrate_esphome")}
          </button>
        </div>
      ) : null}

      {desk && !isEsphome && tab === "live" ? (
        <LiveDesk
          deviceId={desk.id}
          deviceKey={desk.deviceKey}
          localUrl={desk.localUrl}
          localUrlAuto={desk.localUrlAuto}
          onAddress={() => void load().catch(() => undefined)}
        />
      ) : null}

      {desk && !isEsphome && tab === "donnees" ? (
        <div class="flex flex-col gap-3">
          <div class="surface p-4">
            <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/45">
              {series ? t("deviceDesk.last_hour", { key: series.key, p1: series.unit ? ` (${series.unit})` : "" }) : t("deviceDesk.readings")}
            </p>
            <SparkCanvas points={series?.points || []} />
          </div>
          <div class="grid gap-2 sm:grid-cols-2">
            {desk.items
              .filter((row) => row.kind !== "event")
              .slice(0, 12)
              .map((row, index) => (
                <div key={`${row.at}-${row.key}-${index}`} class="surface flex items-center justify-between gap-3 p-3">
                  <span class="flex items-center gap-2 text-sm">
                    <Activity size={16} aria-hidden="true" />
                    {row.key}
                  </span>
                  <span class="font-display font-bold">
                    {row.value == null ? "—" : `${row.value}${row.unit ? ` ${row.unit}` : ""}`}
                  </span>
                </div>
              ))}
          </div>
          {desk.items.length === 0 ? <p class="text-sm text-base-content/55">{t("deviceDesk.no_mqtt_readings_yet")}</p> : null}
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("ping")}>
              <Radio size={16} aria-hidden="true" /> {busy === "ping" ? "…" : "Ping"}
            </button>
            <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("reboot")}>
              <Power size={16} aria-hidden="true" /> {busy === "reboot" ? "…" : "Reboot"}
            </button>
            <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void testUsb()}>
              {busy === "usb" ? t("deviceDesk.reading_usb") : t("deviceDesk.test_over_usb")}
            </button>
          </div>
        </div>
      ) : null}

      {desk && !isEsphome && tab === "plan" ? (
        <div class="flex flex-col gap-3">
          <section class="surface p-4">
            <p class="page-kicker">{t("deviceDesk.test_bench")}</p>
            <h3 class="font-display text-xl font-bold">{t("common.test")} {profileLabel(desk.profile)}</h3>
            <p class="mt-1 text-sm text-base-content/65">
              {t("deviceDesk.buttons_publish_board_only_accepts", { cmdTopic: desk.cmdTopic })}
            </p>
            <div class="mt-3 flex flex-wrap gap-2">
              <button class="btn btn-primary min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("ping")}>Ping</button>
              <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("read")}>{t("deviceDesk.read_now")}</button>
              <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("reboot")}>Reboot</button>
              {desk.profile === "actuator" ? (
                <>
                  <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("on")}>{t("deviceDesk.output")}</button>
                  <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("off")}>{t("deviceDesk.output_off")}</button>
                </>
              ) : null}
            </div>
          </section>
          <div class="grid gap-2 sm:grid-cols-2">
            {desk.items.filter((row) => row.kind !== "event").slice(0, 6).map((row, index) => (
              <div key={`${row.at}-${row.key}-${index}`} class="surface flex items-center justify-between gap-3 p-3">
                <span class="text-sm">{row.key}</span>
                <span class="font-display font-bold">{row.value == null ? "—" : `${row.value}${row.unit ? ` ${row.unit}` : ""}`}</span>
              </div>
            ))}
          </div>
          {desk.items.length === 0 ? <p class="text-sm text-base-content/55">{t("deviceDesk.nothing_show_yet_ping_read")}</p> : null}
          {desk.profile === "radar" || desk.profile === "radar2450" ? <RadarMap points={pointsFromTelemetry(desk.items)} legacy /> : null}
          {desk.profile === "radar" ? (
            <section class="surface p-4">
              <p class="page-kicker">{t("deviceDesk.ld2451_configuration")}</p>
              <h3 class="font-display text-xl font-bold">{t("deviceDesk.detection_profile")}</h3>
              <p class="mt-1 text-sm text-base-content/65">{t("deviceDesk.reapply_human_presence_profile_10")}</p>
              <div class="mt-3">
                <button class="btn btn-primary min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void runCmd("radarconfig", { profile: "human_presence" })}>
                  {t("deviceDesk.apply_profile")}
                </button>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {desk && !isEsphome && tab === "logs" ? (
        <div class="surface overflow-x-auto p-3">
          <table class="table-cards w-full text-left text-sm">
            <thead class="text-xs uppercase text-base-content/45">
              <tr>
                <th class="px-2 py-2">{t("deviceDesk.when")}</th>
                <th class="px-2 py-2">Type</th>
                <th class="px-2 py-2">{t("deviceDesk.key")}</th>
                <th class="px-2 py-2">{t("deviceDesk.value")}</th>
              </tr>
            </thead>
            <tbody>
              {desk.items.map((row, index) => (
                <tr key={`${row.at}-${index}`} class="border-t border-base-300/70">
                  <td class="px-2 py-2 whitespace-nowrap" data-label={t("deviceDesk.when")}>{new Date(row.at).toLocaleString(intlLocale())}</td>
                  <td class="px-2 py-2" data-label="Type">{row.kind}</td>
                  <td class="px-2 py-2" data-label={t("deviceDesk.key")}>{row.key}</td>
                  <td class="px-2 py-2" data-label={t("deviceDesk.value")}>{row.value == null ? "—" : `${row.value}${row.unit ? ` ${row.unit}` : ""}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {desk.items.length === 0 ? <p class="p-2 text-sm text-base-content/55">{t("deviceDesk.log_empty")}</p> : null}
        </div>
      ) : null}

      {desk && tab === "reglages" ? (
        <div class="surface flex flex-col gap-3 p-4">
          <label class="flex flex-col gap-1 text-sm">
            {t("common.name")}
            <input class="input input-bordered min-h-11 rounded-2xl" value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
          </label>
          {renameError ? <p class="text-sm text-error">{renameError}</p> : null}
          {isEsphome && desk.esphomeYaml ? <p class="text-xs text-base-content/55">{t("deviceNaming.esphome_id", { p0: esphomeNodeName(desk.esphomeYaml) || desk.deviceKey })}</p> : null}
          <button class="btn btn-primary min-h-11 w-fit rounded-2xl" type="button" disabled={busy !== "" || !!renameError || name.trim() === desk.name} onClick={() => void rename(name)}>
            {t("deviceDesk.save_name")}
          </button>

          <label class="flex flex-col gap-1 text-sm">
            {t("common.space")}
            <select
              class="select select-bordered min-h-11 rounded-2xl"
              value={desk.projectId || ""}
              onChange={(e) => void saveSettings({ projectId: (e.currentTarget as HTMLSelectElement).value }, t("deviceDesk.space_updated"))}
            >
              <option value="">{t("deviceDesk.no_project")}</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </label>
          <section class="mt-2 flex flex-col gap-3 border-t border-base-300/70 pt-3">
            <p class="page-kicker">Communication</p>
            <label class="flex flex-col gap-1 text-sm">
              {t("deviceDesk.local_address_ip_url")}
              <input
                id="device-local-address"
                class="input input-bordered min-h-11 rounded-2xl"
                placeholder="http://192.168.1.42"
                value={localUrl}
                onInput={(e) => setLocalUrl((e.currentTarget as HTMLInputElement).value)}
              />
            </label>
            <div class="flex flex-wrap gap-2">
              <button class="btn btn-primary min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void saveSettings({ localUrl }, t("deviceDesk.local_address_saved"))}>
                {t("deviceDesk.save_address")}
              </button>
              {localUrl ? <a class="btn btn-ghost min-h-11 rounded-2xl" href={localUrl} target="_blank" rel="noreferrer">{t("deviceDesk.open")}</a> : null}
            </div>
            <p class="text-sm text-base-content/65">
              {t("deviceDesk.mqtt", { p0: desk.mqttHost || t("deviceDesk.platform_default"), topic: desk.topic, p2: desk.wifi?.ssid ? ` · Wi‑Fi ${desk.wifi.ssid}` : "" })}
            </p>
            <label class="flex flex-col gap-1 text-sm">
              {t("deviceDesk.device_token")}
              <div class="flex gap-2">
                <input
                  class="input input-bordered min-h-11 flex-1 rounded-2xl font-mono text-xs"
                  type={showToken ? "text" : "password"}
                  readOnly
                  value={desk.deviceToken || ""}
                />
                <button
                  class="btn btn-ghost min-h-11 rounded-2xl"
                  type="button"
                  onClick={() => setShowToken(!showToken)}
                >
                  {showToken ? t("deviceDesk.hide") : t("common.show")}
                </button>
                <button
                  class="btn btn-ghost min-h-11 rounded-2xl"
                  type="button"
                  onClick={() => void navigator.clipboard.writeText(desk.deviceToken || "")}
                >
                  {t("common.copy")}
                </button>
              </div>
            </label>
            <p class="text-xs text-base-content/55">
              {t("deviceDesk.every_mqtt_command_carries_token")}
            </p>
            <button class="btn btn-ghost min-h-11 w-fit rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void saveSettings({ rotateToken: true }, t("deviceDesk.new_token_reflash_board_activate"))}>
              {t("deviceDesk.regenerate_token")}
            </button>
          </section>
          <button class="btn btn-ghost min-h-11 w-fit rounded-2xl text-error" type="button" disabled={busy !== ""} onClick={() => void remove()}>
            <Trash2 size={16} aria-hidden="true" /> {busy === "delete" ? "…" : t("deviceDesk.delete_device")}
          </button>
        </div>
      ) : null}

      {desk && tab === "schema" ? (
        <div class="flex flex-col gap-4">
          <section class="surface p-4">
            <div class="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 class="font-display text-xl font-bold">{t("deviceDesk.wiring_diagram")}</h3>
              <a class="btn btn-ghost btn-sm rounded-xl" href={`/appareils/flash?device=${encodeURIComponent(desk.id)}`}>
                {t("deviceDesk.edit_wizard")}
              </a>
            </div>
            {schemaModules > 0 ? (
              <>
                <p class="mb-3 text-sm text-base-content/65">
                  {t("deviceDesk.derived_from_device_esphome_yaml", { p0: desk.yamlVersion ? ` (version ${desk.yamlVersion})` : "" })}
                </p>
                <ComponentWiringSchema board={board} componentIds={[]} yaml={desk.esphomeYaml} />
              </>
            ) : (
              <div class="flex flex-col items-start gap-3">
                <p class="text-sm text-base-content/65">
                  {t("deviceDesk.no_peripherals_device_yaml_add")}
                </p>
                <div class="w-full max-w-xs">
                  <LiveTile
                    title={t("deviceDesk.add_component")}
                    icon={<Plus size={32} />}
                    variant="add"
                    href={`/appareils/fiche/?id=${encodeURIComponent(desk.id)}&onglet=yaml`}
                  />
                </div>
              </div>
            )}
          </section>

          {desk.bus.length > 0 ? (
            <section class="surface p-4">
              <h3 class="font-display text-lg font-bold mb-2">{t("deviceDesk.detected_nodes")}</h3>
              <ul class="space-y-2">
                {desk.bus.map((node) => (
                  <li key={`${node.bus}-${node.address}`} class="rounded-xl bg-base-200/70 px-3 py-2 font-mono text-sm">
                    <span class="font-semibold">{node.bus.toUpperCase()}</span> {node.address}
                    {node.label ? <span class="text-base-content/65"> · {node.label}</span> : ""}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          
          {desk.gpioMap && Object.keys(desk.gpioMap).length > 0 ? (
            <details class="surface p-4">
              <summary class="cursor-pointer font-medium text-sm">{t("deviceDesk.gpio_configuration_json")}</summary>
              <pre class="mt-2 overflow-x-auto rounded-xl bg-base-200 p-3 text-xs">{JSON.stringify(desk.gpioMap, null, 2)}</pre>
            </details>
          ) : null}
        </div>
      ) : null}

      {desk && tab === "yaml" ? (
        <div class="flex flex-col gap-4">
          {!isEsphome ? (
            <div class="surface flex flex-wrap items-center justify-between gap-3 p-4">
              <div class="text-sm">
                <p class="font-semibold">{t("deviceDesk.device_still_runs_devforge_home")}</p>
                <p class="text-base-content/65">{t("deviceDesk.esphome_yaml_below_its_target")}</p>
              </div>
              <button class="btn btn-primary btn-sm rounded-xl" type="button" onClick={() => openTab("flash")}>
                {t("common.migrate_esphome")}
              </button>
            </div>
          ) : null}
          {desk.esphomeYaml ? (
            <div class="flex flex-wrap items-center gap-2 text-sm">
              <a class="btn btn-ghost btn-sm rounded-xl" href={`/api/devices/${encodeURIComponent(desk.id)}/yaml/export.zip`} download>
                {t("deviceDesk.download_yaml_components_zip")}
              </a>
              <span class="text-base-content/55">{t("deviceDesk.works_esphome_anywhere_custom_components")}</span>
            </div>
          ) : null}
          {desk.esphomeYaml ? (
            <YamlComponentsPanel
              yaml={draftYaml ?? desk.esphomeYaml}
              onChange={(next) => setDraftYaml(next)}
            />
          ) : null}
          {desk.esphomeYaml ? (
            <YamlEditor
              key={`esphome-${desk.yamlVersion ?? 0}`}
              value={draftYaml ?? desk.esphomeYaml}
              onChange={(next) => setDraftYaml(next)}
              mode="esphome"
              initialYaml={desk.esphomeYaml}
              title={t("deviceDesk.device_esphome_yaml", { p0: desk.yamlVersion ? ` · v${desk.yamlVersion}` : "" })}
              description={t("deviceDesk.device_single_source_truth_wiring")}
              fileName={`${desk.deviceKey}.yaml`}
              applyLabel={t("deviceDesk.save_yaml")}
              onApply={async (newYaml) => {
                await saveSettings({ meta: { esphomeYaml: newYaml } }, t("deviceDesk.esphome_yaml_saved_new_version"));
                setDraftYaml(null);
              }}
            />
          ) : null}
          {desk.yamlVersion ? <YamlHistory deviceId={desk.id} current={desk.yamlVersion} onRestored={load} /> : null}
          {!desk.esphomeYaml ? (
            <div class="surface p-5 text-sm text-base-content/70">
              {t("deviceDesk.no_esphome_yaml_saved_device")}{" "}
              <a class="link" href={`/appareils/flash?device=${encodeURIComponent(desk.id)}&etape=yaml`}>
                {t("deviceDesk.generate_wizard")}
              </a>
              .
            </div>
          ) : null}
        </div>
      ) : null}

      {desk && tab === "flash" && !isEsphome ? (
        <MigrateToEsphome
          device={{ id: desk.id, name: desk.name, deviceKey: desk.deviceKey, chip: desk.chip, esphomeYaml: desk.esphomeYaml, yamlVersion: desk.yamlVersion, ip: desk.ip, wifiId: desk.wifiId }}
          onMigrated={() => void load().catch(() => undefined)}
          onEditYaml={() => openTab("yaml")}
        />
      ) : null}
      {desk && tab === "flash" && isEsphome && desk.migratedToEsphome ? (
        <p class="text-sm text-base-content/65">
          {t("deviceDesk.migrated_esphome", { p0: new Date(desk.migratedToEsphome).toLocaleString(intlLocale()) })}{" "}
          <button
            class="link"
            type="button"
            disabled={busy !== ""}
            onClick={() => void saveSettings({ meta: { firmware: "dfesp", migratedToEsphome: null } }, t("deviceDesk.back_home_made_firmware_mqtt"))}
          >
            {t("deviceDesk.board_stayed_home_made_firmware")}
          </button>
        </p>
      ) : null}
      {desk && tab === "flash" && isEsphome && desk.esphomeYaml ? (
        <EsphomeOtaTile
          device={{ id: desk.id, chip: desk.chip, ip: desk.ip || native.state.ip || "", wifiId: desk.wifiId }}
          yaml={desk.esphomeYaml}
          online={native.state.status === "prêt"}
          boardVersion={native.state.info?.esphomeVersion || null}
          onSaved={() => load().catch(() => undefined)}
          bleSwitch={(() => {
            // Matelas : interrupteur « Connexion BLE » coupé pendant l'envoi (le Wi-Fi garde la radio).
            const sw = native.state.entities.find((e) => e.domain === "switch" && blanketRole(e) === "ble_link");
            if (!sw) return null;
            return { on: native.state.values[sw.key]?.value === true, set: (v: boolean) => native.command(sw.key, v) };
          })()}
        />
      ) : null}
      {desk && tab === "flash" ? (
        <div class="tile-grid">
          <a class="record-tile text-left" href={`/appareils/flash?device=${encodeURIComponent(desk.id)}&etape=yaml`}>
            <div class="record-tile-body">
              <div class="record-tile-head">
                <span class="record-tile-icon">
                  <Activity size={18} aria-hidden="true" />
                </span>
                <div class="record-tile-meta">
                  <span class="record-tile-title">{t("common.build_then_flash")}</span>
                  <span class="record-tile-hint">{t("deviceDesk.esphome_usb_ota")}</span>
                </div>
              </div>
              <p class="text-sm text-base-content/70">{t("deviceDesk.opens_wizard_device_yaml_build")}</p>
            </div>
            <span class="quick-btn quick-btn-primary">{t("deviceDesk.open")}</span>
          </a>
          {isEsphome ? null : (
          <div class="record-tile">
            <div class="record-tile-body">
              <div class="record-tile-head">
                <span class="record-tile-icon">
                  <RefreshCw size={18} aria-hidden="true" />
                </span>
                <div class="record-tile-meta">
                  <span class="record-tile-title">{t("deviceDesk.update_home_made_firmware_legacy")}</span>
                  <span class="record-tile-hint">{t("deviceDesk.ota_over_mqtt_current_firmware")} {desk.fwVersion || "—"}</span>
                </div>
              </div>
              <p class="text-sm text-base-content/70">{t("deviceDesk.board_downloads_latest_home_made")}</p>
            </div>
            <button class="quick-btn quick-btn-ghost" type="button" disabled={busy !== ""} onClick={() => void runOta()}>
              {busy === "ota" ? "…" : t("deviceDesk.request_ota")}
            </button>
          </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
