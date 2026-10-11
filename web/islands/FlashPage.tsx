/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { ESP32_DEFAULTS, type DallasProbe } from "../lib/esp32-sketch";
import type { BoardKind, DeviceProfile } from "../lib/esp-wiring";
import { apiJson } from "../lib/spaces";
import { FlashWizard } from "./FlashWizard";
import { Banner, Field, Loading, Locked, useGuard } from "./Spaces";

interface Device {
  id: string;
  deviceKey: string;
  name: string;
  chip: string;
  profile: string;
}

interface Settings {
  mqttHost: string;
  mqttPort: number;
  gpio: number;
  periodSec: number;
  bench: boolean;
}

const WIFI_SSID_KEY = "dfesp-wifi-ssid";
const WIFI_PASS_KEY = "dfesp-wifi-pass";

export function FlashPage() {
  const guard = useGuard("flotte");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [device, setDevice] = useState<Device | null>(null);
  const [createName, setCreateName] = useState("");
  const [creating, setCreating] = useState(false);

  const [board, setBoard] = useState<BoardKind>("ESP32");
  const [profile, setProfile] = useState<DeviceProfile>("generic");
  const [componentIds, setComponentIds] = useState<string[]>(["wifi", "mqtt"]);
  const [gpio, setGpio] = useState<number>(ESP32_DEFAULTS.gpio);
  const [periodSec, setPeriodSec] = useState<number>(ESP32_DEFAULTS.periodSec);
  const [bench, setBench] = useState<boolean>(Boolean(ESP32_DEFAULTS.bench));
  const [mqttHost, setMqttHost] = useState(ESP32_DEFAULTS.mqttHost || "127.0.0.1");
  const [mqttPort, setMqttPort] = useState<number>(ESP32_DEFAULTS.mqttPort);
  const [wifiSsid, setWifiSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");
  const [dallas, setDallas] = useState<DallasProbe[]>([]);
  const [networkLabel, setNetworkLabel] = useState("réseau local");

  useEffect(() => {
    if (guard.loading || guard.denied) return;
    const storedSsid = sessionStorage.getItem(WIFI_SSID_KEY) || "";
    const storedPass = sessionStorage.getItem(WIFI_PASS_KEY) || "";
    setWifiSsid(storedSsid);
    setWifiPassword(storedPass);

    let stopped = false;
    async function boot() {
      try {
        const settings = await apiJson<Settings>("/api/admin/settings").catch(async () => {
          // owners/staff may not read admin settings — use health + defaults
          return {
            mqttHost: ESP32_DEFAULTS.mqttHost || "127.0.0.1",
            mqttPort: ESP32_DEFAULTS.mqttPort,
            gpio: ESP32_DEFAULTS.gpio,
            periodSec: ESP32_DEFAULTS.periodSec,
            bench: ESP32_DEFAULTS.bench,
          } satisfies Settings;
        });
        if (stopped) return;
        setMqttHost(settings.mqttHost || "127.0.0.1");
        setMqttPort(settings.mqttPort);
        setGpio(settings.gpio);
        setPeriodSec(settings.periodSec);
        setBench(settings.bench);

        const params = new URLSearchParams(location.search);
        const deviceId = params.get("device") || "";
        if (deviceId) {
          const list = await apiJson<Device[]>("/api/admin/devices").catch(() => apiJson<Device[]>("/api/devices"));
          const found = list.find((item) => item.id === deviceId) ?? null;
          if (!found) throw new Error("Appareil introuvable.");
          setDevice(found);
          if (found.chip.toLowerCase().includes("8266")) setBoard("ESP8266");
          if (found.profile) setProfile(found.profile as DeviceProfile);
          try {
            const bus = await apiJson<{ nodes: { address?: string; label?: string; bus?: string }[] }>(
              `/api/admin/devices/${encodeURIComponent(found.id)}/bus`,
            );
            setDallas(
              (bus.nodes || [])
                .filter((node) => node.bus === "dallas" || node.address)
                .map((node) => ({ address: String(node.address || ""), label: String(node.label || "") })),
            );
          } catch {
            setDallas([]);
          }
        }
      } catch (err) {
        if (!stopped) setError(err instanceof Error ? err.message : "Préparation impossible.");
      } finally {
        if (!stopped) setReady(true);
      }
    }
    void boot();
    return () => {
      stopped = true;
    };
  }, [guard.loading, guard.denied]);

  async function createDevice(event: Event) {
    event.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const created = await apiJson<Device>("/api/admin/devices", {
        method: "POST",
        body: JSON.stringify({
          name: createName.trim() || "Nouvel ESP",
          profile,
          chip: board,
        }),
      });
      setDevice(created);
      const url = new URL(location.href);
      url.searchParams.set("device", created.id);
      history.replaceState({}, "", url.toString());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Création impossible.");
    } finally {
      setCreating(false);
    }
  }

  async function onHeard(addresses: string[]) {
    if (!device || addresses.length === 0) return;
    const nodes = addresses.map((address, index) => ({
      bus: "dallas",
      address,
      label: dallas.find((item) => item.address === address)?.label || `Sonde ${index + 1}`,
      position: index,
    }));
    setDallas(nodes.map((node) => ({ address: node.address, label: node.label })));
    try {
      await apiJson(`/api/admin/devices/${encodeURIComponent(device.id)}/bus`, {
        method: "PUT",
        body: JSON.stringify({ nodes }),
      });
    } catch {
      /* le flash a réussi même si l’enregistrement bus échoue */
    }
  }

  async function prepareMqtt() {
    try {
      const settings = await apiJson<Settings>("/api/admin/settings");
      setMqttHost(settings.mqttHost);
      setMqttPort(settings.mqttPort);
      setPeriodSec(settings.periodSec);
      setBench(settings.bench);
      return {
        mqttHost: settings.mqttHost,
        mqttPort: settings.mqttPort,
        periodSec: settings.periodSec,
        bench: settings.bench,
      };
    } catch {
      return { mqttHost, mqttPort, periodSec, bench };
    }
  }

  if (guard.loading || (!ready && !guard.denied)) return <Loading label="Préparation du flash…" />;
  if (guard.denied) return <Locked space="flotte" />;

  if (!device) {
    return (
      <div class="flex max-w-xl flex-col gap-4">
        <Banner message={error} />
        <form class="surface flex flex-col gap-3 p-4" onSubmit={createDevice}>
          <h2 class="font-display text-2xl font-bold">Nouvel appareil</h2>
          <p class="text-sm text-base-content/65">
            Un identifiant est créé côté serveur, puis le wizard programme la carte.
          </p>
          <Field label="Nom">
            <input
              class="input input-bordered min-h-11 w-full rounded-2xl"
              value={createName}
              placeholder="ESP atelier"
              onInput={(e) => setCreateName((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <button class="btn btn-primary min-h-12 rounded-2xl self-start" type="submit" disabled={creating}>
            {creating ? "Création…" : "Créer et continuer"}
          </button>
        </form>
        <p class="text-sm text-base-content/60">
          Ou ouvrez un appareil depuis la page{" "}
          <a class="font-medium text-primary underline-offset-2 hover:underline" href="/appareils">
            Appareils
          </a>
          .
        </p>
      </div>
    );
  }

  return (
    <div class="flex flex-col gap-4">
      <Banner message={error} />
      <div class="surface flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <p class="page-kicker">Appareil</p>
          <p class="font-display text-xl font-bold">{device.name}</p>
          <p class="text-sm text-base-content/60">{device.deviceKey}</p>
        </div>
        {status ? <p class="text-sm text-base-content/70">{status}</p> : null}
      </div>
      <FlashWizard
        deviceKey={device.deviceKey}
        network={networkLabel}
        mqttHost={mqttHost}
        mqttPort={mqttPort}
        periodSec={periodSec}
        bench={bench}
        wifiSsid={wifiSsid}
        wifiPassword={wifiPassword}
        gpio={gpio}
        board={board}
        profile={profile}
        componentIds={componentIds}
        dallas={dallas}
        busy={busy}
        onBoard={setBoard}
        onProfile={setProfile}
        onComponents={setComponentIds}
        onGpio={setGpio}
        onWifi={(ssid, password) => {
          setWifiSsid(ssid);
          setWifiPassword(password);
          sessionStorage.setItem(WIFI_SSID_KEY, ssid);
          sessionStorage.setItem(WIFI_PASS_KEY, password);
          setNetworkLabel(ssid.trim() || "portail DFESP");
        }}
        onPeriod={setPeriodSec}
        onBusy={setBusy}
        onError={setError}
        onStatus={setStatus}
        onHeard={onHeard}
        prepareMqtt={prepareMqtt}
      />
    </div>
  );
}
