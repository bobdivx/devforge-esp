import { spawn } from "node:child_process";
import http from "node:http";
import { existsSync } from "node:fs";
import { handleTursoRequest } from "./turso-api.mjs";
import { handleLegacyRedirect } from "./legacy-redirects.mjs";
import { loadDotEnv } from "./load-dotenv.mjs";

loadDotEnv();

// Firmware auto-build disabled in production (use pre-built binaries from Docker build)
// import("./firmware-job.mjs")
//   .then(({ startFirmwareBuild, firmwareStatus }) => {
//     if (firmwareStatus().stale) {
//       console.log("Binaire firmware périmé — compilation lancée.");
//       startFirmwareBuild();
//     }
//   })
//   .catch((err) => console.warn("Compilation firmware ignorée:", err instanceof Error ? err.message : err));

function staticRoot() {
  const base = process.env.DFESP_STATIC || "/app/dist";
  const client = `${base}/client`;
  if (existsSync(`${client}/index.html`) || existsSync(`${client}/accueil/index.html`) || existsSync(`${client}/accueil.html`)) {
    return client;
  }
  return base;
}

const port = Number(process.env.PORT || process.env.DFESP_PORT || 8080);
const internalPort = 8787;
const binary = process.env.DFESP_BIN || process.env.VIGIE_BIN || "/app/dfesp";
const staticDir = staticRoot();

let rust = null;

if (existsSync(binary)) {
  rust = spawn(binary, [], {
    stdio: "inherit",
    env: {
      ...process.env,
      PORT: String(internalPort),
      DFESP_PORT: String(internalPort),
      DFESP_STATIC: staticDir,
      DFESP_MQTT_PORT: process.env.DFESP_MQTT_PORT || "1883",
    },
  });
} else {
  console.warn(`Binaire lab introuvable (${binary}) — MQTT lab désactivé, Turso seul.`);
}

// Compilateur ESPHome chargé au démarrage : il nettoie tout de suite les jobs orphelins d'un
// conteneur précédent (blue-green) et les verrous abandonnés.
const compilerModule = import("./esphome-compiler.mjs").catch((err) => {
  console.warn("Compilateur ESPHome indisponible:", err instanceof Error ? err.message : err);
  return null;
});

let stopping = false;
/**
 * Arrêt gracieux (SIGTERM du déploiement) : les compilations en cours sont arrêtées et marquées
 * « Interrompu par une mise à jour de l'application », le verrou est libéré, puis on quitte.
 * Borné à ~7 s : Docker envoie SIGKILL 10 s après SIGTERM par défaut.
 */
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  try {
    const compiler = await Promise.race([compilerModule, new Promise((r) => setTimeout(() => r(null), 1000))]);
    if (compiler) {
      const stopped = await compiler.shutdownCompiler(undefined, 6000);
      if (stopped) console.log(`⏹️  ${stopped} compilation(s) interrompue(s) proprement avant l'arrêt.`);
    }
  } catch (err) {
    console.error("Arrêt du compilateur:", err instanceof Error ? err.message : err);
  }
  try {
    rust?.kill("SIGTERM");
  } catch {
    /* already gone */
  }
  process.exit(code);
}

rust?.on("exit", (code) => {
  if (code) void shutdown(code);
});
process.on("SIGTERM", () => void shutdown(0));
process.on("SIGINT", () => void shutdown(0));

function httpGet(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ statusCode: res.statusCode, body: data }));
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      reject(new Error('timeout'));
    });
  });
}

async function waitForRust() {
  if (!rust) return;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const res = await httpGet(`http://127.0.0.1:${internalPort}/api/health`, 1000);
      if (res.statusCode === 200) return;
    } catch (_) {
      /* starting */
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  console.warn("Service lab interne ne répond pas — poursuite Turso.");
}

