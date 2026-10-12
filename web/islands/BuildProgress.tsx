/** @jsxImportSource preact */
/**
 * Animation commune de progression : compilation ESPHome, flash USB et OTA.
 * Frise des phases, jauge circulaire animée, puce ESP dont les broches s'allument, paquets qui
 * descendent pendant les téléchargements et l'écriture, puis succès (confettis légers, tailles
 * RAM / flash) ou échec (ligne d'erreur mise en avant). Respecte prefers-reduced-motion.
 */
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Code2,
  Cpu,
  Download,
  Eraser,
  FileCheck2,
  HardDrive,
  Link2,
  Plug,
  Puzzle,
  RotateCw,
  ShieldCheck,
  Upload,
  Wifi,
  XCircle,
  type LucideIcon,
} from "lucide-preact";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { formatDuration, type MemoryUse, type PhaseDef } from "../lib/build-progress";
import { t, formatFixed } from "../i18n";

export type ProgressStatus = "queued" | "running" | "success" | "failed";

export interface ProgressView {
  kind: "compile" | "flash";
  title: string;
  phases: PhaseDef[];
  phaseIndex: number;
  status: ProgressStatus;
  /** 0..100. */
  progress: number;
  detail: string;
  /** Secondes écoulées et restantes au moment de `at` (horloge locale). */
  elapsedSec?: number | null;
  etaSec?: number | null;
  at?: number;
  firstBuild?: boolean;
  /** Paquets qui descendent dans la puce (téléchargement, écriture). */
  streaming?: boolean;
  chipLabel?: string;
  ram?: MemoryUse | null;
  flash?: MemoryUse | null;
  errorLine?: string | null;
  errorMessage?: string | null;
  successText?: string;
  logs?: string[];
  /** Contenu sous l'animation (actions de fin, aide). */
  footer?: ComponentChildren;
  /** Succès « partiel » (ex. firmware installé mais appareil pas encore détecté) : pas de confettis. */
  muted?: boolean;
}

const ICONS: Record<string, LucideIcon> = {
  config: FileCheck2,
  external: Puzzle,
  codegen: Code2,
  toolchain: Download,
  compile: Cpu,
  link: Link2,
  firmware: HardDrive,
  connect: Plug,
  erase: Eraser,
  write: Upload,
  verify: ShieldCheck,
  reboot: RotateCw,
  online: Wifi,
  done: CheckCircle2,
};

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof matchMedia === "undefined") return;
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const on = () => setReduced(mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

/** Nombre qui glisse vers sa cible (requestAnimationFrame), instantané si mouvement réduit. */
function useAnimatedNumber(target: number, reduced: boolean): number {
  const [value, setValue] = useState(target);
  const current = useRef(target);
  useEffect(() => {
    if (reduced) {
      current.current = target;
      setValue(target);
      return;
    }
    let frame = 0;
    const step = () => {
      const diff = target - current.current;
      if (Math.abs(diff) < 0.05) {
        current.current = target;
        setValue(target);
        return;
      }
      current.current += diff * 0.12;
      setValue(current.current);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, reduced]);
  return value;
}

/** Compteurs écoulé / restant qui avancent chaque seconde entre deux mises à jour du serveur. */
function useClock(view: ProgressView): { elapsed: number | null; eta: number | null } {
  const [now, setNow] = useState(Date.now());
  const running = view.status === "running" || view.status === "queued";
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);
  const delta = running && view.at ? Math.max(0, (now - view.at) / 1000) : 0;
  return {
    elapsed: view.elapsedSec != null ? view.elapsedSec + delta : null,
    eta: view.etaSec != null ? Math.max(0, view.etaSec - delta) : null,
  };
}

function EspChip({ progress, status, streaming, label, reduced }: { progress: number; status: ProgressStatus; streaming: boolean; label: string; reduced: boolean }) {
  const pins = 7;
  const lit = status === "success" ? pins * 2 : Math.round((Math.max(0, Math.min(100, progress)) / 100) * pins * 2);
  const pinY = (i: number) => 32 + i * 9.5;
  return (
    <svg class={`bp-chip is-${status}`} viewBox="0 0 120 120" role="img" aria-label={`Puce ${label} : ${Math.round(progress)} %`}>
      {streaming && status === "running" && !reduced ? (
        <g class="bp-packets" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <rect key={i} class="bp-packet" x={50 + i * 8} y="2" width="6" height="6" rx="1.5" style={{ animationDelay: `${i * 0.35}s` }} />
          ))}
        </g>
      ) : null}
      {Array.from({ length: pins }, (_, i) => (
        <g key={`p${i}`}>
          <rect class={`bp-pin ${i < lit ? "is-lit" : ""}`} x="14" y={pinY(i)} width="16" height="4" rx="2" style={{ transitionDelay: `${i * 30}ms` }} />
          <rect class={`bp-pin ${pins * 2 - 1 - i < lit ? "is-lit" : ""}`} x="90" y={pinY(i)} width="16" height="4" rx="2" style={{ transitionDelay: `${(pins * 2 - 1 - i) * 30}ms` }} />
        </g>
      ))}
      <rect class="bp-chip-body" x="30" y="24" width="60" height="76" rx="9" />
      <rect class="bp-chip-core" x="40" y="44" width="40" height="36" rx="5" />
      <circle class="bp-chip-dot" cx="38" cy="32" r="2.5" />
      <text class="bp-chip-label" x="60" y="66" text-anchor="middle">
        {label}
      </text>
    </svg>
  );
}

