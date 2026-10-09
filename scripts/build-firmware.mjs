#!/usr/bin/env node
/** Compile et publie les bins. Attend la fin. Usage : npm run firmware:build */
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const job = resolve(here, "firmware-job.mjs");
const result = spawnSync(process.execPath, [job, "--run"], { stdio: "inherit" });
process.exit(result.status ?? 1);
