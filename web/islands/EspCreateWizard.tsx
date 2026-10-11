/** @jsxImportSource preact */
import {
  Activity,
  Boxes,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  Cpu,
  RefreshCw,
  Thermometer,
  Usb,
  Wifi,
  Wind,
  Zap,
} from "lucide-preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import {
  needsDallasFromComponents,
  profileFromComponents,
  suggestedGpio,
  componentById,
} from "../lib/esp-components";
import { ESP_PURPOSES } from "../lib/esp-purposes";
import { ConfigurationCards } from "./ConfigurationCards";
import {
  detectHostOs,
  osLabel,
  probeSerialPort,
  serialSupported,
} from "../lib/esp-drivers";
import { detectEspChip, flashEsp32 } from "../lib/esp32-flash";
import { ESP32_DEFAULTS, portalName, type DallasProbe, type SketchInput } from "../lib/esp32-sketch";
import { boardBlurb, pinOptions, type BoardKind, type DeviceProfile } from "../lib/esp-wiring";
import { apiJson } from "../lib/spaces";
import { ComponentPicker, WiringGuide } from "./ComponentGuide";
import { Banner, Field, Loading, Locked, useGuard } from "./Spaces";

type StepId = "name" | "board" | "purpose" | "hardware" | "wiring" | "network" | "flash" | "done";

const STEPS: { id: StepId; title: string }[] = [
  { id: "name", title: "Nom" },
  { id: "board", title: "Carte" },
  { id: "purpose", title: "Usage" },
  { id: "hardware", title: "Matériel" },
  { id: "wiring", title: "Câblage" },
  { id: "network", title: "Wi‑Fi" },
  { id: "flash", title: "Flash" },
  { id: "done", title: "Prêt" },
];

const WIFI_SSID_KEY = "dfesp-wifi-ssid";
const WIFI_PASS_KEY = "dfesp-wifi-pass";

interface Device {
  id: string;
  deviceKey: string;
  name: string;
  chip?: string;
  profile?: string;
  meta?: { deviceToken?: string };
}

interface Settings {
  mqttHost: string;
  mqttPort: number;
  gpio: number;
  periodSec: number;
  bench: boolean;
}

function parseProgress(status: string): number | null {
  const match = status.match(/(\d+)\s*%/);
  if (!match) return null;
  return Math.min(99, Number(match[1]));
}

