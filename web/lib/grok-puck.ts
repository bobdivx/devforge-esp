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

/** Sha court (7 caractères) pour l'affichage, si la valeur ressemble à un sha git. */
export function shortGitSha(git: string | undefined | null): string {
  const value = String(git ?? "").trim();
  if (!value) return "";
  if (/^[0-9a-f]{7,40}$/i.test(value)) return value.slice(0, 7).toLowerCase();
  return value;
}

/**
 * Libellé lisible : « Firmware 0.3.0 (abc1234) ».
 * Le champ `version` du manifeste doit être le numéro (pas le seul sha).
 */
export function formatGrokPuckFirmwareLabel(opts: { version?: string; git?: string }): string {
  const version = String(opts.version ?? "").trim();
  const git = shortGitSha(opts.git);
  if (version && git && !version.toLowerCase().includes(git.toLowerCase())) {
    return `Firmware ${version} (${git})`;
  }
  if (version) return `Firmware ${version}`;
  if (git) return `Firmware ${git}`;
  return "";
}
