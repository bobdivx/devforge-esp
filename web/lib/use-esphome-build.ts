/**
 * Compilation ESPHome côté serveur (POST /api/esphome/compile + polling) et OTA (/api/esphome/ota).
 * Partagé par EspCreateWizard (/appareils/flash) et EsphomeWizard (catalogue).
 */
import { useEffect, useRef, useState } from "preact/hooks";
import type { BuildSnapshot } from "./build-progress";
import { t } from "../i18n";

export type BuildStatus = "idle" | "pending" | "compiling" | "success" | "failed";

export interface CompileRequest {
  yamlContent: string;
  chip: "esp32" | "esp8266" | string;
  deviceName?: string;
  /** Appareil DevForge : réutilise ses secrets API/OTA (esphome_device_secrets). */
  deviceId?: string | null;
  /** Réseau enregistré dans Admin → Wi-Fi ; le serveur écrit secrets.yaml lui-même. */
  wifiId?: string | null;
  /** Réseau « Autre » saisi à la main : envoyé une fois, jamais stocké. */
  manualWifi?: { ssid: string; password: string } | null;
}

export interface BuildState {
  jobId: string | null;
  status: BuildStatus;
  progress: number;
  logs: string[];
  error: string | null;
  binSize: number | null;
  /** Progression structurée renvoyée par le serveur (phases, détail, temps restant, tailles). */
  info: BuildSnapshot | null;
  /** Instant (horloge locale) de la dernière mise à jour de `info`, pour faire avancer les compteurs. */
  infoAt: number;
  /** Puce et appareil de la compilation en cours (animation, attente « en ligne » après flash). */
  chip: string | null;
  deviceId: string | null;
  /** En attente du verrou : compilation qui passe avant (appareil, depuis N s). */
  waiting: BuildWaiting | null;
}

export interface BuildWaiting {
  holderJobId?: string | null;
  holderDeviceId?: string | null;
  holderDeviceName?: string | null;
  holderSinceSec?: number | null;
  waitingSince?: string;
}

const INITIAL: BuildState = { jobId: null, status: "idle", progress: 0, logs: [], error: null, binSize: null, info: null, infoAt: 0, chip: null, deviceId: null, waiting: null };

/** Texte d'attente : « En attente : une autre compilation est en cours (appareil radar51, depuis 42 s) ». */
export function waitingText(w: BuildWaiting | null): string {
  if (!w) return "";
  const who = String(w.holderJobId || "").startsWith("prewarm-")
    ? t("useEsphomeBuild.prewarm_holder")
    : w.holderDeviceName
      ? t("useEsphomeBuild.device", { holderDeviceName: w.holderDeviceName })
      : t("useEsphomeBuild.another_device");
  const since = w.holderSinceSec != null ? t("useEsphomeBuild.since", { p0: w.holderSinceSec < 120 ? `${w.holderSinceSec} s` : `${Math.round(w.holderSinceSec / 60)} min` }) : "";
  return t("useEsphomeBuild.waiting_another_build_running", { who, since });
}

/** Logs ESPHome → lignes lisibles (sans séquences ANSI ni retours chariot de progression). */
export function splitLogs(text: string): string[] {
  return text
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .split(/\r?\n|\r/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim())
    .slice(-400);
}

export function isBuildDone(status: string): boolean {
  return status === "success" || status === "completed";
}

export function manifestUrl(jobId: string): string {
  return `/api/esphome/compile/${encodeURIComponent(jobId)}/manifest.json`;
}

export function firmwareUrl(jobId: string, factory = false): string {
  return `/api/esphome/compile/${encodeURIComponent(jobId)}/${factory ? "firmware.factory.bin" : "firmware.bin"}`;
}

async function readError(response: Response, fallback: string): Promise<string> {
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  return typeof data.error === "string" ? data.error : fallback;
}

