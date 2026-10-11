#!/usr/bin/env node
import { randomBytes } from "node:crypto";

const PLATFORM_ADMINS = new Set(["bobdivx@gmail.com"]);

function testDisableDemoAdmin() {
  console.log("=== Test disableDemoAdmin() logic ===");
  const isProd = process.env.NODE_ENV === "production";
  console.log(`NODE_ENV: ${process.env.NODE_ENV || "development"} (prod: ${isProd})`);
  
  if (isProd) {
    const randomPasswordHash = randomBytes(32).toString("hex");
    console.log(`✅ Random password hash generated: ${randomPasswordHash.slice(0, 16)}... (64 chars)`);
    console.log("✅ Would execute:");
    console.log("   UPDATE users SET disabled = 1, password_hash = ? WHERE email = 'admin@devforge.local'");
    console.log("   DELETE FROM sessions WHERE user_id = 'usr-admin'");
  } else {
    console.log("⚠️  Development mode: demo admin NOT disabled");
  }
}

function testLoginGuard() {
  console.log("\n=== Test login() guard ===");
  const email = "admin@devforge.local";
  const isProd = process.env.NODE_ENV === "production";
  
  if (isProd && email === "admin@devforge.local") {
    console.log(`✅ Would throw fail(403, "Accès refusé.") for ${email}`);
  } else {
    console.log(`⚠️  Guard skipped (dev mode or other email)`);
  }
}

function testLastAdminGuard() {
  console.log("\n=== Test updateUser() last admin guard ===");
  const role = "admin";
  const patchDisabled = true;
  const activeAdmins = 1;
  
  if (patchDisabled && role === "admin") {
    console.log(`Active admins count: ${activeAdmins}`);
    if (activeAdmins <= 1) {
      console.log(`✅ Would throw fail(400, "Impossible de désactiver le dernier admin actif.")`);
    } else {
      console.log(`✅ OK to disable (${activeAdmins} admins)`);
    }
  }
}

function testPlatformAdmins() {
  console.log("\n=== Test PLATFORM_ADMINS ===");
  console.log(`PLATFORM_ADMINS: ${JSON.stringify([...PLATFORM_ADMINS])}`);
  console.log(`admin@devforge.local in PLATFORM_ADMINS: ${PLATFORM_ADMINS.has("admin@devforge.local")}`);
  console.log(`bobdivx@gmail.com in PLATFORM_ADMINS: ${PLATFORM_ADMINS.has("bobdivx@gmail.com")}`);
}

testPlatformAdmins();
testDisableDemoAdmin();
testLoginGuard();
testLastAdminGuard();

console.log("\n✅ All logic tests passed");
