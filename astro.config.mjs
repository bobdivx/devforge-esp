import { defineConfig } from "astro/config";
import preact from "@astrojs/preact";
import tailwindcss from "@tailwindcss/vite";
import { tursoApiPlugin } from "./scripts/turso-api.mjs";

function tursoPath(url = "") {
  const path = url.split("?", 1)[0];
  return (
    path === "/api/health" ||
    path === "/api/setup" ||
    path === "/api/setup/admin" ||
    path === "/api/session" ||
    path === "/api/auth/login" ||
    path === "/api/auth/logout" ||
    path === "/api/auth/signup" ||
    path === "/api/admin/devices" ||
    path.startsWith("/api/admin/devices/") ||
    path === "/api/admin/settings" ||
    path === "/api/admin/mqtt-test" ||
    path === "/api/admin/firmwares" ||
    path.startsWith("/api/admin/firmwares/") ||
    path === "/api/admin/users" ||
    path.startsWith("/api/admin/users/") ||
    path === "/api/projects" ||
    path.startsWith("/api/projects/") ||
    path === "/api/devices" ||
    path.startsWith("/api/devices/") ||
    path === "/api/fleet/stats" ||
    path === "/api/wifi-networks" ||
    path === "/api/admin/wifi-secrets" ||
    path.startsWith("/api/admin/wifi-secrets/") ||
    path.startsWith("/api/esphome/")
  );
}

const apiProxy = {
  "/api": {
    target: "http://127.0.0.1:8787",
    ws: true,
    changeOrigin: true,
    bypass(req) {
      if (tursoPath(req.url)) return req.url;
    },
  },
  // MQTT over WebSocket (lab Rust) — ESP32 / mqtt.js
  "/mqtt": {
    target: "http://127.0.0.1:8787",
    ws: true,
    changeOrigin: true,
  },
};

function ignoreWatch(path) {
  const n = String(path).replaceAll("\\", "/");
  return (
    n.includes("/backend/") ||
    n.startsWith("backend/") ||
    n.includes("/node_modules/") ||
    n.includes("/dist/") ||
    n.endsWith(".db") ||
    n.includes(".db-")
  );
}

export default defineConfig({
  srcDir: "./web",
  publicDir: "./public",
  outDir: "./dist",
  server: {
    host: "0.0.0.0",
    port: 8080,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 8081,
    strictPort: true,
  },
  integrations: [preact()],
  vite: {
    plugins: [tursoApiPlugin(), tailwindcss()],
    server: {
      proxy: apiProxy,
      watch: { ignored: ignoreWatch },
    },
    preview: { proxy: apiProxy },
  },
});
