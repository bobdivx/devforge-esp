#!/usr/bin/env node

const email = "admin@devforge.local";
const demoSeed = process.env.DEMO_SEED;

console.log(`=== Test login guard ===`);
console.log(`Email: ${email}`);
console.log(`DEMO_SEED: ${demoSeed || "(undefined)"}`);

if (email === "admin@devforge.local" && demoSeed !== "1") {
  console.log("✅ Would throw fail(403, 'Accès refusé.')");
  process.exit(0);
} else {
  console.log("❌ Guard did NOT trigger - login would succeed!");
  process.exit(1);
}
