# 📘 Guide DevForge ESP

Guide pratique pour flasher et configurer un ESP32 avec radar HLK-LD2451.

---

## 🔧 Matériel Requis

- **ESP32 DevKit** (ou compatible)
- **HLK-LD2451** radar mmWave 24GHz
- **Câbles** : 4 fils Dupont femelle-femelle
- **USB** : câble micro-USB ou USB-C selon l'ESP32
- **Ordinateur** : Windows, macOS ou Linux avec Chrome/Edge

---

## 📡 Câblage ESP32 + LD2451

### Connexions

| LD2451 | ESP32 | Description |
|--------|-------|-------------|
| VCC    | 5V    | Alimentation |
| GND    | GND   | Masse |
| TX     | GPIO16 (RX2) | Données radar → ESP |
| RX     | GPIO17 (TX2) | Commandes ESP → radar |

**Important :**
- Le LD2451 TX va sur l'ESP32 RX (GPIO16)
- Le LD2451 RX va sur l'ESP32 TX (GPIO17)
- UART2 à 256000 bauds
- Protocole binaire (pas ASCII)

---

## 🚀 Flash Web Serial (Navigateur)

### 1. Préparer

1. Ouvrir Chrome ou Edge
2. Aller sur `https://devforge-esp.jeser.app/appareils/flash`
3. Se connecter : `admin@devforge.local` / `Admin123!`
4. Brancher l'ESP32 en USB

### 2. Flasher

1. Cliquer "Détecter le port série"
2. Sélectionner le port COM (ex: COM3, /dev/ttyUSB0)
3. Choisir "ESP32" comme carte
4. Cocher "LD2451 Radar" dans les composants
5. Cliquer "Flasher"
6. Attendre ~2 minutes

### 3. Configurer WiFi

**Option A : Portail captif**
1. L'ESP32 crée un réseau WiFi `DFESP-xxxx`
2. S'y connecter depuis le téléphone
3. Saisir SSID et mot de passe du WiFi local
4. L'ESP32 redémarre et se connecte

**Option B : Série USB**
```
DFESP {"cmd":"config","ssid":"MonWiFi","pass":"MonMotDePasse"}
```

### 4. Vérifier

1. Attendre 30 secondes
2. Retourner sur `/appareils`
3. La tuile ESP32 doit apparaître avec statut "online"
4. Cliquer sur la tuile → onglet "Live"
5. Voir les détections radar (X, Y, distance, vitesse)

---

## 🔗 Appairage d'un ESP Déjà Flashé

Si vous avez un ESP32 déjà flashé, connecté en Wi-Fi mais sans identifiant (deviceId vide ou mqtt 127.0.0.1), vous pouvez l'appairer à la console sans reflash.

### Méthode 1 : Via HTTP (IP locale)

1. Trouver l'IP de l'ESP32 sur votre réseau (ex: `10.1.0.60`)
2. Faire un POST à `/api/config` :

```bash
curl -X POST http://10.1.0.60/api/config \
  -d "device_id=mon-esp32" \
  -d "device_token=abcd1234..." \
  -d "mqtt_host=devforge-esp.jeser.app" \
  -d "mqtt_port=1883"
```

L'ESP redémarre avec la nouvelle config et se connecte à la console.

### Méthode 2 : Via Web Serial (USB)

1. Brancher l'ESP en USB
2. Ouvrir le moniteur série à 115200 bauds
3. Envoyer :

```
DFESP {"cmd":"config","device_id":"mon-esp32","device_token":"abcd...","mqtt_host":"devforge-esp.jeser.app","mqtt_port":1883}
```

L'ESP parse `DFESP {...}`, enregistre et redémarre.

---

## 🔄 Mise à Jour OTA

Depuis la tuile ESP32 dans `/appareils` :

1. Cliquer bouton "OTA"
2. Attendre notification "Mise à jour OTA demandée"
3. L'ESP32 télécharge le firmware
4. Redémarre automatiquement
5. Vérifier nouvelle version dans la tuile

**OTA depuis MQTT :**
```json
{
  "cmd": "ota",
  "url": "https://devforge-esp.jeser.app/firmware/dfesp.bin"
}
```

