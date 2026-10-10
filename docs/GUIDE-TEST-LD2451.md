# 🎯 Guide de Test ESP32 + Radar LD2451

## Configuration Matérielle Confirmée

**ESP32 :** Classique (pas S2/S3/C3)
**Radar :** HLK-LD2451 (24 GHz mmWave)
**Port USB :** COM3 (Windows)
**Câblage UART2 :**
- ESP32 GPIO16 (RX) → LD2451 TX
- ESP32 GPIO17 (TX) → LD2451 RX  
- ESP32 5V (VIN) → LD2451 VCC
- ESP32 GND → LD2451 GND

---

## 📋 Procédure de Test Pas-à-Pas

### Étape 1 : Compiler le Firmware

Le firmware `dfesp-native.ino` avec support LD2451 doit être compilé avec Arduino IDE ou PlatformIO.

#### Option A : Arduino IDE

1. **Installer Arduino IDE 2.x** : https://www.arduino.cc/en/software
2. **Ajouter le support ESP32** :
   - Aller dans `Fichier > Préférences`
   - Dans "URL de gestionnaire de cartes supplémentaires", ajouter :
     ```
     https://espressif.github.io/arduino-esp32/package_esp32_index.json
     ```
   - Aller dans `Outils > Type de carte > Gestionnaire de cartes`
   - Chercher "esp32" et installer "ESP32 by Espressif Systems"

3. **Ouvrir le sketch** :
   - Ouvrir `/workspace/firmware/dfesp-native/dfesp-native.ino`

4. **Configurer la carte** :
   - `Outils > Type de carte` : "ESP32 Dev Module"
   - `Outils > Port` : COM3 (votre port USB)
   - `Outils > Upload Speed` : 460800

5. **Compiler et Flasher** :
   - Cliquer sur "Téléverser" (flèche →)
   - Attendre la fin de la compilation et du flash (~2 minutes)

#### Option B : PlatformIO (recommandé pour automatisation)

Créer un fichier `platformio.ini` dans `/workspace/firmware/dfesp-native/` :

```ini
[env:esp32dev]
platform = espressif32
board = esp32dev
framework = arduino
monitor_speed = 115200
upload_speed = 460800

lib_deps =
    knolleary/PubSubClient @ ^2.8
    milesburton/DallasTemperature @ ^3.11.0
    paulstoffregen/OneWire @ ^2.3.7
    bblanchon/ArduinoJson @ ^7.0.0
    https://github.com/Links2004/arduinoWebSockets.git
```

Puis compiler avec :
```bash
cd /workspace/firmware/dfesp-native
pio run --target upload --upload-port COM3
```

---

### Étape 2 : Flash Direct depuis le Navigateur (Web Serial)

**Alternative moderne sans Arduino IDE !**

1. **Ouvrir l'app web** : https://devforge-esp.jeser.app/flash

2. **Pré-requis navigateur** :
   - Utiliser **Chrome**, **Edge** ou **Opera** (pas Firefox)
   - L'ESP32 doit être branché en USB (COM3)

3. **Cliquer sur "Flasher maintenant"**

4. **Sélectionner le port** :
   - Une popup apparaît listant les ports série
   - Choisir "USB Serial Device (COM3)" ou similaire
   - Cliquer "Connect"

5. **Attendre le flash** :
   - Barre de progression affichée
   - Prend environ 30-40 secondes
   - L'ESP32 redémarre automatiquement

6. **Vérifier les logs** :
   - Les logs s'affichent dans la console Web Serial
   - Chercher : `[LD2451] Radar connecté`

---

### Étape 3 : Configuration WiFi

#### Méthode 1 : Portail Captif

Si l'ESP32 n'a pas de WiFi configuré, il crée un point d'accès :

1. Chercher le réseau WiFi : `DFESP-XXXX`
2. Se connecter (pas de mot de passe)
3. Une page s'ouvre automatiquement
4. Entrer SSID et mot de passe WiFi
5. L'ESP32 redémarre et se connecte

#### Méthode 2 : Serial Monitor

1. Ouvrir le Serial Monitor (Arduino IDE ou PlatformIO)
2. Port : COM3, Vitesse : 115200 bauds
3. Taper les commandes :
   ```
   WIFI=VotreSSID,VotreMotDePasse
   ```
4. L'ESP32 redémarre

---

### Étape 4 : Tester l'API Radar

Une fois l'ESP32 connecté au WiFi, noter son IP locale (affichée dans les logs).

#### Tester avec curl (PowerShell) :

```powershell
# Statut général
curl http://192.168.1.XXX/api/status | ConvertFrom-Json | ConvertTo-Json -Depth 10

# Données radar
curl http://192.168.1.XXX/api/radar | ConvertFrom-Json | ConvertTo-Json -Depth 10
```

#### Réponse attendue `/api/radar` :

```json
{
  "enabled": true,
  "connected": true,
  "target_count": 2,
  "last_update": 123456,
  "targets": [
    {
      "index": 0,
      "x": 45.2,
      "y": 120.5,
      "distance": 130,
      "angle": 21,
      "speed": -3.5,
      "resolution": 75
    },
    {
      "index": 1,
      "x": -30.1,
      "y": 200.0,
      "distance": 203,
      "angle": 351,
      "speed": 12.3,
      "resolution": 75
    }
  ]
}
```

