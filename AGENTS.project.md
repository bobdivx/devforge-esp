# DevForgeESP — consignes projet

## Base de données

**Turso uniquement** (`@libsql/client`).

- Variables : `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`
- Couche données : `scripts/turso-store.mjs`, `scripts/turso-identity.mjs`, `scripts/turso-api.mjs`
- Ne pas introduire Neon, Postgres, PGLite, ni une autre DB « de secours »
- Le broker Rust lab n’est **pas** la source de vérité des devices

## Frontend

- Astro + **Preact uniquement** dans `web/` (pas de React)
- UI française, tuiles interactives (`RecordTile` / hub-tiles)
- Préfixe produit : `dfesp` (deviceKey, MQTT, cookie `dfesp_session`, prefs firmware)

## Ports

| Service | Port |
|---------|------|
| Web Astro / Docker | **8080** |
| API lab Rust | **8787** (interne) |
| MQTT lab TCP | **1883** |
| MQTT lab WebSocket | **`/`** et **`/mqtt`** (sous-protocole `mqtt`, proxifié sur 8080) |

## Compte seed

`admin@devforge.local` / `Admin123!` (créé si DB vide)
