# DevForgeESP

Console web pour **provisionner, flasher, configurer et piloter** des ESP (ESP32, ESP8266…) — flotte multi-projets / multi-firmwares.

Stack : **Astro + Preact**, Tailwind + DaisyUI, Chart.js, lucide-preact, **Turso**, broker MQTT lab Rust.

## Démarrage

```bash
cp .env.example .env   # renseigner TURSO_AUTH_TOKEN
npm install
npm run dev            # http://0.0.0.0:8080 — MQTT TCP :1883 + WS /mqtt
```

Compte admin seed : `admin@devforge.local` / `Admin123!`

### MQTT (TCP + WebSocket)

| Client | Transport |
|--------|-----------|
| ESP8266 / lab local | TCP `1883` |
| ESP32 distant | WSS `443` (ou port 1883 → tunnel TLS vers `/`) |
| Navigateur / mqtt.js / lab HTTP | `ws://host:8080/mqtt` (sous-protocole `mqtt`) |

Le broker lab Rust accepte les deux ; Docker proxifie les upgrades WebSocket.

## Parcours démo

1. Connexion → **Flotte** → créer un device (`dfesp-…`)
2. **Flash USB** (`/flotte/flash`) ou simulateur :
   ```bash
   node scripts/simulate-telemetry.mjs dfesp-demo
   ```
3. Tuile live → OTA admin (URL HTTPS publique, jamais localhost)

## Firmware

Bins sous `public/firmware/` (+ `esp8266/`). Le site compile tout seul si le sketch est plus récent que le binaire (démarrage, Docker, ou Admin → Firmwares → Compiler). Rebuild manuel :

```bash
npm run firmware:build   # arduino-cli requis
```

Sketch : `firmware/dfesp/dfesp.ino` — protocole série `DFESP {json}`, topics `dfesp/device/{id}/telemetry` et `/cmd`, AP `DFESP-{4}`.

## Docker / DevForge

```bash
docker build -t devforge-esp .
docker run -p 8080:8080 -p 1883:1883 \
  -e TURSO_DATABASE_URL=… -e TURSO_AUTH_TOKEN=… \
  devforge-esp
```

- Web : **8080**
- MQTT lab : **1883** (ESP réels)
- Prod data : **Turso only**

## Architecture

| Couche | Rôle |
|--------|------|
| Turso + scripts Node | Source de vérité devices / auth / ingest MQTT |
| Rust `dfesp` | Broker MQTT lab + `/api/health` |
| Astro islands Preact | UI tuiles (Flotte, Projets, Admin) |