**Explication des champs :**
- `x`, `y` : Position en cm (coordonnées cartésiennes, origine = radar)
- `distance` : Distance euclidienne en cm
- `angle` : Angle en degrés (0° = devant, 90° = droite, 180° = derrière, 270° = gauche)
- `speed` : Vitesse en cm/s (positif = s'approche, négatif = s'éloigne)
- `resolution` : Résolution du radar en cm

---

### Étape 5 : Visualisation dans l'App Web

1. **Aller sur** : https://devforge-esp.jeser.app

2. **Ajouter l'ESP32** :
   - Cliquer "Nouveau Device"
   - Entrer l'IP locale : `192.168.1.XXX`
   - Donner un nom : "ESP32 Radar Salon"

3. **Onglet Live** :
   - Affiche l'état général (uptime, WiFi, RAM)
   - Section "Radar LD2451" avec :
     - Nombre de cibles détectées
     - Tableau des cibles (position, distance, vitesse, angle)
     - Visualisation graphique (carte 2D animée)

4. **Onglet YAML** :
   - Affiche la configuration ESPHome équivalente
   - Export/Import du fichier YAML

5. **Onglet Schéma** :
   - Schéma de câblage animé ESP32 ↔ LD2451
   - Broches GPIO16/17 mises en évidence

---

## 🧪 Tests de Validation

### Test 1 : Détection Statique
1. Se tenir immobile devant le radar (1-2 mètres)
2. Vérifier dans `/api/radar` : 1 cible, vitesse proche de 0
3. Observer la position X/Y stable

### Test 2 : Mouvement
1. Marcher vers le radar
2. Vérifier : vitesse positive (approche)
3. Reculer : vitesse négative

### Test 3 : Multi-Cibles
1. Deux personnes devant le radar
2. Vérifier : `target_count = 2`
3. Observer les positions distinctes

### Test 4 : Portée Max
1. S'éloigner progressivement
2. Noter la distance max de détection (~6 mètres par défaut)

### Test 5 : Angles
1. Se déplacer latéralement (gauche/droite)
2. Vérifier l'angle change (0-360°)

---

## 🐛 Dépannage

### Radar non détecté

**Symptôme :** `"connected": false` dans `/api/radar`

**Solutions :**
1. Vérifier le câblage UART (RX ↔ TX inversés ?)
2. Vérifier l'alimentation 5V du radar
3. Vérifier les logs Serial : chercher `[LD2451]`
4. Tester le radar seul avec un adaptateur USB-TTL

### Données incohérentes

**Symptôme :** Positions/vitesses erratiques

**Solutions :**
1. Réduire la sensibilité : `POST /api/command {"cmd": "radar_sensitivity", "level": 5}`
2. Ajuster la portée max : `{"cmd": "radar_range", "max_cm": 400}`
3. Éloigner des sources d'interférences (WiFi 5 GHz, micro-ondes)

### Flash échoue

**Symptôme :** Erreur lors du flash Web Serial

**Solutions :**
1. Maintenir le bouton BOOT de l'ESP32 pendant le flash
2. Essayer un baudrate plus bas (115200 au lieu de 460800)
3. Vérifier le câble USB (certains sont "charge only")
4. Essayer un autre port USB

---

## 📊 Captures d'Écran Attendues

Pour le rapport, prendre des screenshots de :

1. **Page Flash** (`/flash`) : Barre de progression à 100%, message "Flash réussi"
2. **Onglet Live** : Tableau des cibles du radar avec 1-2 cibles détectées
3. **API `/api/radar`** : Réponse JSON complète avec cibles
4. **Onglet YAML** : Configuration générée avec section `uart` et `ld2451`
5. **Schéma animé** : Câblage ESP32 ↔ LD2451 avec GPIO16/17 en surbrillance

---

## 🔧 Configuration Avancée

### Ajuster la sensibilité (0-9)

```bash
curl -X POST http://192.168.1.XXX/api/command \
  -H "Content-Type: application/json" \
  -d '{"cmd": "radar_sensitivity", "level": 7, "token": "votre-token"}'
```

### Changer la portée max

```bash
curl -X POST http://192.168.1.XXX/api/command \
  -H "Content-Type: application/json" \
  -d '{"cmd": "radar_range", "max_cm": 600, "token": "votre-token"}'
```

### Redémarrer le radar

```bash
curl -X POST http://192.168.1.XXX/api/command \
  -H "Content-Type: application/json" \
  -d '{"cmd": "radar_restart", "token": "votre-token"}'
```

---

## 📚 Ressources

- **Datasheet LD2451** : https://drive.google.com/file/d/1CYgZTaL4ab7rtGJjfAFKnTUZW3EpU28J
- **Protocole UART** : 256000 bauds, 8N1
- **Format des trames** : Header `0xAA 0xFF 0x03 0x00`, Footer `0x55 0xCC`
- **Firmware source** : `/workspace/firmware/dfesp-native/`

---

## ✅ Checklist Finale

- [ ] Firmware compilé et flashé sur ESP32
- [ ] Radar LD2451 câblé sur GPIO16/17
- [ ] ESP32 connecté au WiFi (IP locale notée)
- [ ] API `/api/radar` retourne des données
- [ ] Onglet Live affiche les cibles du radar
- [ ] Screenshots sauvegardés pour le rapport
- [ ] Tests de mouvement validés
- [ ] Multi-cibles fonctionnel

---

**Bon test ! 🚀**
