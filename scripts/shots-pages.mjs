#!/usr/bin/env node
/** Captures 1440 / 375 px des pages principales sur base jetable (scripts/shots-pages.mjs <dossier>). */
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
const out = resolve(process.argv[2] || "artifacts/pages");
mkdirSync(out, { recursive: true });
const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
const pw = await import("playwright-core");
const { startMobileHarness } = await import("./test-lib/mobile-harness.mjs");
const h = await startMobileHarness();
const browser = await pw.chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
const id = encodeURIComponent(h.deviceId);
const PAGES = [
  ["accueil", "/accueil"],
  ["appareils", "/appareils"],
  ["fiche-live", `/appareils/fiche/?id=${id}&onglet=live`, 4000],
  ["fiche-logs", `/appareils/fiche/?id=${id}&onglet=logs`, 3500],
  ["fiche-yaml", `/appareils/fiche/?id=${id}&onglet=yaml`],
  ["assistant-flash", `/appareils/flash/?device=${id}&etape=flash`, 2500],
  ["assistant-nom", `/appareils/nouveau/`],
  ["admin", "/admin"],
  ["catalogue", "/catalogue"],
  ["lab", "/lab"],
  ["connexion", "/connexion", 800, true],
];
const only = process.env.SHOTS_ONLY ? process.env.SHOTS_ONLY.split(",") : null;
try {
  for (const width of [1440, 375]) {
    const ctx = await browser.newContext({ viewport: { width, height: width > 600 ? 900 : 812 }, deviceScaleFactor: width > 600 ? 1 : 2, locale: "fr-FR" });
    const anon = await browser.newContext({ viewport: { width, height: width > 600 ? 900 : 812 }, deviceScaleFactor: width > 600 ? 1 : 2, locale: "fr-FR" });
    const { hostname } = new URL(h.url);
    await ctx.addCookies([{ name: "dfesp_session", value: h.token, domain: hostname, path: "/", httpOnly: true }]);
    for (const c of [ctx, anon]) await c.addInitScript(() => localStorage.setItem("dfesp_lang", "fr"));
    const page = await ctx.newPage();
    const pageAnon = await anon.newPage();
    for (const [name, path, wait = 1500, isAnon] of PAGES) {
      if (only && !only.includes(name)) continue;
      const p = isAnon ? pageAnon : page;
      await p.goto(h.url + path, { waitUntil: "networkidle", timeout: 30000 }).catch(() => {});
      await p.waitForTimeout(wait);
      await p.screenshot({ timeout: 60000, path: join(out, `${name}-${width}.png`) });
    }
    await ctx.close();
    await anon.close();
  }
  console.log(`captures → ${out}`);
} catch (e) {
  console.error(e);
} finally {
  await browser.close();
  await h.close();
  process.exit(0);
}
