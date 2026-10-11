#!/usr/bin/env node
/**
 * Fausse carte ESPHome : serveur de l'API native (TCP), en clair ou chiffré Noise
 * (Noise_NNpsk0_25519_ChaChaPoly_SHA256, côté répondeur), pour tester le client serveur
 * et générer les onglets Live / Données / Logs / Réglages sans vraie carte.
 *   node scripts/test-lib/fake-esphome-device.mjs [port] [clé base64]
 */
import net from "node:net";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { pb, id_to_type } = require("@2colors/esphome-native-api/lib/utils/messages.js");
const createNoise = require("@richardhopton/noise-c.wasm");
const { varuint_to_bytes, recv_varuint } = require("@2colors/esphome-native-api/lib/utils/index.js");

const ENTITIES = [
  { type: "Sensor", objectId: "radar_distance", name: "Distance cible", unit: "m", decimals: 2, deviceClass: "distance", value: () => 2.5 + Math.sin(Date.now() / 4000) * 1.5 },
  { type: "Sensor", objectId: "radar_angle", name: "Angle cible", unit: "°", decimals: 0, value: () => Math.round(Math.sin(Date.now() / 7000) * 40) },
  { type: "Sensor", objectId: "radar_speed", name: "Vitesse cible", unit: "km/h", decimals: 1, deviceClass: "speed", value: () => Math.abs(Math.cos(Date.now() / 3000) * 6) },
  { type: "Sensor", objectId: "temperature", name: "Température", unit: "°C", decimals: 1, deviceClass: "temperature", value: () => 21 + Math.sin(Date.now() / 20000) },
  { type: "Sensor", objectId: "wifi_signal", name: "Signal Wi-Fi", unit: "dBm", decimals: 0, deviceClass: "signal_strength", category: 2, value: () => -55 - Math.round(Math.random() * 6) },
  { type: "BinarySensor", objectId: "presence", name: "Présence", deviceClass: "occupancy", value: () => Math.sin(Date.now() / 4000) > -0.6 },
  { type: "Switch", objectId: "relay", name: "Relais", state: false },
  { type: "Light", objectId: "status_led", name: "LED d’état", state: true, brightness: 0.6 },
  { type: "Number", objectId: "max_distance", name: "Distance max", unit: "m", min: 1, max: 10, step: 0.5, category: 1, state: 8 },
  { type: "Select", objectId: "sensitivity", name: "Sensibilité", options: ["Basse", "Normale", "Haute"], category: 1, state: "Normale" },
  { type: "Button", objectId: "restart", name: "Redémarrer", category: 1 },
  { type: "TextSensor", objectId: "ip_address", name: "Adresse IP", category: 2, value: () => "10.1.0.77" },
];
ENTITIES.forEach((e, i) => (e.key = 1000 + i));

function listMessage(e) {
  const m = new pb[`ListEntities${e.type}Response`]();
  m.setObjectId(e.objectId);
  m.setKey(e.key);
  m.setName(e.name);
  if (e.category && m.setEntityCategory) m.setEntityCategory(e.category);
  if (e.disabled && m.setDisabledByDefault) m.setDisabledByDefault(true);
  if (e.unit && m.setUnitOfMeasurement) m.setUnitOfMeasurement(e.unit);
  if (e.decimals != null && m.setAccuracyDecimals) m.setAccuracyDecimals(e.decimals);
  if (e.deviceClass && m.setDeviceClass) m.setDeviceClass(e.deviceClass);
  if (e.type === "Sensor") m.setStateClass(1);
  if (e.type === "Number") {
    m.setMinValue(e.min);
    m.setMaxValue(e.max);
    m.setStep(e.step);
  }
  if (e.type === "Select") m.setOptionsList(e.options);
  if (e.type === "Light") m.setLegacySupportsBrightness(true);
  return m;
}

function stateMessage(e) {
  if (e.type === "Button") return null;
  const m = new pb[`${e.type}StateResponse`]();
  m.setKey(e.key);
  if (e.type === "Sensor") m.setState(e.value());
  else if (e.type === "BinarySensor") m.setState(e.value());
  else if (e.type === "TextSensor") m.setState(e.value());
  else if (e.type === "Light") {
    m.setState(e.state);
    m.setBrightness(e.brightness);
    m.setColorMode(3);
  } else m.setState(e.state);
  return m;
}

/**
 * `entities` : liste propre (même forme qu'ENTITIES, clés attribuées si absentes) ;
 * `bootLogs` : lignes envoyées à l'abonnement aux logs ; `periodicLog()` : ligne toutes les 2 s.
 */
