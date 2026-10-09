/** @jsxImportSource preact */
import type { ComponentChildren } from "preact";
import { Check, ChevronLeft, ChevronRight, Cpu, Download, RefreshCw, Usb, Wifi } from "lucide-preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import {
  detectHostOs,
  driverHint,
  osLabel,
  packagesForOs,
  probeSerialPort,
  serialSupported,
  type SerialProbeResult,
} from "../lib/esp-drivers";
import { detectEspChip, flashEsp32 } from "../lib/esp32-flash";
import { portalName, type DallasProbe, type SketchInput } from "../lib/esp32-sketch";
import {
  needsDallasFromComponents,
  profileFromComponents,
  suggestedGpio,
} from "../lib/esp-components";
import {
  DEVICE_PROFILES,
  WIZARD_STEPS,
  boardBlurb,
  pinLabel,
  pinOptions,
  profileNeedsDallas,
  type BoardKind,
  type DeviceProfile,
  type WizardStepId,
} from "../lib/esp-wiring";
import { ComponentPicker, WiringGuide } from "./ComponentGuide";
import {
  BOARD_VARIANTS,
  DEFAULT_VARIANT,
  variantsFor,
  type BoardVariantId,
} from "../lib/esp-boards";

function Field({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <label class="flex flex-col gap-1.5 text-sm">
      <span class="font-medium">{label}</span>
      {children}
    </label>
  );
}

export interface FlashWizardProps {
  deviceKey: string;
  network: string;
  mqttHost: string;
  mqttPort: number;
  periodSec: number;
  bench: boolean;
  wifiSsid: string;
  wifiPassword: string;
  gpio: number;
  board: BoardKind;
  profile: DeviceProfile;
  componentIds: string[];
  dallas: DallasProbe[];
  busy: boolean;
  onBoard: (board: BoardKind) => void;
  onProfile: (profile: DeviceProfile) => void;
  onComponents: (ids: string[]) => void;
  onGpio: (gpio: number) => void;
  onWifi: (ssid: string, password: string) => void;
  onPeriod: (periodSec: number) => void;
  onBusy: (busy: boolean) => void;
  onError: (message: string | null) => void;
  onStatus: (status: string) => void;
  onStepChange?: (step: WizardStepId) => void;
  onHeard: (addresses: string[]) => Promise<void> | void;
  prepareMqtt: () => Promise<Pick<SketchInput, "mqttHost" | "mqttPort" | "periodSec" | "bench">>;
}

function parseProgress(status: string): number | null {
  const match = status.match(/(\d+)\s*%/);
  if (!match) return null;
  return Math.min(99, Number(match[1]));
}

