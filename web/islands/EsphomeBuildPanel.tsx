/** @jsxImportSource preact */
/**
 * Étape « Compiler puis flasher » commune à /appareils/flash, à la migration et au catalogue ESPHome :
 * animation de compilation (phases, %, temps restant), puis flash USB (esptool-js, manifest du job)
 * ou OTA avec la même animation, jusqu'à « En ligne » quand l'appareil répond par l'API native.
 */
import { Cpu, Download, Radio, RefreshCw, Usb } from "lucide-preact";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { BuildProgress, type ProgressView } from "./BuildProgress";
import { COMPILE_PHASES, FLASH_PHASES, weightedProgress } from "../lib/build-progress";
import { flashOtaFromJob, flashUsbFromJob, waitOnline, type FlashPhaseId, type FlashStep } from "../lib/esphome-flash";
import { publishActivity } from "../lib/activity";
import { analyzeBootLog, readUsbBootLog } from "../lib/usb-boot-log";
import { firmwareUrl, waitingText, type BuildState } from "../lib/use-esphome-build";
import { t, intlLocale, formatFixed } from "../i18n";
import { apiJson } from "../lib/spaces";

interface Props {
  build: BuildState & { busy: boolean; cancel?: () => Promise<void> };
  onCompile: () => void;
  /** IP connue de l'appareil (OTA proposé si présente). */
  deviceIp?: string | null;
  /** Appelé quand un flash USB ou OTA s'est terminé (ou que l'utilisateur le confirme). */
  onFlashed?: (mode: "usb" | "ota") => void;
  compileLabel?: string;
  /** Remplace la tuile OTA ESPHome (ex. OTA depuis le firmware maison pendant une migration). */
  otaSlot?: ComponentChildren;
  /** Nom lisible de l'appareil (affiché à la place de son identifiant). */
  deviceName?: string | null;
  /** Case « Effacer la carte avant » cochée par défaut (premier flash, migration). */
  defaultErase?: boolean;
}

function chipLabel(chip: string | null | undefined): string {
  const c = String(chip || "").toLowerCase();
  if (c.includes("8266")) return "ESP8266";
  if (c.includes("s3")) return "ESP32-S3";
  if (c.includes("c3")) return "ESP32-C3";
  return "ESP32";
}

/** Vue d'animation d'une compilation à partir de l'état du job. */
export function compileView(build: BuildState, deviceName?: string | null): ProgressView {
  const info = build.info;
  const status = build.status === "pending" ? "queued" : build.status === "success" ? "success" : build.status === "failed" ? "failed" : "running";
  return {
    kind: "compile",
    title: deviceName ? t("esphomeBuildPanel.build", { deviceName }) : t("esphomeBuildPanel.firmware_build"),
    phases: COMPILE_PHASES,
    phaseIndex: status === "success" ? COMPILE_PHASES.length - 1 : info?.phaseIndex ?? 0,
    status,
    progress: status === "success" ? 100 : Math.max(info?.globalProgress ?? 0, build.progress || 0),
    detail: status === "queued" ? t("esphomeBuildPanel.another_build_may_already_running") : info?.detail || "",
    elapsedSec: info?.elapsedSec ?? null,
    etaSec: info?.etaSec ?? null,
    at: build.infoAt || undefined,
    firstBuild: info?.firstBuild,
    streaming: info?.phase === "toolchain" && Boolean(info.download),
    chipLabel: chipLabel(build.chip),
    ram: info?.ram,
    flash: info?.flash,
    errorLine: info?.errorLine ?? null,
    errorMessage: build.error,
    successText: t("esphomeBuildPanel.firmware_ready", { p0: build.binSize ? ` · ${t("common.size_kb", { n: formatFixed(build.binSize / 1024, 0) })}` : "" }),
    logs: build.logs,
  };
}

interface DetectScan {
  subnets: string[];
  found: { ip: string; name: string }[];
  name: string;
}

