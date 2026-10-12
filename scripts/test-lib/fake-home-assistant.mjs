/**
 * Faux Home Assistant (API REST du config flow ESPHome) pour les tests :
 *   GET/POST /api/config/config_entries/flow, POST/DELETE …/flow/:id,
 *   GET /api/config/config_entries/entry?domain=esphome, POST /api/template.
 * Options : token, deviceKey (clé attendue), reachable (host joignable), discovery (flow zeroconf
 * en attente), entries (entrées existantes), device { name, mac }.
 */
import http from "node:http";

export async function startFakeHomeAssistant(opts = {}) {
  const state = {
    token: opts.token || "ha-token",
    deviceKey: opts.deviceKey,
    reachable: opts.reachable ?? true,
    device: opts.device || { name: "dfesp-radar51", friendlyName: "radar51", mac: "aa:bb:cc:dd:ee:ff" },
    entries: opts.entries || [],
    flows: new Map(),
    calls: [],
    bodies: [],
  };
  let n = 0;
  if (opts.discovery) {
    const id = `disc${++n}`;
    state.flows.set(id, { flow_id: id, handler: "esphome", step_id: "discovery_confirm", context: { source: "zeroconf", unique_id: state.device.mac, title_placeholders: { name: `${state.device.friendlyName} (${state.device.name})` } } });
  }
  const send = (res, code, body) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const form = (f, step_id, errors = {}) => ({ type: "form", flow_id: f.flow_id, handler: "esphome", step_id, errors });
  const srv = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    const url = new URL(req.url, "http://x");
    state.calls.push(`${req.method} ${url.pathname}`);
    state.bodies.push(body);
    if (req.headers.authorization !== `Bearer ${state.token}`) return send(res, 401, { message: "Unauthorized" });
    if (url.pathname === "/api/config/config_entries/entry" && req.method === "GET") return send(res, 200, state.entries);
    if (url.pathname === "/api/config/config_entries/flow" && req.method === "GET") return send(res, 200, [...state.flows.values()]);
    if (url.pathname === "/api/template" && req.method === "POST") {
      const id = String(body.template).match(/config_entry_id\(e\) == '([^']*)'/)?.[1];
      const e = state.entries.find((x) => x.entry_id === id);
      res.writeHead(200, { "content-type": "text/plain" });
      return res.end(e ? `${e.entities ?? 0}|${e.device_id ?? ""}` : "0|");
    }
    if (url.pathname === "/api/config/config_entries/flow" && req.method === "POST") {
      if (body?.handler !== "esphome") return send(res, 400, { message: "Invalid handler specified" });
      const f = { flow_id: `user${++n}`, handler: "esphome", step_id: "user", context: { source: "user" } };
      state.flows.set(f.flow_id, f);
      return send(res, 200, form(f, "user"));
    }
    const m = url.pathname.match(/^\/api\/config\/config_entries\/flow\/([^/]+)$/);
    if (m) {
      const f = state.flows.get(m[1]);
      if (!f) return send(res, 404, { message: "Invalid flow specified" });
      if (req.method === "DELETE") {
        state.flows.delete(f.flow_id);
        return send(res, 200, { message: "ok" });
      }
      const already = () => state.entries.some((e) => e.unique_id === state.device.mac);
      if (f.step_id === "user") {
        if (!state.reachable) return send(res, 200, form(f, "user", { base: "connection_error" }));
        if (already()) {
          state.flows.delete(f.flow_id);
          return send(res, 200, { type: "abort", flow_id: f.flow_id, reason: "already_configured" });
        }
        if ([...state.flows.values()].some((x) => x !== f && x.context.unique_id === state.device.mac)) {
          state.flows.delete(f.flow_id);
          return send(res, 200, { type: "abort", flow_id: f.flow_id, reason: "already_in_progress" });
        }
        f.context.unique_id = state.device.mac;
        f.step_id = "encryption_key";
        return send(res, 200, form(f, "encryption_key"));
      }
      if (f.step_id === "discovery_confirm") {
        f.step_id = "encryption_key";
        return send(res, 200, form(f, "encryption_key"));
      }
      if (f.step_id === "encryption_key") {
        if (body?.noise_psk !== state.deviceKey) return send(res, 200, form(f, "encryption_key", { base: "invalid_psk" }));
        state.flows.delete(f.flow_id);
        const entry = { entry_id: `entry${++n}`, domain: "esphome", title: state.device.friendlyName, unique_id: state.device.mac, state: "loaded", entities: 34, device_id: "dev123" };
        state.entries.push(entry);
        return send(res, 200, { type: "create_entry", flow_id: f.flow_id, title: entry.title, result: { entry_id: entry.entry_id, title: entry.title, domain: "esphome", state: "loaded" } });
      }
    }
    send(res, 404, { message: "not found" });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  return { url, state, close: () => srv.close() };
}
