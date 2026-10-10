/**
 * Proxy WebSocket pour communication sécurisée HTTPS → ESP HTTP
 * 
 * Résout le problème de contenu mixte :
 * - Client HTTPS (devforge-esp.jeser.app) → Proxy WSS
 * - Proxy → ESP HTTP local (192.168.x.x)
 * 
 * Le proxy tourne côté serveur et fait le pont.
 */

import { WebSocketServer } from "ws";
import http from "node:http";
import { loadDotEnv } from "./load-dotenv.mjs";

loadDotEnv();

const PORT = Number(process.env.ESP_PROXY_PORT) || 8788;

// Stockage des connexions actives
const connections = new Map();

/**
 * Faire une requête HTTP vers l'ESP
 */
async function proxyHttpRequest(espUrl, path, options = {}) {
  const url = new URL(path, espUrl);
  
  try {
    const response = await fetch(url.toString(), {
      ...options,
      signal: AbortSignal.timeout(5000),
    });
    
    const data = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      data,
      headers: Object.fromEntries(response.headers.entries()),
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      error: error.message,
    };
  }
}

/**
 * Créer un tunnel WebSocket vers l'ESP
 */
function createEspWebSocketTunnel(ws, espUrl) {
  const wsUrl = espUrl.replace("http://", "ws://").replace("https://", "ws://");
  
  try {
    // Import dynamique pour éviter les problèmes côté client
    import("ws").then(({ default: WebSocket }) => {
      const espWs = new WebSocket(`${wsUrl}:81/ws/logs`);
      
      espWs.on("open", () => {
        ws.send(JSON.stringify({ type: "connected", message: "Tunnel établi" }));
      });
      
      espWs.on("message", (data) => {
        // Relayer les messages de l'ESP vers le client
        ws.send(data.toString());
      });
      
      espWs.on("error", (error) => {
        ws.send(JSON.stringify({ type: "error", message: error.message }));
      });
      
      espWs.on("close", () => {
        ws.send(JSON.stringify({ type: "disconnected", message: "ESP déconnecté" }));
        ws.close();
      });
      
      // Quand le client se déconnecte, fermer la connexion ESP
      ws.on("close", () => {
        espWs.close();
      });
    });
  } catch (error) {
    ws.send(JSON.stringify({ type: "error", message: error.message }));
  }
}

/**
 * Serveur WebSocket principal
 */
const wss = new WebSocketServer({ port: PORT });

wss.on("connection", (ws, req) => {
  const connId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  connections.set(connId, { ws, espUrl: null, connected: Date.now() });
  
  console.log(`[ESP-Proxy] Nouvelle connexion: ${connId}`);
  
  ws.on("message", async (message) => {
    try {
      const data = JSON.parse(message.toString());
      const conn = connections.get(connId);
      
      if (data.type === "init") {
        // Initialisation : enregistrer l'URL de l'ESP
        conn.espUrl = data.espUrl;
        conn.deviceToken = data.deviceToken;
        console.log(`[ESP-Proxy] Init ${connId} → ${data.espUrl}`);
        ws.send(JSON.stringify({ type: "ready", connId }));
      }
      else if (data.type === "http") {
        // Requête HTTP à proxyfier
        if (!conn.espUrl) {
          ws.send(JSON.stringify({ 
            type: "error", 
            requestId: data.requestId,
            message: "ESP URL not initialized" 
          }));
          return;
        }
        
        const result = await proxyHttpRequest(conn.espUrl, data.path, {
          method: data.method || "GET",
          headers: data.headers || {},
          body: data.body,
        });
        
        ws.send(JSON.stringify({
          type: "http-response",
          requestId: data.requestId,
          ...result,
        }));
      }
      else if (data.type === "ws-tunnel") {
        // Créer un tunnel WebSocket
        if (!conn.espUrl) {
          ws.send(JSON.stringify({ type: "error", message: "ESP URL not initialized" }));
          return;
        }
        createEspWebSocketTunnel(ws, conn.espUrl);
      }
    } catch (error) {
      console.error(`[ESP-Proxy] Erreur message:`, error);
      ws.send(JSON.stringify({ type: "error", message: error.message }));
    }
  });
  
  ws.on("close", () => {
    connections.delete(connId);
    console.log(`[ESP-Proxy] Déconnexion: ${connId}`);
  });
  
  ws.on("error", (error) => {
    console.error(`[ESP-Proxy] Erreur WebSocket:`, error);
  });
});

// Endpoint de santé HTTP
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ 
      ok: true, 
      connections: connections.size,
      uptime: process.uptime(),
    }));
  } else {
    res.writeHead(404);
    res.end();
  }
});

server.listen(PORT + 1, () => {
  console.log(`[ESP-Proxy] Health check: http://localhost:${PORT + 1}/health`);
});

console.log(`[ESP-Proxy] Démarré sur port ${PORT}`);
console.log(`[ESP-Proxy] WebSocket: ws://localhost:${PORT}`);
