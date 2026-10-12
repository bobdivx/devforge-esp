/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { ESP32_DEFAULTS } from "../lib/esp32-sketch";
import { apiJson } from "../lib/spaces";
import { Banner, Field, Loading, Locked, useGuard } from "./Spaces";
import { t } from "../i18n";

interface Settings {
  mqttHost: string;
  mqttPort: number;
  gpio: number;
  periodSec: number;
  bench: boolean;
}

interface ProbeResult {
  mqtt: boolean;
  mqttState: string;
  host: string;
  port: number;
  transport?: string;
}

function verdict(state: string, transport?: string): { label: string; detail: string; ok: boolean } {
  if (state === "up") {
    const detail =
      transport === "tcp"
        ? t("mqttAdmin.local_broker_accepted_direct_connection")
        : t("mqttAdmin.broker_accepted_websocket_connection");
    return { label: t("common.online"), detail, ok: true };
  }
  if (state === "down") {
    return { label: t("mqttAdmin.stopped"), detail: t("mqttAdmin.broker_answered_then_refused_connection"), ok: false };
  }
  if (state === "unreachable") {
    return {
      label: t("common.unreachable"),
      detail: t("mqttAdmin.no_response_check_address_port"),
      ok: false,
    };
  }
  return { label: t("common.loading_2"), detail: t("mqttAdmin.devforgeesp_querying_saved_broker"), ok: false };
}

export function MqttAdmin() {
  const guard = useGuard("admin");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<"save" | "test" | "">("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [host, setHost] = useState(ESP32_DEFAULTS.mqttHost || "127.0.0.1");
  const [port, setPort] = useState(String(ESP32_DEFAULTS.mqttPort));
  const [storedHost, setStoredHost] = useState(host);
  const [storedPort, setStoredPort] = useState(port);
  const [probe, setProbe] = useState<ProbeResult | null>(null);

  function applySettings(settings: Settings) {
    setHost(settings.mqttHost);
    setPort(String(settings.mqttPort));
    setStoredHost(settings.mqttHost);
    setStoredPort(String(settings.mqttPort));
  }

  async function runTest(mqttHost: string, mqttPort: string) {
    const result = await apiJson<ProbeResult>("/api/admin/mqtt-test", {
      method: "POST",
      body: JSON.stringify({ mqttHost, mqttPort: Number(mqttPort) }),
    });
    setProbe(result);
    return result;
  }

  useEffect(() => {
    if (guard.loading || guard.denied) return;
    let stopped = false;
    void apiJson<Settings>("/api/admin/settings")
      .then(async (settings) => {
        if (stopped) return;
        applySettings(settings);
        setReady(true);
        try {
          const result = await runTest(settings.mqttHost, String(settings.mqttPort));
          if (!stopped) setProbe(result);
        } catch (err) {
          if (!stopped) setError(err instanceof Error ? err.message : t("common.test_failed"));
        }
      })
      .catch((err) => {
        if (!stopped) setError(err instanceof Error ? err.message : t("common.couldn_t_load"));
      })
      .finally(() => {
        if (!stopped) setReady(true);
      });
    return () => {
      stopped = true;
    };
  }, [guard.loading, guard.denied]);

  async function save() {
    setBusy("save");
    setError(null);
    setSaved(false);
    try {
      const next = await apiJson<Settings>("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({ mqttHost: host, mqttPort: Number(port) }),
      });
      applySettings(next);
      setSaved(true);
      await runTest(next.mqttHost, String(next.mqttPort));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.couldn_t_save"));
    } finally {
      setBusy("");
    }
  }

  async function test() {
    setBusy("test");
    setError(null);
    try {
      await runTest(host, port);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.test_failed"));
    } finally {
      setBusy("");
    }
  }

  if (guard.loading || (!ready && !guard.denied)) return <Loading label={t("mqttAdmin.loading_broker")} />;
  if (guard.denied) return <Locked space="admin" />;

  const shown = verdict(probe?.mqttState ?? "", probe?.transport);
  const dirty = host.trim() !== storedHost || String(Number(port)) !== String(Number(storedPort));

  return (
    <div class="flex max-w-4xl flex-col gap-4">
      <Banner message={error} />
      <section class="surface p-4">
        <div class="flex items-center gap-3">
          <span class={`h-3 w-3 shrink-0 rounded-full ${shown.ok ? "bg-success" : "bg-error"}`} aria-hidden="true" />
          <div class="min-w-0">
            <p class="font-medium">{busy ? t("common.testing") : shown.label}</p>
            <p class="truncate text-sm text-base-content/65">
              {probe ? `${probe.host}:${probe.port}` : `${storedHost}:${storedPort}`}
            </p>
          </div>
        </div>
        <p class="mt-3 text-sm text-base-content/75">{busy ? t("mqttAdmin.mqtt_connection_progress") : shown.detail}</p>
      </section>

      <section class="surface flex flex-col gap-4 p-4">
        <h2 class="font-display text-2xl font-medium">{t("mqttAdmin.broker")}</h2>
        <p class="text-sm text-base-content/65">
          {t("mqttAdmin.test_opens_real_connection_without")}<code class="rounded bg-base-200 px-1">wss://</code> {t("mqttAdmin.443_1883")}{" "}
          <code class="rounded bg-base-200 px-1">ws://…/mqtt</code> {t("mqttAdmin.lab_esp32_uses_wss_esp8266")}
        </p>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field label={t("mqttAdmin.address")}>
            <input
              class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
              value={host}
              disabled={busy !== ""}
              autoComplete="off"
              spellcheck={false}
              onInput={(event) => {
                setSaved(false);
                setHost((event.currentTarget as HTMLInputElement).value);
              }}
            />
          </Field>
          <Field label="Port">
            <input
              class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
              inputMode="numeric"
              value={port}
              disabled={busy !== ""}
              onInput={(event) => {
                setSaved(false);
                setPort((event.currentTarget as HTMLInputElement).value);
              }}
            />
          </Field>
        </div>
        {dirty ? (
          <p class="text-sm text-base-content/65">{t("mqttAdmin.changed_not_saved_yet_test")}</p>
        ) : null}
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-primary min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void save()}>
            {saved && !dirty ? t("common.saved") : t("common.save")}
          </button>
          <button class="btn btn-outline min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void test()}>
            {t("mqttAdmin.test_connection")}
          </button>
        </div>
      </section>

      <section class="surface flex flex-col gap-3 p-4">
        <h2 class="font-display text-2xl font-medium">Topics</h2>
        <p class="text-sm text-base-content/65">
          {t("mqttAdmin.each_device_publishes_listens_under")} <code class="rounded bg-base-200 px-1">deviceKey</code>.
        </p>
        <ul class="flex flex-col gap-2 font-mono text-sm">
          <li class="rounded-xl bg-base-200/80 px-3 py-2">dfesp/device/{"{id}"}/telemetry</li>
          <li class="rounded-xl bg-base-200/80 px-3 py-2">dfesp/device/{"{id}"}/cmd</li>
          <li class="rounded-xl bg-base-200/80 px-3 py-2">{t("mqttAdmin.mqtt_over_ws_mqtt_mqtt")}</li>
        </ul>
      </section>
    </div>
  );
}
