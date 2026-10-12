// Généré par scripts/build-shared.mjs depuis web/lib/activity.ts — ne pas modifier à la main.
/**
 * Activité en cours affichée dans le header (toutes les pages) : compilations côté serveur
 * (GET /api/esphome/compile/status) et flash USB / OTA lancés depuis cet onglet (événement local).
 */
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
        return "En attente";
    if (status === "compiling" || status === "running")
        return "En cours";
    if (status === "success")
        return "Terminé";
    return "Échec";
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
        return "il y a quelques secondes";
    if (s < 3600)
        return `il y a ${Math.round(s / 60)} min`;
    if (s < 86400)
        return `il y a ${Math.round(s / 3600)} h`;
    return `il y a ${Math.round(s / 86400)} j`;
}
/** « Dernière compilation : échouée il y a 43 min (ancienne version de l'app) ». */
export function lastJobLine(job, now = Date.now()) {
    const state = job.status === "success" ? "réussie" : "échouée";
    const ago = agoText(job.completedAt || job.createdAt, now);
    return `Dernière compilation : ${state}${ago ? ` ${ago}` : ""}${job.oldVersion ? " (ancienne version de l’app)" : ""}`;
}
