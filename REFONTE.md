# REFONTE DEVFORGE-ESP · Itération majeure

## Objectif
Transformer devforge-esp en une vraie console ESPHome-like avec API native, tests en direct, et expérience ludique.

## Ce qui est livré dans cette PR (MVP solide)

### 1. API Native ESPHome-style ✅
- Serveur web sur l'ESP (port 80) avec API REST
- Endpoints : `/status`, `/sensors`, `/actuators`, `/logs`, `/config`
- Communication HTTP directe sans passer par MQTT
- MQTT devient optionnel (désactivable)

### 2. Communication directe ESP ↔ Console
- WebSocket pour logs en temps réel
- Polling HTTP pour état des capteurs
- Commandes directes (toggle relais, lire capteur)
- Affichage de l'état en live

### 3. Tests de périphériques en direct
- Boutons pour tester chaque périphérique
- Toggle relais / LED
- Lecture immédiate de capteurs
- Logs visibles en direct

### 4. Éditeur YAML complet
- Import/export de fichiers YAML
- Éditeur avec coloration syntaxique
- Validation du YAML
- Synchronisation avec l'éditeur visuel
- Compatible avec format ESPHome (sous-ensemble)

### 5. Schémas animés et UX ludique
- Schéma de câblage interactif et animé
- Visualisation du flux de données
- Animations de connexion
- Micro-interactions partout
- Design moderne et attrayant

### 6. Détection automatique carte/périphériques
- Scan des périphériques I2C/OneWire au boot
- Proposition automatique du câblage
- Détection des conflits de broches
- Suggestions intelligentes

## Ce qui reste pour les PRs suivantes

### Phase 2 (PR suivante)
- OTA depuis l'app (déjà partiellement fait, à améliorer)
- Assistant pas-à-pas pour débutants
- Modèles prêts à l'emploi (templates de configs)
- Catalogue enrichi de périphériques (50+ composants)

### Phase 3
- Intégration Home Assistant (via API REST)
- Mode découverte automatique (mDNS)
- Tableaux de bord personnalisables
- Alertes et notifications

### Phase 4
- Gestion de flotte avancée
- Graphiques historiques détaillés
- Export données (CSV, JSON)
- API publique pour intégrations tierces

## Architecture technique

### Firmware ESP (nouveau)
```
/api/status          → État général (uptime, WiFi, mémoire)
/api/sensors         → Liste des capteurs et valeurs
/api/actuators       → Liste des actionneurs
/api/logs            → Stream des logs (SSE ou polling)
/api/command         → POST commandes (toggle, read, reboot)
/api/config          → GET/POST configuration
/ws                  → WebSocket logs temps réel
```

### Console Web (améliorations)
```
DeviceDesk (nouveau)
  ├── Onglet "Live"      → État temps réel + commandes directes
  ├── Onglet "Données"   → Historique + graphiques
  ├── Onglet "Tests"     → Banc de test périphériques
  ├── Onglet "YAML"      → Éditeur + import/export
  └── Onglet "Schéma"    → Câblage interactif animé

EspCreateWizard (amélioré)
  └── Détection auto périphériques
  └── Schémas animés
  └── Suggestions intelligentes
```

### Base de données (ajouts)
```sql
-- Nouvelle table pour les configs YAML
CREATE TABLE device_configs (
  device_id TEXT PRIMARY KEY,
  yaml_content TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Nouvelle table pour l'historique des commandes
CREATE TABLE device_commands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  command TEXT NOT NULL,
  result TEXT,
  at TEXT NOT NULL
);
```

## Fichiers à créer/modifier

### Nouveaux fichiers
1. `firmware/dfesp-native/dfesp-native.ino` - Firmware avec API native
2. `web/lib/esp-native-api.ts` - Client API native
3. `web/lib/yaml-parser.ts` - Parser/validator YAML
4. `web/islands/LiveDesk.tsx` - Console live
5. `web/islands/YamlEditor.tsx` - Éditeur YAML
6. `web/islands/AnimatedWiring.tsx` - Schémas animés
7. `web/islands/PeripheralTester.tsx` - Tests périphériques

### Fichiers modifiés
1. `firmware/dfesp/dfesp.ino` - Ajout API native
2. `web/islands/DeviceDesk.tsx` - Intégration nouveaux onglets
3. `web/islands/EspCreateWizard.tsx` - Amélioration UX
4. `scripts/turso-store.mjs` - Nouvelles tables
5. `web/lib/esp-components.ts` - Enrichissement catalogue

## Compatibilité ESPHome

Le format YAML est un **sous-ensemble compatible ESPHome** :
- Mêmes conventions de nommage
- Mêmes composants (dallas, i2c, etc.)
- Structure similaire (esphome, wifi, sensor, etc.)
- Import possible depuis ESPHome existant

**Différences :**
- API REST au lieu de API native binaire ESPHome
- Pas de recompilation OTA du firmware
- MQTT optionnel vs obligatoire

## Notes techniques

### Sécurité
- Token device déjà en place ✅
- Tous les endpoints API vérifient le token
- HTTPS en prod (tunnel Cloudflare/ngrok recommandé)

### Performance
- ESP32 : ~160 KB RAM libre pour serveur web
- ESP8266 : limité, API simplifiée
- Cache des valeurs capteurs côté firmware

### Tests
- Tests unitaires firmware (à ajouter)
- Tests E2E wizard de flash
- Tests API endpoints
- Screenshots des écrans clés

## Prochaines étapes (cette PR)

1. ✅ Audit complet (fait)
2. ⏳ Créer firmware avec API native
3. ⏳ Créer client API TypeScript
4. ⏳ Implémenter LiveDesk
5. ⏳ Créer éditeur YAML
6. ⏳ Améliorer schémas câblage
7. ⏳ Tests et captures d'écran
8. ⏳ Documentation
