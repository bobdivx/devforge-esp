#!/usr/bin/env node
/**
 * Vide les tables esphome_devices et esphome_components
 */

import { ensureTurso, db } from "./turso-store.mjs";

await ensureTurso();
await db().executeMultiple(`
  DELETE FROM esphome_devices;
  DELETE FROM esphome_components;
`);
console.log("✅ Tables vidées (esphome_devices, esphome_components)");
