import { spawn } from "node:child_process";
import http from "node:http";
import { existsSync } from "node:fs";
import { handleTursoRequest } from "./turso-api.mjs";
import { loadDotEnv } from "./load-dotenv.mjs";

loadDotEnv();

const port = Number(process.env.PORT || process.env.DFESP_PORT || 8080);
const internalPort = 8787;
const binary = process.env.DFESP_BIN || process.env.VIGIE_BIN || "/app/dfesp";

let rust = null;

if (existsSync(binary)) {
  rust = spawn(binary, [], {
    stdio: "inherit",
    env: {
      ...process.env,
      PORT: String(internalPort),
      DFESP_PORT: String(internalPort),
      DFESP_STATIC: process.env.DFESP_STATIC || "/app/dist",
      DFESP_MQTT_PORT: process.env.DFESP_MQTT_PORT || "1883",
    },
  });
} else {
  console.warn(`Binaire lab introuvable (${binary}) — MQTT lab désactivé, Turso seul.`);
}

function shutdown(code = 0) {
  try {
    rust?.kill("SIGTERM");
  } catch {
    /* already gone */
  }
  process.exit(code);
}

rust?.on("exit", (code) => {
  if (code) shutdown(code);
});
process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));

async function waitForRust() {
  if (!rust) return;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${internalPort}/api/health`, {
        signal: AbortSignal.timeout(1000),
      });
      if (response.ok) return;
    } catch {
      /* starting */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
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
      res.writeHead(incoming.statusCode || 502, incoming.headers);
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

await waitForRust();

const server = http.createServer(async (req, res) => {
  try {
    if (await handleTursoRequest(req, res)) return;
  } catch (err) {
    res.statusCode = err.status || 500;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: err.message || "Erreur serveur." }));
    return;
  }
  proxy(req, res);
});

server.listen(port, "0.0.0.0", () => {
  console.log(`DevForgeESP sur 0.0.0.0:${port}`);
});
