/** Indique si l'hôte est local. */
export function isLocalHost(host) {
  const name = String(host || "")
    .trim()
    .toLowerCase();
  return name === "127.0.0.1" || name === "localhost" || name === "::1";
}

function isHttpLabPort(port) {
  const number = Number(port) || 1883;
  return number === 80 || number === 8080 || number === 8081 || number === 8787 || number === 3000;
}

/**
 * URL mqtt.js pour joindre le courtier.
 * - TCP : port 1883 (local ou distant clair ESP8266)
 * - WebSocket lab : ports HTTP → ws://host:port/mqtt
 * - WebSocket prod ESP32 : 443/1883 distant → wss://host/
 */
export function brokerUrl(host, port) {
  const name = String(host || "").trim();
  const number = Number(port) || 1883;

  // Lab HTTP : toujours MQTT over WebSocket (même en local)
  if (isHttpLabPort(number)) {
    if (number === 80) return `ws://${name}/mqtt`;
    return `ws://${name}:${number}/mqtt`;
  }

  // TCP MQTT classique
  if (number === 1883 && isLocalHost(name)) {
    return `mqtt://${name}:${number}`;
  }

  // Distant : ESP32 / reverse-proxy TLS
  if (number === 443 || number === 1883) return `wss://${name}/`;
  return `wss://${name}:${number}/`;
}

export function brokerTransport(host, port) {
  const number = Number(port) || 1883;
  if (number === 1883 && isLocalHost(host)) return "tcp";
  return "websocket";
}

/** Options mqtt.js adaptées au transport (sous-protocole WebSocket `mqtt`). */
export function brokerConnectOptions(host, port, extra = {}) {
  const url = brokerUrl(host, port);
  const transport = brokerTransport(host, port);
  const opts = {
    reconnectPeriod: 0,
    connectTimeout: 2500,
    protocolVersion: 4,
    protocolId: "MQTT",
    ...extra,
  };
  if (transport === "websocket" || url.startsWith("ws")) {
    opts.protocol = url.startsWith("wss") ? "wss" : "ws";
  }
  return opts;
}
