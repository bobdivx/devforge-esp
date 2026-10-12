#!/usr/bin/env node
/**
 * Génère scripts/shared/*.mjs depuis web/lib/*.ts : le serveur Node (sans étape de build côté
 * conteneur) réutilise exactement le même parseur YAML / générateur que le navigateur.
 *   node scripts/build-shared.mjs          → écrit les fichiers
 *   node scripts/build-shared.mjs --check  → échoue si un fichier n'est pas à jour (tests)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "scripts/shared");
export const SHARED_ENTRIES = ["esphome-model", "esphome-yaml", "device-wiring", "device-setup", "build-progress", "stages", "activity"];

function build() {
  const files = new Map();
  const visit = (name) => {
    if (files.has(name)) return;
    files.set(name, "");
    const source = readFileSync(join(root, "web/lib", `${name}.ts`), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
    });
    const body = outputText.replace(/from\s+["']\.\/([^"']+)["']/g, (_m, dep) => {
      if (existsSync(join(root, "web/lib", `${dep}.ts`))) visit(dep);
      return `from "./${dep}.mjs"`;
    });
    files.set(name, `// Généré par scripts/build-shared.mjs depuis web/lib/${name}.ts — ne pas modifier à la main.\n${body}`);
  };
  SHARED_ENTRIES.forEach(visit);
  return files;
}

const files = build();
if (process.argv.includes("--check")) {
  const stale = [...files].filter(([name, text]) => {
    const path = join(outDir, `${name}.mjs`);
    return !existsSync(path) || readFileSync(path, "utf8") !== text;
  });
  if (stale.length) {
    console.error(`scripts/shared pas à jour : ${stale.map(([n]) => n).join(", ")} — lancez node scripts/build-shared.mjs`);
    process.exit(1);
  }
  console.log(`scripts/shared à jour (${files.size} modules).`);
} else {
  mkdirSync(outDir, { recursive: true });
  for (const [name, text] of files) writeFileSync(join(outDir, `${name}.mjs`), text);
  console.log(`scripts/shared : ${[...files.keys()].join(", ")}`);
}