function WiringSchema({
  board,
  gpio,
  showDallas,
}: {
  board: BoardKind;
  gpio: number;
  showDallas: boolean;
}) {
  const dataLabel = pinLabel(board, gpio);
  const is8266 = board === "ESP8266";

  if (!showDallas) {
    return (
      <div class="flash-wizard__schema" aria-hidden="true">
        <svg viewBox="0 0 520 200" role="img">
          <rect x="36" y="36" width={is8266 ? 168 : 178} height="128" rx="14" fill="#1e293b" />
          <rect x="46" y="46" width={is8266 ? 148 : 158} height="108" rx="10" fill="#334155" />
          <text x="58" y="72" fill="#e2e8f0" font-size="13" font-family="Syne, sans-serif" font-weight="700">
            {board}
          </text>
          <text x="58" y="92" fill="#94a3b8" font-size="11" font-family="DM Sans, sans-serif">
            Profil sans sonde Dallas
          </text>
          <g class="flash-usb">
            <rect x={is8266 ? 92 : 98} y="148" width="56" height="18" rx="4" fill="#0ea5e9" />
            <text x={is8266 ? 104 : 110} y="161" fill="#f0f9ff" font-size="10" font-family="DM Sans, sans-serif" font-weight="600">
              USB
            </text>
          </g>
          <text x="240" y="90" fill="#475569" font-size="12" font-family="DM Sans, sans-serif">
            Branchez uniquement l’USB pour flasher DFESP.
          </text>
        </svg>
      </div>
    );
  }

  return (
    <div class="flash-wizard__schema" aria-hidden="true">
      <svg viewBox="0 0 520 260" role="img">
        <defs>
          <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="2" stdDeviation="2" flood-opacity="0.12" />
          </filter>
        </defs>

        <g filter="url(#soft)">
          <rect x="36" y="42" width={is8266 ? 168 : 178} height="168" rx="14" fill="#1e293b" />
          <rect x="46" y="52" width={is8266 ? 148 : 158} height="148" rx="10" fill="#334155" />
          <text x="58" y="78" fill="#e2e8f0" font-size="13" font-family="Syne, sans-serif" font-weight="700">
            {board}
          </text>
          <text x="58" y="96" fill="#94a3b8" font-size="10" font-family="DM Sans, sans-serif">
            {is8266 ? "NodeMCU / Wemos" : "DevKit"}
          </text>

          {Array.from({ length: 8 }).map((_, index) => (
            <g key={`L${index}`}>
              <rect x="28" y={58 + index * 16} width="14" height="8" rx="1.5" fill="#cbd5e1" />
              <rect x={is8266 ? 198 : 208} y={58 + index * 16} width="14" height="8" rx="1.5" fill="#cbd5e1" />
            </g>
          ))}

          <circle class="flash-pulse" cx={is8266 ? 205 : 215} cy="106" r="7" fill="#0d6e63" />
          <text x={is8266 ? 224 : 234} y="110" fill="#0d6e63" font-size="11" font-family="DM Sans, sans-serif" font-weight="600">
            {dataLabel}
          </text>

          <g class="flash-usb">
            <rect x={is8266 ? 92 : 98} y="198" width="56" height="18" rx="4" fill="#0ea5e9" />
            <text x={is8266 ? 104 : 110} y="211" fill="#f0f9ff" font-size="10" font-family="DM Sans, sans-serif" font-weight="600">
              USB
            </text>
          </g>
        </g>

        <g filter="url(#soft)">
          <rect x="360" y="78" width="118" height="92" rx="12" fill="#fff" stroke="#d5dee8" />
          <circle cx="419" cy="112" r="18" fill="#fecaca" stroke="#c2410c" stroke-width="2" />
          <text x="392" y="148" fill="#0f172a" font-size="12" font-family="Syne, sans-serif" font-weight="600">
            DS18B20
          </text>
          <text x="386" y="164" fill="#64748b" font-size="10" font-family="DM Sans, sans-serif">
            sonde Dallas
          </text>
        </g>

        <path class="flash-wire flash-wire--vcc" d={`M${is8266 ? 205 : 215} 74 C 280 74, 300 92, 360 96`} />
        <path class="flash-wire flash-wire--data" d={`M${is8266 ? 205 : 215} 106 C 290 106, 310 118, 360 118`} />
        <path class="flash-wire flash-wire--gnd" d={`M${is8266 ? 205 : 215} 138 C 280 138, 300 140, 360 140`} />

        <g font-family="DM Sans, sans-serif" font-size="10" font-weight="600">
          <text x="268" y="68" fill="#c2410c">
            3V3
          </text>
          <text x="268" y="102" fill="#0d6e63">
            DATA
          </text>
          <text x="268" y="154" fill="#0f172a">
            GND
          </text>
        </g>

        <text x="36" y="248" fill="#64748b" font-size="11" font-family="DM Sans, sans-serif">
          Résistance 4,7 kΩ entre 3V3 et DATA recommandée.
        </text>
      </svg>
    </div>
  );
}

