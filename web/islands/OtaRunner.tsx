/** @jsxImportSource preact */
/** Barre de progression compact « compilation → OTA » (bandeau de mise à jour, dépannage). */
import type { OtaPhase } from "../lib/use-compile-ota";
import { t } from "../i18n";

const LABEL: Record<OtaPhase, string> = {
  idle: "",
  compiling: t("otaRunner.build"),
  ota: t("common.ota_update"),
  done: t("common.done"),
  failed: t("common.failed"),
};

export function OtaProgress({ phase, progress, message, error, logs }: { phase: OtaPhase; progress: number; message: string; error: string; logs: string[] }) {
  if (phase === "idle") return null;
  return (
    <div class="flex flex-col gap-2" data-testid="ota-progress" aria-live="polite">
      <div class="flex items-center justify-between text-sm">
        <span class="font-semibold">{LABEL[phase]}</span>
        <span class="text-base-content/60">{phase === "failed" ? "" : `${progress} %`}</span>
      </div>
      <progress class={`progress w-full ${phase === "failed" ? "progress-error" : phase === "done" ? "progress-success" : "progress-primary"}`} value={phase === "failed" ? 100 : progress} max={100} />
      {error ? <p class="text-sm text-error">{error}</p> : message ? <p class="text-sm text-base-content/70">{message}</p> : null}
      {phase === "compiling" && logs.length ? <p class="truncate font-mono text-xs text-base-content/50">{logs[logs.length - 1]}</p> : null}
    </div>
  );
}
