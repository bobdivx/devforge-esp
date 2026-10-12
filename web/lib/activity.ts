import { t } from "../i18n";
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
  waiting?: { holderDeviceName?: string | null; holderSinceSec?: number | null } | null;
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
 * Au retour sur l'appareil : reprendre l'affichage du job en cours (la compilation continue
 * côté serveur quand on quitte la page), ou d'un job terminé depuis moins de 2 h (prêt à flasher).
 */
export function shouldResume(job: { status: string; completedAt?: string | null } | null, now = Date.now()): boolean {
  if (!job) return false;
  if (isActiveStatus(job.status)) return true;
  const done = Date.parse(job.completedAt || "");
  return Number.isFinite(done) && now - done < 2 * 3600_000;
}
