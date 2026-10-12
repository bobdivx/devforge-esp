/**
 * Charge des modules TypeScript de web/lib dans Node pour les tests unitaires,
 * en les transpilant avec le compilateur TypeScript déjà présent (pas de dépendance ajoutée).
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
// Dans le dépôt (node_modules/.cache) pour que les imports nus (yaml…) se résolvent.
const out = join(root, "node_modules/.cache", `dfesp-web-lib-${process.pid}`);

/** web/lib/x → <out>/x.mjs ; web/i18n/x → <out>/i18n/x.mjs. */
function outName(webRel) {
  return webRel.startsWith("lib/") ? `${webRel.slice(4)}.mjs` : `${webRel}.mjs`;
}

function transpile(webRel, seen) {
  if (seen.has(webRel)) return;
  seen.add(webRel);
  const name = outName(webRel);
  const source = readFileSync(join(root, "web", `${webRel}.ts`), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
  });
  const rewritten = outputText.replace(/from\s+["'](\.\.?\/[^"']+)["']/g, (whole, spec) => {
    let dep = posix.normalize(posix.join(posix.dirname(webRel), spec));
    if (existsSync(join(root, "web", `${dep}/index.ts`))) dep = `${dep}/index`;
    if (!existsSync(join(root, "web", `${dep}.ts`))) return whole;
    transpile(dep, seen);
    let rel = posix.relative(posix.dirname(name), outName(dep));
    if (!rel.startsWith(".")) rel = `./${rel}`;
    return `from "${rel}"`;
  });
  mkdirSync(dirname(join(out, name)), { recursive: true });
  writeFileSync(join(out, name), rewritten);
}

export async function loadWebLib(name) {
  const webRel = name.includes("/") ? name : `lib/${name}`;
  transpile(webRel, new Set());
  return import(pathToFileURL(join(out, outName(webRel))).href);
}
