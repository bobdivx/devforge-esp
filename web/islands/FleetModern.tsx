/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { Plus, Wifi, Activity, AlertTriangle, Search } from "lucide-preact";
import { LiveTile } from "../components/LiveTile";
import { RadarLiveTile } from "./RadarLiveTile";
import { EmptyState } from "../components/EmptyState";
import { apiJson } from "../lib/spaces";
import { DEVICE_PROFILES } from "../lib/esp-wiring";
import { fleetStats, normalizeDeviceList, presenceLabel, presenceOf, type FleetDevice } from "../lib/fleet";
import { t } from "../i18n";

type Device = FleetDevice & { chip: string; profile: string; lastSeenAt: string | null };

interface FleetStats {
  total: number;
  online: number;
  offline: number;
}

type FilterMode = "all" | "online" | "offline" | "alerts";

function profileLabel(id: string): string {
  return DEVICE_PROFILES.find((item) => item.id === id)?.title ?? id;
}

function relativeSeen(value: string | null): string {
  if (!value) return t("fleetModern.never_seen");
  const ms = Date.now() - Date.parse(value);
  if (!Number.isFinite(ms) || ms < 0) return t("fleetModern.just_now");
  if (ms < 60_000) return t("fleetModern.just_now");
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)} h`;
  return `${Math.floor(ms / 86_400_000)} j`;
}

export function FleetModern() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [stats, setStats] = useState<FleetStats>({ total: 0, online: 0, offline: 0 });
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      // GET /api/devices renvoie directement un tableau (listDevices).
      const list = normalizeDeviceList<Device>(await apiJson<unknown>("/api/devices"));
      setDevices(list);
      setStats(fleetStats(list));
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
  }, []);

  const filtered = devices.filter((d) => {
    if (search) {
      const term = search.toLowerCase();
      if (!d.name.toLowerCase().includes(term) && !d.deviceKey.toLowerCase().includes(term)) {
        return false;
      }
    }
    if (filter === "online") return presenceOf(d) !== null;
    if (filter === "offline") return presenceOf(d) === null;
    if (filter === "alerts") return d.alerting;
    return true;
  });

  if (loading) {
    return (
      <div class="flex items-center justify-center py-12">
        <span class="loading loading-spinner loading-lg"></span>
      </div>
    );
  }

  return (
    <div class="flex flex-col gap-6">
      {error ? (
        <div class="rounded-2xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error" role="alert">
          {error}
        </div>
      ) : null}
      {/* Stats */}
      <div class="grid gap-4 sm:grid-cols-3">
        <div class="stats shadow">
          <div class="stat">
            <div class="stat-title">Total</div>
            <div class="stat-value text-primary">{stats.total}</div>
          </div>
        </div>
        <div class="stats shadow">
          <div class="stat">
            <div class="stat-title">{t("common.online")}</div>
            <div class="stat-value text-success">{stats.online}</div>
          </div>
        </div>
        <div class="stats shadow">
          <div class="stat">
            <div class="stat-title">{t("fleetModern.offline")}</div>
            <div class="stat-value text-base-300">{stats.offline}</div>
          </div>
        </div>
      </div>

      {/* Filtres */}
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label class="input input-bordered flex flex-1 items-center gap-2">
          <Search size={18} />
          <input
            type="text"
            class="grow"
            placeholder={t("fleetModern.search")}
            value={search}
            onInput={(e) => setSearch((e.currentTarget as HTMLInputElement).value)}
          />
        </label>
        <div class="join">
          <button
            class={`btn join-item ${filter === "all" ? "btn-active" : ""}`}
            onClick={() => setFilter("all")}
          >
            {t("common.all")}
          </button>
          <button
            class={`btn join-item ${filter === "online" ? "btn-active" : ""}`}
            onClick={() => setFilter("online")}
          >
            {t("common.online")}
          </button>
          <button
            class={`btn join-item ${filter === "offline" ? "btn-active" : ""}`}
            onClick={() => setFilter("offline")}
          >
            {t("fleetModern.offline")}
          </button>
        </div>
      </div>

      {/* Grille devices */}
      {filtered.length === 0 && devices.length > 0 ? (
        <EmptyState
          icon={<Search size={64} />}
          title={t("common.no_devices_found")}
          description={t("fleetModern.try_another_search_change_your")}
        />
      ) : (
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {/* Tuile + */}
          <LiveTile
            title={t("common.add_device")}
            icon={<Plus size={32} />}
            variant="add"
            href="/appareils/flash"
          />

          {/* Devices */}
          {filtered.map((device) => {
            const presence = presenceOf(device);
            const seen = device.lastSeenAt || device.heartbeatAt || device.ipSeenAt || null;
            return [
              <LiveTile
                key={device.id}
                title={device.name}
                href={`/appareils/fiche?id=${encodeURIComponent(device.id)}`}
                icon={presence ? <Wifi size={24} /> : <Activity size={24} />}
                status={presence ? "online" : "offline"}
                badge={device.alerting ? t("fleetModern.alert") : undefined}
                meta={{
                  value: profileLabel(device.profile),
                  lastSeen: seen ? new Date(seen) : undefined,
                }}
              >
                <div class="flex flex-col gap-1 text-xs text-base-content/60">
                  <div>
                    {device.chip || "—"}
                    {device.ip ? ` · ${device.ip}` : ""}
                  </div>
                  <div>
                    {presence ? presenceLabel(presence) : t("fleetModern.offline")} · {relativeSeen(seen)}
                  </div>
                </div>
              </LiveTile>,
              // Radar en ligne sous ESPHome : tuile réduite du plan radar en direct (rien sinon).
              device.profile === "radar" && presence ? <RadarLiveTile key={`${device.id}-radar`} deviceId={device.id} /> : null,
            ];
          })}
        </div>
      )}
    </div>
  );
}
