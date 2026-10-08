#!/usr/bin/env node
/** Publie une télémétrie générique de démo sur le broker MQTT local. */
import mqtt from "mqtt";
import { loadDotEnv } from "./load-dotenv.mjs";

loadDotEnv();

const deviceId = process.argv[2] || "dfesp-demo";
const host = process.env.DFESP_MQTT_HOST || "127.0.0.1";
const port = Number(process.env.DFESP_MQTT_PORT || 1883);
const topic = `dfesp/device/${deviceId}/telemetry`;
const payload = {
  device_id: deviceId,
  chip: "esp32",
  fw: "1.0.0",
  rssi: -54,
  profile: "multi_sensor",
  metrics: [
    { key: "temp_c", value: 21.4, unit: "°C" },
    { key: "humidity", value: 48, unit: "%" },
  ],
  events: [{ key: "boot", value: "ok" }],
};

const client = mqtt.connect(`mqtt://${host}:${port}`, {
  connectTimeout: 3000,
  reconnectPeriod: 0,
  clientId: `dfesp-sim-${Date.now()}`,
});

client.on("connect", () => {
  client.publish(topic, JSON.stringify(payload), { qos: 0 }, (err) => {
    if (err) console.error(err);
    else console.log("Publié", topic, payload);
    client.end(true);
  });
});

client.on("error", (err) => {
  console.error("MQTT:", err.message);
  process.exit(1);
});
