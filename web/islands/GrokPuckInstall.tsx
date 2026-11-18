/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { FLASH_PHASES, weightedProgress } from "../lib/build-progress";
import { DEFAULT_GROK_PUCK_MANIFEST } from "../lib/grok-puck";
import { flashUsbFromManifest, parseFlashManifest, type FlashPhaseId, type FlashStep } from "../lib/esphome-flash";
import { t } from "../i18n";

const AP_EXAMPLE = "GrokPuck-XXXX";
const PORTAL_URL = "http://192.168.4.1/";

const STEPS: { id: string; labelKey: "grokPuck.step_connect" | "grokPuck.step_port" | "grokPuck.step_flash" | "grokPuck.step_done" }[] = [
  { id: "connect", labelKey: "grokPuck.step_connect" },
  { id: "port", labelKey: "grokPuck.step_port" },
  { id: "flash", labelKey: "grokPuck.step_flash" },
  { id: "done", labelKey: "grokPuck.step_done" },
];

const FLASH_BAR = FLASH_PHASES.filter((phase) => phase.id !== "online");

type ManifestView =
  | { status: "loading" }
  | { status: "ready"; name: string; version: string; promptErase: boolean }
  | { status: "error"; message: string };

type RunState =
  | { status: "idle" }
  | { status: "running"; phase: FlashPhaseId; detail: string; percent: number }
  | { status: "success"; chip: string; version: string }
  | { status: "error"; message: string };

function stepIndex(run: RunState): number {
  if (run.status === "success") return 3;
  if (run.status !== "running") return 0;
  if (run.phase === "connect") return 1;
  if (run.phase === "reboot" || run.phase === "done") return 3;
  return 2;
}