interface DetectReply {
  ok?: boolean;
  name?: string;
  scan?: { subnets: string[]; found: { ip: string; name: string }[] } | null;
  tried?: { via?: string; code?: string; name?: string }[];
}

interface FlashRun {
  mode: "usb" | "ota";
  phase: FlashPhaseId;
  phaseProgress: number | null;
  detail: string;
  status: "running" | "success" | "failed";
  best: number;
  startedAt: number;
  endedAt?: number;
  error?: string;
  log: string[];
  /** Après flash : true = répond par l'API native, false = pas détecté au bout de 2 min. */
  online?: boolean | null;
}

export function flashView(run: FlashRun, chip: string | null, withOnline: boolean, deviceName?: string | null): ProgressView {
  const phases = FLASH_PHASES.filter((p) => withOnline || p.id !== "online");
  const index = Math.max(0, phases.findIndex((p) => p.id === run.phase));
  const elapsed = ((run.endedAt ?? Date.now()) - run.startedAt) / 1000;
  return {
    kind: "flash",
    title: `${run.mode === "usb" ? t("esphomeBuildPanel.usb_flash") : t("common.ota_update")}${deviceName ? ` · ${deviceName}` : ""}`,
    phases,
    phaseIndex: run.status === "success" ? phases.length - 1 : index,
    status: run.status,
    progress: run.status === "success" ? 100 : run.best,
    detail: run.detail,
    elapsedSec: elapsed,
    etaSec: null,
    at: Date.now(),
    streaming: run.phase === "write",
    chipLabel: chipLabel(chip),
    errorMessage: run.error ?? null,
    errorLine: run.error ?? null,
    successText: run.online ? t("esphomeBuildPanel.online", { p0: deviceName || t("esphomeBuildPanel.device") }) : run.online === false ? t("esphomeBuildPanel.firmware_installed") : t("esphomeBuildPanel.flash_done"),
    muted: run.online === false,
    logs: run.log,
  };
}

