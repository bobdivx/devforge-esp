import { t } from "../i18n";
/**
 * Versions des blocs YAML générés par DevForge (composants maison, heartbeat…).
 * Chaque bloc généré porte un marqueur `# devforge: <id> v<N>` juste au-dessus de sa clé racine ;
 * un YAML sans marqueur mais contenant le bloc est en v1. web/lib/yaml-updates.ts compare ces
 * versions au modèle courant et propose la mise à jour (fusion sans écraser les réglages).
 * Sans dépendance : importé par le générateur (esphome-yaml.ts) côté navigateur et serveur.
 */

export interface TemplateInfo {
  id: string;
  /** Clé racine au-dessus de laquelle vit le marqueur. */
  anchor: string;
  version: number;
  label: string;
  /** Résumé de la dernière évolution (affiché dans le bandeau). */
  summary: string;
}

export const TEMPLATES: Record<string, TemplateInfo> = {
  ld2451: { id: "ld2451", anchor: "ld2451", version: 3, label: "LD2451", summary: t("yamlTemplates.presence_held_5_targets_live") },
  wifi: { id: "wifi", anchor: "wifi", version: 2, label: "Wi‑Fi", summary: t("yamlTemplates.wifi_stability") },
  heartbeat: { id: "heartbeat", anchor: "http_request", version: 3, label: t("yamlTemplates.devforge_heartbeat"), summary: t("yamlTemplates.heartbeat_removed_native_presence") },
};

export function markerLine(id: string, version = TEMPLATES[id]?.version ?? 1): string {
  return `# devforge: ${id} v${version}`;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Version portée par le marqueur, ou null s'il n'y en a pas. */
export function markedVersion(text: string, id: string): number | null {
  const m = String(text ?? "").match(new RegExp(`^# devforge: ${esc(id)} v(\\d+)\\s*$`, "m"));
  return m ? Number(m[1]) : null;
}

/** Pose (ou remplace) le marqueur au-dessus de la clé racine `anchor`. Sans clé racine : texte inchangé. */
export function setMarker(text: string, id: string, version = TEMPLATES[id]?.version ?? 1): string {
  const info = TEMPLATES[id];
  const anchor = info?.anchor ?? id;
  const ls = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const marker = new RegExp(`^# devforge: ${esc(id)} v\\d+\\s*$`);
  const kept = ls.filter((l) => !marker.test(l));
  const at = kept.findIndex((l) => new RegExp(`^${esc(anchor)}:(\\s|$)`).test(l));
  if (at < 0) return text;
  kept.splice(at, 0, markerLine(id, version));
  return kept.join("\n");
}
