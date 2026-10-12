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

const WIFI_SSID_KEY = "dfesp-wifi-ssid";
const WIFI_PASS_KEY = "dfesp-wifi-pass";

export function DefaultsAdmin() {
  const guard = useGuard("admin");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [gpio, setGpio] = useState(String(ESP32_DEFAULTS.gpio));
  const [period, setPeriod] = useState(String(ESP32_DEFAULTS.periodSec));
  const [bench, setBench] = useState<boolean>(Boolean(ESP32_DEFAULTS.bench));
  const [mqttHost, setMqttHost] = useState(ESP32_DEFAULTS.mqttHost || "127.0.0.1");
  const [mqttPort, setMqttPort] = useState(String(ESP32_DEFAULTS.mqttPort));
  const [ssid, setSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");

  useEffect(() => {
    if (guard.loading || guard.denied) return;
    const storedSsid = sessionStorage.getItem(WIFI_SSID_KEY);
    const storedPass = sessionStorage.getItem(WIFI_PASS_KEY);
    if (storedSsid) setSsid(storedSsid);
    if (storedPass) setWifiPassword(storedPass);
    void apiJson<Settings>("/api/admin/settings")
      .then((settings) => {
        setGpio(String(settings.gpio));
        setPeriod(String(settings.periodSec));
        setBench(settings.bench);
        setMqttHost(settings.mqttHost);
        setMqttPort(String(settings.mqttPort));
      })
      .catch((err) => setError(err instanceof Error ? err.message : t("common.couldn_t_load")))
      .finally(() => setReady(true));
  }, [guard.loading, guard.denied]);

  function rememberWifi(nextSsid: string, nextPass: string) {
    setSsid(nextSsid);
    setWifiPassword(nextPass);
    sessionStorage.setItem(WIFI_SSID_KEY, nextSsid);
    sessionStorage.setItem(WIFI_PASS_KEY, nextPass);
  }

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const next = await apiJson<Settings>("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          gpio: Number(gpio),
          periodSec: Number(period),
          bench,
          mqttHost,
          mqttPort: Number(mqttPort),
        }),
      });
      setGpio(String(next.gpio));
      setPeriod(String(next.periodSec));
      setBench(next.bench);
      setMqttHost(next.mqttHost);
      setMqttPort(String(next.mqttPort));
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.couldn_t_save"));
    } finally {
      setBusy(false);
    }
  }

  if (guard.loading || (!ready && !guard.denied)) return <Loading label={t("defaultsAdmin.loading_settings")} />;
  if (guard.denied) return <Locked space="admin" />;

  return (
    <div class="flex max-w-4xl flex-col gap-4">
      <Banner message={error} />
      <section class="surface flex flex-col gap-4 p-4">
        <h2 class="font-display text-2xl font-medium">{t("common.board")}</h2>
        <p class="text-sm text-base-content/65">{t("defaultsAdmin.these_values_ship_every_flash")}</p>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field label="GPIO">
            <input
              class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
              inputMode="numeric"
              value={gpio}
              disabled={bench || busy}
              onInput={(event) => {
                setSaved(false);
                setGpio((event.currentTarget as HTMLInputElement).value);
              }}
            />
          </Field>
          <Field label={t("defaultsAdmin.period_seconds")}>
            <input
              class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
              inputMode="numeric"
              value={period}
              disabled={busy}
              onInput={(event) => {
                setSaved(false);
                setPeriod((event.currentTarget as HTMLInputElement).value);
              }}
            />
          </Field>
        </div>
        <label class="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            class="checkbox"
            checked={bench}
            disabled={busy}
            onChange={(event) => {
              setSaved(false);
              setBench((event.currentTarget as HTMLInputElement).checked);
            }}
          />
          {t("defaultsAdmin.test_bench_no_sensor")}
        </label>
      </section>

      <section class="surface flex flex-col gap-4 p-4">
        <h2 class="font-display text-2xl font-medium">{t("defaultsAdmin.default_mqtt")}</h2>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field label={t("defaultsAdmin.host")}>
            <input
              class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
              value={mqttHost}
              disabled={busy}
              onInput={(event) => {
                setSaved(false);
                setMqttHost((event.currentTarget as HTMLInputElement).value);
              }}
            />
          </Field>
          <Field label="Port">
            <input
              class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
              inputMode="numeric"
              value={mqttPort}
              disabled={busy}
              onInput={(event) => {
                setSaved(false);
                setMqttPort((event.currentTarget as HTMLInputElement).value);
              }}
            />
          </Field>
        </div>
        <button class="btn btn-primary min-h-11 self-start rounded-2xl" type="button" disabled={busy} onClick={() => void save()}>
          {saved ? t("common.saved") : t("common.save")}
        </button>
      </section>

      <section class="surface flex flex-col gap-4 p-4">
        <h2 class="font-display text-2xl font-medium">{t("defaultsAdmin.wi_fi_browser")}</h2>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field label={t("common.network")}>
            <input
              class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
              value={ssid}
              autoComplete="off"
              onInput={(event) => rememberWifi((event.currentTarget as HTMLInputElement).value, wifiPassword)}
            />
          </Field>
          <Field label={t("common.password")}>
            <input
              class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
              type="password"
              value={wifiPassword}
              autoComplete="new-password"
              onInput={(event) => rememberWifi(ssid, (event.currentTarget as HTMLInputElement).value)}
            />
          </Field>
        </div>
        <p class="text-sm text-base-content/65">
          {t("defaultsAdmin.kept_browser_only_prefill_flash")}
        </p>
      </section>
    </div>
  );
}