function Gauge({ value, status }: { value: number; status: ProgressStatus }) {
  const r = 44;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div class={`bp-gauge is-${status}`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle class="bp-gauge-track" cx="50" cy="50" r={r} />
        <circle class="bp-gauge-bar" cx="50" cy="50" r={r} style={{ strokeDasharray: c, strokeDashoffset: c * (1 - pct / 100) }} />
      </svg>
      <span class="bp-gauge-value">
        {status === "success" ? <Check size={28} aria-hidden="true" /> : status === "failed" ? <XCircle size={26} aria-hidden="true" /> : `${Math.floor(pct)} %`}
      </span>
    </div>
  );
}

function Confetti() {
  const pieces = useMemo(
    () =>
      Array.from({ length: 22 }, (_, i) => ({
        left: 5 + ((i * 41) % 90),
        delay: (i % 7) * 0.08,
        hue: ["#0b6b60", "#0284c7", "#f59e0b", "#c2410c", "#16a34a"][i % 5],
        rot: (i * 47) % 360,
      })),
    [],
  );
  return (
    <div class="bp-confetti" aria-hidden="true">
      {pieces.map((p, i) => (
        <span key={i} style={{ left: `${p.left}%`, animationDelay: `${p.delay}s`, background: p.hue, transform: `rotate(${p.rot}deg)` }} />
      ))}
    </div>
  );
}

function MemoryBar({ label, use }: { label: string; use: MemoryUse }) {
  return (
    <div class="bp-mem">
      <div class="bp-mem-head">
        <span>{label}</span>
        <span class="tabular-nums">
          {t("buildProgress.kb", { p0: formatFixed(use.used / 1024, 0), p1: formatFixed(use.total / 1024, 0), p2: formatFixed(use.percent, 1) })}
        </span>
      </div>
      <div class="bp-mem-track">
        <div class={`bp-mem-bar ${use.percent > 85 ? "is-high" : ""}`} style={{ width: `${Math.min(100, use.percent)}%` }} />
      </div>
    </div>
  );
}

