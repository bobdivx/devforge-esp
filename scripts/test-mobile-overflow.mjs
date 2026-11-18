#!/usr/bin/env node
/**
 * Mobile : aucun élément ne déborde horizontalement à 375 px (fiche appareil, tous les onglets,
 * et pages principales), en FR et en EN. Base jetable + fausse carte ESPHome (test-lib/mobile-harness).
 *   node scripts/test-mobile-overflow.mjs                 → test (375 px)
 *   node scripts/test-mobile-overflow.mjs --shots <dir>   → captures 375 et 414 px, FR et EN
 * Sans Chrome/Chromium ou sans build (dist/), le test est sauté (exit 0) avec un message.
 */
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const shotsIdx = process.argv.indexOf("--shots");
const shotsDir = shotsIdx > 0 ? resolve(process.argv[shotsIdx + 1] || "artifacts/mobile") : "";
const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((p) => p && existsSync(p));
const pw = await import("playwright-core").catch(() => null);
if (!chrome || !pw || !existsSync(resolve("dist/index.html"))) {
  console.log(`⏭  Test mobile sauté (${!chrome ? "pas de Chrome" : !pw ? "playwright-core absent" : "pas de build dist/"}).`);
  process.exit(0);
}

const { startMobileHarness } = await import("./test-lib/mobile-harness.mjs");
const h = await startMobileHarness();
const TABS = ["live", "donnees", "logs", "reglages", "schema", "yaml", "flash", "depannage"];
const fiche = (tab) => `/appareils/fiche/?id=${encodeURIComponent(h.deviceId)}&onglet=${tab}`;
const blanketPage = (tab) => `/appareils/fiche/?id=${encodeURIComponent(h.blanketId)}&onglet=${tab}`;
const PAGES = [...TABS.map((tab) => ({ name: `fiche-${tab}`, path: fiche(tab) })), { name: "matelas-live", path: blanketPage("live"), expect: ["blanket-status", "blanket-side-left", "blanket-side-right", "blanket-mismatch", "blanket-actions", "blanket-diagnostic"] }, { name: "matelas-reglages", path: blanketPage("reglages"), expect: ["blanket-settings-hint"] }, { name: "accueil", path: "/accueil" }, { name: "lab", path: "/lab" }, { name: "appareils", path: "/appareils" }, { name: "grok-puck", path: "/installer/grok-puck", expect: ["grok-puck", "grok-board-amoled", "grok-board-large"] }, { name: "assistant", path: "/appareils/nouveau" }, { name: "admin", path: "/admin" }, { name: "vitrine", path: "/vitrine" }];

/** Dans la page : éléments qui sortent de l'écran ou dont le texte déborde de sa carte. */
function findOverflow() {
  const vw = document.documentElement.clientWidth;
  const out = [];
  const clipped = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX;
      if (ox !== "visible") return true;
    }
    return false;
  };
  const describe = (el) => {
    const cls = typeof el.className === "string" ? el.className.split(/\s+/).slice(0, 4).join(".") : "";
    const txt = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 50);
    return `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${cls ? "." + cls : ""} « ${txt} »`;
  };
  if (document.documentElement.scrollWidth > vw + 1) out.push(`page plus large que l'écran (${document.documentElement.scrollWidth} > ${vw})`);
  for (const el of document.body.querySelectorAll("*")) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.position === "fixed") continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if ((r.right > vw + 1 || r.left < -1) && !clipped(el)) out.push(`hors écran (${Math.round(r.left)}→${Math.round(r.right)}) : ${describe(el)}`);
    // Texte qui sort de sa carte (cartes .surface et tuiles).
    if ((el.classList.contains("surface") || el.classList.contains("card")) && cs.overflowX === "visible" && el.scrollWidth > el.clientWidth + 2) out.push(`contenu plus large que la carte (${el.scrollWidth} > ${el.clientWidth}) : ${describe(el)}`);
  }
  // Texte « étroit et haut » : bloc de texte < 140 px de large sur plus de 4 lignes (colonne écrasée
  // à côté d'une icône ou d'un bouton).
  for (const el of document.body.querySelectorAll("p, span, div, a, label, dt, dd, li, h2, h3, button")) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 2);
    if (!own) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.display === "inline") continue;
    const r = el.getBoundingClientRect();
    if (!r.width || r.width >= 140) continue;
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
    const lines = Math.round((r.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / lh);
    if (lines > 4) out.push(`texte étroit et haut (${Math.round(r.width)} px, ${lines} lignes) : ${describe(el)}`);
  }
  return [...new Set(out)].slice(0, 10);
}

