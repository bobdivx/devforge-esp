#!/usr/bin/env node
/**
 * Garde-fou (lancé avant chaque build) : aucun lien interne vers les anciennes pages
 * /projets, /flotte ou /nouveau dans web/. Elles ne vivent plus que comme redirections 301
 * (scripts/legacy-redirects.mjs) ; les liens doivent mener vers /prod, /lab ou /appareils.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const web = join(root, "web");
// Chaîne qui commence par l'ancienne route : "…", '…', `…` ou url(…) / href=…
const OLD = /(["'`(=])\/(projets|flotte|nouveau)(?=[/"'`?#)\s]|$)/;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(astro|tsx?|jsx?|mjs|css|html|md)$/.test(name)) yield path;
  }
}

const hits = [];
for (const file of files(web)) {
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((line, i) => {
      if (OLD.test(line)) hits.push(`${relative(root, file)}:${i + 1}: ${line.trim()}`);
    });
}

if (hits.length) {
  console.error(`Liens vers d'anciennes pages (/projets, /flotte, /nouveau) dans web/ :\n${hits.join("\n")}`);
  process.exit(1);
}
console.log("Liens internes : aucun lien vers /projets, /flotte ou /nouveau dans web/.");
