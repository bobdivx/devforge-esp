/** @jsxImportSource preact */
import {
  Activity,
  AlertTriangle,
  Bell,
  Cpu,
  Ellipsis,
  FolderKanban,
  Plus,
  Power,
  Radio,
  RefreshCw,
  Trash2,
  Wifi,
} from "lucide-preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { DEVICE_PROFILES } from "../lib/esp-wiring";
import { apiJson } from "../lib/spaces";
import { probeUsbDevice } from "../lib/esp32-flash";
import { DetailSheet, RecordTile, tileGrid } from "./record-tile";
import { RadarMap, pointsFromTelemetry } from "./RadarMap";
import { Banner, Loading, Locked, useGuard } from "./Spaces";
import { LiveTile } from "../components/LiveTile";
import { EmptyState } from "../components/EmptyState";
import { showToast } from "../components/Toast";

interface Device {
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
}

interface TelemetryRow {
  id: number;
  at: string;
  kind: string;
  key: string;
  value: string | null;
  unit: string | null;
  tags?: Record<string, unknown> | null;
}

type Filter = "tous" | "online" | "offline" | "alertes" | string;

function profileLabel(id: string): string {
  return DEVICE_PROFILES.find((item) => item.id === id)?.title ?? id;
}

function relativeSeen(value: string | null): string {
  if (!value) return "Jamais vu";
  const ms = Date.now() - Date.parse(value);
  if (!Number.isFinite(ms) || ms < 0) return "Vu récemment";
  if (ms < 60_000) return "À l’instant";
  if (ms < 3_600_000) return `Il y a ${Math.floor(ms / 60_000)} min`;
  if (ms < 86_400_000) return `Il y a ${Math.floor(ms / 3_600_000)} h`;
  return `Il y a ${Math.floor(ms / 86_400_000)} j`;
}

function SparkCanvas({ values }: { values: number[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || values.length < 2) return;
    let chart: { destroy: () => void } | null = null;
    let cancelled = false;
    void import("chart.js/auto").then(({ default: Chart }) => {
      if (cancelled || !canvasRef.current) return;
      chart = new Chart(canvasRef.current, {
        type: "line",
        data: {
          labels: values.map((_, i) => String(i)),
          datasets: [
            {
              data: values,
              borderColor: "#0d6e63",
              backgroundColor: "rgba(13, 110, 99, 0.12)",
              fill: true,
              tension: 0.35,
              pointRadius: 0,
              borderWidth: 2,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false }, tooltip: { enabled: false } },
          scales: { x: { display: false }, y: { display: false } },
        },
      });
    });
    return () => {
      cancelled = true;
      chart?.destroy();
    };
  }, [values]);
  if (values.length < 2) return null;
  return <canvas ref={canvasRef} class="h-28 w-full" aria-hidden="true" />;
}

