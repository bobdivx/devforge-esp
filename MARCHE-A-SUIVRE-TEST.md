# 🎯 Marche à Suivre pour Test ESP32 + LD2451

**Configuration matérielle :** ESP32 + HLK-LD2451 sur GPIO16/17, port COM3

---

## ✅ Étape 1 : Vérifier le Déploiement (FAIT)

- ✅ Application déployée : https://devforge-esp.jeser.app
- ✅ Page flash disponible : https://devforge-esp.jeser.app/flash
- ✅ Assistant créatio disponible : https://devforge-esp.jeser.app/nouveau

---

## 📥 Étape 2 : Compiler le Firmware

### Option A : Arduino IDE (Plus simple pour test initial)

1. **Télécharger et installer Arduino IDE 2.x**
   - https://www.arduino.cc/en/software
   - Version Windows 64-bit recommandée

2. **Ajouter le support ESP32**
   - Ouvrir Arduino IDE
   - Aller dans `Fichier > Préférences`
   - Dans "URL de gestionnaire de cartes supplémentaires", coller :
     ```
     https://espressif.github.io/arduino-esp32/package_esp32_index.json
     ```
   - Cliquer OK
   - Aller dans `Outils > Type de carte > Gestionnaire de cartes`
   - Chercher "esp32"
   - Installer "ESP32 by Espressif Systems" (version 2.0.14+ recommandée)