export function LogsPanel({ logs, forceOpen }: { logs: string[]; forceOpen: boolean }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (forceOpen) setOpen(true);
  }, [forceOpen]);
  useEffect(() => {
    if (open && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [open, logs.length]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(logs.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }
  return (
    <details class="bp-logs" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <span>{open ? t("buildProgress.hide_logs") : t("buildProgress.show_logs")}</span>
        <span class="bp-logs-count">{logs.length} {t("buildProgress.lines")}</span>
      </summary>
      <div class="bp-logs-body">
        <button type="button" class="btn btn-ghost btn-xs rounded-lg bp-logs-copy" onClick={() => void copy()} disabled={!logs.length}>
          <ClipboardCopy size={14} aria-hidden="true" /> {copied ? t("common.copied") : t("common.copy")}
        </button>
        <pre ref={box} aria-label="Logs">
          {logs.length ? logs.join("\n") : t("buildProgress.waiting_logs")}
        </pre>
      </div>
    </details>
  );
}

export function BuildProgress({ view }: { view: ProgressView }) {
  const reduced = useReducedMotion();
  const shown = useAnimatedNumber(view.status === "success" ? 100 : view.progress, reduced);
  const { elapsed, eta } = useClock(view);
  const current = view.phases[Math.max(0, Math.min(view.phases.length - 1, view.phaseIndex))];
  const done = view.status === "success";
  const failed = view.status === "failed";
  const headline = view.status === "queued" ? t("buildProgress.queued_server") : done ? view.successText || t("common.done") : failed ? t("buildProgress.failed", { p0: current?.label ?? "" }) : current?.label ?? "";

  return (
    <section class={`bp is-${view.status} bp-${view.kind}`} aria-live="polite" aria-busy={view.status === "running"}>
      {done && !reduced && !view.muted ? <Confetti key="confetti" /> : null}
      <div class="bp-head">
        <div class="bp-visual">
          <EspChip progress={shown} status={view.status} streaming={Boolean(view.streaming)} label={view.chipLabel || "ESP"} reduced={reduced} />
          <Gauge value={shown} status={view.status} />
        </div>
        <div class="bp-text">
          <p class="bp-kicker">{view.title}</p>
          <h3 class="bp-title" key={`${view.status}-${view.phaseIndex}`}>
            {headline}
          </h3>
          <p class="bp-detail">{failed ? view.errorMessage || view.detail : view.detail || "\u00a0"}</p>
          <p class="bp-times">
            <span>{t("buildProgress.elapsed")} {formatDuration(elapsed)}</span>
            {view.status === "running" ? <span>{t("buildProgress.remaining")} {eta != null ? (eta < 5 ? t("buildProgress.almost_done") : `≈ ${formatDuration(eta)}`) : t("buildProgress.estimating")}</span> : null}
          </p>
        </div>
      </div>

      <ol class="bp-steps" aria-label={t("common.steps")}>
        {view.phases.map((p, i) => {
          const state = done || i < view.phaseIndex ? "done" : i === view.phaseIndex ? (failed ? "failed" : "current") : "todo";
          const Icon = state === "failed" ? XCircle : state === "done" && p.id !== "done" ? Check : ICONS[p.id] || Cpu;
          return (
            <li key={p.id} class={`bp-step is-${state}`} aria-current={state === "current" ? "step" : undefined}>
              <span class="bp-step-dot">
                <Icon size={15} aria-hidden="true" />
              </span>
              <span class="bp-step-label">{p.label}</span>
            </li>
          );
        })}
      </ol>

      {view.firstBuild && view.status === "running" && view.kind === "compile" ? (
        <p class="bp-note">
          <Download size={15} aria-hidden="true" /> {t("buildProgress.first_build_tools_are_downloaded")}
        </p>
      ) : null}

      {done && (view.ram || view.flash) ? (
        <div class="bp-mems">
          {view.flash ? <MemoryBar label="Flash" use={view.flash} /> : null}
          {view.ram ? <MemoryBar label="RAM" use={view.ram} /> : null}
        </div>
      ) : null}

      {failed ? (
        <div class="bp-error" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <p class="bp-error-title">{view.kind === "compile" ? t("buildProgress.build_failed") : t("buildProgress.flash_failed")}</p>
            {view.errorLine ? <code class="bp-error-line">{view.errorLine}</code> : null}
            {view.errorMessage && view.errorMessage !== view.errorLine ? <p class="bp-error-msg">{view.errorMessage}</p> : null}
          </div>
        </div>
      ) : null}

      {view.footer ? <div class="bp-footer">{view.footer}</div> : null}

      {view.logs ? <LogsPanel logs={view.logs} forceOpen={failed} /> : null}
    </section>
  );
}