export function EsphomeBuildPanel({ build, onCompile, deviceIp, onFlashed, compileLabel = t("common.build"), otaSlot, deviceName, defaultErase = false }: Props) {
  const ready = build.status === "success" && Boolean(build.jobId);
  const [eraseAll, setEraseAll] = useState(defaultErase);
  const [otaIp, setOtaIp] = useState(deviceIp || "");
  const [run, setRun] = useState<FlashRun | null>(null);
  const [detecting, setDetecting] = useState(false);
  // Pas détecté : résultat du balayage, IP vue dans la box, journal USB.
  const [scan, setScan] = useState<DetectScan | null>(null);
  const [givenIp, setGivenIp] = useState("");
  const [ipCheck, setIpCheck] = useState<string | null>(null);
  const [usbLog, setUsbLog] = useState<{ text: string; reading: boolean; error?: string } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const withOnline = Boolean(build.deviceId);

  // IP connue de l'appareil (détection enregistrée, ou adresse vue par la session native) : champ prérempli.
  const [savedIp, setSavedIp] = useState("");
  const knownIp = deviceIp || savedIp;
  useEffect(() => {
    if (deviceIp || !build.deviceId) return;
    let alive = true;
    void apiJson<{ ip?: string | null; device?: { ip?: string | null } }>(`/api/devices/${encodeURIComponent(build.deviceId)}/desk`)
      .then((d) => {
        const ip = String(d?.ip || d?.device?.ip || "").trim();
        if (alive && ip) setSavedIp(ip);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [deviceIp, build.deviceId]);
  useEffect(() => {
    if (knownIp && !otaIp) setOtaIp(knownIp);
  }, [knownIp]);
  useEffect(() => () => abort.current?.abort(), []);
  // Nouvelle compilation : l'ancien flash n'a plus de sens.
  useEffect(() => {
    if (build.status === "pending") setRun(null);
  }, [build.status]);

  // Header (toutes les pages) : pastille du flash USB / OTA en cours.
  const runKey = useRef(`flash-${Date.now()}`);
  useEffect(() => {
    if (!run) return;
    publishActivity({
      id: `${runKey.current}-${run.startedAt}`,
      kind: run.mode,
      deviceId: build.deviceId,
      deviceName: deviceName || null,
      status: run.status === "running" ? "running" : run.status === "success" ? "success" : "failed",
      progress: run.status === "success" ? 100 : run.best,
      phase: run.detail,
      at: Date.now(),
    });
  }, [run?.status, run?.phase, Math.round(run?.best ?? 0)]);

  // Le flash USB tourne dans le navigateur : quitter la page l'interromprait.
  useEffect(() => {
    if (!run || run.mode !== "usb" || run.status !== "running" || run.phase === "online") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = t("esphomeBuildPanel.usb_flash_progress_leaving_page");
      return event.returnValue;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [run?.mode, run?.status, run?.phase]);

  const phasesFor = FLASH_PHASES.filter((p) => withOnline || p.id !== "online");
  function step(s: FlashStep) {
    setRun((prev) => {
      if (!prev) return prev;
      const ratio = s.phaseProgress == null ? 0.35 : s.phaseProgress;
      const best = Math.max(prev.best, Math.round(weightedProgress(s.phase, ratio, phasesFor)));
      const line = `${new Date().toLocaleTimeString(intlLocale())} · ${s.detail}`;
      const log = prev.log[prev.log.length - 1]?.endsWith(s.detail) ? prev.log : [...prev.log.slice(-200), line];
      return { ...prev, phase: s.phase, phaseProgress: s.phaseProgress, detail: s.detail, best, log };
    });
  }

  async function watchOnline(deviceId: string, timeoutMs: number) {
    step({ phase: "online", phaseProgress: null, detail: t("esphomeBuildPanel.waiting_reboot_then_detecting_through") });
    const online = await waitOnline(deviceId, timeoutMs, abort.current?.signal);
    setRun(
      (prev) =>
        prev && {
          ...prev,
          phase: "done",
          status: "success",
          online,
          endedAt: Date.now(),
          best: 100,
          detail: online ? t("esphomeBuildPanel.device_answers_over_native_api") : t("esphomeBuildPanel.firmware_installed_but_device_didn"),
        },
    );
  }

  async function detectAgain(address?: string) {
    if (!build.deviceId) return;
    setDetecting(true);
    setIpCheck(null);
    try {
      const res = await fetch(`/api/devices/${encodeURIComponent(build.deviceId)}/detect`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(address ? { address } : {}) });
      const data = (await res.json().catch(() => ({}))) as DetectReply;
      setScan(data.scan ? { ...data.scan, name: data.name || "" } : null);
      const given = address ? (data.tried || []).find((x) => x.via === "saisie" && x.code) : undefined;
      if (address && !data.ok) {
        setIpCheck(
          given?.code === "other"
            ? t("esphomeBuildPanel.ip_other_board", { ip: address, name: given.name || "?" })
            : given?.code === "noname"
              ? t("esphomeBuildPanel.ip_no_name", { ip: address })
              : t("esphomeBuildPanel.ip_closed", { ip: address }),
        );
        return;
      }
      setRun((prev) => prev && { ...prev, status: "running", phase: "online", online: null, detail: data.ok ? t("esphomeBuildPanel.address_found_connecting") : t("esphomeBuildPanel.looking_device_network") });
      await watchOnline(build.deviceId, 60000);
    } finally {
      setDetecting(false);
    }
  }

  async function startFlash(mode: "usb" | "ota") {
    if (!build.jobId || run?.status === "running") return;
    abort.current?.abort();
    abort.current = new AbortController();
    setRun({ mode, phase: "connect", phaseProgress: null, detail: t("common.getting_ready"), status: "running", best: 0, startedAt: Date.now(), log: [] });
    try {
      if (mode === "usb") await flashUsbFromJob(build.jobId, step, { eraseAll });
      else await flashOtaFromJob(build.jobId, otaIp.trim(), step);
      // Firmware écrit : l'écran appelant enregistre (firmware ESPHome, migration), sans quitter ce panneau.
      onFlashed?.(mode);
      if (build.deviceId) await watchOnline(build.deviceId, 120000);
      else setRun((prev) => prev && { ...prev, phase: "done", status: "success", endedAt: Date.now(), best: 100, detail: t("esphomeBuildPanel.board_rebooting_new_firmware") });
    } catch (err) {
      const message = err instanceof DOMException && err.name === "NotFoundError" ? t("esphomeBuildPanel.no_usb_port_selected") : err instanceof Error ? err.message : t("esphomeBuildPanel.flash_failed");
      setRun((prev) => prev && { ...prev, status: "failed", endedAt: Date.now(), error: message, log: [...prev.log, t("esphomeBuildPanel.error", { message })] });
    }
  }

  async function readUsbLog() {
    setUsbLog({ text: "", reading: true });
    try {
      const text = await readUsbBootLog({ seconds: 25, onText: (live) => setUsbLog({ text: live, reading: true }) });
      setUsbLog({ text, reading: false });
    } catch (err) {
      const message =
        err instanceof DOMException && err.name === "NotFoundError"
          ? t("esphomeBuildPanel.no_usb_port_selected")
          : err instanceof Error && err.message === "no-serial"
            ? t("esphomeBuildPanel.usb_log_unsupported")
            : err instanceof Error
              ? err.message
              : String(err);
      setUsbLog((prev) => ({ text: prev?.text || "", reading: false, error: message }));
    }
  }

  function usbLogView() {
    if (!usbLog) return null;
    const found = usbLog.text ? analyzeBootLog(usbLog.text) : null;
    return (
      <div class="mt-2 grid gap-1" data-testid="usb-boot-log">
        {usbLog.reading ? <p>{t("esphomeBuildPanel.usb_log_reading")}</p> : null}
        {usbLog.error ? <p class="text-error">{usbLog.error}</p> : null}
        {found && !usbLog.reading ? (
          <ul>
            {found.findings.map((f) => (
              <li key={f}>{t(`esphomeBuildPanel.boot_${f}`, { ip: found.ip ? ` — IP ${found.ip}` : "", ap: found.apName || "… Setup" })}</li>
            ))}
          </ul>
        ) : null}
        {usbLog.text ? <pre class="max-h-64 overflow-auto whitespace-pre-wrap rounded-xl bg-base-300/60 p-2 text-[11px] leading-snug text-base-content">{usbLog.text.slice(-12000)}</pre> : null}
      </div>
    );
  }

  function scanView() {
    if (!scan) return null;
    if (!scan.subnets.length) return <p data-testid="detect-scan">{t("esphomeBuildPanel.scan_no_subnet")}</p>;
    const nets = scan.subnets.map((s) => `${s}.0/24`).join(", ");
    const boards = scan.found.map((b) => `${b.name || "?"} (${b.ip})`).join(", ");
    return <p data-testid="detect-scan">{boards ? t("esphomeBuildPanel.scan_found_others", { nets, boards, name: scan.name }) : t("esphomeBuildPanel.scan_found_none", { nets })}</p>;
  }

  function flashFooter() {
    if (!run || run.status !== "success") return null;
    const fiche = build.deviceId ? `/appareils/fiche/?id=${encodeURIComponent(build.deviceId)}` : null;
    if (run.online === false && fiche) {
      return (
        <div class="bp-help" role="status">
          <strong>{deviceName || t("esphomeBuildPanel.device")} {t("esphomeBuildPanel.isn_t_detected_yet")}</strong>
          <ul>
            <li>{t("esphomeBuildPanel.check_that_board_powered_chosen")}</li>
            <li>{t("esphomeBuildPanel.no_known_network_board_opens")}</li>
            <li>{t("esphomeBuildPanel.if_got_new_address_run")}</li>
          </ul>
          {scanView()}
          <div class="bp-actions">
            <button type="button" class="btn btn-primary btn-sm rounded-xl" disabled={detecting} onClick={() => void detectAgain()}>
              {detecting ? <span class="loading loading-spinner loading-xs" /> : null}
              {t("common.detect_automatically")}
            </button>
            <a class="btn btn-ghost btn-sm rounded-xl" href={`${fiche}&onglet=reglages`}>
              {t("esphomeBuildPanel.enter_ip_by_hand")}
            </a>
          </div>
          <form
            class="bp-actions"
            onSubmit={(e) => {
              e.preventDefault();
              if (givenIp.trim()) void detectAgain(givenIp.trim());
            }}
          >
            <label class="grid gap-1">
              <span>{t("esphomeBuildPanel.ip_from_router")}</span>
              <input class="input input-bordered input-sm w-44 rounded-xl" inputMode="decimal" placeholder="10.1.0.251" value={givenIp} data-testid="detect-ip" onInput={(e) => setGivenIp((e.target as HTMLInputElement).value)} />
            </label>
            <button type="submit" class="btn btn-ghost btn-sm rounded-xl self-end" disabled={detecting || !/^\d{1,3}(\.\d{1,3}){3}$/.test(givenIp.trim())}>
              {t("esphomeBuildPanel.check_this_ip")}
            </button>
          </form>
          {ipCheck ? <p role="alert">{ipCheck}</p> : null}
          <div class="bp-actions">
            <button type="button" class="btn btn-ghost btn-sm rounded-xl" disabled={usbLog?.reading} data-testid="read-usb-log" onClick={() => void readUsbLog()}>
              {usbLog?.reading ? <span class="loading loading-spinner loading-xs" /> : <Usb size={14} />}
              {t("esphomeBuildPanel.read_usb_log")}
            </button>
          </div>
          {usbLogView()}
        </div>
      );
    }
    return (
      <div class="bp-actions">
        {fiche && run.online ? (
          <a class="btn btn-primary btn-sm rounded-xl" href={`${fiche}&onglet=live`}>
            {t("common.open_live")}
          </a>
        ) : null}
        <a class="btn btn-ghost btn-sm rounded-xl" href="/appareils">
          {t("common.see_devices")}
        </a>
      </div>
    );
  }

  const flashing = run?.status === "running";
  const usbSupported = typeof navigator !== "undefined" && "serial" in navigator;

  return (
    <div class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center gap-2">
        <button class="btn btn-primary min-h-12 rounded-2xl px-6" type="button" disabled={build.busy || flashing} onClick={onCompile}>
          {build.busy ? <span class="loading loading-spinner loading-sm" /> : build.status === "idle" ? <Cpu size={18} aria-hidden="true" /> : <RefreshCw size={18} aria-hidden="true" />}
          {build.status === "idle" ? compileLabel : build.busy ? (build.waiting ? t("common.waiting") : t("esphomeBuildPanel.building")) : build.status === "failed" ? t("common.retry") : t("esphomeBuildPanel.rebuild")}
        </button>
        {build.status === "idle" ? <span class="text-sm text-base-content/70">{t("esphomeBuildPanel.not_built_yet")}</span> : null}
      </div>

      {build.busy ? (
        <div class={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm ${build.waiting ? "border-warning/40 bg-warning/10" : "border-base-300"}`} role="status">
          <span>{build.waiting ? waitingText(build.waiting) : t("esphomeBuildPanel.build_keeps_running_server_even")}</span>
          {build.cancel ? (
            <button class="btn btn-ghost btn-sm rounded-xl" type="button" onClick={() => void build.cancel?.()}>
              {t("common.cancel")}
            </button>
          ) : null}
        </div>
      ) : null}
      {build.status !== "idle" && !build.waiting ? <BuildProgress view={compileView(build, deviceName)} /> : null}

      <div class="tile-grid">
        <div class={`record-tile ${ready ? "" : "opacity-60"}`}>
          <div class="record-tile-body">
            <div class="record-tile-head">
              <span class="record-tile-icon">
                <Usb size={18} aria-hidden="true" />
              </span>
              <div class="record-tile-meta">
                <span class="record-tile-title">{t("esphomeBuildPanel.flash_over_usb")}</span>
                <span class="record-tile-hint">{t("esphomeBuildPanel.chrome_edge_board_plugged_into")}</span>
              </div>
            </div>
            {usbSupported ? (
              <label class="flex items-center gap-2 text-xs text-base-content/70">
                <input type="checkbox" class="checkbox checkbox-xs" checked={eraseAll} disabled={!ready || flashing} onChange={(e) => setEraseAll((e.currentTarget as HTMLInputElement).checked)} />
                {t("esphomeBuildPanel.erase_board_first")}
              </label>
            ) : (
              <p class="text-xs text-warning-content/90">
                {t("esphomeBuildPanel.browser_can_t_flash_over")}
              </p>
            )}
          </div>
          {usbSupported ? (
            <button type="button" class={`quick-btn ${ready ? "quick-btn-primary" : "quick-btn-ghost"}`} disabled={!ready || flashing} onClick={() => void startFlash("usb")}>
              {ready ? (flashing && run?.mode === "usb" ? t("esphomeBuildPanel.flashing") : t("common.flash")) : t("esphomeBuildPanel.build_first")}
            </button>
          ) : (
            <a class={`quick-btn ${ready ? "quick-btn-primary" : "quick-btn-ghost pointer-events-none"}`} href={ready && build.jobId ? firmwareUrl(build.jobId, !String(build.chip || "").includes("8266")) : undefined} download>
              {t("esphomeBuildPanel.download_bin")}
            </a>
          )}
        </div>

        {otaSlot ? (
          otaSlot
        ) : (
          <div class={`record-tile ${ready ? "" : "opacity-60"}`}>
            <div class="record-tile-body">
              <div class="record-tile-head">
                <span class="record-tile-icon">
                  <Radio size={18} aria-hidden="true" />
                </span>
                <div class="record-tile-meta">
                  <span class="record-tile-title">{t("common.ota_update")}</span>
                  <span class="record-tile-hint">{knownIp ? t("esphomeBuildPanel.known_ip", { ip: knownIp }) : t("esphomeBuildPanel.board_already_runs_esphome")}</span>
                </div>
              </div>
              <input
                class="input input-bordered input-sm mt-1 w-full rounded-xl font-mono"
                placeholder="192.168.1.50"
                value={otaIp}
                disabled={!ready || flashing}
                onInput={(e) => setOtaIp((e.currentTarget as HTMLInputElement).value)}
                aria-label={t("esphomeBuildPanel.esp_ip_address")}
              />
            </div>
            <button class={`quick-btn ${ready && otaIp.trim() ? "quick-btn-primary" : "quick-btn-ghost"}`} type="button" disabled={!ready || !otaIp.trim() || flashing} onClick={() => void startFlash("ota")}>
              {flashing && run?.mode === "ota" ? t("esphomeBuildPanel.sending") : t("common.send_over_ota")}
            </button>
          </div>
        )}

        <a class={`record-tile text-left ${ready ? "" : "pointer-events-none opacity-60"}`} href={ready && build.jobId ? firmwareUrl(build.jobId) : undefined} aria-disabled={!ready} download>
          <div class="record-tile-body">
            <div class="record-tile-head">
              <span class="record-tile-icon">
                <Download size={18} aria-hidden="true" />
              </span>
              <div class="record-tile-meta">
                <span class="record-tile-title">{t("common.download_firmware")}</span>
                <span class="record-tile-hint">firmware.bin</span>
              </div>
            </div>
            <p class="text-sm text-base-content/70">{t("esphomeBuildPanel.esptool_esphome_web")}</p>
          </div>
          <span class="quick-btn quick-btn-ghost">{t("esphomeBuildPanel.download")}</span>
        </a>
      </div>

      {run ? <BuildProgress view={{ ...flashView(run, build.chip, withOnline, deviceName), footer: flashFooter() }} /> : null}

    </div>
  );
}
