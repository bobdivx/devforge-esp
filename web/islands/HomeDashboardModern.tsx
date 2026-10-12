/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { Activity, Radio, Home, FlaskConical, AlertTriangle, TrendingUp, Wifi } from "lucide-preact";
import { LiveTile } from "../components/LiveTile";
import { EmptyState } from "../components/EmptyState";
import { apiJson } from "../lib/spaces";
import { t } from "../i18n";

interface SpaceStats {
  online: number;
  offline: number;
  alerting: number;
  total: number;
}

interface Dashboard {
  production: SpaceStats;
  lab: SpaceStats;
  mqtt: { mqtt: boolean; state: string; host: string };
  homeAssistant: { configured: boolean; ok: boolean; state: string; url: string; version: string };
}

function mqttStatus(state: string): "online" | "offline" | "warning" {
  if (state === "up") return "online";
  if (state === "down" || state === "unreachable") return "offline";
  return "warning";
}

function haStatus(ha: Dashboard["homeAssistant"]): "online" | "offline" | "warning" {
  if (!ha.configured || ha.state === "missing") return "warning";
  if (ha.ok) return "online";
  return "offline";
}

export function HomeDashboardModern() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    try {
      const data = await apiJson<Dashboard>("/api/dashboard");
      setDashboard(data);
    } catch (err) {
      console.error("Erreur chargement dashboard:", err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, []);

  if (loading) {
    return (
      <div class="flex items-center justify-center py-12">
        <span class="loading loading-spinner loading-lg"></span>
      </div>
    );
  }

  if (!dashboard) {
    return (
      <EmptyState
        icon={<AlertTriangle size={64} />}
        title={t("homeDashboardModern.loading_error")}
        description={t("homeDashboardModern.couldn_t_load_dashboard")}
        action={{ label: t("common.try_again"), onClick: load }}
      />
    );
  }

  const { production, lab, mqtt, homeAssistant } = dashboard;

  return (
    <div class="flex flex-col gap-6">
      {/* Vue d'ensemble */}
      <div>
        <h2 class="mb-4 text-lg font-semibold">{t("homeDashboardModern.overview")}</h2>
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <LiveTile
            title="Production"
            icon={<Home size={28} />}
            status={production.alerting > 0 ? "warning" : production.online > 0 ? "online" : "idle"}
            badge={production.alerting > 0 ? `${production.alerting} alerte(s)` : undefined}
            meta={{ value: `${production.online}/${production.total}` }}
            href="/prod"
          >
            <div class="text-xs text-base-content/60">
              {t("homeDashboardModern.online_offline", { online: production.online, offline: production.offline })}
            </div>
          </LiveTile>

          <LiveTile
            title="Lab"
            icon={<FlaskConical size={28} />}
            status={lab.online > 0 ? "online" : "idle"}
            meta={{ value: `${lab.online}/${lab.total}` }}
            href="/lab"
          >
            <div class="text-xs text-base-content/60">
              {t("homeDashboardModern.online_offline", { online: lab.online, offline: lab.offline })}
            </div>
          </LiveTile>

          <LiveTile
            title={t("common.mqtt_broker")}
            icon={<Radio size={28} />}
            status={mqttStatus(mqtt.state)}
            meta={{ value: mqtt.state === "up" ? t("common.online") : t("homeDashboardModern.offline") }}
          >
            <div class="text-xs text-base-content/60">
              {mqtt.host}
            </div>
          </LiveTile>

          <LiveTile
            title="Home Assistant"
            icon={<Home size={28} />}
            status={haStatus(homeAssistant)}
            meta={{
              value: homeAssistant.ok
                ? t("common.connected")
                : !homeAssistant.configured
                  ? t("homeDashboardModern.not_configured")
                  : t("homeDashboardModern.error"),
            }}
            href="/admin/home-assistant"
          >
            {homeAssistant.version ? (
              <div class="text-xs text-base-content/60">{homeAssistant.version}</div>
            ) : null}
          </LiveTile>
        </div>
      </div>

      {/* Actions rapides */}
      <div>
        <h2 class="mb-4 text-lg font-semibold">{t("homeDashboardModern.quick_actions")}</h2>
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <LiveTile
            title={t("homeDashboardModern.create_device")}
            icon={<Activity size={28} />}
            href="/appareils/flash"
            variant="compact"
          >
            <p class="text-sm text-base-content/65">
              {t("homeDashboardModern.flash_set_up_new_esp32")}
            </p>
          </LiveTile>

          <LiveTile
            title={t("common.esphome_catalog_2")}
            icon={<TrendingUp size={28} />}
            href="/catalogue"
            variant="compact"
          >
            <p class="text-sm text-base-content/65">
              {t("homeDashboardModern.786_off_shelf_devices_ready")}
            </p>
          </LiveTile>

          <LiveTile
            title={t("homeDashboardModern.all_devices")}
            icon={<Wifi size={28} />}
            href="/appareils"
            variant="compact"
          >
            <p class="text-sm text-base-content/65">
              {t("homeDashboardModern.manage_all_devices")}
            </p>
          </LiveTile>
        </div>
      </div>

      {/* Alertes */}
      {production.alerting > 0 ? (
        <div class="alert alert-warning">
          <AlertTriangle size={20} />
          <span>
            <strong>{production.alerting} {t("homeDashboardModern.device")}</strong> {t("homeDashboardModern.need_your_attention")}
          </span>
          <a href="/prod" class="btn btn-sm btn-ghost">
            {t("common.show")}
          </a>
        </div>
      ) : null}
    </div>
  );
}
