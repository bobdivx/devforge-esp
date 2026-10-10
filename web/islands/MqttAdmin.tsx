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
        ? "Le courtier local a accepté la connexion directe."
        : "Le courtier a accepté la connexion WebSocket.";
    return { label: "En ligne", detail, ok: true };
  }
  if (state === "down") {
    return { label: "Arrêté", detail: "Le courtier a répondu, puis a refusé la connexion.", ok: false };
  }
  if (state === "unreachable") {
    return {
      label: "Injoignable",
      detail: "Aucune réponse. Vérifiez l’adresse, le port, et que le courtier est démarré.",
      ok: false,
    };
  }
  return { label: "Lecture…", detail: "DevForgeESP interroge le courtier enregistré.", ok: false };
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
          if (!stopped) setError(err instanceof Error ? err.message : "Test impossible.");
        }
      })
      .catch((err) => {
        if (!stopped) setError(err instanceof Error ? err.message : "Lecture impossible.");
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
      setError(err instanceof Error ? err.message : "Enregistrement impossible.");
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
      setError(err instanceof Error ? err.message : "Test impossible.");
    } finally {
      setBusy("");
    }
  }

  if (guard.loading || (!ready && !guard.denied)) return <Loading label="Lecture du courtier…" />;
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
            <p class="font-medium">{busy ? "Test en cours…" : shown.label}</p>
            <p class="truncate text-sm text-base-content/65">
              {probe ? `${probe.host}:${probe.port}` : `${storedHost}:${storedPort}`}
            </p>
          </div>
        </div>
        <p class="mt-3 text-sm text-base-content/75">{busy ? "Connexion MQTT en cours." : shown.detail}</p>
      </section>

      <section class="surface flex flex-col gap-4 p-4">
        <h2 class="font-display text-2xl font-medium">Courtier</h2>
        <p class="text-sm text-base-content/65">
          Le test ouvre une vraie connexion, sans rien publier. Local (127.0.0.1) = MQTT TCP. Distant =
          WebSocket (<code class="rounded bg-base-200 px-1">wss://</code> sur 443/1883, ou{" "}
          <code class="rounded bg-base-200 px-1">ws://…/mqtt</code> en lab). ESP32 utilise WSS ; ESP8266
          reste en TCP 1883.
        </p>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field label="Adresse">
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
          <p class="text-sm text-base-content/65">Modifié, pas encore enregistré. Le test utilise les champs affichés.</p>
        ) : null}
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-primary min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void save()}>
            {saved && !dirty ? "Enregistré" : "Enregistrer"}
          </button>
          <button class="btn btn-outline min-h-11 rounded-2xl" type="button" disabled={busy !== ""} onClick={() => void test()}>
            Tester la connexion
          </button>
        </div>
      </section>

      <section class="surface flex flex-col gap-3 p-4">
        <h2 class="font-display text-2xl font-medium">Topics</h2>
        <p class="text-sm text-base-content/65">
          Chaque appareil publie et écoute sous son identifiant <code class="rounded bg-base-200 px-1">deviceKey</code>.
        </p>
        <ul class="flex flex-col gap-2 font-mono text-sm">
          <li class="rounded-xl bg-base-200/80 px-3 py-2">dfesp/device/{"{id}"}/telemetry</li>
          <li class="rounded-xl bg-base-200/80 px-3 py-2">dfesp/device/{"{id}"}/cmd</li>
          <li class="rounded-xl bg-base-200/80 px-3 py-2">WS MQTT · / ou /mqtt (protocole mqtt)</li>
        </ul>
      </section>
    </div>
  );
}
