import { t } from "../i18n";
const tr = t;
/**
 * Activité en cours affichée dans le header (toutes les pages) : compilations côté serveur
 * (GET /api/esphome/compile/status) et flash USB / OTA lancés depuis cet onglet (événement local).
 */

export interface ServerJob {
  id: string;
  deviceId: string | null;
  deviceName: string | null;
  status: string;
  progress: number;
  phase?: string | null;
  error?: string | null;
  createdAt?: string | null;
  completedAt?: string | null;
  waiting?: { holderJobId?: string | null; holderDeviceName?: string | null; holderSinceSec?: number | null } | null;
  /** Créé avant le démarrage actuel du serveur (ancienne version de l'app). */
  oldVersion?: boolean;
}

export interface LocalActivity {
  id: string;
  kind: "usb" | "ota";
  deviceId: string | null;
  deviceName: string | null;
  status: "running" | "success" | "failed";
  progress: number;
  phase?: string;
  at: number;
}

export const ACTIVITY_EVENT = "dfesp:activity";

/** Publie l'état d'un flash USB / OTA (EsphomeBuildPanel) pour l'indicateur du header. */
export function publishActivity(activity: LocalActivity): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(ACTIVITY_EVENT, { detail: activity }));
}

export function isActiveStatus(status: string): boolean {
  return status === "pending" || status === "compiling" || status === "running";
}

/** Polling léger : 3 s si un job est actif, 30 s sinon, rien quand l'onglet est caché. */
export function pollDelay(hasActive: boolean, hidden: boolean): number | null {
  if (hidden) return null;
  return hasActive ? 3000 : 30000;
}

/** Suivi détaillé : l'assistant de l'appareil reprend l'affichage du job (étape Flash). */
export function jobLink(deviceId: string | null): string | null {
  return deviceId ? `/appareils/flash?device=${encodeURIComponent(deviceId)}&etape=flash` : null;
}

/** Jobs passés d'« actif » à terminé depuis le dernier relevé (pour les notifications). */
export function finishedSince(previous: Map<string, string>, jobs: ServerJob[]): { job: ServerJob; ok: boolean }[] {
  const out: { job: ServerJob; ok: boolean }[] = [];
  for (const job of jobs) {
    const before = previous.get(job.id);
    if (before && isActiveStatus(before) && !isActiveStatus(job.status)) out.push({ job, ok: job.status === "success" });
  }
  return out;
}

export function statusLabel(status: string): string {
  if (status === "pending") return t("activity.pending");
  if (status === "compiling" || status === "running") return t("common.progress");
  if (status === "success") return t("common.done");
  return t("common.failed");
}

/**
 * Au retour sur l'appareil : seule une compilation en cours ou en attente est reprise
 * automatiquement (elle continue côté serveur quand on quitte la page). Un job terminé ou en
 * échec n'est qu'un rappel discret (lastJobLine), l'action principale reste « Compiler ».
 */
export function shouldResume(job: { status: string } | null): boolean {
  return Boolean(job && isActiveStatus(job.status));
}

export function agoText(iso: string | null | undefined, now = Date.now()): string {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return tr("activity.ago_seconds");
  if (s < 3600) return tr("activity.ago_minutes", { n: Math.round(s / 60) });
  if (s < 86400) return tr("activity.ago_hours", { n: Math.round(s / 3600) });
  return tr("activity.ago_days", { n: Math.round(s / 86400) });
}

/** « Dernière compilation : échouée il y a 43 min (ancienne version de l'app) ». */
export function lastJobLine(job: { status: string; completedAt?: string | null; createdAt?: string | null; oldVersion?: boolean }, now = Date.now()): string {
  const head = t(job.status === "success" ? "activity.last_build_success" : "activity.last_build_failed");
  const ago = agoText(job.completedAt || job.createdAt, now);
  return `${head}${ago ? ` ${ago}` : ""}${job.oldVersion ? ` (${t("activity.old_version")})` : ""}`;
}
