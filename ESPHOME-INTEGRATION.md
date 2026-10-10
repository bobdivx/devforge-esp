# ESPHome Integration Architecture

## Vue d'ensemble

DevForge ESP devient **hybride** :
- **Mode Simple** : firmware dfesp.bin (actuel) — wizard rapide, capteurs Dallas, radar LD2451
- **Mode Catalogue** : firmware ESPHome — 786+ devices commerce, composants avancés

## Architecture technique

### Compilation ESPHome

```
User → UI "Créer depuis catalogue"
  → Backend génère device.yaml (avec !secret wifi)
  → Script compile : esphome compile device.yaml
  → Binaire stocké Turso (table esphome_firmwares)
  → Flash : Web Serial ou OTA
```

**Service compilation :**
- Docker `esphome/esphome:latest` ou paquet Python `esphome`
- Binaires cachés : `/workspace/.esphome/build/<device>/`
- Timeout 5 min, queue si multiples compiles

### API ESPHome native

Device ESPHome expose :
- Port **6053** : API native (protobuf + Noise encryption)
- Logs temps réel, OTA, commandes → via `aioesphomeapi` (Python) ou proxy REST

**Proxy backend** (scripts/esphome-proxy.mjs) :
```
GET /api/devices/:id/esphome/logs → WS vers device:6053
POST /api/devices/:id/esphome/command → protobuf call
```

### Catalogue devices

**Source :** https://github.com/esphome/esphome-devices (GPL-3.0)

**Script sync :** `scripts/sync-esphome-catalog.mjs`
- Clone/pull repo esphome-devices
- Parse `src/docs/devices/**/*.md` (frontmatter YAML + body)
- Extrait : nom, fabricant, type, chip (ESP32/ESP8266), image, YAML, source URL
- Insert/update table `esphome_catalog` (Turso)

**Composants ESPHome :** Parse esphome.io/components ou docs YAML
- Catégories : sensor, binary_sensor, switch, light, climate, cover…
- Bus : I2C, SPI, UART, GPIO
- Exemples YAML

### UI Catalogue

**Page `/catalogue`** :
- Tuiles devices (image, nom, fabricant, chip)
- Recherche + filtres (type, fabricant, chip ESP32/ESP8266, bus I2C/SPI/UART)
- Fiche détail : `/catalogue/:slug`
  - Image, specs, YAML preview
  - Bouton "Créer depuis ce modèle"
  - Attribution GPL-3.0 : "Source: esphome-devices · GPL-3.0"

**Flow création :**
1. Clic "Créer depuis ce modèle"
2. Préremplit nom, chip, YAML editor
3. YAML contient `wifi: !secret wifi_ssid / !secret wifi_password`
4. User ajuste GPIO, ajoute composants
5. Sauvegarde → compile ESPHome
6. Flash USB (Web Serial) ou OTA si device existant

### Assistant hybride

**Wizard `/flotte/nouveau`** devient :
- **Onglet Simple** : actuel (dfesp, Dallas, radar)
- **Onglet Catalogue** : recherche device commerce
- **Onglet Custom** : YAML from scratch + composants

### Base données

**Nouvelles tables Turso :**

```sql
CREATE TABLE esphome_catalog (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  manufacturer TEXT,
  device_type TEXT, -- plug, bulb, sensor, switch...
  chip TEXT, -- esp32, esp8266, esp32c3...
  image_url TEXT,
  yaml_content TEXT,
  source_url TEXT NOT NULL, -- github.com/esphome/esphome-devices/...
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE esphome_components (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT, -- sensor, switch, light...
  bus TEXT, -- i2c, spi, uart, gpio, none
  yaml_example TEXT,
  docs_url TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE esphome_firmwares (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id),
  yaml_content TEXT NOT NULL,
  binary_data BLOB, -- .bin ESPHome compilé
  compile_log TEXT,
  compile_status TEXT, -- pending, success, failed
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(device_id) REFERENCES devices(id) ON DELETE CASCADE
);
```

### Migration schéma

`scripts/turso-schema.mjs` :
- Ajoute tables si manquantes
- Migration safe (IF NOT EXISTS)

## Compliance GPL-3.0

**Attribution :**
- Footer catalogue : "Device configurations from esphome-devices · Licensed under GPL-3.0"
- Chaque fiche : lien vers source GitHub
- LICENSE-ESPHOME.txt dans `/public/`
- README mentionne esphome-devices + licence

**Redistribution :**
- DevForge ESP reste MIT (notre code)
- Données catalogue esphome-devices = GPL-3.0 (séparées)
- Binaires ESPHome compilés = usage légitime (pas modif code ESPHome)

## Phases implémentation

### Phase 1 : Fondations (cette session)
- [x] Architecture design
- [ ] Schema Turso (tables esphome_*)
- [ ] Script sync-esphome-catalog.mjs (clone repo, parse, insert)
- [ ] UI catalogue basique (/catalogue, recherche, fiche)

### Phase 2 : Compilation
- [ ] Service compile ESPHome (Docker ou Python)
- [ ] API POST /api/esphome/compile (queue job)
- [ ] Stockage binaires Turso (esphome_firmwares)

### Phase 3 : Flash & API
- [ ] Flash Web Serial binaire ESPHome
- [ ] Proxy API ESPHome native (logs, OTA)
- [ ] UI Live ESPHome (remplace relay)

### Phase 4 : Assistant
- [ ] Wizard onglet Catalogue
- [ ] Éditeur YAML avec validation
- [ ] Prévisualisation composants

## Preuve concept

**3 configs test :**
1. **Sonoff Basic** (relay ESP8266) — esphome-devices existant
2. **Shelly Plug S** (plug ESP8266) — esphome-devices existant
3. **ESP32 + LD2451 custom** — YAML avec uart ld2450 component (si ld2451 absent)

**Captures attendues :**
1. Catalogue tuiles + recherche
2. Fiche Sonoff + YAML preview
3. Compile success log
4. Flash Web Serial progress
5. Device live ESPHome API

## Avantages finaux

**Utilisateur :**
- Catalogue plug-and-play 786 devices
- Wizard simple (dfesp) OU avancé (ESPHome)
- Un seul dashboard flotte

**Développeur :**
- ESPHome upstream = maintenance minimale
- Composants gratuits (I2C, SPI, UART, BLE…)
- Home Assistant integration native

**Entreprise :**
- GPL-3.0 compliance clean
- Différentiation : UX française + catalogue intégré
- Pas de fork ESPHome = légal simple
