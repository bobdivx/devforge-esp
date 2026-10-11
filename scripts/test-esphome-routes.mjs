#!/usr/bin/env node
/**
 * Test des routes API ESPHome
 * 
 * Vérifie que toutes les routes ESPHome répondent sans erreur 500
 * (même si 401/403/404 selon l'auth)
 */

import { execSync } from "node:child_process";
import { setTimeout } from "node:timers/promises";

const PORT = process.env.TEST_PORT || 4322;
const BASE_URL = `http://localhost:${PORT}`;

// Démarrer le serveur en arrière-plan
console.log("🚀 Démarrage du serveur de test...");
const server = execSync("npm run preview 2>&1", {
  detached: true,
  stdio: "ignore",
  shell: true,
});

// Attendre que le serveur démarre
await setTimeout(3000);

const routes = [
  { method: "GET", path: "/api/esphome/catalog/stats", expectedStatus: [200, 401] },
  { method: "GET", path: "/api/esphome/catalog", expectedStatus: [200, 401] },
  { method: "GET", path: "/api/esphome/devices/test-slug", expectedStatus: [200, 401, 404] },
  { method: "GET", path: "/api/esphome/components", expectedStatus: [200, 401] },
  { method: "GET", path: "/api/esphome/components/bme280", expectedStatus: [200, 401, 404] },
  { method: "POST", path: "/api/esphome/catalog/sync", expectedStatus: [200, 202, 401, 403] },
  { method: "POST", path: "/api/esphome/compile", expectedStatus: [200, 400, 401] },
  { method: "GET", path: "/api/esphome/compile/test-job-id", expectedStatus: [200, 401, 404] },
];

let passed = 0;
let failed = 0;

console.log("━".repeat(60));
console.log("Testing ESPHome API routes");
console.log("━".repeat(60));

for (const route of routes) {
  try {
    const response = await fetch(`${BASE_URL}${route.path}`, {
      method: route.method,
      headers: {
        "Content-Type": "application/json",
      },
      body: route.method === "POST" ? JSON.stringify({}) : undefined,
    });
    
    const isExpected = route.expectedStatus.includes(response.status);
    const is500 = response.status === 500;
    
    if (is500) {
      const body = await response.text();
      console.log(`❌ ${route.method} ${route.path} → ${response.status}`);
      console.log(`   Body: ${body.slice(0, 200)}`);
      failed++;
    } else if (isExpected) {
      console.log(`✅ ${route.method} ${route.path} → ${response.status}`);
      passed++;
    } else {
      console.log(`⚠️  ${route.method} ${route.path} → ${response.status} (attendu: ${route.expectedStatus.join("|")})`);
      passed++;
    }
  } catch (error) {
    console.log(`❌ ${route.method} ${route.path} → ${error.message}`);
    failed++;
  }
}

console.log("━".repeat(60));
console.log(`✅ ${passed} passed, ❌ ${failed} failed`);
console.log("━".repeat(60));

// Arrêter le serveur
try {
  execSync(`lsof -ti:${PORT} | xargs kill -9 2>/dev/null`);
} catch {
  // ignore
}

process.exit(failed > 0 ? 1 : 0);