export function Fleet() {
  const guard = useGuard("flotte");
  const [devices, setDevices] = useState<Device[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [filter, setFilter] = useState<Filter>("tous");
  const [selected, setSelected] = useState<Device | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryRow[]>([]);
  const [actionBusy, setActionBusy] = useState("");
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  async function reload() {
    const url = new URL(location.href);
    const projectId = url.searchParams.get("projet") || "";
    const path = projectId ? `/api/devices?projectId=${encodeURIComponent(projectId)}` : "/api/devices";
    const list = await apiJson<Device[]>(path);
    setDevices(list);
  }

  useEffect(() => {
    if (guard.loading || guard.denied) return;
    let stopped = false;
    void reload()
      .catch((err) => {
        if (!stopped) setError(err instanceof Error ? err.message : "Lecture impossible.");
      })
      .finally(() => {
        if (!stopped) setReady(true);
      });
    const timer = window.setInterval(() => {
      void reload().catch(() => undefined);
    }, 12_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [guard.loading, guard.denied]);

  useEffect(() => {
    if (!selected) {
      setTelemetry([]);
      return;
    }
    let stopped = false;
    void apiJson<TelemetryRow[]>(`/api/devices/${encodeURIComponent(selected.id)}/telemetry?limit=40`)
      .then((rows) => {
        if (!stopped) setTelemetry(rows);
      })
      .catch(() => {
        if (!stopped) setTelemetry([]);
      });
    return () => {
      stopped = true;
    };
  }, [selected?.id]);

  const profiles = useMemo(() => {
    const set = new Set(devices.map((d) => d.profile).filter(Boolean));
    return [...set];
  }, [devices]);

  const filtered = useMemo(() => {
    if (filter === "tous") return devices;
    if (filter === "online") return devices.filter((d) => d.online);
    if (filter === "offline") return devices.filter((d) => !d.online);
    if (filter === "alertes") return devices.filter((d) => d.alerting);
    return devices.filter((d) => d.profile === filter);
  }, [devices, filter]);

  const sparkValues = useMemo(() => {
    return telemetry
      .map((row) => Number(row.value))
      .filter((value) => Number.isFinite(value))
      .reverse();
  }, [telemetry]);

  async function runCmd(cmd: "ping" | "reboot") {
    if (!selected) return;
    setActionBusy(cmd);
    setActionMsg(null);
    try {
      await apiJson(`/api/devices/${encodeURIComponent(selected.id)}/cmd`, {
        method: "POST",
        body: JSON.stringify({ cmd }),
      });
      const msg = cmd === "ping" ? "Ping envoyé" : "Redémarrage demandé";
      setActionMsg(msg);
      showToast("success", msg);
      await reload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Commande refusée";
      setActionMsg(msg);
      showToast("error", "Erreur", msg);
    } finally {
      setActionBusy("");
    }
  }

  async function moveTo(projectId: string) {
    if (!selected || !projectId) return;
    setActionBusy("move");
    setActionMsg(null);
    try {
      const next = await apiJson<Device>(`/api/devices/${encodeURIComponent(selected.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ projectId }),
      });
      setSelected(next);
      setActionMsg(projectId === "prj-lab" ? "Renvoyé au lab." : "Passé en production.");
      await reload();
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : "Déplacement impossible.");
    } finally {
      setActionBusy("");
    }
  }

  async function testUsb() {
    setActionBusy("usb");
    setActionMsg(null);
    try {
      const text = await probeUsbDevice();
      setActionMsg(text);
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : "Test USB impossible.");
    } finally {
      setActionBusy("");
    }
  }

  async function removeSelected() {
    if (!selected) return;
    const label = selected.name || selected.deviceKey;
    if (!confirm(`Supprimer ${label} ? La fiche et son historique seront effacés.`)) return;
    setActionBusy("delete");
    setActionMsg(null);
    try {
      await apiJson(`/api/devices/${encodeURIComponent(selected.id)}`, { method: "DELETE" });
      showToast("success", "Appareil supprimé", `${label} a été retiré de la flotte`);
      setSelected(null);
      await reload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Suppression impossible";
      setActionMsg(msg);
      showToast("error", "Échec suppression", msg);
    } finally {
      setActionBusy("");
    }
  }

  async function runOta() {
    if (!selected) return;
    setActionBusy("ota");
    setActionMsg(null);
    try {
      const result = await apiJson<{ warning?: string | null }>(
        `/api/admin/devices/${encodeURIComponent(selected.id)}/ota`,
        {
          method: "POST",
          body: JSON.stringify({ origin: location.origin, chip: selected.chip }),
        },
      );
      const msg = result.warning || "OTA demandé";
      setActionMsg(msg);
      showToast("success", "Mise à jour OTA", msg);
      await reload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "OTA impossible";
      setActionMsg(msg);
      showToast("error", "Échec OTA", msg);
    } finally {
      setActionBusy("");
    }
  }

  if (guard.loading || (!ready && !guard.denied)) return <Loading label="Lecture des appareils…" />;
  if (guard.denied) return <Locked space="flotte" />;

  const chips: { id: Filter; label: string }[] = [
    { id: "tous", label: "Tous" },
    { id: "online", label: "Online" },
    { id: "offline", label: "Offline" },
    { id: "alertes", label: "Alertes" },
    ...profiles.map((id) => ({ id, label: profileLabel(id) })),
  ];

  return (
    <div class="flex flex-col gap-4 pb-8">
      <Banner message={error} />
      <div class="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <button
            key={chip.id}
            type="button"
            class={`status-pill ${filter === chip.id ? "status-pill-ok" : "status-pill-neutral"}`}
            onClick={() => setFilter(chip.id)}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div class={tileGrid}>
        {filtered.map((device) => {
          const uptime = device.lastSeenAt ? Math.floor((Date.now() - Date.parse(device.lastSeenAt)) / 1000) : undefined;
          return (
            <LiveTile
              key={device.id}
              title={device.name}
              href={`/flotte/${encodeURIComponent(device.id)}`}
              icon={<Cpu size={24} />}
              status={device.online ? "online" : "offline"}
              badge={device.fwVersion || undefined}
              meta={{
                uptime,
                value: profileLabel(device.profile),
              }}
              actions={[
                {
                  label: "OTA",
                  onClick: (e) => {
                    e?.preventDefault();
                    setSelected(device);
                    void runOta();
                  },
                  variant: "primary",
                },
                {
                  label: "Reboot",
                  onClick: (e) => {
                    e?.preventDefault();
                    setSelected(device);
                    void runCmd("reboot");
                  },
                  variant: "ghost",
                },
              ]}
            />
          );
        })}

        <LiveTile
          title="Nouvel ESP"
          href="/flotte/flash"
          icon={<Plus size={28} />}
          variant="add"
        />
      </div>

      {filtered.length === 0 && filter !== "tous" ? (
        <EmptyState
          illustration="devices"
          title="Aucun appareil"
          description={`Aucun appareil ne correspond au filtre "${chips.find(c => c.id === filter)?.label}"`}
          action={{
            label: "Voir tous les appareils",
            onClick: () => setFilter("tous"),
          }}
        />
      ) : null}

      <a class="fab-manual no-print" href="/flotte/flash">
        <Plus size={18} aria-hidden="true" />
        Nouvel ESP
      </a>

      <nav class="mobile-dock no-print lg:hidden" aria-label="Raccourcis flotte">
        <div class="mobile-dock-inner">
          <a class="dock-item is-active" href="/flotte" aria-current="page">
            <Cpu size={18} aria-hidden="true" />
            Appareils
          </a>
          <button class="dock-item" type="button" onClick={() => setFilter("online")}>
            <Wifi size={18} aria-hidden="true" />
            Online
          </button>
          <button class="dock-item" type="button" onClick={() => setFilter("alertes")}>
            <Bell size={18} aria-hidden="true" />
            Alertes
          </button>
          <a class="dock-item" href="/lab">
            <FolderKanban size={18} aria-hidden="true" />
            Lab
          </a>
          <a class="dock-item" href="/accueil">
            <Ellipsis size={18} aria-hidden="true" />
            Plus
          </a>
        </div>
      </nav>

      {selected ? (
        <DetailSheet
          title={selected.name}
          hint={`${selected.deviceKey} · ${profileLabel(selected.profile)}`}
          onClose={() => {
            setSelected(null);
            setActionMsg(null);
          }}
        >
          <div class="flex flex-wrap gap-2">
            <span class={`status-pill ${selected.online ? "status-pill-ok" : "status-pill-bad"}`}>
              {selected.online ? "Online" : "Offline"}
            </span>
            {selected.alerting ? (
              <span class="status-pill status-pill-warn">
                <AlertTriangle size={12} aria-hidden="true" /> Alerte
              </span>
            ) : null}
            <span class="status-pill status-pill-neutral">{relativeSeen(selected.lastSeenAt)}</span>
          </div>

          <p class="text-sm text-base-content/65">
            Firmware {selected.fwVersion || "—"} · cible {selected.latestFirmware}
            {selected.chip ? ` · ${selected.chip}` : ""}
          </p>

          <RadarMap points={pointsFromTelemetry(telemetry)} />

          {sparkValues.length >= 2 ? (
            <div class="surface p-3">
              <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/45">Courbe récente</p>
              <SparkCanvas values={sparkValues} />
            </div>
          ) : null}

          <div class={tileGrid}>
            {telemetry.slice(0, 8).map((row) => (
              <RecordTile
                key={row.id}
                icon={<Activity size={16} aria-hidden="true" />}
                title={row.key}
                hint={`${row.kind} · ${new Date(row.at).toLocaleString("fr-FR")}`}
                value={row.value == null ? "—" : `${row.value}${row.unit ? ` ${row.unit}` : ""}`}
                onClick={() => undefined}
              />
            ))}
          </div>

          {telemetry.length === 0 ? (
            <p class="text-sm text-base-content/55">Pas encore de télémétrie (admin requis pour le détail).</p>
          ) : null}

          {actionMsg ? <p class="text-sm text-base-content/70">{actionMsg}</p> : null}

          <div class="grid grid-cols-3 gap-2">
            <button class="quick-btn quick-btn-ghost" type="button" disabled={actionBusy !== ""} onClick={() => void runCmd("ping")}>
              <Radio size={16} aria-hidden="true" />
              {actionBusy === "ping" ? "…" : "Ping"}
            </button>
            <button class="quick-btn quick-btn-ghost" type="button" disabled={actionBusy !== ""} onClick={() => void runOta()}>
              <RefreshCw size={16} aria-hidden="true" />
              {actionBusy === "ota" ? "…" : "OTA"}
            </button>
            <button class="quick-btn quick-btn-ghost" type="button" disabled={actionBusy !== ""} onClick={() => void runCmd("reboot")}>
              <Power size={16} aria-hidden="true" />
              {actionBusy === "reboot" ? "…" : "Reboot"}
            </button>
          </div>

          <div class="flex flex-wrap gap-2">
            <button class="quick-btn quick-btn-ghost" type="button" disabled={actionBusy !== ""} onClick={() => void moveTo("prj-lab")}>
              {actionBusy === "move" ? "…" : "Renvoyer au lab"}
            </button>
            <a class="quick-btn quick-btn-ghost" href="/projets">
              Choisir une production
            </a>
          </div>
          {!selected.online ? (
            <p class="rounded-2xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
              Hors ligne : le site ne la voit que si elle publie sur le courtier MQTT (présence, version, mesures). Le Wi‑Fi local seul ne suffit pas. Branchez l’USB pour un test direct.
            </p>
          ) : null}
          <button class="quick-btn quick-btn-ghost" type="button" disabled={actionBusy !== ""} onClick={() => void testUsb()}>
            {actionBusy === "usb" ? "Lecture USB…" : "Tester en USB"}
          </button>
          <a class="quick-btn quick-btn-primary" href={`/flotte/flash?device=${encodeURIComponent(selected.id)}`}>
            Flash USB
          </a>
          <button class="quick-btn quick-btn-ghost" type="button" disabled={actionBusy !== ""} onClick={() => void removeSelected()}>
            <Trash2 size={16} aria-hidden="true" />
            {actionBusy === "delete" ? "Suppression…" : "Supprimer"}
          </button>
        </DetailSheet>
      ) : null}
    </div>
  );
}
