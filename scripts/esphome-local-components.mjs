/**
 * Composants ESPHome maison embarqués dans l'image (copie de components/ en lecture seule,
 * versionnée avec l'app) : aucun accès à GitHub pour les compiler, même hors ligne.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_COMPONENTS = join(dirname(fileURLToPath(import.meta.url)), "..", "components");

/** /app/esphome-components en Docker ; components/ du dépôt en développement. */
export function localComponentsDir() {
  const candidates = [process.env.DFESP_ESPHOME_COMPONENTS_DIR, "/app/esphome-components", REPO_COMPONENTS].filter(Boolean);
  return candidates.find((dir) => existsSync(join(dir))) || "";
}

/** Composants présents (un dossier avec __init__.py chacun). */
export function listLocalComponents(dir = localComponentsDir()) {
  if (!dir) return [];
  try {
    return readdirSync(dir)
      .filter((name) => existsSync(join(dir, name, "__init__.py")))
      .sort();
  } catch {
    return [];
  }
}

/** Fichiers d'un composant (chemins relatifs au dossier des composants) avec leur contenu. */
export function componentFiles(name, dir = localComponentsDir()) {
  const root = join(dir, name);
  const out = [];
  const walk = (p) => {
    for (const entry of readdirSync(p)) {
      if (entry === "__pycache__" || entry.startsWith(".")) continue;
      const full = join(p, entry);
      if (statSync(full).isDirectory()) walk(full);
      else out.push({ path: relative(dir, full), data: readFileSync(full) });
    }
  };
  if (existsSync(root)) walk(root);
  return out;
}

/** Composants maison demandés par un YAML (`components: [ld2451]`), sinon tous. */
export function componentsUsedBy(yaml, available = listLocalComponents()) {
  const named = [...String(yaml).matchAll(/components:\s*\[([^\]]*)\]/g)].flatMap((m) => m[1].split(",").map((x) => x.trim().replace(/["']/g, "")));
  const wanted = named.filter((n) => available.includes(n));
  return wanted.length ? [...new Set(wanted)] : available;
}

/** Fichiers C/C++ livrés avec l'app pour `esphome: includes:` (ex. matelas365.h), dans <composants>/_includes. */
export function includesDir(dir = localComponentsDir()) {
  return dir ? join(dir, "_includes") : "";
}

/** Noms listés sous `includes:` (liste en tirets ou en crochets), sans chemin. */
export function includeNames(yaml) {
  const lines = String(yaml || "").split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)includes:\s*(\[[^\]]*\])?\s*(#.*)?$/);
    if (!m) continue;
    if (m[2]) {
      out.push(...m[2].slice(1, -1).split(",").map((x) => x.trim().replace(/["']/g, "")));
      continue;
    }
    const indent = m[1].length;
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j];
      if (!l.trim() || /^\s*#/.test(l)) continue;
      const item = l.match(/^(\s*)-\s*["']?([^"'#\s]+)["']?/);
      if (!item || item[1].length < indent) break;
      out.push(item[2]);
    }
  }
  return [...new Set(out.filter(Boolean))];
}

/**
 * Includes demandés par le YAML et livrés avec l'app : copiés à côté de config.yaml (build, zip).
 * Seuls les fichiers présents dans _includes sont pris (nom simple, aucun chemin accepté).
 */
export function includeFilesUsedBy(yaml, dir = includesDir()) {
  if (!dir || !existsSync(dir)) return [];
  const available = new Set(readdirSync(dir).filter((f) => !f.startsWith(".")));
  return includeNames(yaml)
    .filter((name) => /^[\w.-]+$/.test(name) && available.has(name))
    .map((name) => ({ path: name, data: readFileSync(join(dir, name)) }));
}

/** Includes livrés (pour /api/health). */
export function listIncludes(dir = includesDir()) {
  try {
    return dir && existsSync(dir) ? readdirSync(dir).filter((f) => !f.startsWith(".")).sort() : [];
  } catch {
    return [];
  }
}
