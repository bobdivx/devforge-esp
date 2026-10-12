/** @jsxImportSource preact */
/**
 * Onglet « Dépannage » de la fiche appareil (ESPHome) : checklist en direct par composant
 * (web/lib/troubleshoot.ts, flux SSE de l'API native), mode diagnostic temporaire (YAML de
 * diagnostic versionné à part, flashé en OTA, annulé en un clic), carte des GPIO en direct,
 * auto-détection UART et « Appliquer la correction » (nouvelle version du YAML, compilation, OTA,
 * relance de la checklist).
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import { Activity, AlertTriangle, CheckCircle2, CircleDashed, RefreshCw, Stethoscope, Undo2, Wrench, XCircle } from "lucide-preact";
import { apiJson } from "../lib/spaces";
import { parseEsphomeYaml } from "../lib/esphome-model";
import { generateDiagnosticYaml, setI2cAddress, setUartSettings } from "../lib/diagnostic-yaml";
import { buildChecklist, findEntity, parseDiagUart, parseGpioActivity, sectionState, valueOf, type Fix, type Section, type StepState } from "../lib/troubleshoot";
import { useCompileAndOta } from "../lib/use-compile-ota";
import { useEsphomeStream, NativeStatus } from "./EsphomeNative";
import { InteractiveBoardV3 } from "./InteractiveBoardV3";
import { OtaProgress } from "./OtaRunner";
import { t, intlLocale } from "../i18n";

export interface TroubleshootDevice {
  id: string;
  name: string;
  chip: string;
  ip?: string | null;
  wifiId?: string | null;
  esphomeYaml: string;
  yamlVersion?: number | null;
}

interface DiagState {
  active: { version: number; baseVersion: number | null; createdAt: string; yaml: string; note: string } | null;
  versions: { version: number; active: boolean; createdAt: string; endedAt: string | null }[];
}

const PILL: Record<StepState, string> = { ok: "status-pill-ok", warn: "status-pill-warn", fail: "status-pill-bad", wait: "status-pill-neutral" };
const WORD: Record<StepState, string> = { ok: "OK", warn: t("troubleshoot.warning"), fail: t("common.failed"), wait: t("common.progress") };

function StateIcon({ state }: { state: StepState }) {
  if (state === "ok") return <CheckCircle2 size={18} class="shrink-0 text-success" aria-label="OK" />;
  if (state === "warn") return <AlertTriangle size={18} class="shrink-0 text-warning" aria-label={t("troubleshoot.warning")} />;
  if (state === "fail") return <XCircle size={18} class="shrink-0 text-error" aria-label={t("common.failed")} />;
  return <CircleDashed size={18} class="shrink-0 animate-spin text-base-content/40" aria-label={t("common.progress")} />;
}

function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const check = () => setNarrow(window.innerWidth < 720);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  return narrow;
}

export function Troubleshoot({ device, onYamlChanged, stream }: { device: TroubleshootDevice; onYamlChanged: () => Promise<void> | void; stream?: ReturnType<typeof useEsphomeStream> }) {
  const own = useEsphomeStream(device.id, !stream);
  const native = stream ?? own;
  const state = native.state;
  const [readyAt, setReadyAt] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const [diag, setDiag] = useState<DiagState | null>(null);
  const [action, setAction] = useState<"" | "diag" | "revert" | "fix">("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const narrow = useNarrow();
  const ota = useCompileAndOta({ id: device.id, chip: device.chip, ip: device.ip || state.ip || "", wifiId: device.wifiId });

  const model = useMemo(() => parseEsphomeYaml(device.esphomeYaml), [device.esphomeYaml]);
  const plan = useMemo(() => generateDiagnosticYaml(device.esphomeYaml, { baseVersion: device.yamlVersion ?? null }), [device.esphomeYaml, device.yamlVersion]);

  useEffect(() => {
    if (state.status === "prêt") setReadyAt((t) => t ?? Date.now());
    else setReadyAt(null);
  }, [state.status]);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function loadDiag() {
    try {
      setDiag(await apiJson<DiagState>(`/api/devices/${encodeURIComponent(device.id)}/diagnostic`));
    } catch {
      setDiag({ active: null, versions: [] });
    }
  }
  useEffect(() => {
    void loadDiag();
  }, [device.id]);

  // Échec de compilation / OTA pendant l'entrée en diagnostic : la carte garde son firmware normal.
  useEffect(() => {
    if (ota.phase === "failed" && action === "diag") {
      void apiJson(`/api/devices/${encodeURIComponent(device.id)}/diagnostic`, { method: "DELETE" }).then(loadDiag, loadDiag);
    }
    if (ota.phase === "failed" || ota.phase === "done") setAction("");
  }, [ota.phase]);

  const snap = { status: state.status, liveForMs: readyAt ? Date.now() - readyAt : 0, entities: state.entities, values: state.values, history: state.history, logs: state.logs };
  const sections: Section[] = buildChecklist(model, snap, { diagUartBus: plan.uart?.busId ?? null });
  const diagActive = Boolean(diag?.active);
  const diagUart = parseDiagUart(valueOf(snap, findEntity(snap, (e) => e.domain === "text_sensor" && e.name === "Diag UART")));
  const gpioActivity = parseGpioActivity(valueOf(snap, findEntity(snap, (e) => e.domain === "text_sensor" && e.name === "Diag activité GPIO")));
  const activity: Record<number, number> = { ...gpioActivity, ...(diagUart?.recent || {}) };
  const probed = [...plan.gpios, ...(plan.uart ? [plan.uart.rx, plan.uart.tx] : [])];
  const strayPins = Object.entries(gpioActivity).filter(([, n]) => n > 0).map(([g]) => Number(g));

  function restartChecklist() {
    setReadyAt(null);
    native.retry();
  }

  async function startDiagnostic() {
    if (!confirm(t("troubleshoot.flash_diagnostic_yaml_over_ota"))) return;
    setError("");
    setAction("diag");
    try {
      await apiJson(`/api/devices/${encodeURIComponent(device.id)}/diagnostic`, {
        method: "PUT",
        body: JSON.stringify({ yaml: plan.yaml, baseVersion: device.yamlVersion ?? null, note: plan.notes.join(" ").slice(0, 200) }),
      });
      await loadDiag();
      setMsg(t("troubleshoot.diagnostic_yaml_saved_separately_from"));
      await ota.run(plan.yaml, () => {
        setMsg(t("troubleshoot.diagnostic_mode_board_reboots_checklist"));
        restartChecklist();
      });
    } catch (err) {
      setAction("");
      setError(err instanceof Error ? err.message : t("troubleshoot.couldn_t_start_diagnostic_mode"));
    }
  }

  async function revert() {
    if (!confirm(t("troubleshoot.go_back_normal_yaml_gets"))) return;
    setError("");
    setAction("revert");
    await ota.run(device.esphomeYaml, async () => {
      await apiJson(`/api/devices/${encodeURIComponent(device.id)}/diagnostic`, { method: "DELETE" }).catch(() => undefined);
      await loadDiag();
      setMsg(t("troubleshoot.normal_yaml_restored_board"));
      restartChecklist();
    });
  }

  async function applyFix(fix: Fix) {
    if (fix.kind === "diagnostic") return startDiagnostic();
    let next = device.esphomeYaml;
    try {
      next = fix.kind === "uart" ? setUartSettings(next, fix.busId, { rx: fix.rx, tx: fix.tx, baud: fix.baud }) : setI2cAddress(next, fix.component, fix.address);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("troubleshoot.couldn_t_apply_fix"));
      return;
    }
    if (next === device.esphomeYaml) {
      setMsg(t("troubleshoot.yaml_already_has_setting"));
      return;
    }
    if (!confirm(t("troubleshoot.new_yaml_version_created_built", { label: fix.label }))) return;
    setError("");
    setAction("fix");
    try {
      const r = await apiJson<{ version: number }>(`/api/devices/${encodeURIComponent(device.id)}/yaml`, {
        method: "PUT",
        body: JSON.stringify({ yaml: next, source: "troubleshoot", note: t("troubleshoot.troubleshooting", { label: fix.label }) }),
      });
      await onYamlChanged();
      setMsg(t("troubleshoot.version_saved_building_then_ota", { version: r.version, label: fix.label }));
      await ota.run(next, async () => {
        if (diagActive) await apiJson(`/api/devices/${encodeURIComponent(device.id)}/diagnostic`, { method: "DELETE" }).catch(() => undefined);
        await loadDiag();
        setMsg(t("troubleshoot.fix_applied_version_checklist_restarted", { version: r.version }));
        restartChecklist();
      });
    } catch (err) {
      setAction("");
      setError(err instanceof Error ? err.message : t("troubleshoot.couldn_t_apply_fix"));
    }
  }

  const busy = ota.busy || action !== "";
  const counts = sections.flatMap((s) => s.steps).reduce((acc, s) => ({ ...acc, [s.state]: (acc[s.state] || 0) + 1 }), {} as Record<StepState, number>);

  return (
    <div class="flex flex-col gap-4" data-testid="troubleshoot">
      <NativeStatus state={state} onRetry={native.retry} onDetect={native.retry} />

      <div class="tile-grid">
        <div class={`record-tile ${diagActive ? "is-warn" : ""}`} data-testid="diag-mode-tile">
          <div class="record-tile-body">
            <div class="record-tile-head">
              <span class="record-tile-icon">
                <Stethoscope size={18} aria-hidden="true" />
              </span>
              <div class="record-tile-meta">
                <span class="record-tile-title">{diagActive ? `Mode diagnostic actif · v${diag?.active?.version}` : t("troubleshoot.regular_firmware")}</span>
                <span class="record-tile-hint">
                  {diagActive ? t("troubleshoot.since", { p0: new Date(diag!.active!.createdAt).toLocaleString(intlLocale()) }) : `YAML v${device.yamlVersion ?? "?"}`}
                </span>
              </div>
            </div>
            <p class="text-sm text-base-content/70">
              {diagActive
                ? t("troubleshoot.i_c_scan_1_wire")
                : t("troubleshoot.temporary_yaml_versioned_separately_list")}
            </p>
          </div>
          {diagActive ? (
            <button class="quick-btn quick-btn-primary" type="button" disabled={busy} onClick={() => void revert()}>
              <Undo2 size={15} aria-hidden="true" /> {t("troubleshoot.back_normal_yaml")}
            </button>
          ) : (
            <button class="quick-btn quick-btn-primary" type="button" disabled={busy || !device.esphomeYaml} onClick={() => void startDiagnostic()}>
              <Activity size={15} aria-hidden="true" /> {t("common.start_diagnostic_mode")}
            </button>
          )}
        </div>
        <div class="record-tile">
          <div class="record-tile-body">
            <div class="record-tile-head">
              <span class="record-tile-icon">
                <Wrench size={18} aria-hidden="true" />
              </span>
              <div class="record-tile-meta">
                <span class="record-tile-title">{t("troubleshoot.live_checklist")}</span>
                <span class="record-tile-hint">{sections.length} {t("troubleshoot.block_continuously_updated")}</span>
              </div>
            </div>
            <div class="flex flex-wrap gap-1.5">
              {(["fail", "warn", "wait", "ok"] as StepState[]).map((s) =>
                counts[s] ? (
                  <span key={s} class={`status-pill ${PILL[s]}`}>
                    {counts[s]} {WORD[s].toLowerCase()}
                  </span>
                ) : null,
              )}
            </div>
          </div>
          <button class="quick-btn quick-btn-ghost" type="button" onClick={restartChecklist}>
            <RefreshCw size={15} aria-hidden="true" /> {t("common.retry")}
          </button>
        </div>
      </div>

      {ota.phase !== "idle" ? (
        <div class="surface p-4">
          <OtaProgress phase={ota.phase} progress={ota.progress} message={ota.message} error={ota.error} logs={ota.logs} />
        </div>
      ) : null}
      {msg ? <p class="text-sm text-base-content/70" aria-live="polite">{msg}</p> : null}
      {error ? <p class="text-sm text-error">{error}</p> : null}

      {diagActive ? (
        <section class="surface flex flex-col gap-3 p-4" data-testid="gpio-live-map">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h3 class="font-display text-lg font-semibold">{t("troubleshoot.live_gpio_map")}</h3>
            <span class="text-xs text-base-content/55">{t("troubleshoot.blinking_green_activity_last_2")}</span>
          </div>
          {plan.uart && diagUart && (diagUart.recent[plan.uart.tx] ?? 0) > 0 && !(diagUart.recent[plan.uart.rx] ?? 0) ? (
            <p class="rounded-xl bg-warning/15 p-3 text-sm" role="alert">
              {t("common.activity_detected_gpio_while_rx", { tx: plan.uart.tx, rx: plan.uart.rx })}
            </p>
          ) : null}
          {strayPins.length ? (
            <p class="text-sm text-base-content/70">
              {t("troubleshoot.activity_free_pins_read_without", { p0: strayPins.map((g) => `GPIO${g}`).join(", ") })}
            </p>
          ) : null}
          {narrow ? (
            <div class="grid grid-cols-4 gap-2" role="list">
              {probed.map((g) => {
                const n = activity[g] ?? 0;
                const role = plan.uart?.rx === g ? "RX" : plan.uart?.tx === g ? "TX" : "";
                return (
                  <div key={g} role="listitem" class={`flex flex-col items-center gap-1 rounded-xl border p-2 text-xs ${n > 0 ? "border-success bg-success/10" : "border-base-300"}`}>
                    <span class={`h-3 w-3 rounded-full ${n > 0 ? "animate-pulse bg-success" : "bg-base-300"}`} />
                    <span class="font-mono font-semibold">GPIO{g}</span>
                    <span class="text-base-content/55">{role || (n > 0 ? `${n}` : "—")}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div class="overflow-x-auto">
              <InteractiveBoardV3 model={model} mobileView={false} activity={activity} probed={probed} />
            </div>
          )}
        </section>
      ) : null}

      {diagActive && plan.uart ? (
        <section class="surface flex flex-col gap-3 p-4" data-testid="uart-autodetect">
          <h3 class="font-display text-lg font-semibold">{t("troubleshoot.uart_auto_detection")}</h3>
          <p class="text-sm text-base-content/65">
            {t("troubleshoot.listen_only_gpio_gpio_cycling", { rx: plan.uart.rx, tx: plan.uart.tx, p2: plan.uart.bauds.join(", "), p3: diagUart?.testing ? t("troubleshoot.now_testing_baud", { testing: diagUart.testing }) : "" })}
          </p>
          <div class="overflow-x-auto">
            <table class="table-cards w-full text-left text-sm">
              <thead class="text-xs uppercase text-base-content/50">
                <tr>
                  <th class="py-1 pr-3">{t("troubleshoot.rx")}</th>
                  <th class="py-1 pr-3">{t("common.baud_rate")}</th>
                  <th class="py-1 pr-3 text-right">{t("troubleshoot.bytes")}</th>
                  <th class="py-1 text-right">{t("troubleshoot.frames")}</th>
                </tr>
              </thead>
              <tbody>
                {(diagUart?.combos || []).map((c) => (
                  <tr key={`${c.rx}-${c.baud}`} class={c.frames > 1 ? "font-semibold text-success" : ""}>
                    <td class="py-1 pr-3 font-mono" data-label={t("troubleshoot.rx")}>GPIO{c.rx}</td>
                    <td class="py-1 pr-3" data-label={t("common.baud_rate")}>{c.baud}</td>
                    <td class="py-1 pr-3 text-right tabular-nums" data-label={t("troubleshoot.bytes")}>{c.bytes}</td>
                    <td class="py-1 text-right tabular-nums" data-label={t("troubleshoot.frames")}>{c.frames}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!diagUart ? <p class="text-sm text-base-content/55">{t("troubleshoot.waiting_diag_uart_sensor")}</p> : null}
          </div>
        </section>
      ) : null}

      {sections.map((s) => {
        const st = sectionState(s);
        return (
          <section key={s.id} class="surface flex flex-col gap-2 p-4" data-testid={`section-${s.kind}`}>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="font-display text-lg font-semibold">{s.title}</h3>
                <p class="text-xs text-base-content/55">{s.subtitle}</p>
              </div>
              <span class={`status-pill ${PILL[st]}`}>{WORD[st]}</span>
            </div>
            <ol class="flex flex-col divide-y divide-base-200">
              {s.steps.map((step) => (
                <li key={step.id} class="flex flex-wrap items-start gap-x-3 gap-y-2 py-2.5 sm:flex-nowrap" data-state={step.state}>
                  <StateIcon state={step.state} />
                  <div class="min-w-0 flex-1 basis-[calc(100%-2.5rem)] sm:basis-auto">
                    <p class="text-sm font-semibold">{step.title}</p>
                    <p class="text-sm text-base-content/70">{step.detail}</p>
                    {step.action ? <p class="mt-0.5 text-sm text-primary">→ {step.action}</p> : null}
                  </div>
                  {step.fix ? (
                    <button class="btn btn-sm ml-8 shrink-0 rounded-xl btn-primary sm:ml-0" type="button" disabled={busy} onClick={() => void applyFix(step.fix!)}>
                      {step.fix.kind === "diagnostic" ? step.fix.label : t("troubleshoot.apply_fix")}
                    </button>
                  ) : null}
                </li>
              ))}
            </ol>
          </section>
        );
      })}
      {plan.notes.length && !diagActive ? <p class="text-xs text-base-content/55">{t("troubleshoot.diagnostic_mode")} {plan.notes.join(" ")}</p> : null}
    </div>
  );
}
