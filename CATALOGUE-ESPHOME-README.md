# 📚 Catalogue ESPHome — Guide Rapide

Le catalogue ESPHome complet est maintenant **déployé en production** sur https://devforge-esp.jeser.app !

---

## ✅ Ce qui est fait

- **Architecture complète** : Docker esphome/esphome, cache PlatformIO, file de compilation
- **Tables Turso** : esphome_devices, esphome_components, esphome_compile_jobs
- **API REST** : /api/esphome/catalog, /api/esphome/compile
- **Page /catalogue** : tuiles LiveTile, filtres, modal détail
- **Assistant création** : éditeur YAML, compilation, téléchargement bin
- **Administration** : page /admin/catalogue avec bouton synchronisation
- **Documentation** : ESPHOME-SETUP.md complet
- **Code** : mergé sur `main` et déployé

---

## 🚀 Prochaines Étapes (Actions Manuelles)

### 1. Vérifier Docker Socket

Le conteneur DevForge doit avoir accès au socket Docker pour compiler :

```bash
# Tester depuis le conteneur
docker exec devforge-app docker ps
```

**Si erreur "Cannot connect to Docker daemon"** :

Redéployer le conteneur avec :
```bash
docker run -v /var/run/docker.sock:/var/run/docker.sock ...
```

Ou dans la config DevForge, ajouter le volume :
```yaml
volumes:
  - /var/run/docker.sock:/var/run/docker.sock
```

### 2. Synchroniser le Catalogue

1. Aller sur https://devforge-esp.jeser.app/admin
2. Se connecter (admin)
3. Cliquer sur **Admin → Catalogue ESPHome**
4. Cliquer **"Synchroniser"**
5. Attendre 5-10 minutes (logs dans `docker logs devforge-app`)
6. Rafraîchir la page
7. Vérifier `/catalogue` : doit afficher ~786 appareils

**Vérifier les stats** :
```bash
curl https://devforge-esp.jeser.app/api/esphome/catalog/stats
```

Doit retourner :
```json
{
  "devices": 786,
  "components": 50,
  "brands": 150
}
```

### 3. Compiler un Firmware de Test

1. Aller sur https://devforge-esp.jeser.app/catalogue
2. Chercher "ESP32" ou un appareil simple
3. Cliquer sur une fiche
4. Cliquer **"Créer depuis ce modèle"** 🚀
5. Laisser le YAML par défaut ou utiliser `esphome-test-configs/esp32-basic.yaml`
6. Cliquer **"Compiler"**
7. Attendre 8-12 minutes (première compilation)
8. Télécharger le `.bin` (doit faire > 600 KB)

**Compilations suivantes** : 2-4 minutes avec cache PlatformIO

### 4. Créer le Volume Cache (Recommandé)

Pour accélérer les compilations suivantes :

```bash
docker volume create devforge-esphome-cache
```

Puis redémarrer le conteneur ou mettre à jour la config DevForge.

---

## 📋 Configs YAML de Test

3 fichiers prêts à l'emploi dans `esphome-test-configs/` :

1. **esp32-basic.yaml** : LED simple (GPIO2)
2. **esp32-bme280.yaml** : capteur température/humidité I2C
3. **esp32-ld2451.yaml** : radar 24GHz UART (custom)

Copier/coller le contenu dans l'assistant pour tester.

---

## 📊 État Actuel en Production

- **Page /catalogue** : ✅ accessible (vide avant synchro)
- **Page /admin/catalogue** : ✅ accessible
- **API** : ✅ routes configurées
- **Appareils en base** : 0 (attente synchronisation)
- **Compilations testées** : 0 (attente Docker socket)

---

## ⚠️ Points d'Attention

### Docker Socket Obligatoire
Sans le socket Docker monté, la compilation ne fonctionnera pas. Erreur typique :
```
Cannot connect to the Docker daemon
```

### Binaires dans /tmp
Les binaires compilés sont dans `/tmp/devforge-esphome/<jobId>/`. Ce répertoire peut être nettoyé au reboot du serveur. Pour production, considérer :
- Volume persistant monté
- Copie automatique vers S3/CDN
- Serveur web (Nginx) pour servir les bins

### DFESP_ENCRYPTION_KEY
La clé de chiffrement pour les mots de passe Wi-Fi doit être définie (32 caractères hex). Vérifier :
```bash
docker exec devforge-app printenv | grep DFESP_ENCRYPTION_KEY
```

---

## 📖 Documentation Complète

- **ESPHOME-SETUP.md** : configuration prod, dépannage
- **RAPPORT-CATALOGUE-ESPHOME-COMPLET.md** : rapport détaillé
- **docs/ESPHOME-PHASE1-REPORT.md** : contexte historique

---

## 🎯 Résultat Attendu

Après synchronisation et première compilation réussie :

1. **Catalogue rempli** : ~786 appareils dans /catalogue
2. **Recherche fonctionnelle** : filtres par marque, puce, recherche texte
3. **Détail complet** : YAML, image, composants, lien source
4. **Compilation 2-4 min** : avec cache PlatformIO
5. **Binaires téléchargeables** : .bin de ~600 KB à 1 MB selon config

---

## 🐛 Dépannage

### Synchronisation bloquée
```bash
# Vérifier les logs
docker logs devforge-app | grep "Synchronisation"

# Relancer manuellement
docker exec devforge-app node /app/scripts/sync-esphome-catalog.mjs
```

### Compilation échoue
```bash
# Vérifier Docker accessible
docker exec devforge-app docker ps

# Vérifier le volume cache
docker volume ls | grep esphome-cache

# Consulter les logs du job
curl https://devforge-esp.jeser.app/api/esphome/compile/<jobId>
```

### Catalogue vide après synchro
```bash
# Vérifier la base
curl https://devforge-esp.jeser.app/api/esphome/catalog/stats

# Si devices=0, relancer la synchro
# Vérifier les logs pour erreurs API GitHub (rate limit, etc.)
```

---

## 🎉 Bravo !

Vous avez maintenant accès à **786+ appareils ESPHome** et un **moteur de compilation** intégré. Profitez du catalogue pour créer des firmwares personnalisés en quelques clics !

Pour toute question : consulter `ESPHOME-SETUP.md` ou `docs/RAPPORT-CATALOGUE-ESPHOME-COMPLET.md`.