/** Assistant de flash : Usage → Modèle (aucun modèle d'office ; modèle unique déjà sélectionné). */
async function wizardFlow(page, shoot) {
  const bad = [];
  const primary = () => page.locator(".wizard-panel .btn-primary").last();
  const expect = (ok, msg) => { if (!ok) bad.push(msg); };
  await page.goto(h.url + "/appareils/flash/", { waitUntil: "networkidle", timeout: 30000 }).catch(() => {});
  await page.locator(".wizard-panel").first().waitFor({ timeout: 15000 }).catch(() => bad.push("assistant absent"));
  expect((await page.locator(".flash-wizard__step-dot").count()) === 10, "indicateur : 10 étapes attendues (dont « Modèle »)");
  await primary().click();
  await page.locator('[data-board="ESP32"]').click();
  await primary().click();
  expect((await page.locator("[data-usage]").count()) === 8, "8 usages attendus");
  expect(await primary().isDisabled(), "usage : Continuer actif sans choix");
  await page.locator('[data-usage="presence"]').click();
  await primary().click();
  expect((await page.locator("[data-model]").count()) === 3, "radar : 3 modèles attendus");
  expect((await page.locator('[data-model][aria-pressed="true"]').count()) === 0, "radar : un modèle est présélectionné");
  expect(await primary().isDisabled(), "modèle : Continuer actif sans modèle");
  expect(/4/.test((await page.locator(".wizard-panel .page-kicker").textContent()) || ""), "modèle = étape 4");
  bad.push(...(await page.evaluate(findOverflow)));
  if (shoot) await shoot("assistant-modele");
  await page.locator('[data-model="radar2412"]').click();
  expect((await page.locator('[data-model="radar2412"][aria-pressed="true"]').count()) === 1, "LD2412 non sélectionné après clic");
  expect(!(await primary().isDisabled()), "modèle choisi : Continuer reste désactivé");
  await page.locator(".wizard-panel .btn-ghost").first().click();
  await page.locator('[data-usage="temperature"]').click();
  await primary().click();
  expect((await page.locator("[data-model]").count()) === 1, "température : 1 modèle attendu");
  expect((await page.locator('[data-model][aria-pressed="true"]').count()) === 1, "modèle unique non sélectionné");
  expect(!(await primary().isDisabled()), "modèle unique : Continuer désactivé");
  bad.push(...(await page.evaluate(findOverflow)));
  if (shoot) await shoot("assistant-modele-unique");
  return [...new Set(bad)];
}

const browser = await pw.chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
const widths = shotsDir ? [375, 414] : [375];
const locales = ["fr", "en"];
let failures = 0;
let checked = 0;
// Garde-fou : la règle « texte étroit et haut » détecte bien une colonne écrasée à côté d'un bouton.
{
  const page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
  await page.setContent(`<div style="display:flex;gap:12px;width:351px"><span style="width:24px;height:24px;flex-shrink:0"></span><p style="min-width:0;flex:1;font-size:14px">Not in Home Assistant yet · DevForge can add it with the right key, no copy-paste needed.</p><button style="flex-shrink:0;width:200px">Add to Home Assistant</button></div>`);
  const found = await page.evaluate(findOverflow);
  if (!found.some((x) => x.startsWith("texte étroit"))) {
    console.log("❌ la règle « texte étroit et haut » ne détecte pas le cas de référence", found);
    process.exit(1);
  }
  await page.context().close();
}
try {
  for (const locale of locales) {
    for (const width of widths) {
      const ctx = await browser.newContext({ viewport: { width, height: 812 }, deviceScaleFactor: shotsDir ? 2 : 1, isMobile: true, hasTouch: true, locale: locale === "fr" ? "fr-FR" : "en-US" });
      const { hostname, port } = new URL(h.url);
      await ctx.addCookies([{ name: "dfesp_session", value: h.token, domain: hostname, path: "/", httpOnly: true }]);
      await ctx.addInitScript((l) => window.localStorage.setItem("dfesp_lang", l), locale);
      const page = await ctx.newPage();
      for (const p of PAGES) {
        await page.goto(h.url + p.path, { waitUntil: "networkidle", timeout: 30000 }).catch(() => {});
        // Laisse le flux natif livrer entités et états (fiche), puis les animations se poser.
        await page.waitForTimeout(p.name.startsWith("fiche-") ? 3500 : 800);
        const bad = await page.evaluate(findOverflow);
        // Page dédiée attendue (matelas : bandeau, cartes par côté, écart, actions, diagnostic).
        for (const id of p.expect || []) if (!(await page.locator(`[data-testid="${id}"]`).count())) bad.push(`élément attendu absent : ${id}`);
        checked++;
        if (bad.length) {
          failures++;
          console.log(`❌ ${p.name} @${width}px ${locale} :\n   - ${bad.join("\n   - ")}`);
        } else if (!shotsDir) console.log(`✅ ${p.name} @${width}px ${locale}`);
        if (shotsDir) {
          mkdirSync(shotsDir, { recursive: true });
          await page.screenshot({ path: join(shotsDir, `${p.name}-${width}-${locale}.png`), fullPage: true });
        }
      }
      {
        const shoot = shotsDir ? (name) => page.screenshot({ path: join(shotsDir, `${name}-${width}-${locale}.png`), fullPage: true }) : null;
        if (shotsDir) mkdirSync(shotsDir, { recursive: true });
        const bad = await wizardFlow(page, shoot).catch((err) => [`parcours : ${err.message.split("\n")[0]}`]);
        checked++;
        if (bad.length) {
          failures++;
          console.log(`❌ assistant usage → modèle @${width}px ${locale} :\n   - ${bad.join("\n   - ")}`);
        } else if (!shotsDir) console.log(`✅ assistant usage → modèle @${width}px ${locale}`);
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await h.close();
}
console.log(`\n${checked - failures}/${checked} page(s) sans débordement${shotsDir ? ` — captures dans ${shotsDir}` : ""}.`);
process.exit(failures ? 1 : 0);
