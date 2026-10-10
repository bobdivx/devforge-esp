/** @jsxImportSource preact */
import { Activity, AlertCircle, Radio, RefreshCw, Power, Wifi, Zap } from "lucide-preact";
import { useEffect, useState, useRef } from "preact/hooks";
import {
  EspNativeClient,
  type EspStatus,
  type EspSensor,
  type EspLogEntry,
  formatUptime,
  formatSignalQuality,
} from "../lib/esp-native-api";

interface LiveDeskProps {
  deviceId: string;
  localUrl: string;
  deviceToken: string;
}

export function LiveDesk({ deviceId, localUrl, deviceToken }: LiveDeskProps) {
  const [client, setClient] = useState<EspNativeClient | null>(null);
  const [status, setStatus] = useState<EspStatus | null>(null);
  const [sensors, setSensors] = useState<EspSensor[]>([]);
  const [logs, setLogs] = useState<EspLogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [polling, setPolling] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const logsEndRef = useRef<HTMLDivElement>(null);

  // Initialisation du client
  useEffect(() => {
    if (!localUrl) {
      setError("Aucune adresse locale configurée. Ajoutez-la dans Réglages.");
      setLoading(false);
      return;
    }

    const apiClient = new EspNativeClient(localUrl, deviceToken);
    setClient(apiClient);

    // Test de connexion initial
    void (async () => {
      try {
        const isAvailable = await apiClient.probe();
        if (!isAvailable) {
          setError("ESP injoignable. Vérifiez l'adresse et que l'ESP est sur le même réseau.");
          setLoading(false);
          return;
        }

        const espStatus = await apiClient.getStatus();
        setStatus(espStatus);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Erreur de connexion");
      } finally {
        setLoading(false);
      }
    })();
  }, [localUrl, deviceToken]);

  // Polling des capteurs
  useEffect(() => {
    if (!client || !polling) return;

    const stopPolling = client.startPolling(3000, (newSensors) => {
      setSensors(newSensors);
    });

    return stopPolling;
  }, [client, polling]);

  // WebSocket logs
  useEffect(() => {
    if (!client) return;

    const unsubscribe = client.connectLogs(
      (entry) => {
        setLogs((prev) => {
          const next = [...prev, entry];
          if (next.length > 50) next.shift();
          return next;
        });
      },
      (err) => {
        console.error("Erreur WebSocket logs:", err);
      },
    );

    // Charger les logs initiaux
    void (async () => {
      try {
        const { logs: initialLogs } = await client.getLogs();
        setLogs(initialLogs);
      } catch (err) {
        console.error("Erreur chargement logs:", err);
      }
    })();

    return unsubscribe;
  }, [client]);

  // Auto-scroll logs
  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  // Commandes
  async function executeCommand(cmd: () => Promise<void>, label: string) {
    setBusy(label);
    setMsg(null);
    try {
      await cmd();
      setMsg(`${label} réussi`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : `Erreur ${label}`);
    } finally {
      setBusy("");
    }
  }

  async function handlePing() {
    if (!client) return;
    await executeCommand(async () => {
      await client.ping();
    }, "Ping");
  }

  async function handleReadSensors() {
    if (!client) return;
    await executeCommand(async () => {
      await client.readSensors();
      const { sensors: newSensors } = await client.getSensors();
      setSensors(newSensors);
    }, "Lecture");
  }

  async function handleReboot() {
    if (!client) return;
    if (!confirm("Redémarrer l'ESP ? Il sera hors ligne quelques secondes.")) return;
    await executeCommand(async () => {
      await client.reboot();
    }, "Reboot");
  }

  async function handleToggle() {
    if (!client) return;
    await executeCommand(async () => {
      await client.toggle();
    }, "Toggle");
  }

  async function refreshStatus() {
    if (!client) return;
    try {
      const espStatus = await client.getStatus();
      setStatus(espStatus);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur refresh");
    }
  }

  if (loading) {
    return (
      <div class="flex items-center justify-center p-8">
        <span class="loading loading-spinner loading-lg" />
        <p class="ml-3 text-sm">Connexion à l'ESP...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div class="surface flex flex-col gap-3 p-4">
        <div class="flex items-center gap-2 text-error">
          <AlertCircle size={20} aria-hidden="true" />
          <h3 class="font-semibold">API Native indisponible</h3>
        </div>
        <p class="text-sm text-base-content/70">{error}</p>
        <p class="text-xs text-base-content/55">
          L'ESP doit être flashé avec le firmware v2.0+ qui intègre l'API native.
          Assurez-vous également que l'adresse locale est correcte et que l'ESP est allumé.
        </p>
        <button class="btn btn-primary btn-sm w-fit" type="button" onClick={() => window.location.reload()}>
          Réessayer
        </button>
      </div>
    );
  }

  const signal = status ? formatSignalQuality(status.wifi_rssi) : null;

  return (
    <div class="flex flex-col gap-4">
      {/* Statut ESP */}
      {status ? (
        <div class="surface p-4">
          <div class="mb-3 flex items-center justify-between">
            <h3 class="font-display text-lg font-bold">État de l'ESP</h3>
            <button
              class="btn btn-ghost btn-sm"
              type="button"
              onClick={() => void refreshStatus()}
            >
              <RefreshCw size={16} aria-hidden="true" />
            </button>
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <div class="flex items-center gap-3">
              <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-success/15">
                <Wifi size={20} class="text-success" aria-hidden="true" />
              </div>
              <div>
                <p class="text-xs text-base-content/55">Wi-Fi</p>
                <p class="font-semibold">{status.wifi_ssid}</p>
                <p class="text-xs text-base-content/65">{signal?.label} ({status.wifi_rssi} dBm)</p>
              </div>
            </div>

            <div class="flex items-center gap-3">
              <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15">
                <Activity size={20} class="text-primary" aria-hidden="true" />
              </div>
              <div>
                <p class="text-xs text-base-content/55">Uptime</p>
                <p class="font-semibold">{formatUptime(status.uptime_ms)}</p>
                <p class="text-xs text-base-content/65">{status.chip} · FW {status.fw_version}</p>
              </div>
            </div>
          </div>

          <div class="mt-3 flex flex-wrap gap-2">
            <span class="status-pill status-pill-ok">
              API Native {status.native_api ? "✓" : "✗"}
            </span>
            <span class={`status-pill ${status.mqtt_connected ? "status-pill-ok" : "status-pill-neutral"}`}>
              MQTT {status.mqtt_enabled ? (status.mqtt_connected ? "✓" : "○") : "désactivé"}
            </span>
            <span class="status-pill status-pill-neutral">
              RAM {Math.floor(status.free_heap / 1024)} KB
            </span>
          </div>
        </div>
      ) : null}

      {/* Commandes rapides */}
      <div class="surface p-4">
        <h3 class="mb-3 font-display text-lg font-bold">Commandes</h3>
        <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <button
            class="btn btn-primary min-h-12"
            type="button"
            disabled={busy !== ""}
            onClick={() => void handlePing()}
          >
            <Radio size={16} aria-hidden="true" />
            {busy === "Ping" ? "..." : "Ping"}
          </button>
          <button
            class="btn btn-ghost min-h-12"
            type="button"
            disabled={busy !== ""}
            onClick={() => void handleReadSensors()}
          >
            <RefreshCw size={16} aria-hidden="true" />
            {busy === "Lecture" ? "..." : "Lire"}
          </button>
          <button
            class="btn btn-ghost min-h-12"
            type="button"
            disabled={busy !== ""}
            onClick={() => void handleToggle()}
          >
            <Zap size={16} aria-hidden="true" />
            {busy === "Toggle" ? "..." : "Toggle"}
          </button>
          <button
            class="btn btn-ghost min-h-12"
            type="button"
            disabled={busy !== ""}
            onClick={() => void handleReboot()}
          >
            <Power size={16} aria-hidden="true" />
            {busy === "Reboot" ? "..." : "Reboot"}
          </button>
        </div>
        {msg ? <p class="mt-2 text-sm text-base-content/70">{msg}</p> : null}
      </div>

      {/* Capteurs en temps réel */}
      <div class="surface p-4">
        <div class="mb-3 flex items-center justify-between">
          <h3 class="font-display text-lg font-bold">Capteurs</h3>
          <label class="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              class="toggle toggle-sm toggle-primary"
              checked={polling}
              onChange={(e) => setPolling((e.currentTarget as HTMLInputElement).checked)}
            />
            <span class="text-xs">Polling 3s</span>
          </label>
        </div>

        {sensors.length === 0 ? (
          <p class="text-sm text-base-content/55">
            Aucun capteur détecté. Lancez une lecture pour rafraîchir.
          </p>
        ) : (
          <div class="grid gap-2 sm:grid-cols-2">
            {sensors.map((sensor) => (
              <div
                key={sensor.id}
                class="flex items-center justify-between rounded-xl border border-base-300/70 bg-base-100 p-3"
              >
                <div>
                  <p class="text-sm font-semibold">{sensor.name}</p>
                  <p class="text-xs text-base-content/55">{sensor.type} · {sensor.id}</p>
                </div>
                <div class="text-right">
                  <p class="font-display text-lg font-bold">
                    {sensor.value.toFixed(2)} {sensor.unit}
                  </p>
                  <p class="text-xs text-base-content/55">
                    {new Date(sensor.last_read_ms).toLocaleTimeString("fr-FR")}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Logs en temps réel */}
      <div class="surface p-4">
        <h3 class="mb-3 font-display text-lg font-bold">Logs temps réel</h3>
        <div class="max-h-80 overflow-y-auto rounded-xl border border-base-300/70 bg-base-100 p-3 font-mono text-xs">
          {logs.length === 0 ? (
            <p class="text-base-content/55">Aucun log pour l'instant...</p>
          ) : (
            logs.map((entry, index) => (
              <div key={`${entry.ts}-${index}`} class="mb-1">
                <span class="text-base-content/45">{new Date(entry.ts).toLocaleTimeString("fr-FR")}</span>
                <span
                  class={`ml-2 ${
                    entry.level === "ERROR"
                      ? "text-error"
                      : entry.level === "WARN"
                        ? "text-warning"
                        : "text-base-content/70"
                  }`}
                >
                  [{entry.level}]
                </span>
                <span class="ml-2 text-base-content/85">{entry.msg}</span>
              </div>
            ))
          )}
          <div ref={logsEndRef} />
        </div>
      </div>
    </div>
  );
}
