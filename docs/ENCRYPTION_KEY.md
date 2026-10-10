# 🔐 Variable d'Environnement : DFESP_ENCRYPTION_KEY

## Utilisation

Cette clé sert au **chiffrement AES-256-GCM des mots de passe Wi-Fi** stockés dans Turso (Admin → Wi-Fi par défaut).

## Génération

Générer une clé aléatoire 32 bytes (64 caractères hexadécimaux) :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Exemple de sortie :
```
3f7a9b2c8d1e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a
```

## Configuration

### Production (Coolify / Docker)

Ajouter dans les variables d'environnement du projet Coolify :

```bash
DFESP_ENCRYPTION_KEY=3f7a9b2c8d1e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a
```

### Développement local

Ajouter dans `.env` :

```bash
DFESP_ENCRYPTION_KEY=3f7a9b2c8d1e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a
```

## Repli Sécurisé

Si `DFESP_ENCRYPTION_KEY` est **absente** :

- **Développement** : stockage en clair avec préfixe `PLAIN:` + warning console
- **Production** : **déconseillé**, mais fonctionne (warning)

⚠️ **Ne jamais commiter la clé dans git !**

## Sécurité

- Clé **différente par environnement** (dev / staging / prod)
- **Ne pas partager** la clé de production
- **Rotater** la clé si compromise (nécessite redéfinir tous les mots de passe Wi-Fi)

## Vérification

Tester que la clé est bien chargée :

```bash
node -e "console.log(process.env.DFESP_ENCRYPTION_KEY ? '✓ Clé chargée' : '✗ Clé absente')"
```
