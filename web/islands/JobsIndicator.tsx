/** @jsxImportSource preact */
/**
 * Pastille du header (toutes les pages) : compilation, flash USB ou OTA en cours, avec le %.
 * Clic : panneau des jobs en cours et récents (Annuler, Relancer, suivi détaillé).
 * Notifications de fin (toast « Compilation de radar51 terminée » → Flasher, échec → Voir).
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { Cpu, Upload, Usb, X } from "lucide-preact";
import { showToast } from "../components/Toast";
import {
  ACTIVITY_EVENT,
  finishedSince,
  isActiveStatus,
  jobLink,
  pollDelay,
  statusLabel,
  type LocalActivity,
  type ServerJob,
} from "../lib/activity";
import { t } from "../i18n";

const NOTIFIED_KEY = "dfesp:notified-jobs";

function notifiedOnce(id: string): boolean {
  try {
    const list: string[] = JSON.parse(localStorage.getItem(NOTIFIED_KEY) || "[]");
    if (list.includes(id)) return false;
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify([...list, id].slice(-40)));
  } catch {
    /* stockage indisponible : on notifie quand même */
  }
  return true;
}

function MiniGauge({ value, active }: { value: number; active: boolean }) {
  const r = 13;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <span class={`jobs-gauge ${active ? "is-active" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 32 32">
        <circle cx="16" cy="16" r={r} class="jobs-gauge__track" />
        <circle cx="16" cy="16" r={r} class="jobs-gauge__arc" stroke-dasharray={`${(c * v) / 100} ${c}`} />
      </svg>
      <span class="jobs-gauge__value">{Math.round(v)}</span>
    </span>
  );
}

export function JobsIndicator() {
  const [jobs, setJobs] = useState<ServerJob[]>([]);
  const [local, setLocal] = useState<Record<string, LocalActivity>>({});
  const [open, setOpen] = useState(false);
  const [denied, setDenied] = useState(false);
  const seen = useRef<Map<string, string> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  async function load() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    let list: ServerJob[] = jobs;
    try {
      const res = await fetch("/api/esphome/compile/status", { credentials: "include" });
      if (res.status === 401 || res.status === 403) {
        setDenied(true);
        return;
      }
      if (res.ok) {
        list = ((await res.json()) as { jobs: ServerJob[] }).jobs || [];
        setJobs(list);
        setDenied(false);
        if (seen.current) {
          for (const { job, ok } of finishedSince(seen.current, list)) {
            if (!notifiedOnce(job.id)) continue;
            const name = job.deviceName || t("jobsIndicator.device_2");
            const link = jobLink(job.deviceId);
            if (ok) showToast("success", t("jobsIndicator.build_finished", { name }), t("jobsIndicator.firmware_ready"), 10000, link ? { label: t("common.flash"), href: link } : undefined);
            else showToast("error", t("jobsIndicator.build_failed", { name }), job.error || undefined, 12000, link ? { label: t("common.show"), href: link } : undefined);
          }
        }
        seen.current = new Map(list.map((j) => [j.id, j.status]));
      }
    } catch {
      /* réseau : on réessaie au prochain tour */
    }
    schedule(list);
  }

  function schedule(list: ServerJob[]) {
    const delay = pollDelay(list.some((j) => isActiveStatus(j.status)), document.hidden);
    if (delay != null) timer.current = setTimeout(() => void load(), delay);
  }

  useEffect(() => {
    void load();
    const onVisible = () => {
      if (!document.hidden) void load();
      else if (timer.current) clearTimeout(timer.current);
    };
    const onActivity = (event: Event) => {
      const a = (event as CustomEvent<LocalActivity>).detail;
      setLocal((prev) => ({ ...prev, [a.id]: a }));
    };
    const onCompileStarted = () => void load();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(ACTIVITY_EVENT, onActivity);
    window.addEventListener("dfesp:compile-started", onCompileStarted);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(ACTIVITY_EVENT, onActivity);
      window.removeEventListener("dfesp:compile-started", onCompileStarted);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  async function act(job: ServerJob, action: "cancel" | "retry") {
    const res = await fetch(`/api/esphome/compile/${encodeURIComponent(job.id)}/${action}`, { method: "POST", credentials: "include" });
    if (!res.ok) showToast("error", action === "cancel" ? t("jobsIndicator.couldn_t_cancel") : t("jobsIndicator.couldn_t_retry"));
    void load();
  }

  if (denied) return null;
  const locals = Object.values(local).filter((a) => a.status === "running" || Date.now() - a.at < 10 * 60_000);
  const activeJobs = jobs.filter((j) => isActiveStatus(j.status));
  const activeLocal = locals.filter((a) => a.status === "running");
  const recentDone = jobs.filter((j) => !isActiveStatus(j.status) && j.completedAt && Date.now() - Date.parse(j.completedAt) < 10 * 60_000);
  const current = activeLocal[0] || activeJobs.find((j) => j.status === "compiling") || activeJobs[0];
  if (!current && !recentDone.length && !locals.length) return null;

  const isLocal = current && "kind" in current;
  const label = current
    ? isLocal
      ? `${(current as LocalActivity).kind === "usb" ? "Flash USB" : "OTA"} · ${current.deviceName || t("jobsIndicator.device")}`
      : `${(current as ServerJob).status === "pending" ? t("jobsIndicator.build_queued") : t("jobsIndicator.build_2")} · ${(current as ServerJob).deviceName || t("jobsIndicator.device")}`
    : t("jobsIndicator.recent_activity");
  const Icon = isLocal ? ((current as LocalActivity).kind === "usb" ? Usb : Upload) : Cpu;
  const pct = current ? current.progress : 100;

  return (
    <div class="jobs-indicator" ref={panelRef}>
      <button
        type="button"
        class={`jobs-pill ${current ? "is-active" : ""}`}
        title={current ? `${label} — ${Math.round(pct)} %` : t("jobsIndicator.recent_builds")}
        aria-label={current ? `${label}, ${Math.round(pct)} %` : t("jobsIndicator.recent_builds")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {current ? <MiniGauge value={pct} active /> : null}
        <Icon size={16} aria-hidden="true" class={current ? "jobs-pill__chip" : ""} />
        {current ? <span class="jobs-pill__name">{current.deviceName || t("jobsIndicator.device")}</span> : null}
        {activeJobs.length + activeLocal.length > 1 ? <span class="jobs-pill__count">{activeJobs.length + activeLocal.length}</span> : null}
      </button>
      {open ? (
        <div class="jobs-panel surface" role="dialog" aria-label={t("jobsIndicator.builds_flashing_ota")}>
          <div class="flex items-center justify-between gap-2 pb-2">
            <strong class="text-sm">{t("jobsIndicator.builds_flashing_ota")}</strong>
            <button type="button" class="btn btn-ghost btn-xs btn-circle" aria-label={t("common.close")} onClick={() => setOpen(false)}>
              <X size={14} />
            </button>
          </div>
          <ul class="flex flex-col gap-2">
            {locals.map((a) => (
              <li key={a.id} class="jobs-row">
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-semibold">
                    {a.kind === "usb" ? "Flash USB" : "OTA"} · {a.deviceName || t("jobsIndicator.device")}
                  </p>
                  <p class="text-xs text-base-content/60">
                    {statusLabel(a.status)}
                    {a.status === "running" ? ` · ${Math.round(a.progress)} %${a.phase ? ` · ${a.phase}` : ""}` : ""}
                  </p>
                </div>
              </li>
            ))}
            {jobs.slice(0, 8).map((job) => {
              const link = jobLink(job.deviceId);
              const active = isActiveStatus(job.status);
              return (
                <li key={job.id} class={`jobs-row is-${job.status}`}>
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-sm font-semibold">{t("jobsIndicator.build")} {job.deviceName || t("jobsIndicator.no_device")}</p>
                    <p class="truncate text-xs text-base-content/60" title={job.error || undefined}>
                      {statusLabel(job.status)}
                      {job.status === "compiling" ? ` · ${job.progress} %` : ""}
                      {job.status === "pending" && job.waiting ? t("jobsIndicator.behind", { p0: String(job.waiting.holderJobId || "").startsWith("prewarm-") ? t("useEsphomeBuild.prewarm_holder") : job.waiting.holderDeviceName || t("jobsIndicator.another_build") }) : ""}
                      {job.status === "failed" && job.error ? ` · ${job.error}` : ""}
                      {!isActiveStatus(job.status) && job.oldVersion ? ` · ${t("activity.old_version")}` : ""}
                    </p>
                    {job.status === "compiling" ? (
                      <span class="jobs-row__bar">
                        <span style={{ width: `${job.progress}%` }} />
                      </span>
                    ) : null}
                  </div>
                  <div class="flex shrink-0 gap-1">
                    {link ? (
                      <a class="btn btn-ghost btn-xs rounded-lg" href={link}>
                        {t("jobsIndicator.track")}
                      </a>
                    ) : null}
                    {active ? (
                      <button type="button" class="btn btn-ghost btn-xs rounded-lg" onClick={() => void act(job, "cancel")}>
                        {t("common.cancel")}
                      </button>
                    ) : job.status === "failed" ? (
                      <button type="button" class="btn btn-primary btn-xs rounded-lg" onClick={() => void act(job, "retry")}>
                        {t("common.retry")}
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
            {!jobs.length && !locals.length ? <li class="text-sm text-base-content/60">{t("jobsIndicator.no_recent_activity")}</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
