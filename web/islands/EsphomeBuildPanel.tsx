/** @jsxImportSource preact */
/**
 * Étape « Compiler puis flasher » commune à /appareils/flash et au catalogue ESPHome :
 * progression, logs live, puis flash USB (esp-web-tools, manifest du job) ou OTA.
 */
import { Cpu, Download, Radio, RefreshCw, Usb } from "lucide-preact";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import EspFlasher from "./EspFlasher";
import { firmwareUrl, runEsphomeOta, type BuildState } from "../lib/use-esphome-build";

interface Props {
  build: BuildState & { busy: boolean };
  onCompile: () => void;
  /** IP connue de l'appareil (OTA proposé si présente). */
  deviceIp?: string | null;
  /** Appelé quand un flash USB ou OTA s'est terminé (ou que l'utilisateur le confirme). */
  onFlashed?: (mode: "usb" | "ota") => void;
  compileLabel?: string;
  /** Remplace la tuile OTA ESPHome (ex. OTA depuis le firmware maison pendant une migration). */
  otaSlot?: ComponentChildren;
}

export function EsphomeBuildPanel({ build, onCompile, deviceIp, onFlashed, compileLabel = "Compiler", otaSlot }: Props) {
  const ready = build.status === "success" && Boolean(build.jobId);
  const [showUsb, setShowUsb] = useState(false);
  const [otaIp, setOtaIp] = useState(deviceIp || "");
  const [ota, setOta] = useState<{ busy: boolean; progress: number; message: string; error: string | null }>({
    busy: false,
    progress: 0,
    message: "",
    error: null,
  });
  const logsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (deviceIp && !otaIp) setOtaIp(deviceIp);
  }, [deviceIp]);

  useEffect(() => {
    const box = logsRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [build.logs.length]);

  async function startOta() {
    if (!build.jobId || !otaIp.trim()) return;
    setOta({ busy: true, progress: 0, message: "Connexion…", error: null });
    try {
      await runEsphomeOta(build.jobId, otaIp.trim(), (progress, message) =>
        setOta((prev) => ({ ...prev, progress, message })),
      );
      setOta({ busy: false, progress: 100, message: "OTA terminé : l’ESP redémarre.", error: null });
      onFlashed?.("ota");
    } catch (err) {
      setOta({ busy: false, progress: 0, message: "", error: err instanceof Error ? err.message : "OTA échoué." });
    }
  }

  const statusText =
    build.status === "idle"
      ? "Pas encore compilé."
      : build.status === "pending"
        ? "En file d’attente sur le serveur…"
        : build.status === "compiling"
          ? `Compilation… ${Math.round(build.progress)} %`
          : build.status === "success"
            ? `Firmware prêt${build.binSize ? ` (${(build.binSize / 1024).toFixed(0)} Ko)` : ""}.`
            : build.error || "Compilation échouée.";

  return (
    <div class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center gap-2">
        <button class="btn btn-primary min-h-12 rounded-2xl px-6" type="button" disabled={build.busy} onClick={onCompile}>
          {build.busy ? <span class="loading loading-spinner loading-sm" /> : build.status === "idle" ? <Cpu size={18} aria-hidden="true" /> : <RefreshCw size={18} aria-hidden="true" />}
          {build.status === "idle" ? compileLabel : build.busy ? "Compilation…" : "Recompiler"}
        </button>
        <span class={`text-sm ${build.status === "failed" ? "text-error" : build.status === "success" ? "text-success" : "text-base-content/70"}`}>
          {statusText}
        </span>
      </div>

      <div class="flash-progress" role="progressbar" aria-valuenow={Math.round(build.progress)} aria-valuemin={0} aria-valuemax={100}>
        <div
          class={`flash-progress__bar ${build.status === "pending" ? "is-indeterminate" : ""}`}
          style={build.status === "pending" ? undefined : { width: `${build.status === "idle" ? 0 : build.progress}%` }}
        />
      </div>

      {build.status !== "idle" ? (
        <div
          ref={logsRef}
          class="h-64 overflow-y-auto rounded-2xl bg-neutral p-3 font-mono text-xs leading-relaxed text-neutral-content"
          aria-live="polite"
          aria-label="Logs de compilation"
        >
          {build.logs.length ? build.logs.map((line, i) => <div key={i}>{line}</div>) : <div>En attente des logs…</div>}
        </div>
      ) : null}

      <div class="tile-grid">
        <button type="button" class={`record-tile text-left ${ready ? "" : "opacity-60"}`} disabled={!ready} onClick={() => setShowUsb(true)}>
          <div class="record-tile-body">
            <div class="record-tile-head">
              <span class="record-tile-icon">
                <Usb size={18} aria-hidden="true" />
              </span>
              <div class="record-tile-meta">
                <span class="record-tile-title">Flasher via USB</span>
                <span class="record-tile-hint">Chrome / Edge · esp-web-tools</span>
              </div>
            </div>
            <p class="text-sm text-base-content/70">Premier flash ou carte branchée sur ce poste.</p>
          </div>
          <span class={`quick-btn ${ready ? "quick-btn-primary" : "quick-btn-ghost"}`}>{ready ? "Flasher" : "Compilez d’abord"}</span>
        </button>

        {otaSlot ? otaSlot : (
        <div class={`record-tile ${ready ? "" : "opacity-60"}`}>
          <div class="record-tile-body">
            <div class="record-tile-head">
              <span class="record-tile-icon">
                <Radio size={18} aria-hidden="true" />
              </span>
              <div class="record-tile-meta">
                <span class="record-tile-title">Mise à jour OTA</span>
                <span class="record-tile-hint">{deviceIp ? `IP connue : ${deviceIp}` : "Carte déjà sous ESPHome"}</span>
              </div>
            </div>
            <input
              class="input input-bordered input-sm mt-1 w-full rounded-xl font-mono"
              placeholder="192.168.1.50"
              value={otaIp}
              disabled={!ready || ota.busy}
              onInput={(e) => setOtaIp((e.currentTarget as HTMLInputElement).value)}
              aria-label="Adresse IP de l’ESP"
            />
            {ota.busy || ota.message ? <p class="text-xs text-base-content/70">{ota.message} {ota.busy ? `${ota.progress} %` : ""}</p> : null}
            {ota.error ? <p class="text-xs text-error">{ota.error}</p> : null}
          </div>
          <button class={`quick-btn ${ready && otaIp.trim() ? "quick-btn-primary" : "quick-btn-ghost"}`} type="button" disabled={!ready || !otaIp.trim() || ota.busy} onClick={() => void startOta()}>
            {ota.busy ? "Envoi…" : "Envoyer en OTA"}
          </button>
        </div>
        )}

        <a
          class={`record-tile text-left ${ready ? "" : "pointer-events-none opacity-60"}`}
          href={ready && build.jobId ? firmwareUrl(build.jobId) : undefined}
          aria-disabled={!ready}
          download
        >
          <div class="record-tile-body">
            <div class="record-tile-head">
              <span class="record-tile-icon">
                <Download size={18} aria-hidden="true" />
              </span>
              <div class="record-tile-meta">
                <span class="record-tile-title">Télécharger le firmware</span>
                <span class="record-tile-hint">firmware.bin</span>
              </div>
            </div>
            <p class="text-sm text-base-content/70">Pour esptool ou ESPHome Web.</p>
          </div>
          <span class="quick-btn quick-btn-ghost">Télécharger</span>
        </a>
      </div>

      {showUsb && build.jobId ? (
        <EspFlasher
          jobId={build.jobId}
          onClose={() => setShowUsb(false)}
          onDone={() => {
            setShowUsb(false);
            onFlashed?.("usb");
          }}
        />
      ) : null}
    </div>
  );
}