export function FlashWizard(props: FlashWizardProps) {
  const [step, setStep] = useState<WizardStepId>("drivers");
  const [localSsid, setLocalSsid] = useState(props.wifiSsid);
  const [localPass, setLocalPass] = useState(props.wifiPassword);
  const [localPeriod, setLocalPeriod] = useState(String(props.periodSec));
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [heardCount, setHeardCount] = useState(0);
  const [doneMessage, setDoneMessage] = useState("");
  const [hostOs] = useState(() => detectHostOs());
  const [probe, setProbe] = useState<SerialProbeResult | null>(null);
  const [probing, setProbing] = useState(false);
  const [detectingChip, setDetectingChip] = useState(false);
  const [chipAuto, setChipAuto] = useState<BoardKind | null>(null);
  const [chipName, setChipName] = useState<string | null>(null);
  const [chipError, setChipError] = useState<string | null>(null);
  const [installerOpened, setInstallerOpened] = useState<string | null>(null);
  const [boardVariant, setBoardVariant] = useState<BoardVariantId>(DEFAULT_VARIANT[props.board]);

  const needsDallas =
    needsDallasFromComponents(props.componentIds) || profileNeedsDallas(props.profile);

  function applyComponents(ids: string[]) {
    props.onComponents(ids);
    const nextProfile = profileFromComponents(ids);
    props.onProfile(nextProfile);
    const gpio = suggestedGpio(ids, props.board);
    if (gpio != null) props.onGpio(gpio);
  }

  useEffect(() => {
    setLocalSsid(props.wifiSsid);
  }, [props.wifiSsid]);
  useEffect(() => {
    setLocalPass(props.wifiPassword);
  }, [props.wifiPassword]);
  useEffect(() => {
    setLocalPeriod(String(props.periodSec));
  }, [props.periodSec]);
  useEffect(() => {
    props.onStepChange?.(step);
  }, [step]);

  const stepIndex = WIZARD_STEPS.findIndex((item) => item.id === step);
  const pins = useMemo(() => pinOptions(props.board), [props.board]);
  const driverPackages = useMemo(() => packagesForOs(hostOs), [hostOs]);
  const serialOk = serialSupported();
  const usbReady = Boolean(probe && probe.ok);
  const showDriverInstallers = Boolean(probe && !probe.ok);

  function applyBoard(kind: BoardKind, variant?: BoardVariantId) {
    props.onBoard(kind);
    const next = variant && variantsFor(kind).some((item) => item.id === variant)
      ? variant
      : DEFAULT_VARIANT[kind];
    setBoardVariant(next);
    const options = pinOptions(kind);
    if (!options.some((pin) => pin.gpio === props.gpio)) {
      props.onGpio(options[0]?.gpio ?? 4);
    }
  }

  async function identifyChip() {
    setDetectingChip(true);
    setChipError(null);
    props.onStatus("Identification de la carte…");
    try {
      const detected = await detectEspChip();
      if (detected.ok) {
        setChipAuto(detected.family);
        setChipName(detected.name);
        applyBoard(detected.family, DEFAULT_VARIANT[detected.family]);
        props.onStatus(`Carte ${detected.name} détectée`);
        go("board");
      } else {
        setChipAuto(null);
        setChipName(null);
        setChipError(detected.message);
        props.onStatus(detected.message);
        go("board");
      }
    } finally {
      setDetectingChip(false);
    }
  }

  async function checkDrivers() {
    setProbing(true);
    props.onError(null);
    setChipError(null);
    try {
      const result = await probeSerialPort();
      setProbe(result);
      if (result.ok) {
        setInstallerOpened(null);
        props.onStatus(`USB prêt · ${result.name}`);
        setProbing(false);
        await identifyChip();
        return;
      }
      setChipAuto(null);
      setChipName(null);
      props.onStatus(result.message);
    } finally {
      setProbing(false);
    }
  }

  function openInstaller(href: string, label: string) {
    window.open(href, "_blank", "noopener,noreferrer");
    setInstallerOpened(label);
  }

  function go(next: WizardStepId) {
    setStep(next);
  }

  function syncWifi() {
    props.onWifi(localSsid.trim(), localPass);
    const period = Number(localPeriod);
    if (Number.isFinite(period) && period >= 5) props.onPeriod(period);
  }

  async function runFlash() {
    syncWifi();
    props.onBusy(true);
    props.onError(null);
    setStatus("Préparation…");
    setProgress(null);
    setHeardCount(0);
    go("flash");
    try {
      const payload: SketchInput = {
        deviceKey: props.deviceKey,
        wifiSsid: localSsid.trim(),
        wifiPassword: localPass,
        mqttHost: props.mqttHost,
        mqttPort: props.mqttPort,
        gpio: props.gpio,
        periodSec: Number(localPeriod) || props.periodSec,
        bench: props.bench,
        dallas: needsDallas ? props.dallas : [],
      };
      const heard = await flashEsp32(
        payload,
        (text) => {
          setStatus(text);
          props.onStatus(text);
          const pct = parseProgress(text);
          setProgress(pct);
        },
        async () => {
          const mqtt = await props.prepareMqtt();
          payload.mqttHost = mqtt.mqttHost;
          payload.mqttPort = mqtt.mqttPort;
          payload.periodSec = Number(localPeriod) || mqtt.periodSec;
          payload.bench = mqtt.bench;
          payload.gpio = props.gpio;
        },
        props.board,
      );
      setHeardCount(heard.length);
      await props.onHeard(heard);
      const message = heard.length
        ? `${heard.length} sonde${heard.length > 1 ? "s" : ""} détectée${heard.length > 1 ? "s" : ""} sur le bus.`
        : localSsid.trim()
          ? "La carte rejoint le Wi-Fi. Les sondes s’annoncent toutes seules."
          : `Ouvrez le réseau ${portalName(props.deviceKey)} pour saisir le Wi-Fi.`;
      setDoneMessage(message);
      setProgress(100);
      setStatus("Flash terminé.");
      go("done");
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotFoundError") {
        setStatus("Aucun port choisi.");
        props.onStatus("Aucun port choisi.");
        setProbe({
          ok: false,
          reason: "cancelled",
          message: "Aucun port série choisi. Vérifiez le driver USB, puis réessayez.",
        });
        go("drivers");
      } else {
        const message = err instanceof Error ? err.message : "Flash impossible.";
        props.onError(message);
        setStatus(message);
        go("config");
      }
    } finally {
      props.onBusy(false);
    }
  }

  return (
    <div class="flash-wizard">
      <nav class="flash-wizard__steps" aria-label="Étapes du flash DFESP">
        {WIZARD_STEPS.map((item, index) => {
          const state = index < stepIndex ? "is-done" : index === stepIndex ? "is-active" : "";
          return (
            <div key={item.id} class={`flash-wizard__step-dot ${state}`}>
              <span aria-hidden="true">{index < stepIndex ? "✓" : index + 1}</span>
              <span class="truncate">{item.title}</span>
            </div>
          );
        })}
      </nav>

      {step === "drivers" ? (
        <div class="flash-wizard__panel flex flex-col gap-3" key="drivers">
          <h3 class="font-display text-xl font-medium">Port USB</h3>
          <p class="text-sm text-base-content/65">
            Machine : <span class="font-medium">{osLabel(hostOs)}</span>. Branchez la carte DFESP, puis vérifiez le port —
            on identifiera ensuite automatiquement ESP32 ou ESP8266.
          </p>

          {!serialOk.ok ? (
            <p class="rounded-box border border-error/25 bg-error/10 px-3 py-2 text-sm text-error" role="alert">
              {serialOk.message}
            </p>
          ) : null}

          {usbReady && probe && probe.ok ? (
            <p class="rounded-box border border-success/25 bg-success/10 px-3 py-2 text-sm text-success">
              Driver OK — {probe.name} détecté
              {probe.vendorId ? ` (USB 0x${probe.vendorId.toString(16)})` : ""}.
            </p>
          ) : null}

          {probe && !probe.ok ? (
            <p class="rounded-box border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning" role="status">
              {probe.message}
            </p>
          ) : null}

          {detectingChip ? (
            <p class="rounded-box border border-info/25 bg-info/10 px-3 py-2 text-sm text-info" role="status">
              Identification de la carte en cours…
            </p>
          ) : null}

          {installerOpened ? (
            <p class="rounded-box border border-info/25 bg-info/10 px-3 py-2 text-sm text-info">
              Installateur ouvert : {installerOpened}. Terminez l’installation, rebranchez la carte, puis cliquez sur « Revérifier ».
            </p>
          ) : null}

          <button
            class="btn btn-primary min-h-11 self-start"
            type="button"
            disabled={probing || detectingChip || !serialOk.ok || hostOs === "ios"}
            onClick={() => void checkDrivers()}
          >
            {probing || detectingChip ? (
              <span class="loading loading-spinner loading-sm" aria-hidden="true" />
            ) : (
              <Usb size={18} aria-hidden="true" />
            )}
            {usbReady ? "Revérifier et détecter la carte" : "Vérifier le port USB"}
          </button>

          {showDriverInstallers && (hostOs === "windows" || hostOs === "mac" || hostOs === "linux" || hostOs === "unknown") ? (
            <div class="flex flex-col gap-2">
              <h4 class="text-sm font-medium">Installer le driver manquant</h4>
              <p class="text-sm text-base-content/65">
                {driverHint("unknown", hostOs)} Souvent CH340 ou CP210x selon la puce USB de la carte.
              </p>
              <ul class="flex flex-col gap-2">
                {driverPackages
                  .filter((pack) => pack.chip === "cp210x" || pack.chip === "ch340" || pack.chip === "ftdi" || pack.chip === "espressif")
                  .map((pack) => (
                    <li key={pack.chip} class="flex flex-col gap-2 rounded-box border border-base-300 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div class="min-w-0">
                        <p class="font-medium">{pack.name}</p>
                        <p class="text-sm text-base-content/65">{pack.blurb}</p>
                      </div>
                      {pack.link ? (
                        <button
                          class="btn btn-outline btn-sm min-h-10 shrink-0"
                          type="button"
                          onClick={() => openInstaller(pack.link!.href, pack.link!.label)}
                        >
                          <Download size={16} aria-hidden="true" />
                          {pack.link.label}
                        </button>
                      ) : null}
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}

          {!probe && serialOk.ok ? (
            <p class="text-sm text-base-content/60">Les liens d’installation n’apparaissent que si le port USB n’est pas reconnu.</p>
          ) : null}

          {hostOs === "android" || hostOs === "ios" ? (
            <p class="text-sm text-base-content/70">
              Le flash USB se fait depuis un ordinateur (Chrome ou Edge). Sur téléphone, utilisez plutôt le programme Arduino en secours.
            </p>
          ) : null}

          <div class="flex flex-wrap gap-2">
            <button
              class="btn btn-primary min-h-11"
              type="button"
              disabled={!usbReady || detectingChip}
              onClick={() => void (chipAuto ? go("board") : identifyChip())}
            >
              Continuer
              <ChevronRight size={18} aria-hidden="true" />
            </button>
            {!usbReady ? (
              <button class="btn btn-ghost min-h-11" type="button" onClick={() => go("board")}>
                Choisir la carte à la main
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {step === "board" ? (
        <div class="flash-wizard__panel flex flex-col gap-3" key="board">
          <h3 class="font-display text-xl font-medium">
            {chipAuto ? "Carte détectée" : "Quelle carte branchez-vous ?"}
          </h3>
          {chipAuto && chipName ? (
            <p class="rounded-box border border-success/25 bg-success/10 px-3 py-2 text-sm text-success">
              {chipName} reconnue automatiquement — schéma et broche adaptés.
            </p>
          ) : (
            <p class="text-sm text-base-content/65">
              {chipError
                ? `${chipError} Choisissez le type à la main.`
                : "Le type se lit sur la puce via USB après le test du port. Vous pouvez aussi choisir à la main."}
            </p>
          )}
          <label class="flex flex-col gap-1.5 text-sm">
            <span class="font-medium">Modèle de carte</span>
            <select
              class="select select-bordered min-h-11 w-full bg-base-100"
              value={boardVariant}
              onChange={(event) => {
                const id = (event.currentTarget as HTMLSelectElement).value as BoardVariantId;
                const found = BOARD_VARIANTS.find((item) => item.id === id);
                if (found) applyBoard(found.family, found.id);
              }}
            >
              {BOARD_VARIANTS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} — {item.modules[0]}
                </option>
              ))}
            </select>
            <span class="text-xs text-base-content/60">
              {BOARD_VARIANTS.find((item) => item.id === boardVariant)?.subtitle} L’USB identifie la puce, pas le connecteur : un WROOM-32B 30 broches n’a pas le même silkscreen qu’un DevKitC 38 broches.
            </span>
          </label>

          <div class="grid gap-3 sm:grid-cols-2">
            {(["ESP32", "ESP8266"] as BoardKind[]).map((kind) => {
              const active = props.board === kind;
              const auto = chipAuto === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  class={`flex min-h-28 flex-col items-start gap-2 rounded-box border p-4 text-left transition ${
                    active ? "border-primary bg-teal-soft/60 ring-2 ring-primary/30" : "border-base-300 bg-base-100 hover:border-primary/40"
                  }`}
                  onClick={() => applyBoard(kind)}
                >
                  <Cpu size={20} class={active ? "text-primary" : "text-base-content/50"} aria-hidden="true" />
                  <span class="font-display text-lg font-semibold">
                    {kind}
                    {auto ? " · auto" : ""}
                  </span>
                  <span class="text-sm text-base-content/65">{boardBlurb(kind)}</span>
                </button>
              );
            })}
          </div>

          <p class="text-sm text-base-content/65">
            Ensuite, choisissez vos capteurs / actionneurs — le profil et le schéma se mettent à jour tout seuls.
          </p>

          <div class="flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-11" type="button" onClick={() => go("drivers")}>
              <ChevronLeft size={18} aria-hidden="true" />
              Retour
            </button>
            {!chipAuto ? (
              <button
                class="btn btn-outline min-h-11"
                type="button"
                disabled={detectingChip || !usbReady}
                onClick={() => void identifyChip()}
              >
                {detectingChip ? <span class="loading loading-spinner loading-sm" aria-hidden="true" /> : <RefreshCw size={18} aria-hidden="true" />}
                Détecter via USB
              </button>
            ) : null}
            <button class="btn btn-primary min-h-11" type="button" onClick={() => go("components")}>
              Continuer
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {step === "components" ? (
        <div class="flash-wizard__panel flex flex-col gap-3" key="components">
          <h3 class="font-display text-xl font-medium">Quels composants branchez-vous ?</h3>
          <p class="text-sm text-base-content/65">
            Guide pas à pas inspiré des familles{" "}
            <a class="link link-primary" href="https://esphome.io/components/" target="_blank" rel="noreferrer">
              ESPHome Components
            </a>
            . Sélectionnez un ou plusieurs modules.
          </p>
          <ComponentPicker board={props.board} selected={props.componentIds} onChange={applyComponents} compact />
          <p class="text-sm text-base-content/65">
            Profil déduit :{" "}
            <span class="font-medium">
              {DEVICE_PROFILES.find((p) => p.id === props.profile)?.title ?? props.profile}
            </span>
          </p>
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-11" type="button" onClick={() => go("board")}>
              <ChevronLeft size={18} aria-hidden="true" />
              Retour
            </button>
            <button class="btn btn-outline min-h-11" type="button" onClick={() => applyComponents([])}>
              Aucun (générique)
            </button>
            <button class="btn btn-primary min-h-11" type="button" onClick={() => go("wiring")}>
              Voir le câblage
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {step === "wiring" ? (
        <div class="flash-wizard__panel flex flex-col gap-3" key="wiring">
          <h3 class="font-display text-xl font-medium">Câblage {props.board}</h3>
          <p class="text-sm text-base-content/65">
            Suivez le schéma pour chaque module sélectionné, puis branchez l’USB pour flasher.
          </p>
          <WiringGuide board={props.board} boardId={boardVariant} componentIds={props.componentIds} />
          {needsDallas && !props.componentIds.includes("ds18b20") ? (
            <WiringSchema board={props.board} gpio={props.gpio} showDallas />
          ) : null}
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-11" type="button" onClick={() => go("components")}>
              <ChevronLeft size={18} aria-hidden="true" />
              Retour
            </button>
            <button class="btn btn-primary min-h-11" type="button" onClick={() => go("config")}>
              Câblage OK
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {step === "config" ? (
        <div class="flash-wizard__panel flex flex-col gap-3" key="config">
          <h3 class="font-display text-xl font-medium">Réglages de cette carte</h3>
          <p class="text-sm text-base-content/65">
            Identifiant <span class="font-medium">{props.deviceKey}</span>
            {props.mqttHost ? ` · courtier ${props.mqttHost}` : " · courtier local (127.0.0.1)"}
            {" · "}
            profil {DEVICE_PROFILES.find((p) => p.id === props.profile)?.title ?? props.profile}
          </p>
          {needsDallas ? (
            <Field label="Broche data (Dallas)">
              <select
                class="select select-bordered min-h-11 w-full bg-base-100"
                value={props.gpio}
                disabled={props.busy}
                onChange={(event) => props.onGpio(Number((event.currentTarget as HTMLSelectElement).value))}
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
          {props.componentIds.length ? (
            <WiringGuide board={props.board} boardId={boardVariant} componentIds={props.componentIds} />
          ) : (
            <WiringSchema board={props.board} gpio={props.gpio} showDallas={needsDallas} />
          )}
          <Field label="Période de mesure (secondes)">
            <input
              class="input input-bordered min-h-11 w-full bg-base-100"
              type="number"
              min={5}
              max={300}
              value={localPeriod}
              disabled={props.busy}
              onInput={(event) => setLocalPeriod((event.currentTarget as HTMLInputElement).value)}
            />
          </Field>
          <div class="rounded-box border border-base-300 p-3">
            <div class="mb-2 flex items-center gap-2 text-sm font-medium">
              <Wifi size={16} aria-hidden="true" />
              Wi-Fi du site (optionnel)
            </div>
            <p class="mb-3 text-sm text-base-content/65">
              Si vide, la carte ouvre {props.network || portalName(props.deviceKey)} pour la saisie sur place.
            </p>
            <form
              class="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
              }}
            >
              <Field label="SSID">
                <input
                  class="input input-bordered min-h-11 w-full bg-base-100"
                  value={localSsid}
                  disabled={props.busy}
                  autocomplete="off"
                  onInput={(event) => setLocalSsid((event.currentTarget as HTMLInputElement).value)}
                />
              </Field>
              <Field label="Mot de passe">
                <input
                  class="input input-bordered min-h-11 w-full bg-base-100"
                  type="password"
                  value={localPass}
                  disabled={props.busy}
                  autocomplete="new-password"
                  onInput={(event) => setLocalPass((event.currentTarget as HTMLInputElement).value)}
                />
              </Field>
            </form>
          </div>
          {status && step === "config" ? <p class="text-sm text-error">{status}</p> : null}
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-11" type="button" disabled={props.busy} onClick={() => go("wiring")}>
              <ChevronLeft size={18} aria-hidden="true" />
              Retour
            </button>
            <button class="btn btn-primary min-h-11" type="button" disabled={props.busy} onClick={() => void runFlash()}>
              <Usb size={18} aria-hidden="true" />
              Flasher maintenant
            </button>
          </div>
        </div>
      ) : null}

      {step === "flash" ? (
        <div class="flash-wizard__panel flex flex-col gap-4" key="flash">
          <h3 class="font-display text-xl font-medium">Écriture en cours</h3>
          <p class="text-sm text-base-content/70">{status || "Connexion…"}</p>
          <div class="flash-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress ?? undefined}>
            <div class={`flash-progress__bar ${progress == null ? "is-indeterminate" : ""}`} style={progress == null ? undefined : { width: `${progress}%` }} />
          </div>
          <WiringSchema board={props.board} gpio={props.gpio} showDallas={needsDallas} />
          <p class="text-sm text-base-content/65">Ne débranchez pas l’USB pendant l’écriture.</p>
        </div>
      ) : null}

      {step === "done" ? (
        <div class="flash-wizard__panel flex flex-col gap-3" key="done">
          <div class="flex items-center gap-2 text-success">
            <Check size={22} aria-hidden="true" />
            <h3 class="font-display text-xl font-medium text-base-content">Carte DFESP prête</h3>
          </div>
          <p class="text-sm text-base-content/75">{doneMessage}</p>
          {heardCount ? (
            <p class="rounded-box border border-success/25 bg-success/10 px-3 py-2 text-sm text-success">
              {heardCount} adresse{heardCount > 1 ? "s" : ""} enregistrée{heardCount > 1 ? "s" : ""}. Nommez-les si besoin.
            </p>
          ) : null}
          <button
            class="btn btn-outline min-h-11 self-start"
            type="button"
            onClick={() => {
              setStatus("");
              setProgress(null);
              go("board");
            }}
          >
            Reprogrammer
          </button>
        </div>
      ) : null}
    </div>
  );
}
