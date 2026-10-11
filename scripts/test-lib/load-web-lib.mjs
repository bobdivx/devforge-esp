/**
 * Charge des modules TypeScript de web/lib dans Node pour les tests unitaires,
 * en les transpilant avec le compilateur TypeScript déjà présent (pas de dépendance ajoutée).
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
// Dans le dépôt (node_modules/.cache) pour que les imports nus (yaml…) se résolvent.
const out = join(root, "node_modules/.cache", `dfesp-web-lib-${process.pid}`);

function transpile(name, seen) {
  if (seen.has(name)) return;
  seen.add(name);
  const source = readFileSync(join(root, "web/lib", `${name}.ts`), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
  });
  const rewritten = outputText.replace(/from\s+["']\.\/([^"']+)["']/g, (_m, dep) => {
    if (existsSync(join(root, "web/lib", `${dep}.ts`))) transpile(dep, seen);
    return `from "./${dep}.mjs"`;
  });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${name}.mjs`), rewritten);
}

export async function loadWebLib(name) {
  transpile(name, new Set());
  return import(pathToFileURL(join(out, `${name}.mjs`)).href);
}