export function startFakeDevice({
  port = 6053,
  host = process.env.FAKE_HOST || "127.0.0.1",
  encryptionKey = "",
  name = "fausse-carte",
  entities = ENTITIES,
  bootLogs = [[3, "[I][app:100]: Fausse carte prête"]],
  periodicLog = () => [5, `[D][ld2451:120]: cible à ${ENTITIES[0].value().toFixed(2)} m`],
} = {}) {
  entities.forEach((e, i) => (e.key ??= 2000 + i));
  const server = net.createServer(async (socket) => {
    let buffer = Buffer.alloc(0);
    let noise = null;
    let hs = null;
    let enc = null;
    let dec = null;
    let stage = encryptionKey ? "hello" : "ready";
    let timers = [];
    const raw = (frame) => socket.write(Buffer.from([1, (frame.length >> 8) & 255, frame.length & 255, ...frame]));
    const send = (message) => {
      if (!message || socket.destroyed) return;
      const body = message.serializeBinary();
      const id = Number(message.constructor.id);
      if (encryptionKey) {
        raw(enc.EncryptWithAd([], new Uint8Array([(id >> 8) & 255, id & 255, (body.length >> 8) & 255, body.length & 255, ...body])));
      } else socket.write(Buffer.from([0, ...varuint_to_bytes(body.length), ...varuint_to_bytes(id), ...body]));
    };
    const log = (level, text) => {
      const m = new pb.SubscribeLogsResponse();
      m.setLevel(level);
      m.setMessage(Buffer.from(text));
      send(m);
    };
    const handle = (type, msg) => {
      switch (type) {
        case "HelloRequest": {
          const r = new pb.HelloResponse();
          r.setApiVersionMajor(1);
          r.setApiVersionMinor(12);
          r.setServerInfo("fausse carte DevForge");
          r.setName(name);
          return send(r);
        }
        case "AuthenticationRequest":
          return send(new pb.AuthenticationResponse());
        case "PingRequest":
          return send(new pb.PingResponse());
        case "DisconnectRequest":
          send(new pb.DisconnectResponse());
          return socket.end();
        case "DeviceInfoRequest": {
          const r = new pb.DeviceInfoResponse();
          r.setName(name);
          r.setFriendlyName("Fausse carte radar");
          r.setMacAddress("AA:BB:CC:DD:EE:FF");
          r.setEsphomeVersion("2026.9.0");
          r.setModel("esp32dev");
          r.setManufacturer("Espressif");
          r.setApiEncryptionSupported(Boolean(encryptionKey));
          return send(r);
        }
        case "ListEntitiesRequest":
          for (const e of entities) send(listMessage(e));
          return send(new pb.ListEntitiesDoneResponse());
        case "SubscribeStatesRequest":
          for (const e of entities) send(stateMessage(e));
          timers.push(setInterval(() => entities.filter((e) => e.value).forEach((e) => send(stateMessage(e))), 1000));
          return;
        case "SubscribeLogsRequest":
          for (const [level, text] of bootLogs) log(level, text);
          timers.push(
            setInterval(() => {
              const line = periodicLog();
              if (line) log(line[0], line[1]);
            }, 2000),
          );
          return;
        case "SwitchCommandRequest":
        case "NumberCommandRequest":
        case "SelectCommandRequest":
        case "LightCommandRequest":
        case "ButtonCommandRequest": {
          const o = msg.toObject();
          const e = entities.find((x) => x.key === o.key);
          if (!e) return;
          if (type === "ButtonCommandRequest") return log(3, `[I][button:020]: ${e.name} pressé`);
          if (type === "LightCommandRequest") {
            if (o.hasState) e.state = o.state;
            if (o.hasBrightness) e.brightness = o.brightness;
          } else e.state = o.state;
          log(3, `[I][api:300]: ${e.name} → ${JSON.stringify(e.state)}`);
          return send(stateMessage(e));
        }
        default:
          return;
      }
    };
    const onPlain = () => {
      while (buffer.length >= 3) {
        let off = 0;
        const next = () => (off < buffer.length ? buffer[off++] : null);
        if (next() !== 0) return socket.destroy();
        const len = recv_varuint(next);
        const id = recv_varuint(next);
        if (len == null || id == null || off + len > buffer.length) return;
        const type = id_to_type[id];
        const body = buffer.subarray(off, off + len);
        buffer = buffer.subarray(off + len);
        if (type) handle(type, pb[type].deserializeBinary(body));
      }
    };
    const onNoise = () => {
      while (buffer.length >= 3) {
        if (buffer[0] !== 1) return socket.destroy();
        const end = 3 + ((buffer[1] << 8) | buffer[2]);
        if (buffer.length < end) return;
        const frame = buffer.subarray(3, end);
        buffer = buffer.subarray(end);
        if (stage === "hello") {
          // Hello du client (trame vide) → ServerHello : protocole 1 + nom + MAC.
          raw(Buffer.from([1, ...Buffer.from(name), 0, ...Buffer.from("aabbccddeeff"), 0]));
          stage = "handshake";
        } else if (stage === "handshake") {
          try {
            hs.ReadMessage(new Uint8Array(frame.subarray(1)), false);
            const reply = hs.WriteMessage();
            [enc, dec] = hs.Split();
            raw(Buffer.from([0, ...reply]));
            stage = "ready";
          } catch {
            raw(Buffer.from([1, ...Buffer.from("Handshake MAC failure")]));
            socket.end();
          }
        } else {
          const plain = Buffer.from(dec.DecryptWithAd([], new Uint8Array(frame)));
          const id = (plain[0] << 8) | plain[1];
          const len = (plain[2] << 8) | plain[3];
          const type = id_to_type[id];
          if (type) handle(type, pb[type].deserializeBinary(plain.subarray(4, 4 + len)));
        }
      }
    };
    if (encryptionKey) {
      noise = await new Promise((r) => createNoise(r));
      hs = noise.HandshakeState("Noise_NNpsk0_25519_ChaChaPoly_SHA256", noise.constants.NOISE_ROLE_RESPONDER);
      hs.Initialize(new Uint8Array(Buffer.from("NoiseAPIInit\x00\x00")), null, null, new Uint8Array(Buffer.from(encryptionKey, "base64")));
    }
    socket.on("data", (d) => {
      buffer = Buffer.concat([buffer, d]);
      try {
        encryptionKey ? onNoise() : onPlain();
      } catch {
        socket.destroy();
      }
    });
    const stop = () => timers.forEach(clearInterval);
    socket.on("close", stop);
    socket.on("error", stop);
  });
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] || 6053);
  await startFakeDevice({ port, encryptionKey: process.argv[3] || "" });
  console.log(`Fausse carte ESPHome sur 127.0.0.1:${port}${process.argv[3] ? " (Noise)" : ""}`);
}