export function GrokPuckInstall({ manifestUrl = DEFAULT_GROK_PUCK_MANIFEST }: { manifestUrl?: string }) {
  const url = manifestUrl.trim() || DEFAULT_GROK_PUCK_MANIFEST;
  const [serialOk, setSerialOk] = useState<boolean | null>(null);
  const [manifest, setManifest] = useState<ManifestView>({ status: "loading" });
  const [eraseAll, setEraseAll] = useState(true);
  const [eraseTouched, setEraseTouched] = useState(false);
  const [run, setRun] = useState<RunState>({ status: "idle" });

  useEffect(() => {
    setSerialOk(typeof navigator !== "undefined" && "serial" in navigator);
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    setManifest({ status: "loading" });
    (async () => {
      try {
        const response = await fetch(url, { credentials: "same-origin", signal: ctrl.signal });
        if (!response.ok) throw new Error(t("grokPuck.manifest_missing", { url }));
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          throw new Error(t("grokPuck.manifest_invalid"));
        }
        const parsed = parseFlashManifest(body, url);
        if (!ctrl.signal.aborted) {
          setManifest({ status: "ready", name: parsed.name, version: parsed.version, promptErase: parsed.newInstallPromptErase });
        }
      } catch (err) {
        if (ctrl.signal.aborted) return;
        const message = err instanceof Error ? err.message : t("grokPuck.manifest_invalid");
        setManifest({ status: "error", message });
      }
    })();
    return () => ctrl.abort();
  }, [url]);

  useEffect(() => {
    if (eraseTouched || manifest.status !== "ready") return;
    setEraseAll(manifest.promptErase);
  }, [eraseTouched, manifest]);

  useEffect(() => {
    if (run.status !== "running") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = t("grokPuck.leave_warn");
      return event.returnValue;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [run.status]);

  async function start() {
    if (run.status === "running" || serialOk !== true || manifest.status !== "ready") return;
    setRun({ status: "running", phase: "connect", detail: t("grokPuck.reading"), percent: 4 });
    const report = (step: FlashStep) => {
      const ratio = step.phaseProgress == null ? 0.35 : step.phaseProgress;
      const percent = Math.max(4, Math.min(100, Math.round(weightedProgress(step.phase, ratio, FLASH_BAR))));
      setRun({ status: "running", phase: step.phase, detail: step.detail, percent });
    };
    try {
      const result = await flashUsbFromManifest(url, { eraseAll, report });
      setRun({ status: "success", chip: result.chip, version: result.version });
    } catch (err) {
      const message =
        err instanceof DOMException && err.name === "NotFoundError"
          ? t("grokPuck.port_cancelled")
          : err instanceof Error
            ? err.message
            : t("grokPuck.manifest_invalid");
      setRun({ status: "error", message });
    }
  }

  const current = stepIndex(run);
  const running = run.status === "running";
  const ready = manifest.status === "ready" && serialOk === true;

  return (
    <div class="grid gap-5" data-testid="grok-puck">
      <ol class="flash-wizard__steps" aria-label={t("grokPuck.steps")}>
        {STEPS.map((step, index) => (
          <li
            key={step.id}
            class={`flash-wizard__step-dot ${index < current ? "is-done" : ""} ${index === current ? "is-active" : ""}`}
            aria-current={index === current ? "step" : undefined}
          >
            <span>{index + 1}</span>
            <span class="truncate">{t(step.labelKey)}</span>
          </li>
        ))}
      </ol>

      <section class="surface rounded-box grid gap-3 border p-4 sm:p-5">
        <h2 class="font-display text-lg">{t("grokPuck.board_heading")}</h2>
        <div class="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t("grokPuck.board_heading")}>
          <button
            type="button"
            role="radio"
            aria-checked="true"
            data-testid="grok-board-amoled"
            class="rounded-2xl border border-teal bg-teal-soft p-4 text-left"
          >
            <span class="block font-display text-lg">{t("grokPuck.board_amoled")}</span>
            <span class="mt-1 block text-sm text-base-content/70">{t("grokPuck.board_amoled_hint")}</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked="false"
            aria-disabled="true"
            disabled
            data-testid="grok-board-large"
            class="cursor-not-allowed rounded-2xl border border-base-300 bg-base-100/40 p-4 text-left opacity-60"
          >
            <span class="flex flex-wrap items-center gap-2">
              <span class="font-display text-lg">{t("grokPuck.board_large")}</span>
              <span class="badge badge-ghost badge-sm">{t("grokPuck.board_large_soon")}</span>
            </span>
            <span class="mt-1 block text-sm text-base-content/50">{t("grokPuck.board_large_hint")}</span>
          </button>
        </div>
        {manifest.status === "ready" && manifest.version ? (
          <p class="text-sm text-base-content/70" data-testid="grok-version">
            {manifest.name} · {t("grokPuck.version", { version: manifest.version })}
          </p>
        ) : null}
        {manifest.status === "error" ? (
          <p class="break-words text-sm text-warning" role="alert" data-testid="grok-manifest-error">
            {manifest.message}
          </p>
        ) : null}
      </section>

      <section class="surface rounded-box grid gap-4 border p-4 sm:p-5">
        <h2 class="font-display text-lg">{t("grokPuck.step_connect")}</h2>
        <p class="text-sm text-base-content/75 sm:text-base">{t("grokPuck.connect_body")}</p>
        <label class="flex items-start gap-3">
          <input
            type="checkbox"
            class="checkbox checkbox-primary mt-0.5"
            checked={eraseAll}
            disabled={running}
            data-testid="grok-erase"
            onChange={(event) => {
              setEraseTouched(true);
              setEraseAll((event.target as HTMLInputElement).checked);
            }}
          />
          <span class="grid gap-1">
            <span class="font-medium">{t("grokPuck.erase_label")}</span>
            <span class="text-sm text-base-content/60">{t("grokPuck.erase_hint")}</span>
          </span>
        </label>

        {serialOk === false ? (
          <div class="alert alert-warning items-start" role="note" data-testid="grok-serial-fallback">
            <div>
              <p class="font-semibold">{t("grokPuck.no_serial_title")}</p>
              <p class="text-sm">{t("grokPuck.no_serial")}</p>
            </div>
          </div>
        ) : (
          <button
            type="button"
            class="btn btn-primary rounded-xl disabled:cursor-not-allowed disabled:opacity-40"
            data-testid="grok-flash"
            disabled={!ready || running}
            onClick={() => void start()}
          >
            {running ? <span class="loading loading-spinner loading-xs" /> : null}
            {t("grokPuck.flash")}
          </button>
        )}

        {run.status === "running" ? (
          <div class="grid gap-2" data-testid="grok-progress" aria-live="polite">
            <div class="flash-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={run.percent}>
              <div class="flash-progress__bar" style={{ width: `${run.percent}%` }} />
            </div>
            <p class="text-sm text-base-content/80">{t("grokPuck.progress_line", { percent: run.percent, detail: run.detail })}</p>
          </div>
        ) : null}

        {run.status === "error" ? (
          <p class="break-words text-sm text-error" role="alert" data-testid="grok-flash-error">
            {run.message}
          </p>
        ) : null}
      </section>

      {run.status === "success" ? (
        <section class="surface rounded-box grid gap-3 border border-teal/40 bg-teal-soft p-4 sm:p-5" data-testid="grok-done">
          <h2 class="font-display text-xl">{t("grokPuck.done_title")}</h2>
          <p class="text-sm text-base-content/80">
            {t("grokPuck.done_chip", { chip: run.chip })}
            {run.version ? ` · ${t("grokPuck.version", { version: run.version })}` : ""}
          </p>
          <ol class="grid list-decimal gap-2 pl-5 text-sm sm:text-base">
            <li>{t("grokPuck.after_ap", { ap: AP_EXAMPLE })}</li>
            <li>{t("grokPuck.after_portal", { url: PORTAL_URL })}</li>
            <li>{t("grokPuck.after_code")}</li>
          </ol>
          <button type="button" class="btn btn-ghost rounded-xl justify-self-start" onClick={() => setRun({ status: "idle" })}>
            {t("grokPuck.flash_again")}
          </button>
        </section>
      ) : null}
    </div>
  );
}
