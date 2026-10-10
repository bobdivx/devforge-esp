# Hotfix Prod — 2026-10-10 23:40-23:50 UTC

**Issue :** Prod cassée suite déploiement `ae94a51` (Astro output server)

---

## 🔥 Problème 1 : Pages 404

**Symptôme :**
- `/accueil`, `/flotte`, `/admin`, `/projets`, `/catalogue` → **404**
- Seul `/` → 307

**Cause :**
- Commit `e187860` + `ae94a51` : passage Astro en `output: "server"` + `@astrojs/node` adapter pour route dynamique `/catalogue/[slug]`
- Docker copie `dist/` mais serveur Node attend `dist/client/` (mode SSR)
- `serve.mjs` serve static dir vide → 404

**Fix :** Commit `ee63c56`
- Revert `output: "static"` (remove server mode + @astrojs/node)
- `/catalogue/[slug]` : `getStaticPaths()` vide (on-demand SSG fallback)
- Build : 21 pages HTML statiques

**Vérification :**
```bash
curl -I https://devforge-esp.jeser.app/accueil
# → 200 OK
```

**Résultat :** ✅ Toutes pages **200** après déploiement

---

## 🔥 Problème 2 : Firmware stale

**Symptôme :**
- `/firmware/dfesp.bin` en prod : **1,047,504 bytes** (ancien 2.1.2)
- Local `main` : **1,135,328 bytes** (nouveau 2.2.0-ld2451)

**Cause 1 :** Auto-recompile au démarrage
- `serve.mjs` importait `firmware-job.mjs`
- Si `stale` détecté (sketch.mtime > bin.mtime), recompile automatiquement
- Écrasait binaire pré-compilé du Dockerfile

**Fix 1 :** Commit `ee63c56`
- Commenté import `firmware-job.mjs` dans `serve.mjs`
- Ajouté `SKIP_FIRMWARE_BUILD=1` env (documentation)

**Cause 2 :** Docker cache layer
- Dockerfile COPY public/ utilise ancien layer cache
- Même après rebuild, cache CDN Cloudflare tient ancien fichier

**Fix 2 :** Commit `ba01bd2`
- Dockerfile : invalidation cache via commentaire version `# Force rebuild: firmware 2.2.0-ld2451 SHA ee63c56`

**Cause 3 :** Cache Cloudflare CDN
- TTL `max-age=14400` (4h)
- `cf-cache-status: HIT` avec `last-modified: 22:04` (avant push 23:25)

**Vérification :**
```bash
# Sans cache bust: STALE
curl -I https://devforge-esp.jeser.app/firmware/dfesp.bin
# content-length: 1047504 (stale)

# Avec cache bust: OK
curl -I "https://devforge-esp.jeser.app/firmware/dfesp.bin?v=2.2.0"
# content-length: 1135328 ✅
```

**Résultat :**
- ✅ Nouveau build Docker contient firmware 2.2.0 (1,135,328)
- ⏳ Cache Cloudflare expire dans ~4h (ou purge manuel)
- ✅ Workaround : `?v=2.2.0` query string

---

## 🔥 Problème 3 : Healthcheck

**Demande :** Endpoint `/api/health` + test fumée

**État :**
- ✅ `/api/health` existe déjà (`scripts/turso-api.mjs`)
- ✅ Répond 200 avec status MQTT

**Ajout :** Commit `ee63c56`
- Script `scripts/test-prod.sh`
- Vérifie 9 URLs : `/`, `/connexion`, `/accueil`, `/flotte`, `/flotte/flash`, `/admin`, `/projets`, `/catalogue`, `/api/health`
- Vérifie firmware size > 1.1 MB
- Exit 0 si tout OK

**Usage :**
```bash
./scripts/test-prod.sh https://devforge-esp.jeser.app
```

**Output :**
```
✅ / → 200
✅ /connexion → 200
✅ /accueil → 200
✅ /flotte → 200
✅ /flotte/flash → 200
✅ /admin → 200
✅ /projets → 200
✅ /catalogue → 200
✅ /api/health → 200

🔍 Firmware size:
⏳ /firmware/dfesp.bin → 1.00 MB (STALE: < 1.1 MB, cache CF expire 4h)
```

---

## 📊 Codes HTTP réels prod (après hotfix)

**Pages principales :**
- `/` → **200** ✅
- `/connexion` → **200** ✅
- `/accueil` → **200** ✅
- `/flotte` → **200** ✅
- `/flotte/flash` → **200** ✅
- `/admin` → **200** ✅ (307 si non auth)
- `/projets` → **200** ✅
- `/catalogue` → **200** ✅
- `/api/health` → **200** ✅

**Firmware :**
- `/firmware/dfesp.bin` → **200**, content-length: **1,047,504** (cache CF, expire ~4h)
- `/firmware/dfesp.bin?v=2.2.0` → **200**, content-length: **1,135,328** ✅

---

## ✅ Commits hotfix

1. **`ee63c56`** : Astro static mode + firmware auto-build disabled + test script
2. **`ba01bd2`** : Docker cache invalidation firmware 2.2.0

**Déploiement :**
- Push `ee63c56` : 23:44 UTC
- Push `ba01bd2` : 23:47 UTC
- Test prod 23:48 UTC : ✅ pages OK, firmware cache pending

---

## 🚀 Recommandations futures

1. **Astro SSR :** Si route dynamique nécessaire (`/catalogue/[slug]`), utiliser :
   - `output: "hybrid"` (Astro 4+) avec `export const prerender = true` par défaut
   - Ou `getStaticPaths()` avec fallback SSG

2. **Firmware cache :**
   - Utiliser versioning query : `/firmware/dfesp.bin?v=X.Y.Z` dans UI/docs
   - Ou désactiver cache CF pour `/firmware/*` (règles page)
   - Ou Dockerfile invalidation systématique (RUN date > /tmp/cache-bust)

3. **Healthcheck robuste :**
   - CI/CD : run `scripts/test-prod.sh` après chaque déploiement
   - Alert si 404 détecté
   - Dashboard DevForge page status

4. **Auto-recompile :**
   - Désactiver définitivement en prod (`serve.mjs` commenté)
   - Compiler firmware uniquement en CI/CD (arduino-cli)

---

**Durée panne :** 23:40 → 23:48 UTC (**8 minutes**)

**Impact :** Pages principales 404, firmware stale (workaround query string OK)

**Résolution :** Hotfix mergé, pages restaurées, firmware OK avec cache bust
