# Configuration ESPHome pour DevForge-ESP

## Architecture de compilation

Le système de compilation ESPHome utilise le conteneur Docker officiel `esphome/esphome:2024.12.2` pour compiler les configurations YAML en firmwares binaires.

### Prérequis en production

Pour que la compilation fonctionne, le conteneur DevForge doit avoir accès au socket Docker de l'hôte.

#### Option 1: Montage du socket Docker (recommandé pour DevForge)

Dans la configuration de déploiement DevForge, ajouter le montage suivant :

```yaml
volumes:
  - /var/run/docker.sock:/var/run/docker.sock
```

Ou en ligne de commande Docker :

```bash
docker run -v /var/run/docker.sock:/var/run/docker.sock ...
```

#### Option 2: Service ESPHome séparé (alternative)

Déployer un conteneur ESPHome permanent :

```bash
docker run -d \
  --name devforge-esphome \
  -v esphome-config:/config \
  -v esphome-cache:/cache \
  -p 6052:6052 \
  esphome/esphome:2024.12.2 \
  dashboard /config
```

Puis configurer `ESPHOME_API_URL=http://devforge-esphome:6052` dans les variables d'environnement.

## Variables d'environnement

```bash
# Répertoire de build (optionnel, défaut: /tmp/devforge-esphome)
ESPHOME_BUILDS_DIR=/tmp/devforge-esphome

# Clé de chiffrement pour les secrets Wi-Fi (OBLIGATOIRE en prod)
DFESP_ENCRYPTION_KEY=<32 caractères hexadécimaux>
```

## Volumes Docker recommandés

- `devforge-esphome-cache` : cache PlatformIO (économise 5-10 minutes par compilation)
- `/tmp/devforge-esphome` : répertoire de travail temporaire

## Synchronisation du catalogue

### Première synchronisation

Depuis Admin → Catalogue ESPHome, cliquer sur "Synchroniser le catalogue".

Ou en ligne de commande :

```bash
node scripts/sync-esphome-catalog.mjs
```

Cette opération importe :
- ~786 appareils depuis github.com/esphome/esphome-devices
- Composants populaires ESPHome (capteurs I2C, UART, GPIO, etc.)

Durée : 5-10 minutes selon la connexion.

### Planification automatique

Ajouter un cron pour synchroniser toutes les semaines :

```cron
0 3 * * 0 cd /app && node scripts/sync-esphome-catalog.mjs
```

## Compilation

### Flux de compilation

1. **Création du job** : `POST /api/esphome/compile`
   ```json
   {
     "yamlContent": "...",
     "chip": "esp32",
     "deviceName": "mon_appareil"
   }
   ```

2. **Suivi du job** : `GET /api/esphome/compile/:jobId`
   - Polling toutes les 2 secondes
   - Progression de 0 à 100%
   - Logs en temps réel

3. **Téléchargement** : fichier `.bin` dans `binPath`

### Injection automatique des secrets Wi-Fi

Le compilateur injecte automatiquement les réseaux Wi-Fi configurés dans Admin → Wi-Fi.

Les mots de passe sont chiffrés au repos avec `DFESP_ENCRYPTION_KEY`.

## Performances

- **Première compilation** : 8-12 minutes (téléchargement toolchain PlatformIO)
- **Compilations suivantes** : 2-4 minutes (cache utilisé)
- **RAM nécessaire** : 2 GB minimum, 4 GB recommandé
- **CPU** : 2 cores minimum

### Limite : 1 compilation à la fois

Pour économiser les ressources, une seule compilation tourne en parallèle. Les jobs suivants sont mis en file d'attente.

## Licence et attribution

Le catalogue est issu de **github.com/esphome/esphome-devices** (GPL-3.0).

Chaque fiche affiche :
- Mention "Licence GPL-3.0"
- Lien vers la source originale

## Dépannage

### Erreur "Docker n'est pas disponible"

Vérifier que le socket Docker est monté :

```bash
ls -l /var/run/docker.sock
docker ps
```

### Erreur "Cannot connect to Docker daemon"

Le conteneur DevForge n'a pas les permissions. Ajouter l'utilisateur au groupe `docker` ou lancer en root.

### Compilation bloquée à 25%

Le téléchargement du toolchain PlatformIO est en cours. Attendre 5-10 minutes.

### Cache PlatformIO non utilisé

Vérifier que le volume `devforge-esphome-cache` existe :

```bash
docker volume ls | grep esphome-cache
```

## Composants spéciaux

### HLK-LD2451 (radar 24GHz)

Le composant LD2451 n'est pas encore dans ESPHome officiel. Utiliser la configuration UART custom :

```yaml
uart:
  tx_pin: GPIO17
  rx_pin: GPIO16
  baud_rate: 256000

sensor:
  - platform: custom
    lambda: |-
      // Code custom pour LD2451
      return {};
```

La compilation inclut automatiquement le code nécessaire.

## Support

Pour tout problème, consulter :
- Documentation ESPHome : https://esphome.io
- GitHub DevForge-ESP : https://github.com/bobdivx/devforge-esp
