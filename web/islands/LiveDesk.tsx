/** @jsxImportSource preact */
import { Activity, AlertCircle, Power, Radio, RefreshCw, Search, Wifi } from "lucide-preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { formatSignalQuality, formatUptime, type EspSensor, type EspStatus } from "../lib/esp-native-api";
import { detectDevice, nativeCall, VIA_LABEL, type DetectAttempt } from "../lib/device-native";
import { apiJson } from "../lib/spaces";
import { t, formatFixed } from "../i18n";

interface LiveDeskProps {
  deviceId: string;
  deviceKey: string;
  localUrl: string;
  localUrlAuto?: boolean;
  /** Appelé quand une adresse a été trouvée et enregistrée (la fiche se recharge). */
  onAddress?: () => void;
}

type Phase = "idle" | "connecting" | "ok" | "unreachable" | "no-address";

function hostOf(url: string): string {
  try {
    return new URL(/^[a-z]+:\/\//i.test(url) ? url : `http://${url}`).hostname;
  } catch {
    return url;
  }
}

/**
 * Onglet Live : statut et capteurs lus sur l'API HTTP native de la carte, via le relais serveur
 * (IP privées seulement). Sans adresse connue : « Détecter automatiquement ».
 */
export function LiveDesk({ deviceId, deviceKey, localUrl, localUrlAuto, onAddress }: LiveDeskProps) {
  const [phase, setPhase] = useState<Phase>(localUrl ? "connecting" : "no-address");
  const [status, setStatus] = useState<EspStatus | null>(null);
  const [sensors, setSensors] = useState<EspSensor[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [polling, setPolling] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [tried, setTried] = useState<DetectAttempt[]>([]);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function connect() {
    if (!localUrl) {
      setPhase("no-address");
      return;
    }
    setPhase("connecting");
    try {
      const next = await nativeCall<EspStatus>(deviceId, "/api/status");
      if (!alive.current) return;
      setStatus(next);
      setError(null);
      setPhase("ok");
      const list = await nativeCall<{ sensors?: EspSensor[] }>(deviceId, "/api/sensors").catch(() => null);
      if (alive.current && list?.sensors) setSensors(list.sensors);
    } catch (err) {
      if (!alive.current) return;
      setError(err instanceof Error ? err.message : t("common.board_unreachable"));
      setPhase("unreachable");
    }
  }

  useEffect(() => {
    void connect();
  }, [deviceId, localUrl]);

  useEffect(() => {
    if (phase !== "ok" || !polling) return;
    const timer = window.setInterval(() => {
      void nativeCall<{ sensors?: EspSensor[] }>(deviceId, "/api/sensors")
        .then((list) => {
          if (alive.current && list?.sensors) setSensors(list.sensors);
        })
        .catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [phase, polling, deviceId]);

  async function detect(address?: string) {
    setBusy("detect");
    setMsg(null);
    setTried([]);
    try {
      const result = await detectDevice(deviceId, address);
      if (!alive.current) return;
      setTried(result.tried || []);
      if (result.ok && result.ip) {
        setMsg(t("liveDesk.board_found_at_address_saved", { ip: result.ip, p1: VIA_LABEL[result.via || ""] || result.via }));
        setManual("");
        onAddress?.();
        if (result.localUrl === localUrl) void connect();
      } else {
        setMsg(t("liveDesk.board_not_found_server_local"));
      }
    } catch (err) {
      setMsg(err instanceof Error ? err.message : t("common.detection_failed"));
    } finally {
      setBusy("");
    }
  }

  async function mqttCmd(cmd: string, label: string) {
    if (cmd === "reboot" && !confirm(t("liveDesk.reboot_esp_ll_offline_few"))) return;
    setBusy(cmd);
    setMsg(null);
    try {
      await apiJson(`/api/devices/${encodeURIComponent(deviceId)}/cmd`, { method: "POST", body: JSON.stringify({ cmd }) });
      setMsg(t("liveDesk.sent_over_mqtt", { label }));
      if (cmd === "read") window.setTimeout(() => void connect(), 1500);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : t("liveDesk.refused", { label }));
    } finally {
      setBusy("");
    }
  }

  if (phase === "connecting") {
    return (
      <div class="surface flex items-center gap-3 p-6">
        <span class="loading loading-spinner loading-md" />
        <p class="text-sm">{t("liveDesk.connecting_board_through_server", { p0: hostOf(localUrl) })}</p>
      </div>
    );
  }

  if (phase === "no-address" || phase === "unreachable") {
    const missing = phase === "no-address";
    return (
      <div class="surface flex flex-col gap-3 p-4">
        <div class={`flex items-center gap-2 ${missing ? "text-base-content" : "text-error"}`}>
          <AlertCircle size={20} aria-hidden="true" />
          <h3 class="font-semibold">{missing ? t("liveDesk.board_address_still_unknown") : t("liveDesk.board_unreachable_at", { p0: hostOf(localUrl) })}</h3>
        </div>
        <p class="text-sm text-base-content/70">
          {missing
            ? t("liveDesk.devforge_firmware_2_3_reports")
            : t("liveDesk.server_relays_board_local_api", { p0: error || t("liveDesk.no_response") })}
          <code class="rounded bg-base-200 px-1">{deviceKey}.local</code> (mDNS).
        </p>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-primary min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void detect()}>
            {busy === "detect" ? <span class="loading loading-spinner loading-sm" /> : <Search size={16} aria-hidden="true" />}
            {t("common.detect_automatically")}
          </button>
          {!missing ? (
            <button class="btn btn-ghost min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void connect()}>
              <RefreshCw size={16} aria-hidden="true" /> {t("common.try_again")}
            </button>
          ) : null}
        </div>
        {msg ? <p class="text-sm text-base-content/70">{msg}</p> : null}
        {tried.length ? (
          <ul class="text-xs text-base-content/60">
            {tried.map((t) => (
              <li key={t.host}>
                {t.host}
                {t.ip && t.ip !== t.host ? ` → ${t.ip}` : ""} · {VIA_LABEL[t.via] || t.via} : {t.result}
              </li>
            ))}
          </ul>
        ) : null}
        <details class="text-sm">
          <summary class="cursor-pointer text-base-content/60">{t("liveDesk.i_know_board_ip")}</summary>
          <form
            class="mt-2 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (manual.trim()) void detect(manual.trim());
            }}
          >
            <input
              class="input input-bordered min-h-11 flex-1 rounded-2xl font-mono"
              placeholder="10.1.0.60"
              value={manual}
              onInput={(e) => setManual((e.currentTarget as HTMLInputElement).value)}
              aria-label={t("liveDesk.board_ip_address")}
            />
            <button class="btn btn-ghost min-h-11 rounded-2xl" type="submit" disabled={busy !== "" || !manual.trim()}>
              {t("liveDesk.check_save")}
            </button>
          </form>
        </details>
        {!missing && localUrlAuto ? <p class="text-xs text-base-content/50">{t("liveDesk.address_filled_automatically_from_ip")}</p> : null}
      </div>
    );
  }

  const signal = status ? formatSignalQuality(status.wifi_rssi) : null;
  return (
    <div class="flex flex-col gap-4">
      {status ? (
        <div class="surface p-4">
          <div class="mb-3 flex items-center justify-between">
            <h3 class="font-display text-lg font-bold">{t("liveDesk.esp_status")}</h3>
            <button class="btn btn-ghost btn-sm" type="button" aria-label={t("liveDesk.refresh")} onClick={() => void connect()}>
              <RefreshCw size={16} aria-hidden="true" />
            </button>
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <div class="flex items-center gap-3">
              <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-success/15">
                <Wifi size={20} class="text-success" aria-hidden="true" />
              </div>
              <div>
                <p class="text-xs text-base-content/55">Wi‑Fi · {status.wifi_ip || hostOf(localUrl)}</p>
                <p class="font-semibold">{status.wifi_ssid}</p>
                <p class="text-xs text-base-content/65">
                  {signal?.label} ({status.wifi_rssi} dBm)
                </p>
              </div>
            </div>
            <div class="flex items-center gap-3">
              <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15">
                <Activity size={20} class="text-primary" aria-hidden="true" />
              </div>
              <div>
                <p class="text-xs text-base-content/55">Uptime</p>
                <p class="font-semibold">{formatUptime(status.uptime_ms)}</p>
                <p class="text-xs text-base-content/65">
                  {status.chip} · FW {status.fw_version}
                </p>
              </div>
            </div>
          </div>
          <div class="mt-3 flex flex-wrap gap-2">
            <span class="status-pill status-pill-ok">{t("liveDesk.native_api")}</span>
            <span class={`status-pill ${status.mqtt_connected ? "status-pill-ok" : "status-pill-neutral"}`}>
              MQTT {status.mqtt_connected ? "✓" : "○"}
            </span>
            <span class="status-pill status-pill-neutral">{t("liveDesk.ram_kb", { p0: Math.floor(status.free_heap / 1024) })}</span>
          </div>
        </div>
      ) : null}

      <div class="surface p-4">
        <h3 class="mb-3 font-display text-lg font-bold">{t("liveDesk.commands")}</h3>
        <div class="grid grid-cols-3 gap-2">
          <button class="btn btn-primary min-h-12" type="button" disabled={busy !== ""} onClick={() => void mqttCmd("ping", "Ping")}>
            <Radio size={16} aria-hidden="true" /> {busy === "ping" ? "…" : "Ping"}
          </button>
          <button class="btn btn-ghost min-h-12" type="button" disabled={busy !== ""} onClick={() => void mqttCmd("read", t("liveDesk.reading"))}>
            <RefreshCw size={16} aria-hidden="true" /> {busy === "read" ? "…" : t("liveDesk.read")}
          </button>
          <button class="btn btn-ghost min-h-12" type="button" disabled={busy !== ""} onClick={() => void mqttCmd("reboot", "Reboot")}>
            <Power size={16} aria-hidden="true" /> {busy === "reboot" ? "…" : "Reboot"}
          </button>
        </div>
        {msg ? <p class="mt-2 text-sm text-base-content/70">{msg}</p> : null}
      </div>

      <div class="surface p-4">
        <div class="mb-3 flex items-center justify-between">
          <h3 class="font-display text-lg font-bold">{t("liveDesk.sensors")}</h3>
          <label class="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              class="toggle toggle-sm toggle-primary"
              checked={polling}
              onChange={(e) => setPolling((e.currentTarget as HTMLInputElement).checked)}
            />
            <span class="text-xs">{t("liveDesk.refresh_every_3")}</span>
          </label>
        </div>
        {sensors.length === 0 ? (
          <p class="text-sm text-base-content/55">{t("liveDesk.no_sensors_exposed_by_native")}</p>
        ) : (
          <div class="grid gap-2 sm:grid-cols-2">
            {sensors.map((sensor) => (
              <div key={sensor.id} class="flex items-center justify-between rounded-xl border border-base-300/70 bg-base-100 p-3">
                <div>
                  <p class="text-sm font-semibold">{sensor.name}</p>
                  <p class="text-xs text-base-content/55">
                    {sensor.type} · {sensor.id}
                  </p>
                </div>
                <p class="font-display text-lg font-bold">
                  {Number.isFinite(Number(sensor.value)) ? formatFixed(Number(sensor.value), 2) : "—"} {sensor.unit}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
