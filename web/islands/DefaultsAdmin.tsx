/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { ESP32_DEFAULTS } from "../lib/esp32-sketch";
import { apiJson } from "../lib/spaces";
import { Banner, Field, Loading, Locked, useGuard } from "./Spaces";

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
      .catch((err) => setError(err instanceof Error ? err.message : "Lecture impossible."))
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
      setError(err instanceof Error ? err.message : "Enregistrement impossible.");
    } finally {
      setBusy(false);
    }
  }

  if (guard.loading || (!ready && !guard.denied)) return <Loading label="Lecture des réglages…" />;
  if (guard.denied) return <Locked space="admin" />;

  return (
    <div class="flex max-w-4xl flex-col gap-4">
      <Banner message={error} />
      <section class="surface flex flex-col gap-4 p-4">
        <h2 class="font-display text-2xl font-medium">Carte</h2>
        <p class="text-sm text-base-content/65">Ces valeurs partent avec chaque flash.</p>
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
          <Field label="Période (secondes)">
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
          Banc d’essai (sans capteur)
        </label>
      </section>

      <section class="surface flex flex-col gap-4 p-4">
        <h2 class="font-display text-2xl font-medium">MQTT par défaut</h2>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field label="Hôte">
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
          {saved ? "Enregistré" : "Enregistrer"}
        </button>
      </section>

      <section class="surface flex flex-col gap-4 p-4">
        <h2 class="font-display text-2xl font-medium">Wi‑Fi (navigateur)</h2>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field label="Réseau">
            <input
              class="input input-bordered min-h-11 w-full rounded-2xl bg-base-100"
              value={ssid}
              autoComplete="off"
              onInput={(event) => rememberWifi((event.currentTarget as HTMLInputElement).value, wifiPassword)}
            />
          </Field>
          <Field label="Mot de passe">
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
          Conservé dans ce navigateur uniquement, pour préremplir le wizard de flash.
        </p>
      </section>
    </div>
  );
}
