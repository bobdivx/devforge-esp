#!/usr/bin/env node
/** Vitrine : captures (hero 1440/375, sections) et image de partage public/og-landing.png (1200×630). */
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
const out = resolve(process.argv[2] || "artifacts/landing");
mkdirSync(out, { recursive: true });
const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
const pw = await import("playwright-core");
const { startMobileHarness } = await import("./test-lib/mobile-harness.mjs");
const h = await startMobileHarness();
const browser = await pw.chromium.launch({ executablePath: chrome, args: ["--no-sandbox"] });
const shot = async (width, height, locale, steps) => {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: width < 600 ? 2 : 1, locale: locale === "fr" ? "fr-FR" : "en-US" });
  await ctx.addInitScript((l) => localStorage.setItem("dfesp_lang", l), locale);
  const page = await ctx.newPage();
  await page.goto(`${h.url}/vitrine`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  for (const [name, sel, wait] of steps) {
    if (sel) {
      await page.locator(sel).first().scrollIntoViewIfNeeded();
      await page.evaluate((s) => document.querySelector(s)?.closest("section")?.scrollIntoView({ block: "center" }), sel);
      await page.waitForTimeout(wait ?? 2500);
    }
    await page.screenshot({ path: name.endsWith(".png") && name.startsWith("/") ? name : join(out, name) });
  }
  await ctx.close();
};
try {
  await shot(1440, 900, "fr", [["hero-1440-fr.png"], ["yaml-1440-fr.png", "[data-yaml]", 5200], ["radar-1440-fr.png", ".lp-radar", 3000], ["gauge-1440-fr.png", "[data-gauge]", 3800]]);
  await shot(375, 812, "fr", [["hero-375-fr.png"], ["tiles-375-fr.png", ".lp-tiles", 2000]]);
  await shot(1440, 900, "en", [["hero-1440-en.png"]]);
  await shot(1200, 630, "fr", [[resolve("public/og-landing.png")]]);
  console.log(`captures → ${out}`);
} finally {
  await browser.close();
  await h.close?.();
  process.exit(0);
}
