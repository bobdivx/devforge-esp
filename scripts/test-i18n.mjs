#!/usr/bin/env node
/**
 * i18n FR / EN (web/i18n) :
 *  1. fr.ts et en.ts ont exactement les mêmes clés, aucune valeur vide, mêmes paramètres {x}.
 *  2. Toute clé utilisée dans web/ (t("…"), data-i18n, titleKey…) existe dans le dictionnaire.
 *  3. Contrôle rapide : aucune chaîne française codée en dur dans les fichiers de web/ atteints
 *     depuis les pages (texte JSX, attributs, littéraux), hors contenu firmware généré (YAML, C++).
 *     Exception ponctuelle : commentaire « i18n-ignore » sur la ligne (ou la ligne au-dessus).
 *  4. t() / tServer() / pluriels / Intl fonctionnent en fr et en en.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { loadWebLib } from "./test-lib/load-web-lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const web = join(root, "web");
const failures = [];
const fail = (msg) => failures.push(msg);
let passed = 0;
const ok = (msg) => {
  passed++;
  console.log(`✅ ${msg}`);
};

const { fr } = await loadWebLib("i18n/fr");
const { en } = await loadWebLib("i18n/en");
const i18n = await loadWebLib("i18n/index");

// ── 1. Parité des clés ──
const frKeys = Object.keys(fr);
const enKeys = Object.keys(en);
const missingEn = frKeys.filter((k) => !(k in en));
const missingFr = enKeys.filter((k) => !(k in fr));
if (missingEn.length) fail(`Clés absentes de en.ts (${missingEn.length}) : ${missingEn.slice(0, 20).join(", ")}`);
if (missingFr.length) fail(`Clés absentes de fr.ts (${missingFr.length}) : ${missingFr.slice(0, 20).join(", ")}`);
const params = (s) => [...String(s).matchAll(/\{(\w+)(?:\|[^{}]*)?\}/g)].map((m) => m[1]);
for (const key of frKeys) {
  if (!String(fr[key]).trim()) fail(`fr.${key} est vide`);
  if (key in en && !String(en[key]).trim()) fail(`en.${key} est vide`);
  if (!(key in en)) continue;
  const extra = params(en[key]).filter((p) => !params(fr[key]).includes(p));
  if (extra.length) fail(`en.${key} utilise {${extra.join("}, {")}} absent du français`);
}
if (!missingEn.length && !missingFr.length) ok(`fr.ts et en.ts : ${frKeys.length} clés identiques, paramètres cohérents`);

// ── Fichiers de web/ ──
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}
const allFiles = walk(web).filter((f) => /\.(tsx?|astro)$/.test(f));

// ── 2. Clés utilisées ──
const usedKeys = new Map();
const keyRe = /\b(?:t|tr|tt)\(\s*["'`]([a-zA-Z][\w]*\.[\w.]+)["'`]|data-i18n(?:-title)?=["']([\w.]+)["']|(?:titleKey|kickerKey|ledeKey|descriptionKey|labelKey|fallbackKey)[=:]\s*["']([\w.]+)["']|[:;]([a-zA-Z]+\.[\w.]+)(?=[;"'`])/g;
for (const file of allFiles) {
  if (file.includes(`${join("web", "i18n")}`)) continue;
  const src = readFileSync(file, "utf8");
  for (const m of src.matchAll(keyRe)) {
    const key = m[1] || m[2] || m[3] || m[4];
    if (!key || (m[4] && !/data-i18n-attr/.test(src.slice(Math.max(0, m.index - 200), m.index)))) continue;
    if (!usedKeys.has(key)) usedKeys.set(key, relative(root, file));
  }
}
const unknown = [...usedKeys].filter(([k]) => !(k in fr));
if (unknown.length) fail(`Clés utilisées mais absentes du dictionnaire : ${unknown.map(([k, f]) => `${k} (${f})`).join(", ")}`);
else ok(`${usedKeys.size} clés utilisées dans web/ toutes présentes dans le dictionnaire`);

// ── 3. Chaînes françaises codées en dur ──
// Contenu firmware / YAML / SVG généré : hors interface (et le portail captif n'est pas concerné).
const GENERATED = new Set([
  "lib/esp32-sketch.ts",
  "lib/esphome-yaml.ts",
  "lib/diagnostic-yaml.ts",
  "lib/ld2451-yaml.ts",
  "lib/component-shapes.ts",
]);
const FRENCH =
  /[àâäçéèêëîïôöùûüœÀÂÇÉÈÊËÎÏÔÙÛ«»]|\b(le|la|les|des|une|pour|avec|dans|est|pas|vos|votre|aucun|aucune|cette|depuis|puis|sans|carte|appareils?|réglages|enregistrer|annuler|supprimer|fermer|retour|suivant|chargement|erreur|connexion|choisir|ouvrir|lancer|relancer|valider|oui|non|espace|projets?|comptes?|ajouter|nouveau|nouvelle|modifier|rechercher|tous|toutes|hors|ligne|capteurs?|broches?|composants?|fichiers?|compilation|mise|jour|voir|cible|cibles|vitesse|puissance|trames?|octets?|journal|moins|plus)\b/i;

// Fichiers atteints depuis les pages et le layout (le code mort n'est pas affiché).
function reachable() {
  const seen = new Set();
  const queue = allFiles.filter((f) => f.includes(`${join("web", "pages")}`) || f.includes(`${join("web", "layouts")}`));
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/(?:from\s+|import\s*\(\s*)["'](\.{1,2}\/[^"']+)["']/g)) {
      const base = resolve(dirname(file), m[1]);
      for (const cand of [base, `${base}.ts`, `${base}.tsx`, `${base}.astro`, join(base, "index.ts")]) {
        if (existsSync(cand) && /\.(tsx?|astro)$/.test(cand)) {
          queue.push(cand);
          break;
        }
      }
    }
  }
  return [...seen];
}

const IGNORED_CALLS = /^(console\.\w+|fetch|apiJson|t|tr|tServer|localStorage\.\w+|\w+\.(includes|startsWith|endsWith|indexOf|split|replace|match|test|querySelector|querySelectorAll|getItem|setItem|removeItem|get|has|set|delete|getAttribute|setAttribute|addEventListener|removeEventListener|fillText|font))$/;
const TECH_ATTRS = new Set(["class", "className", "href", "id", "key", "type", "name", "src", "d", "style", "for", "htmlFor", "lang", "font-family", "vector-effect", "active", "data-testid"]);

function hardcoded(file) {
  const rel = relative(web, file).replaceAll("\\", "/");
  if (rel.startsWith("i18n/") || GENERATED.has(rel)) return [];
  let src = readFileSync(file, "utf8");
  const lines = src.split("\n");
  const ignored = (line) => /i18n-ignore/.test(lines[line - 1] || "") || /i18n-ignore/.test(lines[line - 2] || "");
  const hits = [];
  if (file.endsWith(".astro")) {
    // Frontmatter : ignoré (import/clefs) ; gabarit : texte entre balises hors {expressions}.
    const body = src.replace(/^---[\s\S]*?---/, (m) => m.replace(/[^\n]/g, " ")).replace(/<script[\s\S]*?<\/script>/g, (m) => m.replace(/[^\n]/g, " "));
    body.split("\n").forEach((line, i) => {
      const text = line.replace(/\{[^}]*\}/g, " ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      if (text && FRENCH.test(text) && !ignored(i + 1)) hits.push(`${rel}:${i + 1} « ${text.slice(0, 80)} »`);
      for (const m of line.matchAll(/\b(title|placeholder|aria-label|alt|content|label|lede|kicker)="([^"]+)"/g)) {
        if (FRENCH.test(m[2]) && !ignored(i + 1)) hits.push(`${rel}:${i + 1} ${m[1]}="${m[2].slice(0, 60)}"`);
      }
    });
    return hits;
  }
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const report = (node, text) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    if (!ignored(line)) hits.push(`${rel}:${line} « ${text.replace(/\s+/g, " ").trim().slice(0, 80)} »`);
  };
  const visit = (node) => {
    if (ts.isCallExpression(node) && IGNORED_CALLS.test(node.expression.getText(sf))) return;
    if (ts.isImportDeclaration(node) || ts.isLiteralTypeNode(node)) return;
    if (ts.isJsxText(node)) {
      if (FRENCH.test(node.text) && /[A-Za-zÀ-ÿ]{3}/.test(node.text)) report(node, node.text);
      return;
    }
    if (ts.isJsxAttribute(node) && TECH_ATTRS.has(node.name.getText(sf))) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const p = node.parent;
      const isKey = (ts.isPropertyAssignment(p) && p.name === node) || ts.isCaseClause(p) || ts.isElementAccessExpression(p) ||
        (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind));
      if (!isKey && !/^\//.test(node.text) && !/sans-serif/.test(node.text) && !/\n/.test(node.text) && FRENCH.test(node.text) && /[A-Za-zÀ-ÿ]{3}/.test(node.text) && /\s|[À-ÿ]/.test(node.text)) report(node, node.text);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      const lit = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(" ");
      if (!/^\//.test(lit) && !/\n/.test(lit) && FRENCH.test(lit) && /[A-Za-zÀ-ÿ]{3}/.test(lit)) report(node, lit);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

const files = reachable();
const hits = files.flatMap(hardcoded);
// Dates / nombres : Intl avec la locale active (intlLocale(), formatDateTime, formatFixed…), jamais « fr-FR » en dur.
for (const file of files) {
  const rel = relative(web, file).replaceAll("\\", "/");
  if (rel.startsWith("i18n/") || GENERATED.has(rel)) continue;
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (/["']fr-FR["']|toLocale(?:Date|Time)?String\(\s*\)/.test(line) && !/i18n-ignore/.test(line)) hits.push(`${rel}:${i + 1} locale figée (utiliser intlLocale() / formatDateTime)`);
  });
}
if (hits.length) fail(`Chaînes françaises codées en dur dans web/ (${hits.length}) — passez par t() ou marquez « i18n-ignore » :\n  ${hits.join("\n  ")}`);
else ok(`Aucune chaîne française codée en dur dans ${files.length} fichiers de web/ atteints depuis les pages`);

// ── 4. Moteur ──
const { t, tServer, format, setLocaleForTests, formatNumber, formatFixed, formatDateTime } = i18n;
setLocaleForTests("fr");
const sampleKey = frKeys.find((k) => /\{\w+\}/.test(fr[k]));
const check = (cond, msg) => (cond ? ok(msg) : fail(msg));
check(t("nav.devices") === "Appareils" && tServer("Connectez-vous pour continuer.") === "Connectez-vous pour continuer.", "fr : t() et tServer() rendent le français (défaut, serveur et tests Node)");
setLocaleForTests("en");
check(t("nav.devices") === "Devices", "en : t('nav.devices') = « Devices »");
check(tServer("Connectez-vous pour continuer.") === "Sign in to continue.", "en : erreur d'API exacte traduite (tServer)");
check(tServer("Le nom est obligatoire.") === "The name is required.", "en : erreur d'API à gabarit + paramètre traduit (« {p0} est obligatoire. »)");
check(tServer("Message serveur inconnu") === "Message serveur inconnu", "en : texte serveur inconnu rendu tel quel");
check(format("{n} {n|device|devices}", { n: 1 }) === "1 device" && format("{n} {n|device|devices}", { n: 3 }) === "3 devices", "en : pluriel {n|un|plusieurs} via Intl.PluralRules");
check(formatNumber(1234.5) === "1,234.5" && formatFixed(2.5, 1) === "2.5", "en : nombres Intl (1,234.5)");
check(/2026/.test(formatDateTime("2026-10-12T08:30:00Z")), "en : dates Intl");
if (sampleKey) check(!/\{\w+\}/.test(t(sampleKey, Object.fromEntries(params(fr[sampleKey]).map((p) => [p, "x"])))), `en : paramètres remplacés (${sampleKey})`);
setLocaleForTests("fr");
check(formatNumber(1234.5).replace(/\s/g, " ") === "1 234,5" && format("{n} {n|appareil|appareils}", { n: 0 }) === "0 appareil", "fr : nombres Intl (1 234,5) et pluriel français (0 appareil)");

if (failures.length) {
  console.error(`\n❌ ${failures.length} échec(s) :\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log(`\n${passed} test(s) i18n réussi(s).`);
