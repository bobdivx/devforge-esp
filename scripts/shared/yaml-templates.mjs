// Généré par scripts/build-shared.mjs depuis web/lib/yaml-templates.ts — ne pas modifier à la main.
import { t } from "./i18n/index.mjs";
export const TEMPLATES = {
    ld2451: { id: "ld2451", anchor: "ld2451", version: 3, label: "LD2451", summary: t("yamlTemplates.presence_held_5_targets_live") },
    wifi: { id: "wifi", anchor: "wifi", version: 2, label: "Wi‑Fi", summary: t("yamlTemplates.wifi_stability") },
    heartbeat: { id: "heartbeat", anchor: "http_request", version: 3, label: t("yamlTemplates.devforge_heartbeat"), summary: t("yamlTemplates.heartbeat_removed_native_presence") },
};
export function markerLine(id, version = TEMPLATES[id]?.version ?? 1) {
    return `# devforge: ${id} v${version}`;
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Version portée par le marqueur, ou null s'il n'y en a pas. */
export function markedVersion(text, id) {
    const m = String(text ?? "").match(new RegExp(`^# devforge: ${esc(id)} v(\\d+)\\s*$`, "m"));
    return m ? Number(m[1]) : null;
}
/** Pose (ou remplace) le marqueur au-dessus de la clé racine `anchor`. Sans clé racine : texte inchangé. */
export function setMarker(text, id, version = TEMPLATES[id]?.version ?? 1) {
    const info = TEMPLATES[id];
    const anchor = info?.anchor ?? id;
    const ls = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
    const marker = new RegExp(`^# devforge: ${esc(id)} v\\d+\\s*$`);
    const kept = ls.filter((l) => !marker.test(l));
    const at = kept.findIndex((l) => new RegExp(`^${esc(anchor)}:(\\s|$)`).test(l));
    if (at < 0)
        return text;
    kept.splice(at, 0, markerLine(id, version));
    return kept.join("\n");
}
