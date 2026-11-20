/** @jsxImportSource preact */
import { useEffect, useState } from "preact/hooks";
import { FLASH_PHASES, weightedProgress } from "../lib/build-progress";
import { SERIAL_FILTERS } from "../lib/esp-drivers";
import { DEFAULT_GROK_PUCK_MANIFEST, shortGitSha } from "../lib/grok-puck";
import { flashUsbFromManifest, parseFlashManifest, type FlashPhaseId, type FlashStep } from "../lib/esphome-flash";
import {
  PUCK_ROTATION_DEFAULT,
  PUCK_ROTATIONS,
  applyPuckSettingsOnPort,
  puckRotationOrDefault,
  type PuckRotation,
} from "../lib/puck-settings";
import { formatDate, t } from "../i18n";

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
  | { status: "ready"; name: string; version: string; git: string; publishedAt: string; promptErase: boolean }
  | { status: "error"; message: string };

type RunState =
  | { status: "idle" }
  | { status: "running"; phase: FlashPhaseId; detail: string; percent: number }
  | { status: "success"; chip: string; version: string; settingsApplied?: boolean; settingsError?: string }
  | { status: "error"; message: string };

type ApplyState = { status: "idle" } | { status: "running" } | { status: "success" } | { status: "error"; message: string };

function firmwareLabel(version: string, git = ""): string {
  const sha = shortGitSha(git);
  if (version && sha && !version.toLowerCase().includes(sha.toLowerCase())) {
    return t("grokPuck.firmware", { version, git: sha });
  }
  if (version) return t("grokPuck.firmware_plain", { version });
  if (sha) return t("grokPuck.firmware_plain", { version: sha });
  return "";
}

function publishedLabel(iso: string): string {
  if (!iso) return "";
  const date = formatDate(iso, { dateStyle: "long", timeZone: "Europe/Paris" });
  if (!date) return "";
  return t("grokPuck.published_on", { date });
}

const ROTATION_KEYS: Record<PuckRotation, "grokPuck.rotation_0" | "grokPuck.rotation_90" | "grokPuck.rotation_180" | "grokPuck.rotation_270"> = {
  0: "grokPuck.rotation_0",
  90: "grokPuck.rotation_90",
  180: "grokPuck.rotation_180",
  270: "grokPuck.rotation_270",
};

