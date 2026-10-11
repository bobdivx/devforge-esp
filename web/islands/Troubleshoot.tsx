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
const WORD: Record<StepState, string> = { ok: "OK", warn: "Attention", fail: "Échec", wait: "En cours" };

function StateIcon({ state }: { state: StepState }) {
  if (state === "ok") return <CheckCircle2 size={18} class="shrink-0 text-success" aria-label="OK" />;
  if (state === "warn") return <AlertTriangle size={18} class="shrink-0 text-warning" aria-label="Attention" />;
  if (state === "fail") return <XCircle size={18} class="shrink-0 text-error" aria-label="Échec" />;
  return <CircleDashed size={18} class="shrink-0 animate-spin text-base-content/40" aria-label="En cours" />;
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
    if (!confirm("Flasher le YAML de diagnostic en OTA ? La carte redémarre ; le périphérique UART étudié est mis en écoute seule le temps du diagnostic. Retour au YAML normal en un clic.")) return;
    setError("");
    setAction("diag");
    try {
      await apiJson(`/api/devices/${encodeURIComponent(device.id)}/diagnostic`, {
        method: "PUT",
        body: JSON.stringify({ yaml: plan.yaml, baseVersion: device.yamlVersion ?? null, note: plan.notes.join(" ").slice(0, 200) }),
      });
      await loadDiag();
      setMsg("YAML de diagnostic enregistré (à part de l’historique). Compilation puis OTA…");
      await ota.run(plan.yaml, () => {
        setMsg("Mode diagnostic actif : la carte redémarre, la checklist et la carte des GPIO se remplissent en direct.");
        restartChecklist();
      });
    } catch (err) {
      setAction("");
      setError(err instanceof Error ? err.message : "Mode diagnostic impossible.");
    }
  }

  async function revert() {
    if (!confirm("Revenir au YAML normal ? Il est recompilé et renvoyé en OTA.")) return;
    setError("");
    setAction("revert");
    await ota.run(device.esphomeYaml, async () => {
      await apiJson(`/api/devices/${encodeURIComponent(device.id)}/diagnostic`, { method: "DELETE" }).catch(() => undefined);
      await loadDiag();
      setMsg("YAML normal rétabli sur la carte.");
      restartChecklist();
    });
  }

  async function applyFix(fix: Fix) {
    if (fix.kind === "diagnostic") return startDiagnostic();
    let next = device.esphomeYaml;
    try {
      next = fix.kind === "uart" ? setUartSettings(next, fix.busId, { rx: fix.rx, tx: fix.tx, baud: fix.baud }) : setI2cAddress(next, fix.component, fix.address);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Correction impossible.");
      return;
    }
    if (next === device.esphomeYaml) {
      setMsg("Le YAML a déjà ce réglage.");
      return;
    }
    if (!confirm(`${fix.label} : une nouvelle version du YAML est créée, compilée puis envoyée en OTA. Continuer ?`)) return;
    setError("");
    setAction("fix");
    try {
      const r = await apiJson<{ version: number }>(`/api/devices/${encodeURIComponent(device.id)}/yaml`, {
        method: "PUT",
        body: JSON.stringify({ yaml: next, source: "troubleshoot", note: `Dépannage : ${fix.label}` }),
      });
      await onYamlChanged();
      setMsg(`Version ${r.version} enregistrée (${fix.label}). Compilation puis OTA…`);
      await ota.run(next, async () => {
        if (diagActive) await apiJson(`/api/devices/${encodeURIComponent(device.id)}/diagnostic`, { method: "DELETE" }).catch(() => undefined);
        await loadDiag();
        setMsg(`Correction appliquée (version ${r.version}). Checklist relancée.`);
        restartChecklist();
      });
    } catch (err) {
      setAction("");
      setError(err instanceof Error ? err.message : "Correction impossible.");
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
                <span class="record-tile-title">{diagActive ? `Mode diagnostic actif · v${diag?.active?.version}` : "Firmware normal"}</span>
                <span class="record-tile-hint">
                  {diagActive ? `Depuis le ${new Date(diag!.active!.createdAt).toLocaleString("fr-FR")}` : `YAML v${device.yamlVersion ?? "?"}`}
                </span>
              </div>
            </div>
            <p class="text-sm text-base-content/70">
              {diagActive
                ? "Scan I²C, sondes 1-Wire, écoute UART et activité des broches libres. Revenez au YAML normal une fois la cause trouvée."
                : "Un YAML temporaire (versionné à part) écoute les broches, scanne les bus et teste les débits UART."}
            </p>
          </div>
          {diagActive ? (
            <button class="quick-btn quick-btn-primary" type="button" disabled={busy} onClick={() => void revert()}>
              <Undo2 size={15} aria-hidden="true" /> Revenir au YAML normal
            </button>
          ) : (
            <button class="quick-btn quick-btn-primary" type="button" disabled={busy || !device.esphomeYaml} onClick={() => void startDiagnostic()}>
              <Activity size={15} aria-hidden="true" /> Lancer le mode diagnostic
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
                <span class="record-tile-title">Checklist en direct</span>
                <span class="record-tile-hint">{sections.length} bloc(s) · mise à jour continue</span>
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
            <RefreshCw size={15} aria-hidden="true" /> Relancer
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
            <h3 class="font-display text-lg font-semibold">Carte des GPIO en direct</h3>
            <span class="text-xs text-base-content/55">vert clignotant : activité sur les 2 dernières secondes</span>
          </div>
          {plan.uart && diagUart && (diagUart.recent[plan.uart.tx] ?? 0) > 0 && !(diagUart.recent[plan.uart.rx] ?? 0) ? (
            <p class="rounded-xl bg-warning/15 p-3 text-sm" role="alert">
              Activité détectée sur GPIO{plan.uart.tx} alors que le RX est configuré sur GPIO{plan.uart.rx} : inverser ?
            </p>
          ) : null}
          {strayPins.length ? (
            <p class="text-sm text-base-content/70">
              Activité sur {strayPins.map((g) => `GPIO${g}`).join(", ")} (broches libres, lues sans pull : un fil y est-il branché ? une broche en l’air peut aussi capter du bruit).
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
          <h3 class="font-display text-lg font-semibold">Auto-détection UART</h3>
          <p class="text-sm text-base-content/65">
            Écoute seule sur GPIO{plan.uart.rx} et GPIO{plan.uart.tx}, débits {plan.uart.bauds.join(", ")} en rotation (4 s chacun){diagUart?.testing ? ` · en cours : ${diagUart.testing} bauds` : ""}.
          </p>
          <div class="overflow-x-auto">
            <table class="w-full text-left text-sm">
              <thead class="text-xs uppercase text-base-content/50">
                <tr>
                  <th class="py-1 pr-3">RX sur</th>
                  <th class="py-1 pr-3">Débit</th>
                  <th class="py-1 pr-3 text-right">Octets</th>
                  <th class="py-1 text-right">Trames</th>
                </tr>
              </thead>
              <tbody>
                {(diagUart?.combos || []).map((c) => (
                  <tr key={`${c.rx}-${c.baud}`} class={c.frames > 1 ? "font-semibold text-success" : ""}>
                    <td class="py-1 pr-3 font-mono">GPIO{c.rx}</td>
                    <td class="py-1 pr-3">{c.baud}</td>
                    <td class="py-1 pr-3 text-right tabular-nums">{c.bytes}</td>
                    <td class="py-1 text-right tabular-nums">{c.frames}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!diagUart ? <p class="text-sm text-base-content/55">En attente du capteur « Diag UART »…</p> : null}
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
                      {step.fix.kind === "diagnostic" ? step.fix.label : "Appliquer la correction"}
                    </button>
                  ) : null}
                </li>
              ))}
            </ol>
          </section>
        );
      })}
      {plan.notes.length && !diagActive ? <p class="text-xs text-base-content/55">Mode diagnostic : {plan.notes.join(" ")}</p> : null}
    </div>
  );
}