export function useEsphomeBuild(pollMs = 1500) {
  const [state, setState] = useState<BuildState>(INITIAL);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const active = useRef<string | null>(null);

  function stop() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }

  useEffect(() => () => stop(), []);

  async function poll(jobId: string) {
    if (active.current !== jobId) return;
    try {
      const response = await fetch(`/api/esphome/compile/${encodeURIComponent(jobId)}`, { credentials: "include" });
      if (!response.ok) throw new Error(await readError(response, t("useEsphomeBuild.unreadable_build_status")));
      const job = (await response.json()) as {
        status: string;
        progress?: number;
        logs?: string | null;
        error?: string | null;
        binSize?: number | null;
        progressInfo?: BuildSnapshot | null;
        waiting?: BuildWaiting | null;
        deviceId?: string | null;
      };
      if (active.current !== jobId) return;
      const done = isBuildDone(job.status);
      const failed = job.status === "failed";
      setState((prev) => ({
        ...prev,
        status: done ? "success" : failed ? "failed" : job.status === "compiling" ? "compiling" : "pending",
        progress: done ? 100 : Math.max(prev.progress, Number(job.progress || 0)),
        // Logs du job lui-même (reprise) ; sans logs (échec avant ESPHome), la cause en clair.
        logs: job.logs ? splitLogs(job.logs) : failed && job.error ? [job.error] : prev.logs,
        error: failed ? job.error || t("useEsphomeBuild.build_error") : null,
        binSize: job.binSize ?? prev.binSize,
        info: job.progressInfo ?? prev.info,
        infoAt: job.progressInfo ? Date.now() : prev.infoAt,
        waiting: job.status === "pending" ? job.waiting ?? null : null,
        deviceId: prev.deviceId || job.deviceId || null,
      }));
      if (!done && !failed) timer.current = setTimeout(() => void poll(jobId), pollMs);
    } catch (err) {
      // Erreur réseau passagère : on réessaie un peu plus tard.
      if (active.current === jobId) {
        setState((prev) => ({ ...prev, logs: [...prev.logs.slice(-500), `⚠️ ${err instanceof Error ? err.message : t("common.network")}`] }));
        timer.current = setTimeout(() => void poll(jobId), pollMs * 2);
      }
    }
  }

  async function start(request: CompileRequest): Promise<string | null> {
    stop();
    active.current = null;
    const ctx = { chip: request.chip || null, deviceId: request.deviceId || null };
    setState({ ...INITIAL, ...ctx, status: "pending", progress: 0, logs: [t("useEsphomeBuild.sending_yaml_server")] });
    try {
      const response = await fetch("/api/esphome/compile", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request),
      });
      if (!response.ok) throw new Error(await readError(response, t("useEsphomeBuild.build_refused")));
      const data = (await response.json()) as { id?: string; jobId?: string };
      const jobId = data.jobId || data.id || null;
      if (!jobId) throw new Error(t("useEsphomeBuild.build_response_without_identifier"));
      active.current = jobId;
      setState((prev) => ({ ...prev, jobId, logs: [t("useEsphomeBuild.build_queued", { jobId })] }));
      // Le header (toutes les pages) passe tout de suite en suivi rapide.
      window.dispatchEvent(new CustomEvent("dfesp:compile-started", { detail: { jobId } }));
      timer.current = setTimeout(() => void poll(jobId), 800);
      return jobId;
    } catch (err) {
      setState({ ...INITIAL, ...ctx, status: "failed", error: err instanceof Error ? err.message : t("common.couldn_t_build") });
      return null;
    }
  }

  /** Reprend l'affichage d'un job déjà lancé (retour sur la fiche : la compilation continue côté serveur). */
  function resume(jobId: string, ctx: { chip?: string | null; deviceId?: string | null } = {}) {
    stop();
    active.current = jobId;
    setState({ ...INITIAL, chip: ctx.chip || null, deviceId: ctx.deviceId || null, jobId, status: "pending", logs: [] });
    void poll(jobId);
  }

  /** Annule la compilation (en attente ou en cours) côté serveur. */
  async function cancel() {
    const jobId = state.jobId;
    if (!jobId) return;
    await fetch(`/api/esphome/compile/${encodeURIComponent(jobId)}/cancel`, { method: "POST", credentials: "include" }).catch(() => undefined);
    stop();
    void poll(jobId);
  }

  function reset() {
    stop();
    active.current = null;
    setState(INITIAL);
  }

  return { ...state, start, reset, resume, cancel, busy: state.status === "pending" || state.status === "compiling" };
}

/** OTA ESPHome via le serveur (flux SSE) ; onProgress reçoit chaque étape. */
export async function runEsphomeOta(
  jobId: string,
  deviceIp: string,
  onProgress: (progress: number, message: string) => void,
): Promise<void> {
  const response = await fetch("/api/esphome/ota", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ deviceIp, jobId }),
  });
  if (!response.ok || !response.body) throw new Error(await readError(response, t("useEsphomeBuild.ota_refused")));
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      // Flux coupé sans verdict : au-delà de 90 % l'appelant attend le redémarrage de la carte
      // (l'envoi a pu aboutir) ; avant, c'est un échec.
      if (last >= 90) return;
      throw new Error(t("useEsphomeBuild.ota_stream_lost"));
    }
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) {
      const line = chunk.split("\n").find((l) => l.startsWith("data: "));
      if (!line) continue;
      const event = JSON.parse(line.slice(6)) as { progress?: number; message?: string; error?: boolean; done?: boolean };
      if (event.error) throw new Error(event.message || t("common.ota_failed"));
      last = Number(event.progress || 0);
      onProgress(Number(event.progress || 0), event.message || "");
      if (event.done) return;
    }
  }
}