function proxy(req, res) {
  if (!rust) {
    res.statusCode = 502;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Service lab indisponible." }));
    return;
  }
  const headers = { ...req.headers, host: req.headers.host || `127.0.0.1:${port}` };
  const upstream = http.request(
    { hostname: "127.0.0.1", port: internalPort, path: req.url, method: req.method, headers },
    (incoming) => {
      const cacheHeaders = {};
      const path = req.url || "";
      if (path.match(/\/_astro\/[^/]+\.[a-f0-9]{8,}\.(js|css|woff2?)$/i)) {
        cacheHeaders["cache-control"] = "public, max-age=31536000, immutable";
      } else if (path.startsWith("/firmware/")) {
        const bare = path.split("?")[0];
        if (/\/[^/]+-[0-9a-f]{7,}-[0-9a-f]{8}\.(factory|app)\.bin$/i.test(bare)) {
          // Image versionnée (version-sha-sha256) : son contenu ne change jamais.
          cacheHeaders["cache-control"] = "public, max-age=31536000, immutable";
        } else {
          // Manifeste et noms fixes (firmware.factory.bin) : toujours revalider, jamais en cache
          // navigateur ni CDN. Pas d'ETag fabriqué sur la taille (deux images de même taille
          // seraient confondues) : celui du serveur interne est conservé.
          cacheHeaders["cache-control"] = "no-store, no-cache, must-revalidate, max-age=0";
          cacheHeaders["cdn-cache-control"] = "no-store";
          cacheHeaders["cloudflare-cdn-cache-control"] = "no-store";
        }
      } else if (path.match(/\.(html?|json)$/i) || path === "/" || !path.includes(".")) {
        cacheHeaders["cache-control"] = "no-cache";
      }
      res.writeHead(incoming.statusCode || 502, { ...incoming.headers, ...cacheHeaders });
      incoming.pipe(res);
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) {
      res.statusCode = 502;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "Service indisponible." }));
    }
  });
  req.pipe(upstream);
}

/** Proxy WebSocket (MQTT over WS inclus) vers le broker lab Rust. */
function proxyUpgrade(req, socket, head) {
  if (!rust) {
    socket.destroy();
    return;
  }
  const upstream = http.request({
    hostname: "127.0.0.1",
    port: internalPort,
    path: req.url,
    method: req.method,
    headers: req.headers,
  });
  upstream.on("upgrade", (incoming, proxySocket, proxyHead) => {
    let raw = `HTTP/1.1 ${incoming.statusCode} ${incoming.statusMessage}\r\n`;
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (Array.isArray(value)) {
        for (const item of value) raw += `${name}: ${item}\r\n`;
      } else if (value != null) raw += `${name}: ${value}\r\n`;
    }
    socket.write(`${raw}\r\n`);
    if (proxyHead.length) socket.write(proxyHead);
    if (head.length) proxySocket.write(head);
    proxySocket.pipe(socket);
    socket.pipe(proxySocket);
  });
  upstream.on("error", () => socket.destroy());
  upstream.end();
}

await waitForRust();

// Présence des cartes ESPHome par sonde du port 6053 (remplace le heartbeat HTTPS bloquant).
import("./esphome-presence.mjs")
  .then(({ startEsphomePresence }) => startEsphomePresence())
  .catch((err) => console.warn("Présence ESPHome indisponible:", err instanceof Error ? err.message : err));

const server = http.createServer(async (req, res) => {
  res.setHeader("Permissions-Policy", "serial=(self), usb=(self)");
  if (handleLegacyRedirect(req, res)) return;
  try {
    if (await handleTursoRequest(req, res)) return;
  } catch (err) {
    console.error(`[serve.mjs] Turso error ${req.url}:`, err.message || err);
    res.statusCode = err.status || 500;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: err.message || "Erreur serveur." }));
    return;
  }
  proxy(req, res);
});

server.on("upgrade", (req, socket, head) => {
  proxyUpgrade(req, socket, head);
});

server.listen(port, "0.0.0.0", () => {
  console.log(`DevForgeESP sur 0.0.0.0:${port} (statique ${staticDir})`);
});
