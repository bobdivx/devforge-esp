/** @jsxImportSource preact */
import {
  Activity,
  BedDouble,
  Boxes,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  Cpu,
  FileCode,
  Plus,
  RefreshCw,
  Router,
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
import { ESP_PURPOSES, ESP_USAGES, defaultModelFor, modelsForUsage, usageOfPurpose } from "../lib/esp-purposes";
import { ConfigurationCards } from "./ConfigurationCards";
import { NEW_DEVICE_SETUP, busNote, peripheralIds, syncBuses } from "../lib/setup-cards";
import { detectHostOs, osLabel, probeSerialPort, serialSupported } from "../lib/esp-drivers";
import { detectEspChip, flashEsp32 } from "../lib/esp32-flash";
import { ESP32_DEFAULTS, portalName, type DallasProbe, type SketchInput } from "../lib/esp32-sketch";
import { boardBlurb, pinOptions, type BoardKind, type DeviceProfile } from "../lib/esp-wiring";
import { apiJson } from "../lib/spaces";
import { normalizeDeviceList } from "../lib/fleet";
import { wiringFromFirmware } from "../lib/device-wiring";
import { restoreSetup, setupMeta } from "../lib/device-setup";
import {
  defaultBaud,
  esphomeName,
  generateEsphomeYaml,
  pinSlots,
  resolvePins,
  uartBaudKey, RADAR_BAUDS,
  uartConsumers,
  validateEsphomeYaml,
} from "../lib/esphome-yaml";
import { useEsphomeBuild } from "../lib/use-esphome-build";
import { isActiveStatus, lastJobLine, shouldResume } from "../lib/activity";
import { ComponentPicker, WiringGuide } from "./ComponentGuide";
import { EsphomeBuildPanel } from "./EsphomeBuildPanel";
import { YamlEditor } from "./YamlEditor";
import { YamlComponentsPanel } from "./YamlComponentsPanel";
import { EsphomeComponentPicker } from "./EsphomeComponentPicker";
import { choices, insertComponent, loadReference, type Reference } from "../lib/esphome-components";
import { Banner, Field, Loading, Locked, useGuard } from "./Spaces";
import { t } from "../i18n";
import { baseNameFor, nameProblem, slugOf, uniqueName } from "../lib/device-naming";
import { normalizeMac, type Matelas365Chip } from "../lib/matelas365-yaml";
import { Matelas365Setup, matelasMacError } from "./wizard/Matelas365Setup";

interface LastJob {
  id: string;
  status: string;
  createdAt?: string | null;
  completedAt?: string | null;
  oldVersion?: boolean;
}

type StepId = "name" | "board" | "purpose" | "model" | "hardware" | "wiring" | "network" | "yaml" | "flash" | "done";

const STEPS: { id: StepId; title: string }[] = [
  { id: "name", title: t("common.name") },
  { id: "board", title: t("common.board") },
  { id: "purpose", title: t("espCreateWizard.use") },
  { id: "model", title: t("espCreateWizard.model") },
  { id: "hardware", title: t("espCreateWizard.hardware") },
  { id: "wiring", title: t("common.wiring_2") },
  { id: "network", title: "Wi‑Fi" },
  { id: "yaml", title: "YAML" },
  { id: "flash", title: "Flash" },
  { id: "done", title: t("common.ready") },
];

const TOTAL_STEPS = STEPS.length;

function stepNumber(id: StepId): number {
  return STEPS.findIndex((s) => s.id === id) + 1;
}

/** Choix Wi-Fi : id d'un réseau enregistré dans Admin, « other » (saisie) ou « portal » (portail captif). */
type WifiChoice = string;

interface WifiNetwork {
  id: string;
  ssid: string;
  priority: number;
}

interface Device {
  id: string;
  deviceKey: string;
  name: string;
  chip?: string;
  profile?: string;
  fwVersion?: string;
  ip?: string | null;
  meta?: Record<string, unknown> & { deviceToken?: string };
}

interface Provisioning {
  deviceKey: string;
  deviceToken: string;
  ssid: string;
  password: string;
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

function purposeIcon(id: string) {
  return id === "matelas365"
    ? BedDouble
    : id === "actuator"
    ? Zap
    : id === "generic"
      ? Wifi
      : id === "presence" || id === "radar2450" || id === "radar" || id === "radar2412"
        ? Activity
        : id === "climate" || id === "climate_aht20"
          ? CloudRain
          : id === "air"
            ? Wind
            : id === "custom"
              ? Boxes
              : Thermometer;
}

export function EspCreateWizard() {
  const guard = useGuard("flotte");
  const [step, setStep] = useState<StepId>("name");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);

  const [deviceName, setDeviceNameRaw] = useState("");
  // Nom saisi par l'utilisateur : tant qu'il n'y touche pas, le nom suit la suggestion (périphérique).
  const [nameTouched, setNameTouched] = useState(false);
  const [fleet, setFleet] = useState<{ id: string; name: string; deviceKey?: string }[]>([]);
  const setDeviceName = (v: string) => setDeviceNameRaw(v);
  const [device, setDevice] = useState<Device | null>(null);
  const [board, setBoard] = useState<BoardKind>("ESP32");
  const [profile, setProfile] = useState<DeviceProfile>("generic");
  // Nouvel appareil : rien de présélectionné (ni carte, ni usage, ni composant, ni MQTT).
  const [boardChosen, setBoardChosen] = useState(false);
  const [purposeId, setPurposeId] = useState<string>(NEW_DEVICE_SETUP.purposeId);
  // Usage (étape « Usage ») puis modèle (étape « Modèle ») : purposeId = modèle choisi.
  const [usageId, setUsageId] = useState<string>(usageOfPurpose(NEW_DEVICE_SETUP.purposeId));
  const usageModels = useMemo(() => modelsForUsage(usageId), [usageId]);
  const [componentIds, setComponentIds] = useState<string[]>([...NEW_DEVICE_SETUP.componentIds]);
  const [gpio, setGpio] = useState<number>(ESP32_DEFAULTS.gpio);
  const [pins, setPins] = useState<Record<string, number>>({});
  const [dallas, setDallas] = useState<DallasProbe[]>([]);
  // Modèle Matelas chauffant 365 (BLE) : puce et adresse du matelas (pas de câblage).
  const [bleChip, setBleChip] = useState<Matelas365Chip>("esp32");
  const [bleMac, setBleMac] = useState("");
  const isMatelas = purposeId === "matelas365";
  const [doneMessage, setDoneMessage] = useState("");

  // Wi-Fi : la liste ne contient jamais de mot de passe.
  const [wifiNetworks, setWifiNetworks] = useState<WifiNetwork[]>([]);
  const [wifiLoading, setWifiLoading] = useState(false);
  const [wifiError, setWifiError] = useState<string | null>(null);
  const [wifiChoice, setWifiChoice] = useState<WifiChoice>("");
  const [storedWifiId, setStoredWifiId] = useState<string>("");
  const [manualSsid, setManualSsid] = useState("");
  const [manualPassword, setManualPassword] = useState("");

  // YAML ESPHome
  const [yaml, setYaml] = useState("");
  const [yamlDirty, setYamlDirty] = useState(false);
  const [yamlErrors, setYamlErrors] = useState<string[]>([]);
  const [heartbeat, setHeartbeat] = useState(true);
  /** Composants choisis dans le référentiel ESPHome (clés « nom/domaine »), ajoutés au YAML généré. */
  const [extras, setExtras] = useState<string[]>([]);
  const [reference, setReference] = useState<Reference | null>(null);
  const [showQuickFlash, setShowQuickFlash] = useState(false);
  const build = useEsphomeBuild();
  const [lastJob, setLastJob] = useState<LastJob | null>(null);

  const [hostOs] = useState(() => detectHostOs());
  const [probing, setProbing] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [chipName, setChipName] = useState<string | null>(null);
  const [usbOk, setUsbOk] = useState(false);

  const stepIndex = STEPS.findIndex((s) => s.id === step);
  const serialOk = serialSupported();
  const needsDallas = needsDallasFromComponents(componentIds);
  const boardPins = useMemo(() => pinOptions(board), [board]);
  const slots = useMemo(() => pinSlots(componentIds, board), [componentIds, board]);
  const suggestedName = useMemo(
    () => uniqueName(baseNameFor({ componentIds, profile, board }), fleet.filter((d) => d.id !== device?.id)),
    [componentIds, profile, board, fleet, device?.id],
  );
  const normalizedName = deviceName.trim().toLowerCase();
  const nameError = nameProblem(deviceName || (nameTouched ? "" : suggestedName), fleet, device?.id);
  // Nom non saisi : il suit la suggestion (« Radar LD2450 », « Radar LD2450 2 »…).
  useEffect(() => {
    if (!nameTouched && deviceName !== suggestedName) setDeviceNameRaw(suggestedName);
  }, [nameTouched, suggestedName]);
  const resolvedPins = useMemo(
    () => resolvePins(componentIds, board, { ...(needsDallas ? { "onewire.data": gpio } : {}), ...pins }),
    [componentIds, board, pins, gpio, needsDallas],
  );
  const duplicatePins = useMemo(() => {
    const seen = new Map<number, string>();
    const dups: string[] = [];
    for (const slot of slots) {
      const value = resolvedPins[slot.key];
      if (seen.has(value)) dups.push(t("espCreateWizard.gpio", { value, p1: seen.get(value), label: slot.label }));
      else seen.set(value, slot.label);
    }
    return dups;
  }, [slots, resolvedPins]);

  async function loadWifiNetworks(preferredId = storedWifiId) {
    setWifiLoading(true);
    setWifiError(null);
    try {
      const list = await apiJson<WifiNetwork[]>("/api/wifi-networks");
      const sorted = [...(Array.isArray(list) ? list : [])].sort((a, b) => b.priority - a.priority);
      setWifiNetworks(sorted);
      setWifiChoice((current) => {
        if (current && (current === "other" || current === "portal" || sorted.some((n) => n.id === current))) return current;
        if (preferredId && sorted.some((n) => n.id === preferredId)) return preferredId;
        return sorted[0]?.id ?? "other";
      });
    } catch (err) {
      setWifiError(
        t("espCreateWizard.couldn_t_load_saved_wi", { p0: err instanceof Error ? err.message : t("espCreateWizard.unknown_error") }),
      );
      setWifiChoice((current) => current || "other");
    } finally {
      setWifiLoading(false);
    }
  }

  useEffect(() => {
    if (guard.loading || guard.denied) return;

    void apiJson<{ gpio: number }>("/api/admin/settings")
      .then((s) => {
        if (Number.isFinite(s.gpio)) setGpio(s.gpio);
      })
      .catch(() => undefined);

    void apiJson<unknown>("/api/devices")
      .then((data) => setFleet(normalizeDeviceList<Device>(data).map((d) => ({ id: d.id, name: d.name, deviceKey: d.deviceKey }))))
      .catch(() => undefined);
    const existingId = new URL(location.href).searchParams.get("device");
    if (!existingId) {
      void loadWifiNetworks("");
      return;
    }
    void apiJson<unknown>("/api/devices")
      .then((data) => {
        const found = normalizeDeviceList<Device>(data).find((item) => item.id === existingId);
        if (!found) {
          setError(t("espCreateWizard.device_not_found_new_device"));
          void loadWifiNetworks("");
          return;
        }
        setDevice(found);
        setDeviceName(found.name);
        setNameTouched(true);
        const meta = (found.meta || {}) as Record<string, unknown>;
        const storedBoard = typeof meta.board === "string" ? meta.board : "";
        const chip = (found.chip || "").toLowerCase();
        const nextBoard: BoardKind = storedBoard === "ESP8266" || chip.includes("8266") ? "ESP8266" : "ESP32";
        setBoard(nextBoard);
        setBoardChosen(true);
        let restored = restoreSetup(found);
        // Ancien appareil sans métadonnées : la variante du firmware maison (ex. 2.2.0-ld2451)
        // désigne le module réellement câblé — ce n'est pas le repli « premier radar » d'avant.
        if (!restored.exact) {
          const fromFw = wiringFromFirmware(found.fwVersion || "");
          if (fromFw) {
            restored = {
              ...restored,
              purposeId: "custom",
              componentIds: fromFw.componentIds,
              pins: { ...fromFw.pins, ...restored.pins },
              nextStep: "board",
            };
          }
        }
        setPurposeId(restored.purposeId);
        setUsageId(usageOfPurpose(restored.purposeId));
        setComponentIds(restored.componentIds);
        setProfile((found.profile as DeviceProfile) || restored.profile);
        if (restored.gpio != null) setGpio(restored.gpio);
        else {
          const g = suggestedGpio(restored.componentIds, nextBoard);
          if (g != null) setGpio(g);
        }
        setPins(restored.pins);
        const ble = (meta.ble || {}) as { chip?: string; mac?: string };
        if (ble.chip === "esp32" || ble.chip === "esp32c3" || ble.chip === "esp32s3") setBleChip(ble.chip);
        if (typeof ble.mac === "string") setBleMac(ble.mac);
        if (Array.isArray(meta.esphomeExtras)) setExtras(meta.esphomeExtras.filter((x: unknown) => typeof x === "string"));
        if (typeof meta.esphomeYaml === "string" && meta.esphomeYaml.trim()) {
          setYaml(meta.esphomeYaml);
          setYamlDirty(true);
        }
        const wifiId = typeof meta.wifiId === "string" ? meta.wifiId : "";
        setStoredWifiId(wifiId);
        void loadWifiNetworks(wifiId);
        const wanted = new URL(location.href).searchParams.get("etape") as StepId | null;
        const known = restored.componentIds.some((id) => id !== "wifi" && id !== "mqtt");
        go(wanted && known && STEPS.some((s) => s.id === wanted) && wanted !== "done" ? wanted : restored.nextStep);
        // Compilation lancée plus tôt (la quitter ne l'annule pas) : on reprend son suivi à l'étape Flash.
        void apiJson<LastJob | null>(`/api/esphome/compile/active?deviceId=${encodeURIComponent(found.id)}`)
          .then((job) => {
            if (!job) return;
            if (!shouldResume(job)) {
              // Terminé ou en échec : simple rappel discret, l'action principale reste « Compiler ».
              setLastJob(job);
              return;
            }
            build.resume(job.id, { chip: nextBoard === "ESP8266" ? "esp8266" : "esp32", deviceId: found.id });
            if (isActiveStatus(job.status)) go("flash");
          })
          .catch(() => undefined);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : t("espCreateWizard.couldn_t_read_device"));
        void loadWifiNetworks("");
      });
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
    setComponentIds(syncBuses(purpose.componentIds));
    const g = suggestedGpio(purpose.componentIds, board);
    if (g != null) setGpio(g);
  }

  /** Usage choisi : modèle effacé (sauf modèle unique, déjà sélectionné) — pas de modèle d'office. */
  function applyUsage(id: string) {
    if (id === usageId && (purposeId || !modelsForUsage(id).length)) return;
    setUsageId(id);
    if (id === "custom") {
      applyPurpose("custom");
      return;
    }
    const only = defaultModelFor(id);
    if (only) applyPurpose(only);
    else {
      setPurposeId("");
      setProfile("generic");
      setComponentIds([...NEW_DEVICE_SETUP.componentIds]);
    }
  }

  function applyComponents(next: string[]) {
    // Bus recalculés : retirer le dernier composant d'un bus retire aussi le bus.
    const ids = syncBuses(next);
    setComponentIds(ids);
    setProfile(profileFromComponents(ids));
    const g = suggestedGpio(ids, board);
    if (g != null) setGpio(g);
  }

  function currentWifiId(): string | null {
    return wifiChoice && wifiChoice !== "other" && wifiChoice !== "portal" ? wifiChoice : null;
  }

  function currentMeta(yamlText?: string) {
    return setupMeta({
      purposeId,
      componentIds,
      gpio: needsDallas ? gpio : null,
      pins: resolvedPins,
      board,
      wifiId: currentWifiId(),
      esphomeYaml: yamlText,
      esphomeExtras: extras,
      ble: isMatelas ? { chip: bleChip, mac: normalizeMac(bleMac) || "" } : null,
    });
  }

  async function ensureDevice(): Promise<Device> {
    if (!device && nameError) throw new Error(nameError);
    if (device) return device;
    const body = JSON.stringify({
      name: deviceName.trim() || suggestedName,
      profile,
      chip: board === "ESP8266" ? "esp8266" : "esp32",
      // Tuile « + » de /prod ou /lab : l'appareil est créé dans ce stage.
      stage: new URL(location.href).searchParams.get("stage") || undefined,
      meta: currentMeta(),
    });
    const created = await apiJson<Device>("/api/devices", { method: "POST", body }).catch(() =>
      apiJson<Device>("/api/admin/devices", { method: "POST", body }),
    );
    setDevice(created);
    const url = new URL(location.href);
    url.searchParams.set("device", created.id);
    history.replaceState({}, "", url.toString());
    return created;
  }

  /** Enregistre purpose, composants, GPIO (et YAML) sur l'appareil s'il existe déjà. */
  /** Chemin choisi : ESPHome (par défaut) ou firmware maison (option avancée déconseillée). */
  async function markFirmware(id: string, firmware: "esphome" | "dfesp") {
    await apiJson(`/api/devices/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ meta: { firmware } }) }).catch(() => undefined);
  }

  async function persistSetup(yamlText?: string) {
    if (!device) return;
    try {
      const saved = await apiJson<Device>(`/api/devices/${encodeURIComponent(device.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: deviceName.trim() || device.name,
          profile,
          chip: board === "ESP8266" ? "esp8266" : "esp32",
          meta: currentMeta(yamlText),
          yamlSource: "wizard",
        }),
      });
      setDevice(saved);
    } catch (err) {
      setError(t("espCreateWizard.couldn_t_save_configuration", { p0: err instanceof Error ? err.message : t("espCreateWizard.error") }));
    }
  }

  // Référentiel ESPHome : chargé dès qu'on choisit le matériel.
  useEffect(() => {
    if ((step === "hardware" || step === "yaml" || extras.length) && !reference) void loadReference().then(setReference).catch(() => {});
  }, [step, extras.length, reference]);

  function buildYaml(target: Device | null = device): string {
    let text = generateEsphomeYaml({
      name: deviceName.trim() || target?.name || suggestedName,
      deviceKey: target?.deviceKey || slugOf(deviceName || suggestedName) || "devforge-esp",
      board,
      componentIds,
      pins: resolvedPins,
      wifiMode: wifiChoice === "portal" ? "portal" : "secret",
      heartbeat: heartbeat && target ? { url: `${location.origin}/api/devices/${encodeURIComponent(target.id)}/heartbeat` } : null,
      bleChip,
      bleMac,
    });
    if (reference && extras.length) {
      const all = choices(reference);
      for (const key of extras) {
        const choice = all.find((c) => c.key === key);
        if (choice) text = insertComponent(text, choice).yaml;
      }
    }
    return text;
  }

  // Régénère tant que l'utilisateur n'a pas modifié le YAML à la main.
  useEffect(() => {
    if (step !== "yaml" || yamlDirty) return;
    const next = buildYaml();
    setYaml(next);
    setYamlErrors(validateEsphomeYaml(next));
  }, [step, yamlDirty, board, componentIds, resolvedPins, wifiChoice, heartbeat, device?.id, deviceName, extras, reference, bleChip, bleMac]);

  async function openYamlStep() {
    setBusy(true);
    setError(null);
    try {
      const current = await ensureDevice();
      if (!yamlDirty) {
        const next = buildYaml(current);
        setYaml(next);
        setYamlErrors(validateEsphomeYaml(next));
      }
      go("yaml");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("espCreateWizard.couldn_t_create_device"));
    } finally {
      setBusy(false);
    }
  }

  function setPin(key: string, value: number) {
    setPins((prev) => ({ ...prev, [key]: value }));
    if (key === "onewire.data") setGpio(value);
  }

  function swapUart(id: string) {
    const rx = resolvedPins[`${id}.rx`];
    const tx = resolvedPins[`${id}.tx`];
    setPins((prev) => ({ ...prev, [`${id}.rx`]: tx, [`${id}.tx`]: rx }));
  }

  async function compileFirmware() {
    const errors = validateEsphomeYaml(yaml);
    if (errors.length) {
      setError(t("espCreateWizard.invalid_yaml", { p0: errors[0] }));
      return;
    }
    if (wifiChoice === "other" && !manualSsid.trim()) {
      setError(t("espCreateWizard.enter_network_ssid_pick_saved"));
      return;
    }
    setError(null);
    const current = await ensureDevice();
    await persistSetup(yaml);
    await markFirmware(current.id, "esphome");
    await build.start({
      yamlContent: yaml,
      chip: board === "ESP8266" ? "esp8266" : "esp32",
      deviceId: current.id,
      deviceName: esphomeName(current.deviceKey),
      wifiId: currentWifiId(),
      // Saisie manuelle : envoyée une seule fois pour secrets.yaml, jamais stockée.
      manualWifi: wifiChoice === "other" ? { ssid: manualSsid.trim(), password: manualPassword } : null,
    });
  }

  function finishEsphome(mode: "usb" | "ota") {
    setDoneMessage(
      mode === "ota"
        ? t("espCreateWizard.esphome_firmware_sent_over_ota")
        : wifiChoice === "portal"
          ? t("espCreateWizard.esphome_firmware_flashed_join_setup")
          : t("espCreateWizard.esphome_firmware_flashed_board_joins"),
    );
    // Le panneau de flash affiche lui-même la fin (succès, « en ligne », Ouvrir le Live) : on reste sur cette étape.
    setProgress(100);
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
        setBoardChosen(true);
        setChipName(detected.name);
        const options = pinOptions(detected.family);
        if (!options.some((p) => p.gpio === gpio)) setGpio(options[0]?.gpio ?? 4);
        setStatus(t("espCreateWizard.detected_2", { name: detected.name }));
      } else {
        setChipName(null);
        setError(detected.message);
      }
    } finally {
      setProbing(false);
      setDetecting(false);
    }
  }

  /** Option secondaire : firmware DevForge précompilé, réglages envoyés par le port série après le flash. */
  async function runQuickFlash() {
    if (wifiChoice === "other" && !manualSsid.trim()) {
      setError(t("espCreateWizard.enter_network_ssid_pick_saved"));
      return;
    }
    setBusy(true);
    setError(null);
    setProgress(null);
    setStatus(t("common.getting_ready"));
    try {
      const current = await ensureDevice();
      await persistSetup(yaml || undefined);
      // Le mot de passe n'est demandé qu'ici, pour cet appareil, puis utilisé immédiatement (jamais stocké).
      const provisioning = await apiJson<Provisioning>(
        `/api/devices/${encodeURIComponent(current.id)}/provisioning`,
        { method: "POST", body: JSON.stringify({ wifiId: currentWifiId() }) },
      );
      const ssid = wifiChoice === "other" ? manualSsid.trim() : wifiChoice === "portal" ? "" : provisioning.ssid;
      const password = wifiChoice === "other" ? manualPassword : wifiChoice === "portal" ? "" : provisioning.password;
      const payload: SketchInput = {
        deviceKey: provisioning.deviceKey || current.deviceKey,
        wifiSsid: ssid,
        wifiPassword: password,
        mqttHost: provisioning.mqttHost,
        mqttPort: provisioning.mqttPort,
        gpio,
        periodSec: provisioning.periodSec,
        bench: provisioning.bench,
        dallas: needsDallas ? dallas : [],
        deviceToken: provisioning.deviceToken || "",
      };

      const heard = await flashEsp32(
        payload,
        (text) => {
          setStatus(text);
          setProgress(parseProgress(text));
        },
        async () => {
          /* payload déjà rempli */
        },
        board,
      );

      if (heard.length) {
        setDallas(heard.map((address, i) => ({ address, label: t("espCreateWizard.probe", { p0: i + 1 }) })));
        try {
          await apiJson(`/api/admin/devices/${encodeURIComponent(current.id)}/bus`, {
            method: "PUT",
            body: JSON.stringify({
              nodes: heard.map((address, index) => ({ bus: "dallas", address, label: t("espCreateWizard.probe", { p0: index + 1 }), position: index })),
            }),
          });
        } catch {
          /* réservé à l'admin : sans effet pour les autres rôles */
        }
      }

      await markFirmware(current.id, "dfesp");
      setDoneMessage(
        heard.length
          ? t("espCreateWizard.detected_your_esp_will_online", { length: heard.length })
          : ssid
            ? t("espCreateWizard.flash_done_board_joining_wi")
            : t("espCreateWizard.flash_done_open_wi_fi", { p0: portalName(current.deviceKey) }),
      );
      setProgress(100);
      go("done");
    } catch (err) {
      const message = err instanceof Error ? err.message : t("espCreateWizard.flash_failed");
      setError(message);
      setStatus(message);
    } finally {
      setBusy(false);
    }
  }

  if (guard.loading) return <Loading label={t("common.loading")} />;
  if (guard.denied) return <Locked space="flotte" />;

  const selectedComponents = peripheralIds(componentIds)
    .map(componentById)
    .filter(Boolean) as NonNullable<ReturnType<typeof componentById>>[];
  const selectedNetwork = wifiNetworks.find((n) => n.id === wifiChoice) || null;
  const wifiSummary =
    wifiChoice === "portal"
      ? t("espCreateWizard.captive_portal")
      : wifiChoice === "other"
        ? manualSsid.trim()
          ? t("espCreateWizard.other_network_2", { p0: manualSsid.trim() })
          : t("espCreateWizard.other_network_ssid_enter")
        : selectedNetwork
          ? t("espCreateWizard.saved_admin", { ssid: selectedNetwork.ssid })
          : "—";

  return (
    <div class="esp-wizard">
      <nav class="flash-wizard__steps" aria-label={t("common.steps")}>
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
        boardId={boardChosen ? (board === "ESP32" ? "esp32-devkit-v1-30" : "esp8266-d1-mini") : undefined}
        components={selectedComponents}
        componentNotes={Object.fromEntries(selectedComponents.map((c) => [c.id, busNote(c.id, resolvedPins)]))}
        onBoardClick={() => setStep("board")}
        onComponentClick={() => setStep("hardware")}
        onComponentRemove={(component) => applyComponents(componentIds.filter((id) => id !== component.id))}
        onAddComponent={() => setStep("hardware")}
        compact={false}
      />

      <Banner message={error} />

      {step === "name" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="name">
          <p class="page-kicker">{t("espCreateWizard.step", { p0: stepNumber("name") })} {TOTAL_STEPS}</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">{t("espCreateWizard.what_should_we_call_esp")}</h2>
          <p class="mt-2 text-sm text-base-content/65">{t("espCreateWizard.clear_name_so_you_can")}</p>
          <Field label={t("common.name")}>
            <input
              class="input input-bordered mt-4 min-h-12 w-full rounded-2xl text-base"
              placeholder={t("espCreateWizard.e_g_workshop_fridge_probe")}
              value={deviceName}
              autoFocus
              onInput={(e) => {
                setNameTouched(true);
                setDeviceName((e.currentTarget as HTMLInputElement).value);
              }}
            />
          </Field>
          {nameError && nameTouched ? <p class="mt-2 text-sm text-error">{nameError}</p> : null}
          {normalizedName !== suggestedName.toLowerCase() ? (
            <button
              class="btn btn-ghost btn-sm mt-2 rounded-xl"
              type="button"
              onClick={() => {
                setNameTouched(false);
                setDeviceName(suggestedName);
              }}
            >
              {t("deviceNaming.use_suggestion", { p0: suggestedName })}
            </button>
          ) : (
            <p class="mt-2 text-xs text-base-content/55">{t("deviceNaming.suggestion", { p0: suggestedName })}</p>
          )}
          <div class="mt-5 flex flex-wrap gap-2">
            <button
              class="btn btn-primary min-h-12 rounded-2xl px-6"
              type="button"
              disabled={!!nameError}
              onClick={() => go("board")}
            >
              {t("common.continue")}
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {step === "board" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="board">
          <p class="page-kicker">{t("espCreateWizard.step", { p0: stepNumber("board") })} {TOTAL_STEPS}</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">{t("espCreateWizard.which_board_are_you_using")}</h2>
          <p class="mt-2 text-sm text-base-content/65">
            {t("espCreateWizard.plug_usb_detect_pick_by", { p0: osLabel(hostOs) })}
          </p>

          {!serialOk.ok ? (
            <p class="mt-3 rounded-2xl border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
              {serialOk.message}
            </p>
          ) : null}

          {chipName ? (
            <p class="mt-3 rounded-2xl border border-success/25 bg-success/10 px-3 py-2 text-sm text-success">
              {t("espCreateWizard.detected", { chipName })}
            </p>
          ) : null}

          <div class="mt-4 grid gap-3 sm:grid-cols-2">
            {(["ESP32", "ESP8266"] as BoardKind[]).map((kind) => {
              const active = boardChosen && board === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  data-board={kind}
                  aria-pressed={active}
                  class={`flex min-h-28 flex-col items-start gap-2 rounded-2xl border p-4 text-left transition ${
                    active ? "border-primary bg-teal-soft/50 ring-2 ring-primary/25" : "border-base-300 hover:border-primary/40"
                  }`}
                  onClick={() => {
                    setBoard(kind);
                    setBoardChosen(true);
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
              {t("common.back")}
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
              {usbOk ? t("espCreateWizard.detect_again") : t("common.detect_over_usb")}
            </button>
            <button class="btn btn-primary min-h-12 rounded-2xl px-6" type="button" disabled={!boardChosen} onClick={() => go("purpose")}>
              {t("common.continue")}
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {step === "purpose" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="purpose">
          <p class="page-kicker">{t("espCreateWizard.step", { p0: stepNumber("purpose") })} {TOTAL_STEPS}</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">{t("espCreateWizard.what_will_esp_do")}</h2>
          <p class="mt-2 text-sm text-base-content/65">{t("espCreateWizard.pick_use_we_ll_prepare")}</p>
          <div class="mt-4 tile-grid">
            {ESP_USAGES.map((purpose) => {
              const active = usageId === purpose.id;
              const Icon = purposeIcon(purpose.id);
              // Pont Bluetooth : ESP32 uniquement (l'ESP8266 n'a pas de BLE).
              const blocked = purpose.id === "matelas365" && board === "ESP8266";
              return (
                <button
                  key={purpose.id}
                  type="button"
                  class={`record-tile text-left ${active ? "is-warn" : ""} ${blocked ? "opacity-60" : ""}`}
                  disabled={blocked}
                  title={blocked ? t("matelas365.needs_esp32") : undefined}
                  onClick={() => applyUsage(purpose.id)}
                  data-usage={purpose.id}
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
                    <p class="text-sm text-base-content/70">{blocked ? t("matelas365.needs_esp32") : purpose.detail}</p>
                  </div>
                  <span class={`quick-btn ${active ? "quick-btn-primary" : "quick-btn-ghost"}`}>
                    {active ? t("common.selected") : t("espCreateWizard.choose")}
                  </span>
                </button>
              );
            })}
          </div>
          <div class="mt-5 flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-12 rounded-2xl" type="button" onClick={() => go("board")}>
              <ChevronLeft size={18} aria-hidden="true" />
              {t("common.back")}
            </button>
            <button
              class="btn btn-primary min-h-12 rounded-2xl px-6"
              type="button"
              disabled={!usageId || (usageId === "matelas365" && board === "ESP8266")}
              onClick={() => go(usageId === "custom" ? "hardware" : "model")}
            >
              {t("common.continue")}
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {step === "model" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="model">
          <p class="page-kicker">{t("espCreateWizard.step", { p0: stepNumber("model") })} {TOTAL_STEPS}</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">{t("espCreateWizard.which_model")}</h2>
          <p class="mt-2 text-sm text-base-content/65">
            {usageModels.length === 1 ? t("espCreateWizard.single_model_hint") : t("espCreateWizard.pick_model_hint")}
          </p>
          <div class="mt-4 tile-grid">
            {usageModels.map((model) => {
              const active = purposeId === model.id;
              const Icon = purposeIcon(model.id);
              const blocked = model.id === "matelas365" && board === "ESP8266";
              return (
                <button
                  key={model.id}
                  type="button"
                  class={`record-tile text-left ${active ? "is-warn" : ""} ${blocked ? "opacity-60" : ""}`}
                  disabled={blocked}
                  aria-pressed={active}
                  onClick={() => applyPurpose(model.id)}
                  data-model={model.id}
                >
                  <div class="record-tile-body">
                    <div class="record-tile-head">
                      <span class="record-tile-icon">
                        <Icon size={18} aria-hidden="true" />
                      </span>
                      <div class="record-tile-meta">
                        <span class="record-tile-title">{model.hint}</span>
                        <span class="record-tile-hint">{model.title}</span>
                      </div>
                    </div>
                    <p class="text-sm text-base-content/70">{blocked ? t("matelas365.needs_esp32") : model.detail}</p>
                  </div>
                  <span class={`quick-btn ${active ? "quick-btn-primary" : "quick-btn-ghost"}`}>
                    {active ? t("common.selected") : t("espCreateWizard.choose")}
                  </span>
                </button>
              );
            })}
          </div>
          {!purposeId ? <p class="mt-3 text-sm text-base-content/60" data-model-missing>{t("espCreateWizard.pick_model_first")}</p> : null}
          <div class="mt-5 flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-12 rounded-2xl" type="button" onClick={() => go("purpose")}>
              <ChevronLeft size={18} aria-hidden="true" />
              {t("common.back")}
            </button>
            <button
              class="btn btn-primary min-h-12 rounded-2xl px-6"
              type="button"
              disabled={!purposeId || !usageModels.some((m) => m.id === purposeId) || (isMatelas && board === "ESP8266")}
              onClick={() => go("wiring")}
            >
              {t("common.continue")}
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {step === "hardware" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="hardware">
          <p class="page-kicker">{t("espCreateWizard.step", { p0: stepNumber("hardware") })} {TOTAL_STEPS}</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">{t("espCreateWizard.hardware_you_ll_need")}</h2>
          <p class="mt-2 mb-4 text-sm text-base-content/65">{t("espCreateWizard.add_remove_components")}</p>
          <p class="mb-2 text-sm font-semibold">{t("espCreateWizard.recommended_devforge_guides")}</p>
          <ComponentPicker board={board} selected={componentIds} onChange={applyComponents} compact hideInfra />
          <details class="mt-5 rounded-2xl border border-base-300 p-4" open={extras.length > 0}>
            <summary class="cursor-pointer text-sm font-semibold">
              {t("espCreateWizard.all_esphome_components", { p0: extras.length ? ` · ${extras.length} choisi${extras.length > 1 ? "s" : ""}` : "" })}
            </summary>
            <p class="mt-2 mb-3 text-xs text-base-content/60">
              {t("espCreateWizard.each_component_you_pick_adds")}
            </p>
            <EsphomeComponentPicker
              selected={extras}
              title={t("espCreateWizard.official_esphome_reference")}
              onPick={(c) => {
                setExtras((list) => (list.includes(c.key) ? list.filter((k) => k !== c.key) : [...list, c.key]));
                setYamlDirty(false);
              }}
            />
          </details>
          <div class="mt-5 flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-12 rounded-2xl" type="button" onClick={() => go("purpose")}>
              <ChevronLeft size={18} aria-hidden="true" />
              {t("common.back")}
            </button>
            <button class="btn btn-primary min-h-12 rounded-2xl px-6" type="button" onClick={() => go("wiring")}>
              {t("common.see_wiring")}
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {step === "wiring" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="wiring">
          <p class="page-kicker">{t("espCreateWizard.step", { p0: stepNumber("wiring") })} {TOTAL_STEPS}</p>
          {isMatelas ? (
            <>
              <h2 class="font-display text-2xl font-bold sm:text-3xl">{t("matelas365.step_title")}</h2>
              <p class="mt-2 mb-4 text-sm text-base-content/65">{t("matelas365.step_detail")}</p>
              <Matelas365Setup chip={bleChip} mac={bleMac} onChip={setBleChip} onMac={setBleMac} />
            </>
          ) : (
            <>
              <h2 class="font-display text-2xl font-bold sm:text-3xl">{t("espCreateWizard.wire_like")}</h2>
              <p class="mt-2 mb-4 text-sm text-base-content/65">
                {t("espCreateWizard.follow_diagram_pins_can_still", { board })}
              </p>
              <WiringGuide board={board} componentIds={componentIds} pins={resolvedPins} />
            </>
          )}
          {needsDallas ? (
            <Field label={t("espCreateWizard.data_pin")}>
              <select
                class="select select-bordered mt-2 min-h-12 w-full rounded-2xl"
                value={gpio}
                onChange={(e) => {
                  const next = Number((e.currentTarget as HTMLSelectElement).value);
                  setGpio(next);
                  setPins((prev) => ({ ...prev, "onewire.data": next }));
                }}
              >
                {boardPins.map((pin) => (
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
              onClick={() => go(purposeId === "custom" ? "hardware" : usageModels.length ? "model" : "purpose")}
            >
              <ChevronLeft size={18} aria-hidden="true" />
              {t("common.back")}
            </button>
            {isMatelas ? null : (
              <button class="btn btn-outline min-h-12 rounded-2xl" type="button" onClick={() => go("hardware")}>
                {t("espCreateWizard.change_hardware")}
              </button>
            )}
            <button
              class="btn btn-primary min-h-12 rounded-2xl px-6"
              type="button"
              disabled={isMatelas && Boolean(matelasMacError(bleMac))}
              onClick={() => {
                void persistSetup();
                go("network");
              }}
            >
              {isMatelas ? t("common.continue") : t("common.wiring_done")}
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {step === "network" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="network">
          <p class="page-kicker">{t("espCreateWizard.step", { p0: stepNumber("network") })} {TOTAL_STEPS}</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">{t("espCreateWizard.which_wi_fi_esp")}</h2>
          <p class="mt-2 text-sm text-base-content/65">
            {t("espCreateWizard.networks_saved_admin_wi_fi")}
          </p>

          {wifiError ? (
            <div class="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-error/30 bg-error/10 px-4 py-3 text-sm text-error" role="alert">
              <span class="flex-1">{wifiError}</span>
              <button class="btn btn-sm btn-outline rounded-xl" type="button" onClick={() => void loadWifiNetworks()}>
                <RefreshCw size={14} aria-hidden="true" />
                {t("common.try_again")}
              </button>
            </div>
          ) : null}

          {wifiLoading ? (
            <p class="mt-4 text-sm text-base-content/60">
              <span class="loading loading-spinner loading-sm" /> {t("espCreateWizard.loading_networks")}
            </p>
          ) : null}

          <div class="mt-4 tile-grid">
            {wifiNetworks.map((network, index) => {
              const active = wifiChoice === network.id;
              return (
                <button
                  key={network.id}
                  type="button"
                  class={`record-tile text-left ${active ? "is-warn" : ""}`}
                  onClick={() => setWifiChoice(network.id)}
                  aria-pressed={active}
                >
                  <div class="record-tile-body">
                    <div class="record-tile-head">
                      <span class="record-tile-icon">
                        <Wifi size={18} aria-hidden="true" />
                      </span>
                      <div class="record-tile-meta">
                        <span class="record-tile-title">{network.ssid}</span>
                        <span class="record-tile-hint">
                          {t("espCreateWizard.priority", { priority: network.priority, p1: index === 0 ? t("espCreateWizard.default") : "" })}
                        </span>
                      </div>
                    </div>
                    <p class="text-sm text-base-content/70">{t("espCreateWizard.password_encrypted_server")}</p>
                  </div>
                  <span class={`quick-btn ${active ? "quick-btn-primary" : "quick-btn-ghost"}`}>{active ? t("common.selected") : t("espCreateWizard.choose")}</span>
                </button>
              );
            })}

            <button
              type="button"
              class={`record-tile text-left ${wifiChoice === "other" ? "is-warn" : ""}`}
              onClick={() => setWifiChoice("other")}
              aria-pressed={wifiChoice === "other"}
            >
              <div class="record-tile-body">
                <div class="record-tile-head">
                  <span class="record-tile-icon">
                    <Plus size={18} aria-hidden="true" />
                  </span>
                  <div class="record-tile-meta">
                    <span class="record-tile-title">{t("espCreateWizard.other_network")}</span>
                    <span class="record-tile-hint">{t("espCreateWizard.enter_manually")}</span>
                  </div>
                </div>
                <p class="text-sm text-base-content/70">{t("espCreateWizard.ssid_password_used_flash_only")}</p>
              </div>
              <span class={`quick-btn ${wifiChoice === "other" ? "quick-btn-primary" : "quick-btn-ghost"}`}>
                {wifiChoice === "other" ? t("common.selected") : t("espCreateWizard.choose")}
              </span>
            </button>

            <button
              type="button"
              class={`record-tile text-left ${wifiChoice === "portal" ? "is-warn" : ""}`}
              onClick={() => setWifiChoice("portal")}
              aria-pressed={wifiChoice === "portal"}
            >
              <div class="record-tile-body">
                <div class="record-tile-head">
                  <span class="record-tile-icon">
                    <Router size={18} aria-hidden="true" />
                  </span>
                  <div class="record-tile-meta">
                    <span class="record-tile-title">{t("espCreateWizard.captive_portal")}</span>
                    <span class="record-tile-hint">{t("espCreateWizard.network_chosen_site")}</span>
                  </div>
                </div>
                <p class="text-sm text-base-content/70">{t("espCreateWizard.board_opens_its_own_wi")}</p>
              </div>
              <span class={`quick-btn ${wifiChoice === "portal" ? "quick-btn-primary" : "quick-btn-ghost"}`}>
                {wifiChoice === "portal" ? t("common.selected") : t("espCreateWizard.choose")}
              </span>
            </button>
          </div>

          {!wifiLoading && !wifiError && wifiNetworks.length === 0 ? (
            <p class="mt-3 rounded-2xl border border-base-300 bg-base-200/70 px-3 py-2 text-sm text-base-content/70">
              {t("espCreateWizard.no_saved_networks_add_some")} <a class="link" href="/admin/wifi">{t("espCreateWizard.admin_wi_fi")}</a> {t("espCreateWizard.enter_one_here")}
            </p>
          ) : null}

          {wifiChoice === "other" ? (
            <div class="mt-4 grid gap-3 sm:grid-cols-2">
              <Field label={t("espCreateWizard.wi_fi_ssid")}>
                <input
                  class="input input-bordered min-h-12 w-full rounded-2xl"
                  value={manualSsid}
                  autoComplete="off"
                  onInput={(e) => setManualSsid((e.currentTarget as HTMLInputElement).value)}
                />
              </Field>
              <Field label={t("espCreateWizard.wi_fi_password")}>
                <input
                  class="input input-bordered min-h-12 w-full rounded-2xl"
                  type="password"
                  value={manualPassword}
                  autoComplete="new-password"
                  onInput={(e) => setManualPassword((e.currentTarget as HTMLInputElement).value)}
                />
              </Field>
            </div>
          ) : null}

          <div class="mt-5 flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-12 rounded-2xl" type="button" disabled={busy} onClick={() => go("wiring")}>
              <ChevronLeft size={18} aria-hidden="true" />
              {t("common.back")}
            </button>
            <button
              class="btn btn-primary min-h-12 rounded-2xl px-6"
              type="button"
              disabled={busy || !wifiChoice || (wifiChoice === "other" && !manualSsid.trim())}
              onClick={() => void openYamlStep()}
            >
              {busy ? <span class="loading loading-spinner loading-sm" /> : <FileCode size={18} aria-hidden="true" />}
              {t("espCreateWizard.prepare_yaml")}
            </button>
          </div>
        </section>
      ) : null}

      {step === "yaml" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="yaml">
          <p class="page-kicker">{t("espCreateWizard.step", { p0: stepNumber("yaml") })} {TOTAL_STEPS}</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">{t("common.yaml_configuration")}</h2>
          <p class="mt-2 text-sm text-base-content/65">
            {t("espCreateWizard.generated_from_board_components_pins", { board, wifiSummary })}
          </p>

          {slots.length ? (
            <div class="mt-4 rounded-2xl border border-base-300 p-4">
              <p class="mb-3 text-sm font-semibold">{t("espCreateWizard.pins")}</p>
              <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {slots.map((slot) => (
                  <Field key={slot.key} label={slot.label}>
                    <input
                      class="input input-bordered min-h-11 w-full rounded-2xl font-mono"
                      type="number"
                      min={0}
                      max={48}
                      value={resolvedPins[slot.key]}
                      onInput={(e) => {
                        const n = Number((e.currentTarget as HTMLInputElement).value);
                        if (Number.isFinite(n)) setPin(slot.key, n);
                      }}
                    />
                    {slot.hint ? <span class="text-xs text-base-content/55">{slot.hint}</span> : null}
                  </Field>
                ))}
              </div>
              {uartConsumers(componentIds).map((id) => (
                <div key={id} class="mt-3 flex flex-wrap items-end gap-3">
                  <Field label={t("espCreateWizard.baud_rate", { p0: componentById(id)?.name ?? id })}>
                    {RADAR_BAUDS[id] ? (
                      <select
                        class="select select-bordered min-h-11 w-40 rounded-2xl font-mono"
                        value={String(resolvedPins[uartBaudKey(id)])}
                        onChange={(e) => setPin(uartBaudKey(id), Number((e.currentTarget as HTMLSelectElement).value))}
                      >
                        {RADAR_BAUDS[id].map((b) => (
                          <option key={b} value={String(b)}>
                            {b}
                          </option>
                        ))}
                      </select>
                    ) : (
                    <input
                      class="input input-bordered min-h-11 w-40 rounded-2xl font-mono"
                      type="number"
                      min={1200}
                      value={resolvedPins[uartBaudKey(id)]}
                      onInput={(e) => {
                        const n = Number((e.currentTarget as HTMLInputElement).value);
                        if (Number.isFinite(n) && n > 0) setPin(uartBaudKey(id), n);
                      }}
                    />
                    )}
                  </Field>
                  <button class="btn btn-outline min-h-11 rounded-2xl" type="button" onClick={() => swapUart(id)}>
                    {t("espCreateWizard.swap_rx_tx")}
                  </button>
                  <span class="text-xs text-base-content/55">
                    {t("espCreateWizard.default_baud_crossed_wiring_swap", { p0: defaultBaud(id) })}
                  </span>
                </div>
              ))}
              {duplicatePins.length ? (
                <p class="mt-3 rounded-2xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
                  {t("common.pin_used_twice", { p0: duplicatePins.join(" ; ") })}
                </p>
              ) : null}
              {yamlDirty ? (
                <p class="mt-3 text-xs text-base-content/60">
                  {t("espCreateWizard.yaml_edited_by_hand_click")}
                </p>
              ) : null}
            </div>
          ) : null}

          <label class="mt-4 flex items-center gap-2 text-sm">
            <input type="checkbox" class="checkbox checkbox-sm" checked={heartbeat} onChange={(e) => setHeartbeat((e.currentTarget as HTMLInputElement).checked)} />
            {t("espCreateWizard.report_presence_devforge_https_heartbeat")}
          </label>

          <div class="mt-4">
            <YamlComponentsPanel
              yaml={yaml}
              onChange={(next) => {
                setYaml(next);
                setYamlErrors(validateEsphomeYaml(next));
                setYamlDirty(true);
              }}
            />
          </div>

          <div class="mt-4">
            <YamlEditor
              mode="esphome"
              initialYaml={yaml}
              value={yaml}
              onChange={(next, errors) => {
                setYaml(next);
                setYamlErrors(errors);
                setYamlDirty(true);
              }}
              onRegenerate={() => {
                setYamlDirty(false);
                return buildYaml();
              }}
              onApply={async (next) => {
                await persistSetup(next);
              }}
              applyLabel={t("espCreateWizard.save_device")}
              fileName={`${esphomeName(device?.deviceKey || deviceName)}.yaml`}
              title={t("espCreateWizard.esphome_yaml")}
            />
          </div>

          <div class="mt-5 flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-12 rounded-2xl" type="button" onClick={() => go("network")}>
              <ChevronLeft size={18} aria-hidden="true" />
              {t("common.back")}
            </button>
            <button
              class="btn btn-primary min-h-12 rounded-2xl px-6"
              type="button"
              disabled={yamlErrors.length > 0}
              onClick={() => {
                void persistSetup(yaml);
                go("flash");
              }}
            >
              {t("espCreateWizard.build_flash")}
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : null}

      {step === "flash" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="flash">
          <p class="page-kicker">{t("espCreateWizard.step", { p0: stepNumber("flash") })} {TOTAL_STEPS}</p>
          <h2 class="font-display text-2xl font-bold sm:text-3xl">{t("common.build_then_flash")}</h2>
          <p class="mt-2 mb-4 text-sm text-base-content/65">
            {t("espCreateWizard.server_builds_yaml_esphome_wi")}
          </p>

          {lastJob && build.status === "idle" ? (
            <p class="text-sm text-base-content/60">
              {lastJobLine(lastJob)} ·{" "}
              <button
                type="button"
                class="link link-hover"
                onClick={() => {
                  build.resume(lastJob.id, { chip: board === "ESP8266" ? "esp8266" : "esp32", deviceId: device?.id || null });
                  setLastJob(null);
                }}
              >
                {t("activity.view")}
              </button>{" "}
              ·{" "}
              <button type="button" class="link link-hover" onClick={() => void compileFirmware()}>
                {t("common.retry")}
              </button>
            </p>
          ) : null}
          <EsphomeBuildPanel
            build={build}
            onCompile={() => void compileFirmware()}
            deviceIp={device?.ip || null}
            onFlashed={finishEsphome}
            deviceName={device?.name || deviceName}
            defaultErase={!/esphome/i.test(device?.fwVersion || "")}
          />

          <details
            class="mt-6 rounded-2xl border border-base-300 p-4"
            open={showQuickFlash}
            onToggle={(e) => setShowQuickFlash((e.currentTarget as HTMLDetailsElement).open)}
          >
            <summary class="cursor-pointer text-sm font-semibold text-base-content/70">{t("espCreateWizard.advanced_quick_devforge_firmware_not")}</summary>
            <p class="mt-2 rounded-xl bg-warning/15 p-3 text-sm">
              {t("espCreateWizard.not_recommended_new_device_home")}
            </p>
            <p class="mt-2 text-sm text-base-content/65">
              {t("espCreateWizard.flashes_prebuilt_firmware_dfesp_then")}
            </p>
            {busy || status ? (
              <>
                <p class="mt-3 text-sm text-base-content/70">{status || t("espCreateWizard.connecting_usb")}</p>
                <div class="flash-progress mt-2" role="progressbar" aria-valuenow={progress ?? undefined}>
                  <div
                    class={`flash-progress__bar ${progress == null ? "is-indeterminate" : ""}`}
                    style={progress == null ? undefined : { width: `${progress}%` }}
                  />
                </div>
                {busy ? <p class="mt-2 text-sm text-base-content/60">{t("espCreateWizard.don_t_unplug_usb")}</p> : null}
              </>
            ) : null}
            <button class="btn btn-outline mt-3 min-h-11 rounded-2xl" type="button" disabled={busy || !serialOk.ok} onClick={() => void runQuickFlash()}>
              <Usb size={18} aria-hidden="true" />
              {t("espCreateWizard.flash_home_made_firmware_anyway")}
            </button>
          </details>

          <div class="mt-5 flex flex-wrap gap-2">
            <button class="btn btn-ghost min-h-12 rounded-2xl" type="button" disabled={busy || build.busy} onClick={() => go("yaml")}>
              <ChevronLeft size={18} aria-hidden="true" />
              {t("common.edit_yaml")}
            </button>
          </div>
        </section>
      ) : null}

      {step === "done" ? (
        <section class="wizard-panel surface p-5 sm:p-6" key="done">
          <div class="flex items-center gap-2 text-success">
            <Check size={24} aria-hidden="true" />
            <h2 class="font-display text-2xl font-bold text-base-content">{t("espCreateWizard.esp_ready")}</h2>
          </div>
          <p class="mt-2 text-sm text-base-content/75">{doneMessage}</p>
          {device ? <p class="mt-2 font-mono text-sm text-base-content/60">{device.deviceKey}</p> : null}
          <div class="mt-5 flex flex-wrap gap-2">
            <a class="btn btn-primary min-h-12 rounded-2xl px-6" href="/appareils">
              {t("common.see_devices")}
            </a>
            {device ? (
              <a class="btn btn-outline min-h-12 rounded-2xl" href={`/appareils/fiche?id=${encodeURIComponent(device.id)}`}>
                {t("espCreateWizard.open_device_page")}
              </a>
            ) : null}
            <button
              class="btn btn-ghost min-h-12 rounded-2xl"
              type="button"
              onClick={() => {
                setDevice(null);
                setDeviceName("");
                setNameTouched(false);
                setStatus("");
                setProgress(null);
                setYaml("");
                setYamlDirty(false);
                build.reset();
                const url = new URL(location.href);
                url.searchParams.delete("device");
                history.replaceState({}, "", url.toString());
                go("name");
              }}
            >
              {t("espCreateWizard.add_another_esp")}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