Publier sur : `dfesp/device/{device_id}/cmd`

---

## 📊 Données Radar

### Format MQTT

Publié sur `dfesp/device/{device_id}/telemetry` :

```json
{
  "device_id": "esp32-salon",
  "chip": "esp32",
  "fw": "1.4.0-ld2451",
  "rssi": -45,
  "profile": "generic",
  "metrics": [
    {
      "key": "radar_target_0_x",
      "value": 120,
      "unit": "cm"
    },
    {
      "key": "radar_target_0_y",
      "value": 250,
      "unit": "cm"
    },
    {
      "key": "radar_target_0_distance",
      "value": 275,
      "unit": "cm"
    },
    {
      "key": "radar_target_0_speed",
      "value": 15,
      "unit": "cm/s"
    }
  ]
}
```

### Visualisation

Depuis `/appareils` → cliquer tuile ESP32 → onglet "Radar" :
- Carte 2D avec position des cibles
- Distance, vitesse et angle affichés
- Mise à jour en temps réel

---

## 🛠️ Dépannage

### ESP32 n'apparaît pas dans /appareils

**Causes possibles :**
1. WiFi non configuré → voir section "Configurer WiFi"
2. Pas de connexion MQTT → vérifier broker actif
3. Token révoqué → reconfigurer avec série

**Vérification :**
```bash
# Voir les logs série
screen /dev/ttyUSB0 115200
# ou
cu -l COM3 -s 115200
```

Devrait afficher :
```
DFESP boot
Connexion Wi-Fi
MQTT ouvert
```

### Radar ne détecte rien

**Vérifier :**
1. Câblage (TX/RX inversés ?)
2. Alimentation 5V stable
3. GPIO16/GPIO17 configurés

**Test série :**
```
DFESP {"cmd":"radar"}
```

Devrait retourner :
```json
{"radar":{"targets":1}}
```

### Erreur compilation firmware

**Dépendances :**
```bash
npm run firmware:build
```

Si échec :
```bash
cd /workspace
.tools/arduino-cli core install esp32:esp32
.tools/arduino-cli lib install PubSubClient OneWire DallasTemperature
.tools/arduino-cli compile --fqbn esp32:esp32:esp32 firmware/dfesp
```

---

## 📁 Fichiers Importants

**Firmware :**
- `firmware/dfesp/dfesp.ino` : Code principal ESP32/ESP8266
- `firmware/dfesp/LD2451.h` : Interface radar
- `firmware/dfesp/LD2451.cpp` : Parser protocole binaire
- `public/firmware/dfesp.bin` : Binaire ESP32 compilé (1.1MB)
- `public/firmware/esp8266/dfesp.bin` : Binaire ESP8266 (446KB)

**Web :**
- `web/islands/Fleet.tsx` : Page flotte avec tuiles LiveTile
- `web/islands/RadarView.tsx` : Visualisation 2D radar
- `web/components/LiveTile.tsx` : Composant tuile vivante
- `web/lib/web-serial-flasher.ts` : Flash navigateur

**Backend :**
- `scripts/turso-api.mjs` : API Node.js + relay ESP
- `scripts/firmware-job.mjs` : Compilation auto arduino-cli

---

## 🔐 Sécurité

**Relay ESP (HTTPS → HTTP) :**
- Seulement IP privées : `10.x`, `192.168.x`, `172.16-31.x`, `127.x`
- SSRF bloqué (pas d'IP publiques)
- Endpoint : `POST /api/esp-relay`

**Token Device :**
Chaque ESP32 a un token unique. Commandes MQTT vérifiées :
```json
{
  "cmd": "reboot",
  "token": "secret-device-token"
}
```

Sans token → commande refusée.

---

## 🎯 Prochaines Étapes

1. Ajouter capteurs Dallas DS18B20 (température)
2. Multi-radar (plusieurs LD2451)
3. Home Assistant integration
4. Alertes sur détection de mouvement
5. Export données vers InfluxDB

---

**Version :** 1.4.0-ld2451  
**Build :** 2024-10-10  
**Production :** https://devforge-esp.jeser.app
