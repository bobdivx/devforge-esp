/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { Activity, Radio, Home, FlaskConical, AlertTriangle, TrendingUp, Wifi } from "lucide-preact";
import { LiveTile } from "../components/LiveTile";
import { EmptyState } from "../components/EmptyState";
import { apiJson } from "../lib/spaces";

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
        title="Erreur de chargement"
        description="Impossible de charger le tableau de bord"
        action={{ label: "Réessayer", onClick: load }}
      />
    );
  }

  const { production, lab, mqtt, homeAssistant } = dashboard;

  return (
    <div class="flex flex-col gap-6">
      {/* Vue d'ensemble */}
      <div>
        <h2 class="mb-4 text-lg font-semibold">Vue d'ensemble</h2>
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <LiveTile
            title="Production"
            icon={<Home size={28} />}
            status={production.alerting > 0 ? "warning" : production.online > 0 ? "online" : "idle"}
            badge={production.alerting > 0 ? `${production.alerting} alerte(s)` : undefined}
            meta={{ value: `${production.online}/${production.total}` }}
            href="/projets"
          >
            <div class="text-xs text-base-content/60">
              {production.online} en ligne · {production.offline} hors ligne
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
              {lab.online} en ligne · {lab.offline} hors ligne
            </div>
          </LiveTile>

          <LiveTile
            title="Courtier MQTT"
            icon={<Radio size={28} />}
            status={mqttStatus(mqtt.state)}
            meta={{ value: mqtt.state === "up" ? "En ligne" : "Hors ligne" }}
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
                ? "Connecté"
                : !homeAssistant.configured
                  ? "Non configuré"
                  : "Erreur",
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
        <h2 class="mb-4 text-lg font-semibold">Actions rapides</h2>
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <LiveTile
            title="Créer un appareil"
            icon={<Activity size={28} />}
            href="/appareils/flash"
            variant="compact"
          >
            <p class="text-sm text-base-content/65">
              Flasher ou configurer un nouveau ESP32/ESP8266
            </p>
          </LiveTile>

          <LiveTile
            title="Catalogue ESPHome"
            icon={<TrendingUp size={28} />}
            href="/catalogue"
            variant="compact"
          >
            <p class="text-sm text-base-content/65">
              786+ appareils du commerce prêts à flasher
            </p>
          </LiveTile>

          <LiveTile
            title="Tous les appareils"
            icon={<Wifi size={28} />}
            href="/appareils"
            variant="compact"
          >
            <p class="text-sm text-base-content/65">
              Gérer tous les appareils
            </p>
          </LiveTile>
        </div>
      </div>

      {/* Alertes */}
      {production.alerting > 0 ? (
        <div class="alert alert-warning">
          <AlertTriangle size={20} />
          <span>
            <strong>{production.alerting} appareil(s)</strong> nécessitent votre attention
          </span>
          <a href="/projets" class="btn btn-sm btn-ghost">
            Voir
          </a>
        </div>
      ) : null}
    </div>
  );
}
