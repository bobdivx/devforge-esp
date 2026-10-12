// Généré par scripts/build-shared.mjs depuis web/lib/activity.ts — ne pas modifier à la main.
import { t } from "./i18n/index.mjs";
const tr = t;
export const ACTIVITY_EVENT = "dfesp:activity";
/** Publie l'état d'un flash USB / OTA (EsphomeBuildPanel) pour l'indicateur du header. */
export function publishActivity(activity) {
    if (typeof window === "undefined")
        return;
    window.dispatchEvent(new CustomEvent(ACTIVITY_EVENT, { detail: activity }));
}
export function isActiveStatus(status) {
    return status === "pending" || status === "compiling" || status === "running";
}
/** Polling léger : 3 s si un job est actif, 30 s sinon, rien quand l'onglet est caché. */
export function pollDelay(hasActive, hidden) {
    if (hidden)
        return null;
    return hasActive ? 3000 : 30000;
}
/** Suivi détaillé : l'assistant de l'appareil reprend l'affichage du job (étape Flash). */
export function jobLink(deviceId) {
    return deviceId ? `/appareils/flash?device=${encodeURIComponent(deviceId)}&etape=flash` : null;
}
/** Jobs passés d'« actif » à terminé depuis le dernier relevé (pour les notifications). */
export function finishedSince(previous, jobs) {
    const out = [];
    for (const job of jobs) {
        const before = previous.get(job.id);
        if (before && isActiveStatus(before) && !isActiveStatus(job.status))
            out.push({ job, ok: job.status === "success" });
    }
    return out;
}
export function statusLabel(status) {
    if (status === "pending")
        return t("activity.pending");
    if (status === "compiling" || status === "running")
        return t("common.progress");
    if (status === "success")
        return t("common.done");
    return t("common.failed");
}
/**
 * Au retour sur l'appareil : seule une compilation en cours ou en attente est reprise
 * automatiquement (elle continue côté serveur quand on quitte la page). Un job terminé ou en
 * échec n'est qu'un rappel discret (lastJobLine), l'action principale reste « Compiler ».
 */
export function shouldResume(job) {
    return Boolean(job && isActiveStatus(job.status));
}
export function agoText(iso, now = Date.now()) {
    const t = Date.parse(iso || "");
    if (!Number.isFinite(t))
        return "";
    const s = Math.max(0, Math.round((now - t) / 1000));
    if (s < 60)
        return tr("activity.ago_seconds");
    if (s < 3600)
        return tr("activity.ago_minutes", { n: Math.round(s / 60) });
    if (s < 86400)
        return tr("activity.ago_hours", { n: Math.round(s / 3600) });
    return tr("activity.ago_days", { n: Math.round(s / 86400) });
}
/** « Dernière compilation : échouée il y a 43 min (ancienne version de l'app) ». */
export function lastJobLine(job, now = Date.now()) {
    const head = t(job.status === "success" ? "activity.last_build_success" : "activity.last_build_failed");
    const ago = agoText(job.completedAt || job.createdAt, now);
    return `${head}${ago ? ` ${ago}` : ""}${job.oldVersion ? ` (${t("activity.old_version")})` : ""}`;
}