3. **Installer les bibliothèques requises**
   - Aller dans `Outils > Gérer les bibliothèques`
   - Chercher et installer :
     - `PubSubClient` (par Nick O'Leary)
     - `ArduinoJson` (par Benoit Blanchon, version 7.x)
     - `OneWire` (par Paul Stoffregen)
     - `DallasTemperature` (par Miles Burton)
     - `WebSockets` (par Markus Sattler)

4. **Ouvrir le projet**
   - `Fichier > Ouvrir`
   - Naviguer vers : `/workspace/firmware/dfesp-native/dfesp-native.ino`
   - L'IDE ouvrira tous les fichiers (.ino, .h, .cpp) dans des onglets

5. **Configurer la carte**
   - `Outils > Type de carte` : **ESP32 Dev Module**
   - `Outils > Port` : **COM3** (votre ESP32 branché en USB)
   - `Outils > Upload Speed` : **460800**
   - `Outils > Flash Frequency` : **80MHz**
   - `Outils > Partition Scheme` : **Default 4MB with spiffs**

6. **Compiler et Flasher**
   - Cliquer sur le bouton "Téléverser" (flèche → en haut à gauche)
   - Attendre la compilation (~2-3 minutes la première fois)
   - Le firmware sera automatiquement flashé sur l'ESP32
   - Surveiller la console en bas : doit afficher "Hard resetting via RTS pin..."

7. **Récupérer le fichier .bin (pour Web Serial ultérieurement)**
   - Le fichier compilé est dans un dossier temporaire
   - Pour le trouver, activer `Fichier > Préférences > Afficher la sortie détaillée pendant : ✓ compilation`
   - Recompiler et chercher dans les logs une ligne comme :
     ```
     C:\Users\...\AppData\Local\Temp\arduino-build-XXXX\dfesp-native.ino.bin
     ```
   - Copier ce fichier vers : `/workspace/web/public/firmware/dfesp-native-ld2451.bin`

---

## 🔌 Étape 3 : Câblage Physique

**Radar LD2451 → ESP32**

| Radar LD2451 | ESP32 | Couleur fil suggéré |
|--------------|-------|---------------------|
| TX | GPIO16 (RX2) | 🟢 Vert |
| RX | GPIO17 (TX2) | 🔵 Bleu |
| VCC | 5V (VIN) | 🔴 Rouge |
| GND | GND | ⚫ Noir |

**⚠️ Vérifications critiques :**
- ✅ TX du radar → RX de l'ESP (GPIO16)
- ✅ RX du radar → TX de l'ESP (GPIO17)
- ✅ Alimentation 5V (pas 3.3V)
- ✅ Masse commune (GND)

---

## 💻 Étape 4 : Première Configuration WiFi

### Méthode 1 : Serial Monitor (Recommandé)

1. **Ouvrir le Serial Monitor**
   - Dans Arduino IDE : `Outils > Moniteur série`
   - Configurer : **115200 baud**, **Nouvelle ligne**

2. **Observer les logs de démarrage**
   Vous devriez voir :
   ```
   [INFO] DevForgeESP v2.1.0-ld2451
   [INFO] Chip: ESP32, 240 MHz
   [INFO] Radar LD2451 initialisé sur GPIO16/17
   [INFO] Connexion Wi-Fi...
   ```

3. **Configurer le WiFi**
   - Si pas de WiFi configuré, l'ESP créera un point d'accès `DFESP-XXXX`
   - Sinon, entrer dans le Serial Monitor :
     ```
     WIFI=VotreSSID,VotreMotDePasse
     ```
   - Appuyer Entrée
   - L'ESP redémarre et se connecte

4. **Noter l'adresse IP**
   Une fois connecté, les logs affichent :
   ```
   [INFO] Wi-Fi connecté: 192.168.1.42
   ```
   **⚠️ Noter cette IP !**

---

## 🧪 Étape 5 : Test du Radar via API

### Test 1 : Vérifier l'ESP est accessible

**PowerShell Windows :**
```powershell
curl http://192.168.1.42/api/status | ConvertFrom-Json | ConvertTo-Json -Depth 10
```

**Réponse attendue :**
```json
{
  "uptime": 123,
  "wifi_ssid": "VotreWiFi",
  "wifi_rssi": -45,
  "chip": "esp32",
  "version": "2.1.0-ld2451"
}
```

### Test 2 : Données Radar

```powershell
curl http://192.168.1.42/api/radar | ConvertFrom-Json | ConvertTo-Json -Depth 10
```

**Si le radar fonctionne :**
```json
{
  "enabled": true,
  "connected": true,
  "target_count": 1,
  "targets": [
    {
      "index": 0,
      "x": 23.5,
      "y": 145.2,
      "distance": 147,
      "angle": 9,
      "speed": -2.3
    }
  ]
}
```

**Si radar non connecté :**
```json
{
  "enabled": true,
  "connected": false,
  "target_count": 0
}
```

### Dépannage si `connected: false`

1. **Vérifier le câblage**
   - TX/RX inversés ?
   - 5V bien présent ?
   - GND commun ?

2. **Vérifier les logs Serial Monitor**
   Chercher :
   ```
   [LD2451] Radar connecté
   ```
   Si absent :
   ```
   [LD2451] Échec connexion radar
   ```

3. **Test manuel du radar**
   - Débrancher l'ESP32
   - Utiliser un adaptateur USB-TTL à 256000 bauds
   - Vérifier que le radar envoie des trames (`0xAA 0xFF 0x03 0x00 ...`)

---

## 🌐 Étape 6 : Ajouter l'ESP dans l'App Web

1. **Aller sur** https://devforge-esp.jeser.app

2. **Menu principal** → Cliquer "Nouveau Device" ou "Ajouter ESP"

3. **Remplir le formulaire**
   - **Nom** : "ESP32 Radar Salon"
   - **Adresse IP locale** : `192.168.1.42` (votre IP notée)
   - **Type** : ESP32
   - **Composants** : Cocher "LD2451"

4. **Enregistrer**

5. **Accéder à l'onglet "Live"**
   - Section "Radar LD2451" devrait apparaître
   - Canvas 2D avec cibles détectées
   - Tableau : X, Y, Distance, Angle, Vitesse

---

## 🎨 Étape 7 : Tests Fonctionnels

### Test A : Détection Statique
1. Se tenir immobile à 1-2 mètres devant le radar
2. Vérifier dans l'app : 1 cible, vitesse ~0 cm/s
3. Observer position X/Y stable

**Screenshot à prendre :** Canvas avec 1 cible immobile

### Test B : Mouvement Approche
1. Marcher vers le radar
2. Vérifier : vitesse **positive** (approche)
3. Observer distance diminuer

**Screenshot à prendre :** Tableau avec vitesse > 0

### Test C : Mouvement Éloignement
1. Reculer du radar
2. Vérifier : vitesse **négative** (éloignement)
3. Observer distance augmenter

### Test D : Multi-Cibles
1. Deux personnes devant le radar (positions différentes)
2. Vérifier : `target_count = 2`
3. Observer les deux cibles sur le canvas

**Screenshot à prendre :** Canvas avec 2-3 cibles

### Test E : Angles
1. Se déplacer latéralement (gauche puis droite)
2. Vérifier l'angle change (0° = devant, 90° = droite, 270° = gauche)

---

## 📸 Étape 8 : Captures d'Écran pour le Rapport

**7 screenshots à faire :**

1. **Page `/flash`**
   - URL : https://devforge-esp.jeser.app/flash
   - Montrer : Interface + instructions câblage

2. **Assistant `/nouveau` - Choix initial**
   - URL : https://devforge-esp.jeser.app/nouveau
   - Montrer : 3 cartes d'entrée avec animations

3. **Wizard "Par Fonction"**
   - Cliquer sur la carte violette "Par Fonction"
   - Montrer : Grille des 11 fonctions

4. **Pinout automatique**
   - Sélectionner "Détecter présence"
   - Montrer : Résultat avec carte suggérée + câblage GPIO16/17

5. **RadarView - Canvas**
   - Dans l'app, onglet "Live"
   - Montrer : Canvas 2D avec 2 cibles détectées

6. **RadarView - Tableau**
   - Même page, scroll vers le bas
   - Montrer : Tableau détaillé X/Y/Distance/Vitesse

7. **API `/api/radar` dans navigateur**
   - URL : `http://192.168.1.42/api/radar`
   - Montrer : JSON brut avec targets

**Outil :** Chrome DevTools → F12 → Ctrl+Shift+P → "Capture full size screenshot"

**Sauvegarder dans :** `/workspace/docs/screenshots/` (créer le dossier)

---

## 🏁 Checklist Finale

- [ ] Firmware compilé avec Arduino IDE
- [ ] ESP32 flashé (logs Serial OK)
- [ ] Radar LD2451 câblé sur GPIO16/17
- [ ] WiFi configuré (IP notée)
- [ ] `/api/status` répond HTTP 200
- [ ] `/api/radar` retourne `connected: true`
- [ ] ESP ajouté dans l'app web
- [ ] Onglet Live affiche le radar
- [ ] Test détection statique OK
- [ ] Test mouvement approche/éloignement OK
- [ ] Test multi-cibles (2 personnes) OK
- [ ] 7 screenshots sauvegardés
- [ ] Fichier .bin copié dans `/web/public/firmware/`

---

## 🆘 Support & Dépannage

### Problème : Flash échoue dans Arduino IDE

**Solution :**
1. Maintenir le bouton **BOOT** de l'ESP32 pendant que vous cliquez "Téléverser"
2. Relâcher le bouton BOOT quand "Connecting..." apparaît
3. Essayer un baudrate plus bas : `Outils > Upload Speed` → **115200**

### Problème : Radar `connected: false`

**Vérifications :**
1. Mesurer 5V sur VCC du radar (avec multimètre)
2. Échanger TX/RX (peut-être inversés)
3. Vérifier les soudures des fils
4. Tester le radar seul avec adaptateur USB-TTL 256000 bauds

### Problème : App web ne voit pas l'ESP

**Vérifications :**
1. Ping l'IP : `ping 192.168.1.42`
2. Vérifier firewall Windows (autoriser port 80)
3. ESP et PC sur même réseau WiFi (pas guest network)
4. Logs Serial Monitor : chercher erreurs

### Problème : Web Serial ne trouve pas COM3

**Solutions :**
1. Installer driver CP210x ou CH340 (selon puce USB de l'ESP32)
2. Vérifier Gestionnaire de périphériques Windows (Port COM actif)
3. Débrancher/rebrancher l'USB
4. Essayer un autre port USB (préférer USB 2.0)
5. Utiliser Chrome/Edge (pas Firefox)

---

## 📚 Documentation

- **Guide complet** : `GUIDE-TEST-LD2451.md`
- **Rapport Phase 2** : `RAPPORT-PHASE-2.md`
- **Code firmware** : `firmware/dfesp-native/`
- **Datasheet LD2451** : https://drive.google.com/file/d/1CYgZTaL4ab7rtGJjfAFKnTUZW3EpU28J

---

## ✅ Résultat Attendu

Après avoir suivi ces étapes, vous devriez avoir :

1. ✅ ESP32 fonctionnel avec firmware v2.1.0-ld2451
2. ✅ Radar LD2451 détectant 1-3 cibles en temps réel
3. ✅ Visualisation web 2D avec positions, vitesses, angles
4. ✅ API HTTP locale accessible (`/api/radar`)
5. ✅ 7 screenshots de validation
6. ✅ Preuve de concept complète du système DevForge ESP

**Temps estimé :** 1-2 heures (dont 30 min compilation première fois)

---

**Bon test ! 🚀**

En cas de blocage, consulter les logs Serial Monitor (115200 bauds) pour diagnostics détaillés.
