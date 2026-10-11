#!/usr/bin/env node
/**
 * Test navigateur basique avec captures d'écran
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const PROD_URL = "https://devforge-esp.jeser.app";
const SCREENSHOT_DIR = resolve(process.cwd(), "artifacts/screenshots");
const ADMIN_EMAIL = "admin@devforge.local";
const ADMIN_PASS = "Admin123!";

mkdirSync(SCREENSHOT_DIR, { recursive: true });

const pages = [
  { path: "/", name: "home" },
  { path: "/connexion", name: "login" },
  { path: "/accueil", name: "accueil", auth: true },
  { path: "/appareils", name: "flotte", auth: true },
  { path: "/appareils/flash", name: "flash", auth: true },
  { path: "/appareils/composants", name: "composants", auth: true },
  { path: "/projets", name: "projets", auth: true },
  { path: "/admin", name: "admin", auth: true },
];

const results = [];

async function captureWithPlaywright() {
  console.log("Test avec Playwright (si disponible)...");
  
  const playwright = await import("playwright").catch(() => null);
  if (!playwright) {
    console.log("Playwright non disponible, test basique curl uniquement");
    return testWithCurl();
  }
  
  const browser = await playwright.chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();
  
  // Login first
  await page.goto(`${PROD_URL}/connexion`);
  await page.fill('input[type="email"]', ADMIN_EMAIL);
  await page.fill('input[type="password"]', ADMIN_PASS);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2000);
  
  for (const { path, name, auth } of pages) {
    if (auth) {
      try {
        await page.goto(`${PROD_URL}${path}`, { waitUntil: "networkidle" });
        await page.screenshot({ path: resolve(SCREENSHOT_DIR, `${name}.png`), fullPage: true });
        results.push({ page: name, path, status: "OK" });
        console.log(`✓ ${name} (${path})`);
      } catch (err) {
        results.push({ page: name, path, status: "ERROR", error: err.message });
        console.log(`✗ ${name} (${path}): ${err.message}`);
      }
    }
  }
  
  await browser.close();
  return results;
}

async function testWithCurl() {
  console.log("Test basique avec curl...");
  
  for (const { path, name } of pages) {
    const url = `${PROD_URL}${path}`;
    const child = spawn("curl", ["-sI", url]);
    
    let output = "";
    child.stdout.on("data", (data) => {
      output += data.toString();
    });
    
    await new Promise((resolve) => {
      child.on("close", (code) => {
        const statusMatch = output.match(/HTTP\/[\d.]+ (\d+)/);
        const status = statusMatch ? statusMatch[1] : "???";
        
        if (status === "200" || status === "302") {
          results.push({ page: name, path, status: "OK", httpStatus: status });
          console.log(`✓ ${name} (${path}): HTTP ${status}`);
        } else {
          results.push({ page: name, path, status: "ERROR", httpStatus: status });
          console.log(`✗ ${name} (${path}): HTTP ${status}`);
        }
        resolve();
      });
    });
  }
  
  return results;
}

// Run
try {
  await captureWithPlaywright().catch(() => testWithCurl());
  
  // Summary
  const report = {
    timestamp: new Date().toISOString(),
    url: PROD_URL,
    tested: results.length,
    ok: results.filter((r) => r.status === "OK").length,
    error: results.filter((r) => r.status === "ERROR").length,
    pages: results,
  };
  
  const reportPath = resolve(SCREENSHOT_DIR, "report.json");
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  
  console.log(`\n📊 Résumé : ${report.ok}/${report.tested} OK`);
  console.log(`📁 Captures : ${SCREENSHOT_DIR}/`);
  console.log(`📄 Rapport : ${reportPath}`);
  
  process.exit(report.error > 0 ? 1 : 0);
} catch (err) {
  console.error("Erreur test:", err);
  process.exit(1);
}
