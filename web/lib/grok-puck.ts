/**
 * Grok Puck — image ESP-IDF servie telle quelle (jamais compilée par DevForge ESP).
 * Déposer manifest.json + firmware.factory.bin, ou surcharger l'URL au build.
 * Voir README, section « Grok Puck ».
 */
export const DEFAULT_GROK_PUCK_MANIFEST = "/firmware/grok-puck/amoled-1.75/manifest.json";

/** URL du manifeste esp-web-tools. `PUBLIC_GROK_PUCK_MANIFEST` prime sur le chemin public. */
export function grokPuckManifestUrl(override?: string | null): string {
  const explicit = String(override ?? "").trim();
  if (explicit) return explicit;
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const fromEnv = String(env?.PUBLIC_GROK_PUCK_MANIFEST ?? "").trim();
  return fromEnv || DEFAULT_GROK_PUCK_MANIFEST;
}
