---
name: devforge-esp
description: DevForge ESP project architecture, ESPHome YAML generation wizard, compilation, flash/OTA, i18n FR/EN, tests, and deployment to production
---

# DevForge ESP

DevForge ESP est une console web auto-hébergée pour **flasher, configurer et piloter** des ESP32/ESP8266 — flotte IoT temps réel avec radars HLK-LD2451.

**Production :** https://devforge-esp.jeser.app

## Architecture

### Stack technique

- **Frontend :** Astro 7 (SSG/SSR) + **Preact 10 uniquement** (islands)
  - `web/islands/*.tsx` : composants interactifs Preact
  - `web/pages/*.astro` : pages Astro (HTML + islands)
  - Pas de React, uniquement Preact
- **Backend :** Node.js (scripts/*.mjs) + API Express (`scripts/turso-api.mjs`)
- **Database :** Turso (SQLite edge, `@libsql/client`)
  - Variables : `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`
  - Schéma : `scripts/turso-store.mjs`, `scripts/turso-identity.mjs`
- **MQTT :** Broker Rust lab (TCP 1883 + WebSocket `/mqtt`)
- **Styling :** Tailwind CSS 4 + DaisyUI 5
- **Firmware :** C++ Arduino (ESP32/ESP8266), ESPHome YAML

### Ports

| Service | Port |
|---------|------|
| Web Astro / Docker | **8080** |
| API lab Rust | **8787** (interne) |
| MQTT TCP | **1883** |
| MQTT WebSocket | `/` et `/mqtt` (proxifié sur 8080) |
| ESPHome API native | **6053** (OTA, logs, diagnostics) |

### Préfixe produit

- **`dfesp`** pour tout : deviceKey, topics MQTT, cookie `dfesp_session`, prefs firmware
- Exemple : `dfesp-salon`, `dfesp/device/{id}/telemetry`, firmware `dfesp.bin`

## Génération ESPHome YAML

### Wizard en 10 étapes

Le parcours utilisateur pour créer un appareil ESPHome (`web/islands/EspCreateWizard.tsx`) :

1. **Nom** : choix du nom de l'appareil (slug ESPHome : minuscules, tirets, chiffres)
2. **Carte** : sélection de la puce (ESP32, ESP32-C3, ESP32-S3, ESP8266)
3. **Usage** : fonction métier (radar, température, générique, matelas chauffant BLE, climat, air)
4. **Modèle** : choix du modèle radar (LD2450, LD2451, LD2412) ou climat (BME280, AHT20), aucun modèle d'office, modèle unique présélectionné
5. **Matériel (Câblage)** : configuration GPIO pour les composants (radars LD2451/LD2450/LD2412, capteurs Dallas DS18B20)
6. **Câblage** : schéma de connexion (TX/RX, alimentation)
7. **Wi-Fi** : SSID et mot de passe (secrets `!secret wifi_ssid` / `!secret wifi_password`)
8. **YAML** : prévisualisation et édition du YAML généré
9. **Flash** : compilation ESPHome → flash USB (Web Serial) ou OTA
10. **Prêt** : confirmation et accès à l'appareil

### Catalogue de périphériques

- **Source :** https://github.com/esphome/esphome-devices (GPL-3.0, 786+ appareils)
- **Sync :** `scripts/sync-esphome-catalog.mjs` (admin → Catalogue ESPHome)
- **Table :** `esphome_catalog` (Turso)
- **UI :** `/catalogue` (recherche, filtres : fabricant, puce, type, bus I2C/SPI/UART)
- **Attribution GPL-3.0 :** footer + lien source GitHub sur chaque fiche

### Composants ESPHome maison

DevForge ESP embarque des **composants ESPHome locaux** (dossier `components/`, copié en `/app/esphome-components` dans Docker) :

#### Radars HLK (LD2451, LD2450, LD2412)

**LD2451** (composant local, 24 GHz véhicules)
- **Fichiers :** `components/ld2451/{__init__.py, ld2451.h, ld2451.cpp, sensor.py, binary_sensor.py, text_sensor.py}`
- **Protocole :** UART 115200 bauds 8N1, trame F4 F3 F2 F1 (V1.03)
- **Configuration :**
  ```yaml
  external_components:
    - source:
        type: local
        path: /app/esphome-components
      components: [ld2451]
  ld2451:
    id: radar
    uart_id: uart_radar
    max_distance: 100      # m (10-255)
    direction: both        # both | approaching | away
    min_speed: 0           # km/h (0-120)
    no_target_delay: 5s    # maintien après disparition
    throttle: 500ms        # publication au changement
  ```
- **Réglages dynamiques :** `id(radar).set_max_distance()`, `set_direction()`, `set_min_speed()`, `update_profile()`

**LD2450** (composant ESPHome officiel)
- **Protocole :** UART 256000 bauds (défaut wizard)
- **Détection :** 3 cibles simultanées, position X/Y, trajectoires

**LD2412** (composant ESPHome officiel, ajouté commit afc01ae)
- **Protocole :** UART 256000 bauds par défaut wizard, **115200 bauds en sortie d'usine** (si rien n'arrive, choisir 115200)
- **Détection :** Présence, mouvement, immobile (personne assise/endormie), distances, énergie
- **Portée :** Jusqu'à 9 m, angle ±60°
- **Entités :** Présence LD2412, Mouvement LD2412, Présence immobile LD2412, Distance de détection, Distance en mouvement, Distance immobile, Énergie mouvement, Énergie immobile, Firmware, réglages (Délai avant absence, Porte min/max, Résolution distance), Mode ingénieur, boutons Relire réglages et Redémarrer

#### Matelas chauffant 365 (BLE)

- **Fichiers :** `components/_includes/matelas365.h` (C++ header, include YAML)
- **Puce :** ESP32 / ESP32-C3 / ESP32-S3 (framework ESP-IDF obligatoire)
- **Protocole :** BLE GATT (UUID 6E400002-B5A3-F393-E0A9-E50E24DCCA9E), scan `iBlanket`
- **Sécurité obligatoire :**
  - **Aucune connexion BLE ne doit allumer le chauffage** (jamais de commande au boot)
  - **Rien n'est envoyé au matelas au boot** (pas d'envoi de commande au démarrage)
  - **Chauffage coupé si Home Assistant absent pendant 30 min**
  - **Wi-Fi power_save LIGHT** (obligatoire pour BLE stable)
  - **Démarrage protégé :** 2 redémarrages anormaux d'affilée → Bluetooth désactivé (évite l'enclenchement sauvage)
- **Génération :** `generateEsphomeYaml({ componentIds: ["wifi", "matelas365"], bleChip, bleMac })`
- **Tests :** `scripts/test-matelas365.mjs` (YAML généré, includes, secrets, sécurité)

#### Autres composants

DevForge ESP supporte aussi le radar HLK-LD2410 (composant ESPHome officiel).

### Génération du YAML

**Fonction centrale :** `scripts/shared/esphome-yaml.mjs` → `generateEsphomeYaml(options)`

```javascript
generateEsphomeYaml({
  name: "radar-salon",        // nom ESPHome (slug)
  deviceKey: "dfesp-radar50", // clé DevForge (unicité)
  board: "ESP32",             // ou ESP8266, ESP32-C3, ESP32-S3
  componentIds: ["wifi", "ld2451"],
  uart: { tx: 17, rx: 16 },   // GPIO UART radar
  bleChip: "esp32c3",         // pour matelas365
  bleMac: "A4:C1:38:01:02:03" // MAC BLE
})
```

**Validation :** `validateEsphomeYaml(yaml)` → `[]` si OK, sinon `["erreur 1", "erreur 2"]`

**Secrets :** toujours `!secret wifi_ssid`, `!secret wifi_password`, `!secret api_encryption_key`, `!secret ota_password`. Jamais de secrets en clair dans le YAML.

## Compilation ESPHome

### Service de compilation

- **Compilateur :** `scripts/esphome-compiler.mjs`
- **Image Docker :** `esphome/esphome:2026.10.0` (officiel, version fixée dans le Dockerfile)
- **Accès Docker :** montage du socket Docker de l'hôte (`/var/run/docker.sock`)
- **Binaire ESPHome :** `/opt/esphome-venv/bin/esphome` (venv Python dans l'image)
- **Version runtime :** Les appareils déployés tournent ESPHome 2026.10.0 (corrige notamment l'abonnement BLE utilisé par matelas365)

### Cache et volumes persistants

**Volume `/app/.platformio` (essentiel pour les perfs) :**

| Chemin | Contenu | Effet |
| --- | --- | --- |
| `/app/.platformio/cache` | Outils ESP-IDF (~2 Go) + **ccache commun** | Le framework compilé pour un ESP32 sert aux autres ESP32 |
| `/app/.platformio/esphome-builds/<deviceId>` | Dossier de build **stable** par appareil | Recompiler le même appareil est incrémental |
| `/app/.platformio/` (reste) | PlatformIO (ESP8266), verrou de compilation | Partagé entre conteneurs blue-green |

- **ccache :** activé automatiquement par ESPHome (`CCACHE_MAXSIZE=5G`)
- **XDG_CACHE_HOME :** `/app/.platformio/cache` (ou `DFESP_ESPHOME_CACHE_DIR`)
- **Sans ce volume :** chaque redémarrage refait une première compilation complète (15-20 min)

### Préchauffage des toolchains

Au démarrage, le serveur compile en arrière-plan (`nice 19`) un YAML minimal pour chaque **puce + framework** utilisé par les appareils enregistrés (d'après leur YAML ESPHome ou la carte choisie au flash) :

- ESP32 Arduino, ESP32 ESP-IDF, ESP32-C3 ESP-IDF, ESP8266 Arduino, etc.
- Variables :
  - `DFESP_PREWARM=0` : désactiver le préchauffage
  - `DFESP_PREWARM_TARGETS=esp32,esp32c3:esp-idf` : liste imposée (prioritaire)
- **Admin → Préparer les outils** montre chaque puce et pourquoi elle est préparée (« utilisée par radar50, radar51 »)

### Verrou de compilation

**Fichier verrou :** `/app/.platformio/.compile.lock` (un seul processus ESPHome à la fois)

- `scripts/compile-lock.mjs` : `tryAcquireLock()`, `releaseLock()`, `forceReleaseLock()`
- Watchdog : aucune ligne de log pendant 5 min → processus tué, job en échec (`STALLED`)
- Timeout : 20 min par défaut (`ESPHOME_COMPILE_TIMEOUT_MS`)

### Compilation distante (fallback Demeter)

Si la compilation locale échoue (Docker indisponible, timeout), le système peut basculer sur un **compilateur distant** (Demeter) :

- Variable : `DEMETER_COMPILE_URL` (endpoint distant)
- Le serveur envoie le YAML et reçoit le binaire compilé
- Pas de cache local, chaque compilation est complète

## Flash et OTA

### Flash USB (Web Serial API)

- **Page :** `/appareils/flash` (`web/islands/FlashPage.tsx`)
- **Librairie :** `esptool-js` (Web Serial API de Chrome/Edge)
- **Workflow :**
  1. Détection du port série USB
  2. Effacement de la flash (`erase` optionnel)
  3. Écriture du binaire ESPHome à l'offset 0x0
  4. Vérification (checksum)
  5. Redémarrage de l'ESP

### OTA (Over-The-Air)

- **API native ESPHome :** port **6053** (protobuf + Noise encryption)
- **Librairie :** `@2colors/esphome-native-api` (Node.js)
- **Scripts :**
  - `scripts/esphome-native.mjs` : connexion, lecture des entités, OTA
  - `scripts/esphome-ota.mjs` : logique OTA (upload binaire, suivi progression)
- **Workflow :**
  1. Connexion à `<ip>:6053` avec `api_encryption_key`
  2. Upload du binaire ESPHome compilé
  3. Redémarrage automatique de l'ESP
  4. Vérification de la nouvelle version

### Découverte d'adresse IP

En Docker, le serveur ne résout souvent pas `<nom>.local` (mDNS bloqué) :

- **Variable :** `DFESP_LAN_SUBNETS=10.1.0.0/24` (sinon /24 des IP déjà vues)
- **Balayage :** port 6053 des /24 privés connus (native API ESPHome « hello »)
- **Désactivation :** `DFESP_LAN_SCAN=0`
- **IP manuelle :** saisie dans Réglages de l'appareil (lien depuis « Adresse inconnue »)

### Diagnostics en direct

- **Logs en temps réel :** WebSocket vers port 6053 (logs ESPHome natifs)
- **Dépannage :** `/appareils/<id>/depannage` (`web/islands/Troubleshoot.tsx`)
- **Entités santé :** RSSI, IP, uptime, version, `entity_category: diagnostic`

## Modèles d'affichage (Device Templates)

**Registre :** `web/lib/device-templates.ts` → `TEMPLATES`

Les onglets **Live** et **Données** d'une carte ESPHome ne contiennent **aucun code propre à un capteur**. Chaque entrée du registre décrit :

| Classe | Reconnue par | Rendu |
| --- | --- | --- |
| `radar` | plateformes `ld2450`, `ld2451`, `ld2410`, `ld2412` dans le YAML ; entités « Cible n », « LD24xx », présence | Plan radar animé + présence / nombre de cibles |
| `climate` | `temperature`, `humidity`, `pressure`, °C, hPa | Jauges |
| `air` | `carbon_dioxide`, `pm25`, `pm10`, `volatile_organic_compounds`, ppm, µg/m³ | Jauges colorées (bon / moyen / mauvais) |
| `energy` | `power`, `energy`, `voltage`, `current`, W, kWh, V, A | Jauges |
| `light` | domaine `light` | Interrupteur + luminosité |
| `switch` | domaines `switch`, `fan`, `lock` | Gros toggles |
| `cover` | domaines `cover`, `valve` | Position + ouvrir / stop / fermer |
| `binary` | domaine `binary_sensor` | Pastilles ouvert/fermé, détecté/rien |
| `level` | `distance`, `volume`, `moisture`, « niveau », mm/cm/m/L | Barre de niveau |
| `generic` | Tout le reste | Une tuile par entité |

**Ajout d'un type :** ajouter une entrée dans `TEMPLATES` + clés i18n FR/EN

**Tests :** `scripts/test-device-templates.mjs`

## Internationalisation (i18n)

### Langues supportées

- **Français** (par défaut, source des clés) : `web/i18n/fr.ts`
- **Anglais** : `web/i18n/en.ts`

### Format des clés

- **Clés :** `"espace.libellé"` (ex: `"esphomeWizard.create_from"`)
- **Paramètres :** `{nom}` (ex: `"Compte de {name}"`)
- **Pluriel :** `{n|un|plusieurs}` (ex: `"{length} {length|build|builds}"`)

### Usage dans le code

```tsx
import { t } from "../i18n";

<h3>{t("esphomeWizard.create_from")} {device.name}</h3>
<p>{t("common.back_catalog")}</p>
```

### Règles de style

Tous les textes UI en FR et EN doivent être :

- **Clairs et concrets** : langage simple, pas de jargon technique
- **Termes cohérents** : « compilation » (pas « build »), « appareil » (pas « device »), « carte » (puce physique)
- **Sous-titres de page concrets** : « Flash ESP32 + radar LD2451 via navigateur » (pas « Flash »)
- **Messages d'erreur actionnables** : « Branchez l'ESP en USB et cliquez Détecter » (pas « Port série introuvable »)

### Tests i18n

**Script :** `scripts/test-i18n.mjs`

Vérifie :
- Toutes les clés FR ont une traduction EN
- Aucune clé orpheline (non utilisée dans le code)
- Format correct des clés (espace.libellé)
- Paramètres cohérents entre FR et EN

## UI et Design

### Style

- **Thème :** dark premium glass (DaisyUI custom)
- **Grille Admin-style :** tuiles interactives avec tile `+` pour ajouter des items
- **Pas de colonnes de texte étroites et hautes** : largeur minimum 300px
- **Cohérence navigation** : vérifier chaque page/lien

### Composants clés

- **LiveTile** (`web/components/LiveTile.tsx`) : tuile vivante avec statut online, RSSI, sparklines
- **Toast** (`web/components/Toast.tsx`) : notifications système
- **EmptyState** (`web/components/EmptyState.tsx`) : états vides illustrés

### Auto-détection

- **Préférer auto-détection** des valeurs techniques (MAC, IP, puce) plutôt que demander à l'utilisateur
- **Devices doivent fonctionner avec 0 étape manuelle** si possible
- Exemple : scan BLE automatique pour trouver MAC du matelas365, scan LAN pour trouver IP ESPHome

## Tests et Checks

### Suite de tests

**Commande :** `npm test` (lance tous les tests unitaires `scripts/test-*.mjs`)

Tests critiques :

- **`test-i18n.mjs`** : clés FR/EN cohérentes
- **`test-esphome-yaml.mjs`** : génération YAML valide
- **`test-matelas365.mjs`** : modèle matelas365 (YAML, sécurité, includes)
- **`test-device-templates.mjs`** : registre des modèles d'affichage
- **`test-mobile-overflow.mjs`** : pages responsives 375px sans débordement horizontal
- **`test-links.mjs`** : tous les liens internes valides
- **`test-esphome-components.mjs`** : composants locaux (ld2451, includes)

### Tests mobiles

**Commande :** `npm run test:mobile`

- Ouvre chaque onglet de fiche et pages principales à **375px** (FR et EN)
- Échoue si un élément déborde horizontalement
- **Génération captures :** `npm run shots:mobile` (artifacts/mobile/)

### Checks avant merge

**Obligatoires :**

1. `npm test` → tous les tests passent
2. `npm run typecheck` → TypeScript OK
3. `npm run build` → build Astro réussit
4. Tests manuels : wizard complet, flash, OTA, live radar

## Déploiement

### Environnement de production

- **URL :** https://devforge-esp.jeser.app
- **Hôte :** DevForge (PaaS auto-hébergé)
- **Branche :** `main` (auto-deploy sur push)
- **Docker :** `Dockerfile` + `docker-compose.yml`

### Workflow Git

1. **Développement :** branche `cursor/<feature>-577b`
2. **Tests :** `npm test` + tests manuels
3. **Commit :** messages clairs et descriptifs
4. **Push :** `git push -u origin cursor/<feature>-577b`
5. **PR :** ouverte automatiquement par l'agent (ManagePullRequest)
6. **Merge :** direct sur `main` une fois les checks passés (le propriétaire autorise)
7. **Deploy auto :** DevForge détecte le push sur `main` et déploie en production

### Variables d'environnement production

```bash
TURSO_DATABASE_URL=libsql://...
TURSO_AUTH_TOKEN=eyJ...
DFESP_ENCRYPTION_KEY=<32 hex chars>
DFESP_LAN_SUBNETS=10.1.0.0/24
DFESP_PREWARM=1
CCACHE_MAXSIZE=5G
```

## Règles de Projet

### Contraintes d'hébergement

- **Tout doit fonctionner auto-hébergé** (Docker sur DevForge)
- **Aucune dépendance externe** à l'exécution (pas de GitHub, npm, PyPI)
- **Compilation ESPHome locale** (image Docker officielle, pas d'API externe)
- **Composants ESPHome locaux** embarqués dans l'image (`/app/esphome-components`)

### Appareils en production (NE PAS TOUCHER)

**Ne jamais agir** sur ces appareils live (compilation, OTA, commandes) :

- **porte** (10.1.0.145)
- **volet** (10.1.0.55)
- **radar51** (10.1.0.60)
- **Radar LD2450** (10.1.0.31)

Le propriétaire flashe les cartes lui-même. Tests uniquement sur appareils de dev.

### Sécurité Matelas365

Règles **non négociables** pour le modèle matelas365 :

1. **Aucune connexion BLE ne doit allumer le chauffage** (jamais de commande au boot)
2. **Chauffage coupé si Home Assistant absent pendant 30 min**
3. **Wi-Fi power_save LIGHT** (obligatoire pour BLE stable)
4. **Démarrage protégé :** 2 redémarrages anormaux d'affilée → Bluetooth désactivé

Tests : `scripts/test-matelas365.mjs` (vérifications automatiques)

### Gestion des fichiers

- **Ne jamais supprimer de fichiers sans approbation explicite** du propriétaire
- Toujours proposer, jamais détruire silencieusement
- Préférer renommer/déplacer plutôt que supprimer

## Outils complémentaires

### ESP-IDF MCP server

Pour les projets **ESP-IDF pur** (C, pas ESPHome), Espressif fournit un serveur MCP :

```bash
idf.py mcp-server
```

Utile pour :
- Développement ESP-IDF bas niveau (firmware Grok Puck par exemple)
- Compilation depuis le SDK Espressif officiel
- Pas utilisé pour ESPHome (compilateur intégré suffit)

### Firmware Grok Puck (hors scope)

DevForge ESP héberge le manifeste ESP Web Tools pour flasher le **Grok Puck** (ESP32-S3 AMOLED 1.75), mais **ne compile pas ce firmware** (c'est de l'ESP-IDF 5.5, dépôt `briseteia/grok-puck`).

Page : `/installer/grok-puck` (manifeste + flash via Web Serial)

## Résumé pour les agents

Quand tu travailles sur **devforge-esp** :

1. **Frontend :** toujours Astro + **Preact uniquement** (jamais React)
2. **i18n :** tous les textes UI en FR et EN (clés `espace.libellé`, clairs et concrets)
3. **ESPHome :** génération YAML via `generateEsphomeYaml()`, compilation via `esphome-compiler.mjs`, **version 2026.10.0**
4. **Composants locaux :** `components/` embarqués (ld2451, matelas365), jamais de dépendance GitHub externe
5. **Radars supportés :** LD2450, LD2451, **LD2412** (officiel ESPHome, 115200 bauds usine / 256000 wizard)
6. **Tests :** `npm test` avant chaque commit, `test:mobile` pour responsive
7. **Sécurité matelas365 :** règles strictes (rien envoyé au boot, pas de chauffage au boot, coupure 30min, power_save LIGHT)
8. **Appareils live :** ne jamais toucher porte, volet, radar51, Radar LD2450
9. **Auto-hébergé :** tout doit fonctionner en Docker DevForge, sans accès réseau externe
10. **Deploy :** `main` auto-deploy en prod, merge direct après checks OK
11. **UI :** dark premium glass, grilles Admin-style, pas de colonnes étroites, auto-détection des valeurs techniques
12. **Wizard :** 10 étapes (Nom > Carte > Usage > Modèle > Matériel > Câblage > Wi-Fi > YAML > Flash > Prêt)

Utilise le catalogue ESPHome (GPL-3.0, attribution obligatoire), les composants maison ld2451 et matelas365, et teste avant de merger.
