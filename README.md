# DevForge ESP

Console web moderne pour **flasher, configurer et piloter** des ESP32/ESP8266 — flotte IoT temps réel avec radar HLK-LD2451.

**Stack :** Astro + Preact, Tailwind + DaisyUI, Turso, MQTT broker Rust, arduino-cli

**Production :** https://devforge-esp.jeser.app

## ⚡ Démarrage Rapide

```bash
cp .env.example .env   # Configurer TURSO_AUTH_TOKEN
npm install
npm run dev            # http://localhost:8080
```

**Compte admin :** `admin@devforge.local` / `Admin123!`

## 📚 Documentation

Voir **[docs/GUIDE.md](docs/GUIDE.md)** pour :
- Flash ESP32 + radar LD2451 via navigateur
- Câblage GPIO16/GPIO17
- Configuration WiFi
- OTA firmware
- Dépannage

### MQTT (TCP + WebSocket)

| Client | Transport |
|--------|-----------|
| ESP8266 / lab local | TCP `1883` |
| ESP32 distant | WSS `443` (ou port 1883 → tunnel TLS vers `/`) |
| Navigateur / mqtt.js / lab HTTP | `ws://host:8080/mqtt` (sous-protocole `mqtt`) |

Le broker lab Rust accepte les deux ; Docker proxifie les upgrades WebSocket.

## Parcours démo

1. Connexion → **Flotte** → créer un device (`dfesp-…`)
2. **Flash USB** (`/appareils/flash`) ou simulateur :
   ```bash
   node scripts/simulate-telemetry.mjs dfesp-demo
   ```
3. Tuile live → OTA admin (URL HTTPS publique, jamais localhost)

## 🔧 Firmware

**Binaires :** `public/firmware/dfesp.bin` (ESP32 1.1MB) + `esp8266/dfesp.bin` (446KB)

**Compilation :**
```bash
npm run firmware:build   # Utilise arduino-cli
```

**Fonctionnalités :**
- ✅ ESP32 + ESP8266
- ✅ Radar HLK-LD2451 (ESP32 uniquement, UART2 256000 bauds)
- ✅ Capteurs Dallas DS18B20
- ✅ MQTT over TLS + WebSocket
- ✅ OTA HTTPS
- ✅ Portail captif WiFi
- ✅ API JSON via HTTP local

**Version actuelle :** `1.4.0-ld2451`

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

## 📚 Catalogue ESPHome

DevForge ESP intègre le catalogue [esphome-devices](https://github.com/esphome/esphome-devices) (786+ appareils du commerce).

**Licence :** GPL-3.0 (configurations esphome-devices uniquement, voir [LICENSE-ESPHOME.txt](public/LICENSE-ESPHOME.txt))

Chaque fiche du catalogue inclut :
- Attribution et lien vers la source esphome-devices
- Configuration YAML prête à compiler
- Bouton "Créer depuis ce modèle"

## 🏗️ Architecture

| Composant | Description |
|-----------|-------------|
| **Web** | Astro static + Preact islands |
| **Backend** | Node.js API (`scripts/turso-api.mjs`) |
| **Database** | Turso (SQLite edge) |
| **MQTT** | Broker Rust lab (TCP 1883 + WS) |
| **Firmware** | C++ Arduino (ESP32/ESP8266) |

**UX :**
- LiveTile : tuiles animées temps réel (statut online, RSSI, sparklines)
- Toast : notifications système
- EmptyState : états vides illustrés
- Web Serial : flash ESP32 direct navigateur