export function EspCreateWizard() {
  const guard = useGuard("flotte");
  const [step, setStep] = useState<StepId>("name");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);

  const [deviceName, setDeviceName] = useState("");
  const [device, setDevice] = useState<Device | null>(null);
  const [board, setBoard] = useState<BoardKind>("ESP32");
  const [profile, setProfile] = useState<DeviceProfile>("generic");
  const [purposeId, setPurposeId] = useState<string>("temperature");
  const [componentIds, setComponentIds] = useState<string[]>(["wifi", "mqtt", "ds18b20"]);
  const [gpio, setGpio] = useState<number>(ESP32_DEFAULTS.gpio);
  const [periodSec, setPeriodSec] = useState<number>(ESP32_DEFAULTS.periodSec);
  const [bench, setBench] = useState(Boolean(ESP32_DEFAULTS.bench));
  const [mqttHost, setMqttHost] = useState(ESP32_DEFAULTS.mqttHost || "127.0.0.1");
  const [mqttPort, setMqttPort] = useState<number>(ESP32_DEFAULTS.mqttPort);
  const [wifiSsid, setWifiSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");
  const [dallas, setDallas] = useState<DallasProbe[]>([]);
  const [doneMessage, setDoneMessage] = useState("");
  const [useDefaultWifi, setUseDefaultWifi] = useState(true);
  const [defaultWifiLoaded, setDefaultWifiLoaded] = useState(false);

  const [hostOs] = useState(() => detectHostOs());
  const [probing, setProbing] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [chipName, setChipName] = useState<string | null>(null);
  const [usbOk, setUsbOk] = useState(false);

  const stepIndex = STEPS.findIndex((s) => s.id === step);
  const serialOk = serialSupported();
  const needsDallas = needsDallasFromComponents(componentIds);
  const pins = useMemo(() => pinOptions(board), [board]);

  useEffect(() => {
    if (guard.loading || guard.denied) return;
    const sessionSsid = sessionStorage.getItem(WIFI_SSID_KEY) || "";
    const sessionPass = sessionStorage.getItem(WIFI_PASS_KEY) || "";
    
    void apiJson<Settings>("/api/admin/settings")
      .then((s) => {
        setMqttHost(s.mqttHost || "127.0.0.1");
        setMqttPort(s.mqttPort);
        setGpio(s.gpio);
        setPeriodSec(s.periodSec);
        setBench(s.bench);
      })
      .catch(() => undefined);
    
    void apiJson<Array<{id: string; ssid: string; password: string; priority: number}>>("/api/admin/wifi-secrets?passwords=true")
      .then((secrets) => {
        if (secrets.length > 0 && !sessionSsid) {
          const sorted = secrets.sort((a, b) => b.priority - a.priority);
          const primary = sorted[0];
          setWifiSsid(primary.ssid);
          setWifiPassword(primary.password);
          setDefaultWifiLoaded(true);
        } else if (sessionSsid) {
          setWifiSsid(sessionSsid);
          setWifiPassword(sessionPass);
          setUseDefaultWifi(false);
        }
      })
      .catch(() => {
        if (sessionSsid) {
          setWifiSsid(sessionSsid);
          setWifiPassword(sessionPass);
        }
      });

    const existingId = new URL(location.href).searchParams.get("device");
    if (!existingId) return;
    void apiJson<Device[]>("/api/devices")
      .then((list) => {
        const found = list.find((item) => item.id === existingId);
        if (!found) return;
        setDevice(found);
        setDeviceName(found.name);
        if (found.chip?.toLowerCase().includes("8266")) setBoard("ESP8266");
        else if (found.chip) setBoard("ESP32");
        if (found.profile) {
          const purpose = ESP_PURPOSES.find((p) => p.profile === found.profile);
          if (purpose) applyPurpose(purpose.id);
        }
        go("board");
      })
      .catch(() => undefined);
  }, [guard.loading, guard.denied]);

  function go(next: StepId) {
    setError(null);
    setStep(next);
  }

  function applyPurpose(id: string) {
    const purpose = ESP_PURPOSES.find((p) => p.id === id);
    if (!purpose) return;
    setPurposeId(id);
    setProfile(purpose.profile);
    setComponentIds(purpose.componentIds);
    const g = suggestedGpio(purpose.componentIds, board);
    if (g != null) setGpio(g);
  }

  function applyComponents(ids: string[]) {
    setComponentIds(ids);
    setProfile(profileFromComponents(ids));
    const g = suggestedGpio(ids, board);
    if (g != null) setGpio(g);
  }

  async function ensureDevice(): Promise<Device> {
    if (device) return device;
    const created = await apiJson<Device>("/api/devices", {
      method: "POST",
      body: JSON.stringify({
        name: deviceName.trim() || "Mon ESP",
        profile,
        chip: board === "ESP8266" ? "esp8266" : "esp32",
      }),
    }).catch(() =>
      apiJson<Device>("/api/admin/devices", {
        method: "POST",
        body: JSON.stringify({
          name: deviceName.trim() || "Mon ESP",
          profile,
          chip: board === "ESP8266" ? "esp8266" : "esp32",
        }),
      }),
    );
    setDevice(created);
    const url = new URL(location.href);
    url.searchParams.set("device", created.id);
    history.replaceState({}, "", url.toString());
    return created;
  }

  async function checkUsbAndDetect() {
    setProbing(true);
    setError(null);
    try {
      const probe = await probeSerialPort();
      if (!probe.ok) {
        setUsbOk(false);
        setError(probe.message);
        return;
      }
      setUsbOk(true);
      setDetecting(true);
      const detected = await detectEspChip();
      if (detected.ok) {
        setBoard(detected.family);
        setChipName(detected.name);
        const options = pinOptions(detected.family);
        if (!options.some((p) => p.gpio === gpio)) setGpio(options[0]?.gpio ?? 4);
        setStatus(`${detected.name} détectée`);
      } else {
        setChipName(null);
        setError(detected.message);
      }
    } finally {
      setProbing(false);
      setDetecting(false);
    }
  }

  async function runFlash() {
    setBusy(true);
    setError(null);
    setProgress(null);
    go("flash");
    try {
      const current = await ensureDevice();
      sessionStorage.setItem(WIFI_SSID_KEY, wifiSsid);
      sessionStorage.setItem(WIFI_PASS_KEY, wifiPassword);

      let host = mqttHost;
      let port = mqttPort;
      let period = periodSec;
      let benchMode = bench;
      try {
        const settings = await apiJson<Settings>("/api/admin/settings");
        host = settings.mqttHost;
        port = settings.mqttPort;
        period = settings.periodSec;
        benchMode = settings.bench;
        setMqttHost(host);
        setMqttPort(port);
      } catch {
        /* défauts locaux */
      }

      const payload: SketchInput = {
        deviceKey: current.deviceKey,
        wifiSsid: wifiSsid.trim(),
        wifiPassword,
        mqttHost: host,
        mqttPort: port,
        gpio,
        periodSec: period,
        bench: benchMode,
        dallas: needsDallas ? dallas : [],
        deviceToken: current.meta?.deviceToken || "",
      };

      const heard = await flashEsp32(
        payload,
        (text) => {
          setStatus(text);
          const pct = parseProgress(text);
          setProgress(pct);
        },
        async () => {
          /* payload déjà rempli */
        },
        board,
      );

      if (heard.length) {
        setDallas(heard.map((address, i) => ({ address, label: `Sonde ${i + 1}` })));
        try {
          await apiJson(`/api/admin/devices/${encodeURIComponent(current.id)}/bus`, {
            method: "PUT",
            body: JSON.stringify({
              nodes: heard.map((address, index) => ({
                bus: "dallas",
                address,
                label: `Sonde ${index + 1}`,
                position: index,
              })),
            }),
          });
        } catch {
          /* ok */
        }
      }

      setDoneMessage(
        heard.length
          ? `${heard.length} sonde(s) détectée(s). Votre ESP est en ligne bientôt.`
          : wifiSsid.trim()
            ? "Flash terminé. La carte rejoint le Wi‑Fi."
            : `Flash terminé. Ouvrez le Wi‑Fi ${portalName(current.deviceKey)} pour configurer le réseau.`,
      );
      setProgress(100);
      go("done");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Flash impossible.";
      setError(message);
      setStatus(message);
      setStep("network");
    } finally {
      setBusy(false);
    }
  }

  if (guard.loading) return <Loading label="Chargement…" />;
  if (guard.denied) return <Locked space="flotte" />;

  const selectedComponents = componentIds
    .filter(id => !['wifi', 'mqtt'].includes(id))
    .map(componentById)
    .filter(Boolean);

  return (
    <div class="esp-wizard">
      <nav class="flash-wizard__steps" aria-label="Étapes">
        {STEPS.map((item, index) => {
          const state = index < stepIndex ? "is-done" : index === stepIndex ? "is-active" : "";
          return (
            <div key={item.id} class={`flash-wizard__step-dot ${state}`}>
              <span aria-hidden="true">{index < stepIndex ? "✓" : index + 1}</span>
              <span class="truncate hidden sm:inline">{item.title}</span>
            </div>
          );
        })}
      </nav>

      <ConfigurationCards
        deviceName={deviceName || undefined}
        boardId={board === "ESP32" ? "esp32-devkit-v1-30" : "esp8266-d1-mini"}
        components={selectedComponents}
        onBoardClick={() => setStep("board")}
        onComponentClick={() => setStep("hardware")}
        onComponentRemove={(component) => {
          setComponentIds(prev => prev.filter(id => id !== component.id));
        }}
        onAddComponent={() => setStep("hardware")}
        compact={false}
      />

      <Banner message={error} />

      {step === "name" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="name">
          <p class="page-kicker">Étape 1 · 8</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">Comment s’appelle cet ESP ?</h2>
          <p class="mt-2 text-sm text-base-content/65">Un nom clair pour le retrouver dans le lab.</p>
          <Field label="Nom">
            <input
              class="input input-bordered mt-4 min-h-12 w-full rounded-2xl text-base"
              placeholder="Ex. Sonde frigo atelier"
              value={deviceName}
              autoFocus
              onInput={(e) => setDeviceName((e.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <div class="mt-5 flex flex-wrap gap-2">
            <button
              class="btn btn-primary min-h-12 rounded-2xl px-6"
              type="button"
              onClick={() => go("board")}
            >
              Continuer
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {step === "board" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="board">
          <p class="page-kicker">Étape 2 · 8</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">Quelle carte utilisez-vous ?</h2>
          <p class="mt-2 text-sm text-base-content/65">
            Branchez l’USB puis détectez, ou choisissez à la main. Machine : {osLabel(hostOs)}.
          </p>

          {!serialOk.ok ? (
            <p class="mt-3 rounded-2xl border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
              {serialOk.message}
            </p>
          ) : null}

          {chipName ? (
            <p class="mt-3 rounded-2xl border border-success/25 bg-success/10 px-3 py-2 text-sm text-success">
              Détectée : {chipName}
            </p>
          ) : null}

          <div class="mt-4 grid gap-3 sm:grid-cols-2">
            {(["ESP32", "ESP8266"] as BoardKind[]).map((kind) => {
              const active = board === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  class={`flex min-h-28 flex-col items-start gap-2 rounded-2xl border p-4 text-left transition ${
                    active ? "border-primary bg-teal-soft/50 ring-2 ring-primary/25" : "border-base-300 hover:border-primary/40"
                  }`}
                  onClick={() => {
                    setBoard(kind);
                    const options = pinOptions(kind);
                    if (!options.some((p) => p.gpio === gpio)) setGpio(options[0]?.gpio ?? 4);
                  }}
                >
                  <Cpu size={22} class={active ? "text-primary" : "text-base-content/45"} aria-hidden="true" />
                  <span class="font-display text-lg font-bold">{kind}</span>
                  <span class="text-sm text-base-content/65">{boardBlurb(kind)}</span>
                </button>
              );
            })}
          </div>

          <div class="mt-5 flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-12 rounded-2xl" type="button" onClick={() => go("name")}>
              <ChevronLeft size={18} aria-hidden="true" />
              Retour
            </button>
            <button
              class="btn btn-outline min-h-12 rounded-2xl"
              type="button"
              disabled={probing || detecting || !serialOk.ok}
              onClick={() => void checkUsbAndDetect()}
            >
              {probing || detecting ? (
                <span class="loading loading-spinner loading-sm" />
              ) : (
                <RefreshCw size={18} aria-hidden="true" />
              )}
              {usbOk ? "Redétecter" : "Détecter via USB"}
            </button>
            <button class="btn btn-primary min-h-12 rounded-2xl px-6" type="button" onClick={() => go("purpose")}>
              Continuer
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {step === "purpose" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="purpose">
          <p class="page-kicker">Étape 3 · 8</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">À quoi va servir cet ESP ?</h2>
          <p class="mt-2 text-sm text-base-content/65">Choisissez un usage — on prépare le matériel et le schéma.</p>
          <div class="mt-4 tile-grid">
            {ESP_PURPOSES.map((purpose) => {
              const active = purposeId === purpose.id;
              const Icon =
                purpose.id === "actuator" ? Zap
                : purpose.id === "generic" ? Wifi
                : purpose.id === "radar2450" || purpose.id === "radar" ? Activity
                : purpose.id === "climate" ? CloudRain
                : purpose.id === "air" ? Wind
                : purpose.id === "custom" ? Boxes
                : Thermometer;
              return (
                <button
                  key={purpose.id}
                  type="button"
                  class={`record-tile text-left ${active ? "is-warn" : ""}`}
                  onClick={() => applyPurpose(purpose.id)}
                >
                  <div class="record-tile-body">
                    <div class="record-tile-head">
                      <span class="record-tile-icon">
                        <Icon size={18} aria-hidden="true" />
                      </span>
                      <div class="record-tile-meta">
                        <span class="record-tile-title">{purpose.title}</span>
                        <span class="record-tile-hint">{purpose.hint}</span>
                      </div>
                    </div>
                    <p class="text-sm text-base-content/70">{purpose.detail}</p>
                  </div>
                  <span class={`quick-btn ${active ? "quick-btn-primary" : "quick-btn-ghost"}`}>
                    {active ? "Sélectionné" : "Choisir"}
                  </span>
                </button>
              );
            })}
          </div>
          <div class="mt-5 flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-12 rounded-2xl" type="button" onClick={() => go("board")}>
              <ChevronLeft size={18} aria-hidden="true" />
              Retour
            </button>
            <button
              class="btn btn-primary min-h-12 rounded-2xl px-6"
              type="button"
              onClick={() => go(purposeId === "custom" ? "hardware" : "wiring")}
            >
              Continuer
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {step === "hardware" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="hardware">
          <p class="page-kicker">Étape 4 · 8</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">Matériel à prévoir</h2>
          <p class="mt-2 mb-4 text-sm text-base-content/65">Ajoutez ou retirez des composants.</p>
          <ComponentPicker board={board} selected={componentIds} onChange={applyComponents} compact />
          <div class="mt-5 flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-12 rounded-2xl" type="button" onClick={() => go("purpose")}>
              <ChevronLeft size={18} aria-hidden="true" />
              Retour
            </button>
            <button class="btn btn-primary min-h-12 rounded-2xl px-6" type="button" onClick={() => go("wiring")}>
              Voir le câblage
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {step === "wiring" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="wiring">
          <p class="page-kicker">Étape 5 · 8</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">Branchez comme ceci</h2>
          <p class="mt-2 mb-4 text-sm text-base-content/65">
            Suivez le schéma ({board}). Puis branchez l’USB pour flasher.
          </p>
          <WiringGuide board={board} componentIds={componentIds} />
          {needsDallas ? (
            <Field label="Broche DATA">
              <select
                class="select select-bordered mt-2 min-h-12 w-full rounded-2xl"
                value={gpio}
                onChange={(e) => setGpio(Number((e.currentTarget as HTMLSelectElement).value))}
              >
                {pins.map((pin) => (
                  <option key={pin.gpio} value={pin.gpio}>
                    {pin.label}
                    {pin.hint ? ` — ${pin.hint}` : ""}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <div class="mt-5 flex flex-wrap gap-2">
            <button
              class="btn btn-ghost min-h-12 rounded-2xl"
              type="button"
              onClick={() => go(purposeId === "custom" ? "hardware" : "purpose")}
            >
              <ChevronLeft size={18} aria-hidden="true" />
              Retour
            </button>
            <button class="btn btn-outline min-h-12 rounded-2xl" type="button" onClick={() => go("hardware")}>
              Modifier le matériel
            </button>
            <button class="btn btn-primary min-h-12 rounded-2xl px-6" type="button" onClick={() => go("network")}>
              Câblage OK
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {step === "network" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="network">
          <p class="page-kicker">Étape 6 · 8</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">Préparer le flash</h2>
          <p class="mt-2 text-sm text-base-content/65">
            {defaultWifiLoaded ? "Wi-Fi par défaut prérempli. Modifiez si besoin ou laissez vide pour portail captif." : "Wi‑Fi optionnel. Si vide, la carte ouvre un portail au nom de son identifiant (dfesp-…)."}
          </p>
          <div class="mt-4 flex flex-col gap-3">
            {defaultWifiLoaded ? (
              <div class="rounded-2xl border border-success/40 bg-success/10 px-4 py-3">
                <p class="text-sm font-semibold text-success">✓ Wi-Fi par défaut chargé</p>
                <p class="mt-1 text-xs text-base-content/70">
                  SSID : <strong>{wifiSsid}</strong> · Mot de passe prérempli
                </p>
              </div>
            ) : null}
            <Field label="SSID Wi‑Fi (optionnel)">
              <input
                class="input input-bordered min-h-12 w-full rounded-2xl"
                value={wifiSsid}
                autoComplete="off"
                onInput={(e) => setWifiSsid((e.currentTarget as HTMLInputElement).value)}
              />
            </Field>
            <Field label="Mot de passe Wi‑Fi">
              <input
                class="input input-bordered min-h-12 w-full rounded-2xl"
                type="password"
                value={wifiPassword}
                autoComplete="new-password"
                onInput={(e) => setWifiPassword((e.currentTarget as HTMLInputElement).value)}
              />
            </Field>
            <p class="rounded-2xl bg-base-200/80 px-3 py-2 text-sm text-base-content/70">
              Courtier MQTT : <strong>{mqttHost || "127.0.0.1"}</strong> · {board} · profil {profile}
            </p>
            {mqttHost === "127.0.0.1" || mqttHost === "localhost" ? (
              <p class="rounded-2xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
                Le courtier est en local. La carte flashée ne pourra pas remonter sur ce site. Mettez l’hôte public dans Admin → Réglages.
              </p>
            ) : null}
          </div>
          {status && step === "network" ? <p class="mt-3 text-sm text-error">{status}</p> : null}
          <div class="mt-5 flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-12 rounded-2xl" type="button" disabled={busy} onClick={() => go("wiring")}>
              <ChevronLeft size={18} aria-hidden="true" />
              Retour
            </button>
            <button class="btn btn-primary min-h-12 rounded-2xl px-6" type="button" disabled={busy} onClick={() => void runFlash()}>
              <Usb size={18} aria-hidden="true" />
              Flasher maintenant
            </button>
          </div>
        </section>
      ) : null}

      {step === "flash" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="flash">
          <p class="page-kicker">Étape 7 · 8</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">Écriture en cours</h2>
          <p class="mt-2 text-sm text-base-content/70">{status || "Connexion USB…"}</p>
          <div class="flash-progress mt-4" role="progressbar" aria-valuenow={progress ?? undefined}>
            <div
              class={`flash-progress__bar ${progress == null ? "is-indeterminate" : ""}`}
              style={progress == null ? undefined : { width: `${progress}%` }}
            />
          </div>
          <p class="mt-3 text-sm text-base-content/60">Ne débranchez pas l’USB.</p>
        </section>
      ) : null}

      {step === "done" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="done">
          <div class="flex items-center gap-2 text-success">
            <Check size={24} aria-hidden="true" />
            <h2 class="font-display text-2xl font-bold text-base-content">ESP prêt</h2>
          </div>
          <p class="mt-2 text-sm text-base-content/75">{doneMessage}</p>
          {device ? (
            <p class="mt-2 font-mono text-sm text-base-content/60">{device.deviceKey}</p>
          ) : null}
          <div class="mt-5 flex flex-wrap gap-2">
            <a class="btn btn-primary min-h-12 rounded-2xl px-6" href="/flotte">
              Voir les appareils
            </a>
            <button
              class="btn btn-outline min-h-12 rounded-2xl"
              type="button"
              onClick={() => {
                setDevice(null);
                setDeviceName("");
                setStatus("");
                setProgress(null);
                go("name");
              }}
            >
              Ajouter un autre ESP
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
