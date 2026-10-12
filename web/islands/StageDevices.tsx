/** @jsxImportSource preact */
/**
 * Pages /prod et /lab : grille des appareils du stage (LiveTile, tuile radar réduite pour un radar en
 * ligne), tuile « + » en premier qui lance l'assistant dans ce stage. Même source (/api/devices et
 * /api/projects) et même règle (web/lib/stages.ts) que le compteur de l'accueil.
 */
import { useEffect, useState } from "preact/hooks";
import { Activity, Plus, Wifi } from "lucide-preact";
import { LiveTile } from "../components/LiveTile";
import { RadarLiveTile } from "./RadarLiveTile";
import { apiJson } from "../lib/spaces";
import { DEVICE_PROFILES } from "../lib/esp-wiring";
import { normalizeDeviceList, presenceLabel, presenceOf, type FleetDevice } from "../lib/fleet";
import { devicesInStage, normalizeProjectList, stageSummary, type Stage, type StageProject } from "../lib/stages";
import { t } from "../i18n";

type Device = FleetDevice & { chip?: string; profile?: string; lastSeenAt?: string | null };

function profileLabel(id = ""): string {
  return DEVICE_PROFILES.find((item) => item.id === id)?.title ?? (id || t("stageDevices.device"));
}

export function StageDevices({ stage }: { stage: Stage }) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [projects, setProjects] = useState<StageProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const [list, projs] = await Promise.all([apiJson<unknown>("/api/devices"), apiJson<unknown>("/api/projects")]);
      setDevices(normalizeDeviceList<Device>(list));
      setProjects(normalizeProjectList(projs));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.couldn_t_load_devices"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, [stage]);

  if (loading) {
    return (
      <div class="flex items-center justify-center py-12">
        <span class="loading loading-spinner loading-lg" />
      </div>
    );
  }

  const list = devicesInStage(devices, projects, stage);
  const stats = stageSummary(devices, projects, stage);
  const label = stage === "lab" ? t("stageDevices.lab") : t("stageDevices.production");

  return (
    <div class="flex flex-col gap-5">
      {error ? (
        <div class="rounded-2xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error" role="alert">
          {error}
        </div>
      ) : null}
      <p class="text-sm text-base-content/65" data-stage-count={stats.total}>
        {stats.total === 0
          ? t("stageDevices.no_devices_yet", { label })
          : t("stageDevices.online", { total: stats.total, p1: stats.total > 1 ? "s" : "", label, online: stats.online, p4: stats.alerting ? t("stageDevices.alerting", { alerting: stats.alerting }) : "" })}
      </p>
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <LiveTile
          title={t("common.add_device")}
          icon={<Plus size={32} />}
          variant="add"
          href={`/appareils/flash?stage=${stage}`}
        />
        {list.map((device) => {
          const presence = presenceOf(device);
          const seen = device.lastSeenAt || device.heartbeatAt || device.ipSeenAt || null;
          return [
            <LiveTile
              key={device.id}
              title={device.name}
              href={`/appareils/fiche?id=${encodeURIComponent(device.id)}`}
              icon={presence ? <Wifi size={24} /> : <Activity size={24} />}
              status={presence ? "online" : "offline"}
              badge={device.alerting ? t("stageDevices.alert") : undefined}
              meta={{ value: profileLabel(device.profile), lastSeen: seen ? new Date(seen) : undefined }}
            >
              <div class="flex flex-col gap-1 text-xs text-base-content/60">
                <div>
                  {device.chip || "—"}
                  {device.ip ? ` · ${device.ip}` : ""}
                </div>
                <div>{presence ? presenceLabel(presence) : t("stageDevices.offline")}</div>
              </div>
            </LiveTile>,
            device.profile === "radar" && presence ? <RadarLiveTile key={`${device.id}-radar`} deviceId={device.id} /> : null,
          ];
        })}
      </div>
    </div>
  );
}
