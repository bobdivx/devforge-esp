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
const PAGES = [...TABS.map((tab) => ({ name: `fiche-${tab}`, path: fiche(tab) })), { name: "accueil", path: "/accueil" }, { name: "lab", path: "/lab" }, { name: "appareils", path: "/appareils" }, { name: "assistant", path: "/appareils/nouveau" }, { name: "admin", path: "/admin" }];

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
  return [...new Set(out)].slice(0, 8);
}

const browser = await pw.chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
const widths = shotsDir ? [375, 414] : [375];
const locales = ["fr", "en"];
let failures = 0;
let checked = 0;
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
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await h.close();
}
console.log(`\n${checked - failures}/${checked} page(s) sans débordement${shotsDir ? ` — captures dans ${shotsDir}` : ""}.`);
process.exit(failures ? 1 : 0);