type SerialNav = Navigator & { serial?: { requestPort(o: unknown): Promise<{ open: (o: { baudRate: number }) => Promise<void>; close: () => Promise<void> }> } };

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
  const [rotation, setRotation] = useState<PuckRotation>(PUCK_ROTATION_DEFAULT);
  const [run, setRun] = useState<RunState>({ status: "idle" });
  const [apply, setApply] = useState<ApplyState>({ status: "idle" });

  useEffect(() => {
    setSerialOk(typeof navigator !== "undefined" && "serial" in navigator);
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    setManifest({ status: "loading" });
    (async () => {
      try {
        const response = await fetch(url, { credentials: "same-origin", cache: "no-store", signal: ctrl.signal });
        if (!response.ok) throw new Error(t("grokPuck.manifest_missing", { url }));
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          throw new Error(t("grokPuck.manifest_invalid"));
        }
        const parsed = parseFlashManifest(body, url);
        if (!ctrl.signal.aborted) {
          setManifest({ status: "ready", name: parsed.name, version: parsed.version, git: parsed.git, publishedAt: parsed.publishedAt, promptErase: parsed.newInstallPromptErase });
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
      const result = await flashUsbFromManifest(url, { eraseAll, report, settings: { rotation } });
      setRun({
        status: "success",
        chip: result.chip,
        version: result.version,
        settingsApplied: result.settingsApplied,
        settingsError: result.settingsError,
      });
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

  async function applyOnly() {
    if (apply.status === "running" || run.status === "running" || serialOk !== true) return;
    setApply({ status: "running" });
    try {
      const nav = navigator as SerialNav;
      if (!nav.serial) throw new Error(t("grokPuck.no_serial"));
      const port = await nav.serial.requestPort({ filters: SERIAL_FILTERS });
      await applyPuckSettingsOnPort(port, { rotation: puckRotationOrDefault(rotation) });
      setApply({ status: "success" });
    } catch (err) {
      const message =
        err instanceof DOMException && err.name === "NotFoundError"
          ? t("grokPuck.port_cancelled")
          : err instanceof Error
            ? err.message
            : t("grokPuck.settings_apply_failed");
      setApply({ status: "error", message });
    }
  }

  const current = stepIndex(run);
  const running = run.status === "running";
  const applying = apply.status === "running";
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
        {manifest.status === "ready" && (manifest.version || manifest.git) ? (
          <p class="text-sm text-base-content/70" data-testid="grok-version">
            <span>
              {manifest.name} · {firmwareLabel(manifest.version, manifest.git)}
            </span>
            {publishedLabel(manifest.publishedAt) ? (
              <span class="mt-1 block" data-testid="grok-published">
                {publishedLabel(manifest.publishedAt)}
              </span>
            ) : null}
          </p>
        ) : null}
        {manifest.status === "error" ? (
          <p class="break-words text-sm text-warning" role="alert" data-testid="grok-manifest-error">
            {manifest.message}
          </p>
        ) : null}
      </section>

      <section class="surface rounded-box grid gap-4 border p-4 sm:p-5" data-testid="grok-settings">
        <h2 class="font-display text-lg">{t("grokPuck.settings_heading")}</h2>
        <p class="text-sm text-base-content/75">{t("grokPuck.rotation_label")}</p>
        <div class="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label={t("grokPuck.rotation_label")}>
          {PUCK_ROTATIONS.map((value) => (
            <button
              type="button"
              role="radio"
              key={value}
              aria-checked={rotation === value}
              data-testid={`grok-rotation-${value}`}
              disabled={running || applying}
              class={`rounded-2xl border p-3 text-center font-display ${
                rotation === value ? "border-teal bg-teal-soft" : "border-base-300 bg-base-100/40"
              }`}
              onClick={() => {
                setRotation(value);
                setApply({ status: "idle" });
              }}
            >
              {t(ROTATION_KEYS[value])}
            </button>
          ))}
        </div>
        <p class="text-sm text-base-content/60">{t("grokPuck.rotation_hint")}</p>
        <p class="text-sm text-base-content/60">{t("grokPuck.settings_future")}</p>
        <p class="text-sm text-base-content/60">{t("grokPuck.settings_no_secrets")}</p>
        {serialOk === true ? (
          <button
            type="button"
            class="btn btn-outline rounded-xl justify-self-start disabled:cursor-not-allowed disabled:opacity-40"
            data-testid="grok-apply-settings"
            disabled={running || applying}
            onClick={() => void applyOnly()}
          >
            {applying ? <span class="loading loading-spinner loading-xs" /> : null}
            {applying ? t("grokPuck.settings_applying") : t("grokPuck.apply_settings")}
          </button>
        ) : null}
        {apply.status === "success" ? (
          <p class="text-sm text-success" data-testid="grok-apply-ok" role="status">
            {t("grokPuck.settings_applied_restart")}
          </p>
        ) : null}
        {apply.status === "error" ? (
          <p class="break-words text-sm text-error" role="alert" data-testid="grok-apply-error">
            {apply.message}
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
            disabled={running || applying}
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
            disabled={!ready || running || applying}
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
            {run.version ? ` · ${firmwareLabel(run.version, manifest.status === "ready" ? manifest.git : "")}` : ""}
          </p>
          {run.settingsApplied ? (
            <p class="text-sm text-base-content/80" data-testid="grok-settings-done">
              {t("grokPuck.settings_applied_restart")}
            </p>
          ) : run.settingsError ? (
            <p class="text-sm text-warning" role="status" data-testid="grok-settings-warn">
              {t("grokPuck.settings_apply_failed")}
            </p>
          ) : null}
          <ol class="grid list-decimal gap-2 pl-5 text-sm sm:text-base">
            <li>{t("grokPuck.after_ap", { ap: AP_EXAMPLE })}</li>
            <li>{t("grokPuck.after_portal", { url: PORTAL_URL })}</li>
            <li>{t("grokPuck.after_code")}</li>
          </ol>
          <button type="button" class="btn btn-ghost rounded-xl justify-self-start" onClick={() => { setRun({ status: "idle" }); setApply({ status: "idle" }); }}>
            {t("grokPuck.flash_again")}
          </button>
        </section>
      ) : null}
    </div>
  );
}
