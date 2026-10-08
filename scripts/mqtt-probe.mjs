import mqtt from "mqtt";
import { brokerConnectOptions, brokerTransport, brokerUrl } from "./mqtt-url.mjs";

const CACHE_MS = 12000;

let cached = null;
let cachedKey = "";
let cachedAt = 0;
let pending = null;
let pendingKey = "";
let generation = 0;

export function probeMqtt(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const url = brokerUrl(host, port);
    const client = mqtt.connect(
      url,
      brokerConnectOptions(host, port, {
        connectTimeout: timeoutMs,
        reconnectPeriod: 0,
        clientId: `dfesp-probe-${Math.random().toString(16).slice(2, 8)}`,
      }),
    );
    let settled = false;
    const finish = (up, state) => {
      if (settled) return;
      settled = true;
      client.end(true);
      resolve({
        mqtt: up,
        state,
        transport: brokerTransport(host, port),
        url,
      });
    };
    const timer = setTimeout(() => finish(false, "unreachable"), timeoutMs + 400);
    client.on("connect", () => {
      clearTimeout(timer);
      finish(true, "up");
    });
    client.on("error", (error) => {
      clearTimeout(timer);
      const refused = String(error?.message || "").startsWith("Connection refused");
      finish(false, refused ? "down" : "unreachable");
    });
  });
}

export function forgetMqttStatus() {
  generation += 1;
  cached = null;
  cachedKey = "";
  cachedAt = 0;
}

export function mqttStatus(host, port, options = {}) {
  const fresh = Boolean(options.fresh);
  const timeoutMs = Number(options.timeoutMs) || 2500;
  const key = `${host}:${port}`;
  const now = Date.now();
  if (!fresh && cached && cachedKey === key && now - cachedAt < CACHE_MS) return Promise.resolve(cached);
  if (!fresh && pending && pendingKey === key) return pending;
  const stamp = generation;
  const run = probeMqtt(host, port, timeoutMs).then((status) => {
    if (stamp === generation) {
      cached = status;
      cachedKey = key;
      cachedAt = Date.now();
    }
    return status;
  });
  if (fresh) return run;
  pendingKey = key;
  pending = run.finally(() => {
    if (pendingKey === key) {
      pending = null;
      pendingKey = "";
    }
  });
  return pending;
}
