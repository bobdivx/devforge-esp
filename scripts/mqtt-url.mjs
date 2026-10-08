export function brokerUrl(host, port) {
  const name = String(host || "").trim();
  const number = Number(port) || 1883;
  if (name === "127.0.0.1" || name === "localhost" || name === "::1") return `mqtt://${name}:${number}`;
  if (number === 80) return `ws://${name}/`;
  if (number === 443 || number === 1883) return `wss://${name}/`;
  return `wss://${name}:${number}/`;
}

export function brokerTransport(host) {
  const name = String(host || "").trim();
  if (name === "127.0.0.1" || name === "localhost" || name === "::1") return "tcp";
  return "websocket";
}
