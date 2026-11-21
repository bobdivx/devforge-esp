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

### Grok Puck (ESP32-S3 AMOLED 1.75)

Page : `/installer/grok-puck` (prod : https://devforge-esp.jeser.app/installer/grok-puck).

Ce firmware est de l’ESP-IDF 5.5 pour la Waveshare ESP32-S3-Touch-AMOLED-1.75
(dépôt `briseteia/grok-puck`), pas de l’ESPHome. **DevForge ESP ne le compile pas.**
Le navigateur charge un manifeste esp-web-tools et écrit `firmware.factory.bin`
(image fusionnée, offset `0`) via Web Serial. La puce détectée doit être un
ESP32-S3, sinon le flash s’arrête avant d’écrire.

Déposer les fichiers produits par `firmware/scripts/export-flash-manifest.sh` :

```
public/firmware/grok-puck/amoled-1.75/manifest.json
public/firmware/grok-puck/amoled-1.75/grok-puck-<version>-<sha git>-<sha256 court>.factory.bin
public/firmware/grok-puck/amoled-1.75/firmware.factory.bin   (même image, nom fixe)
```

Le manifeste pointe vers l’image **versionnée** et donne son `sha256` : chaque publication
a une URL neuve, et le navigateur vérifie l’empreinte avant d’écrire. `scripts/serve.mjs`
sert le manifeste et les noms fixes en `no-store` (navigateur et Cloudflare), les images
versionnées en `immutable`. Supprimer l’image versionnée précédente à chaque publication.

URL par défaut : `/firmware/grok-puck/amoled-1.75/manifest.json`.
Les `parts[].path` relatifs sont résolus à côté du manifeste.
Pour pointer vers un artefact CI ou un autre hôte, au build :

```
PUBLIC_GROK_PUCK_MANIFEST=https://exemple.tld/amoled-1.75/manifest.json
```

Compilation, dans le dépôt Grok Puck (image `espressif/idf:v5.5.5`, pas dans DevForge) :

```bash
idf.py -C firmware set-target esp32s3 build
bash firmware/scripts/export-flash-manifest.sh
```

Sur la page `/installer/grok-puck`, le manifeste affiche le numéro de version du firmware (par exemple « Firmware 0.4.0 »), le sha court et la date de publication. On choisit l’orientation de l’écran (0, 90, 180 ou 270°, **0° par défaut**, confirmé sur le boîtier v2.2) avant le flash. Un seul binaire : les réglages partent ensuite par le port série (protocole `PUCK SET rotation=…`) et sont lus en NVS au démarrage. Le bouton « Appliquer les réglages » permet de les changer plus tard sans reflasher. Aucune clé xAI ne passe par là.

Depuis 0.4.0, le manifeste porte aussi une section `ota` (`path`, `sha256`, `size`) : l’image applicative versionnée (`grok-puck-<version>-<sha7>-<sha8>.app.bin`) que le galet télécharge lui-même (esp_https_ota, sha256 vérifié, retour arrière). L’installeur web l’ignore. Comme les `.factory.bin` versionnés, les `.app.bin` versionnés sont servis en cache immuable ; le manifeste et `firmware.factory.bin` jamais. Attention : l’image fusionnée écrit la zone NVS et efface le Wi-Fi et l’appairage ; pour garder le réglage, flasher les morceaux (voir le README firmware de grok-puck).

## Docker / DevForge

```bash
docker build -t devforge-esp .
docker run -p 8080:8080 -p 1883:1883 \
  -e TURSO_DATABASE_URL=… -e TURSO_AUTH_TOKEN=… \
  -v devforge-esp-build:/app/.platformio \
  devforge-esp
```

- Web : **8080**
- MQTT lab : **1883** (ESP réels)
- Prod data : **Turso only**
- Compilations ESPHome : **monter un volume persistant sur `/app/.platformio`** (voir ci-dessous et `docker-compose.yml`)

### Cache de compilation ESPHome (volume `/app/.platformio`)

Une première compilation ESP32 télécharge les outils ESP-IDF (~2 Go) puis compile le framework
(~1 000 fichiers). Tout est conservé sur le volume, donc les compilations suivantes sont rapides :

| Chemin (dans le volume) | Contenu | Effet |
| --- | --- | --- |
| `/app/.platformio/cache` (`XDG_CACHE_HOME`) | outils ESP-IDF et **ccache commun à tous les appareils** | le framework compilé pour un ESP32 sert aux autres ESP32 |
| `/app/.platformio/esphome-builds/<deviceId>` | dossier de build stable par appareil | recompiler le même appareil est incrémental |
| `/app/.platformio/` (reste) | PlatformIO (ESP8266), verrou de compilation | partagé entre conteneurs blue-green |

- **ccache** est installé dans l'image et activé automatiquement par ESPHome. La clé de cache
  couvre le compilateur (binaire de la toolchain), tous les drapeaux et les en-têtes inclus (`sdkconfig`
  compris) : une autre version d'ESP-IDF, une autre puce ou d'autres options donnent simplement
  un défaut de cache, jamais un mauvais objet. Taille max : `CCACHE_MAXSIZE` (5G par défaut).
- **Adresse des cartes ESPHome** : en Docker, le serveur ne résout souvent pas `<nom>.local`
  (le multicast mDNS ne traverse pas le pont réseau). Quand aucune IP n'est connue, il balaie le
  port 6053 des /24 privés connus (`DFESP_LAN_SUBNETS=10.1.0.0/24`, sinon les /24 des IP déjà vues
  sur les appareils), fait un « hello » natif et ne retient que la carte dont le nom ESPHome
  correspond ; l'IP trouvée est enregistrée. `DFESP_LAN_SCAN=0` désactive ce balayage. L'IP peut
  aussi être saisie dans Réglages (lien direct depuis le message « Adresse inconnue »).
- **Préchauffage** : le serveur compile en arrière-plan (`nice 19`) un YAML minimal pour chaque
  couple **puce + framework** (Arduino ou ESP-IDF) **utilisé par vos appareils**, d'après leur YAML
  ESPHome (`esp32.board` / `variant`, `framework.type`, ESP-IDF si absent) ou la carte choisie au
  flash. Sans appareil : ESP32 en Arduino seulement. La liste est recalculée à chaque démarrage
  (une puce qu'aucun appareil n'utilise n'est plus préparée) ; créer ou flasher un appareil sur une
  puce encore inconnue la met en file. Une compilation réussie marque aussi sa puce comme prête.
  Le préchauffage passe par le verrou de compilation et s'interrompt dès qu'un utilisateur lance une
  compilation (prioritaire), puis reprend. Admin → **Préparer les outils** montre chaque puce et
  pourquoi elle est préparée (« utilisée par radar50, radar51 »).
  Variables : `DFESP_PREWARM=0` (désactiver), `DFESP_PREWARM_TARGETS=esp32,esp32c3:esp-idf`
  (liste imposée, prioritaire ; framework Arduino par défaut).
- Les fichiers générés qui contiennent les secrets (main.cpp avec le Wi-Fi, la clé API et le mot
  de passe OTA, les binaires et l'ELF) sont supprimés après chaque compilation : seul main.cpp est
  recompilé la fois suivante.
- Prévoir **~3 Go** (outils) + **~1,5 Go par couple puce/framework préparé** (ccache) + **~300 Mo par appareil**.
  Les dossiers d'appareils supprimés, ou sans compilation depuis 60 jours, sont purgés au démarrage.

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

## Modèles d'affichage par type de périphérique

Les onglets **Live** et **Données** d'une carte ESPHome ne contiennent aucun code propre à un capteur :
`web/lib/device-templates.ts` contient un registre `TEMPLATES` ; chaque entrée décrit une classe de
périphérique, la façon de la reconnaître et le rendu à utiliser (`web/islands/DeviceTemplates.tsx`).

| Classe | Reconnue par | Rendu |
| --- | --- | --- |
| `radar` (héros) | plateformes `ld2450`, `ld2451`, `ld2410`, `ld2412`… dans le YAML ; entités « Cible n », « LD24xx », présence | plan radar animé + présence / nombre de cibles |
| `climate` | `temperature`, `humidity`, `pressure`, °C, hPa | jauges |
| `air` | `carbon_dioxide`, `pm25`, `pm10`, `volatile_organic_compounds`, ppm, µg/m³ | jauges colorées (bon / moyen / mauvais) |
| `energy` | `power`, `energy`, `voltage`, `current`, W, kWh, V, A | jauges |
| `light` | domaine `light` | interrupteur + luminosité |
| `switch` | domaines `switch`, `fan`, `lock` | gros toggles |
| `cover` | domaines `cover`, `valve` | position + ouvrir / stop / fermer |
| `binary` | domaine `binary_sensor` | pastilles ouvert/fermé, détecté/rien |
| `level` | `distance`, `volume`, `moisture`, « niveau », mm/cm/m/L | barre de niveau |
| `generic` (repli) | tout le reste | une tuile par entité |

Un appareil combine plusieurs modèles : chaque entité va au **premier** modèle du registre qui la
revendique (le radar est rendu en premier). Les entités de santé (RSSI, IP, uptime, version,
`entity_category` diagnostic/config) ne vont jamais dans Live : section « Santé » repliée. Les entités
du mode diagnostic (« Diag … » : lectures GPIO, auto-détection UART) ne s'affichent que dans Dépannage.

**Ajouter un type** = une entrée dans `TEMPLATES` :

```ts
{ id: "soil", titleKey: "deviceTemplates.soil", view: "gauges",
  match: (e) => e.domain === "sensor" && /sol|soil/.test(e.name.toLowerCase()) },
```

plus la clé `deviceTemplates.soil` dans `web/i18n/fr.ts` et `en.ts`. Si aucun rendu existant ne convient,
ajouter un cas à `renderView` dans `DeviceTemplates.tsx`. Tests : `scripts/test-device-templates.mjs`.

### Mobile

`npm run test:mobile` ouvre chaque onglet de la fiche et les pages principales à 375 px (FR et EN) sur une
base jetable et une fausse carte ESPHome, et échoue si un élément déborde horizontalement (sauté sans
Chrome ni `dist/`). `npm run shots:mobile` produit les captures 375 et 414 px dans `artifacts/mobile/`.
