# Refonte UX Phase 3 — QA Visuelle

**Date :** 2026-10-10  
**Commit :** `5df89f9`  
**Status :** ✅ Composants branchés, pages refactored, build OK

---

## 🎯 Objectifs Phase 3

1. **Brancher** LiveTile, EmptyState, CreationWizard dans les pages existantes
2. **Unifier** toutes les tuiles sur LiveTile (style Admin amélioré)
3. **Réorganiser** navigation (lien Catalogue déjà fait Phase 1)
4. **QA visuelle** chaque page avant déclarer fini

---

## ✅ Composants branchés

### LiveTile (`web/components/LiveTile.tsx`)

**Features :**
- Status dots animés (online/offline/warning/idle)
- Signal bars (RSSI)
- Sparkline trends (chart.js polyline)
- Meta: value, uptime, lastSeen
- Actions rapides (boutons inline)
- Variants: default, add (tuile +), compact
- Hover effects: translate-y + scale + gradient overlay
- Loading overlay avec spinner

**CSS Animations :**
```css
@keyframes fadeIn { from { opacity: 0; transform: translateY(-4px); } }
@keyframes countUp { from { opacity: 0; transform: scale(0.8); } }
@keyframes draw { stroke-dashoffset animation }
```

### EmptyState (`web/components/EmptyState.tsx`)

**Variants :**
- `illustration`: devices, projects, search, error (SVG built-in)
- `icon`: custom icon (Lucide)
- `action`: bouton CTA (href ou onClick)

**Usage :**
- État vide flotte (aucun appareil)
- Résultats recherche vides
- Erreurs chargement dashboard

---

## ✅ Pages refactored

### 1. `/accueil` → `HomeDashboardModern`

**Avant :** `HomeDashboard` (chart.js bar, stats brutes)

**Après :**
- **Vue overview :** 4 LiveTile (Production, Lab, MQTT, Home Assistant)
  - Status dots selon état (online/offline/warning)
  - Meta value: `online/total` devices
  - Href vers sections respectives
- **Actions rapides :** 3 LiveTile compact
  - Créer appareil → `/flotte/nouveau`
  - Catalogue ESPHome → `/catalogue`
  - Tous appareils → `/flotte`
- **Alertes :** Alert warning si `production.alerting > 0`

**Chargement :**
- API `GET /api/dashboard` (poll 10s)
- Loading spinner
- EmptyState si erreur

**Vérifié :**
- ✅ Build OK
- ⏳ Prod test: vérifier stats production/lab live
- ⏳ Prod test: clic actions rapides → navigation

---

### 2. `/flotte` → `FleetModern`

**Avant :** `Fleet` (RecordTile, sheet détail complexe)

**Après :**
- **Stats :** 3 cards stats (total, online, offline)
- **Filtres :**
  - Barre recherche (nom/deviceKey)
  - Join buttons: Tous, En ligne, Hors ligne
- **Grille devices :**
  - **Tuile +** (variant add) → `/flotte/nouveau`
  - Devices: LiveTile avec icon Wifi/Activity, status dot, meta value (profile label), children (chip + lastSeen)
  - Href → `/flotte/fiche?id={id}`
- **EmptyState :**
  - Si aucun device: illustration "devices" + CTA "Créer"
  - Si recherche vide: icon Search + "Aucun trouvé"

**Chargement :**
- API `GET /api/devices` (poll 10s)
- Loading spinner

**Vérifié :**
- ✅ Build OK
- ⏳ Prod test: vérifier grille devices + tuile +
- ⏳ Prod test: recherche/filtres live
- ⏳ Prod test: clic device → fiche détail

---

### 3. `/admin` → `AdminHomeModern`

**Avant :** `AdminHome` → `AdminHubTiles` (AppTile générique)

**Après :**
- **Sections admin :** 6 LiveTile compact
  - Comptes (Users icon)
  - Courtier MQTT (Radio icon)
  - Wi-Fi par défaut (Wifi icon)
  - Home Assistant (Home icon)
  - Réglages (Settings2 icon)
  - Firmwares (Cpu icon)
- **Guard :** Loading/Locked si non admin
- **Style :** unifié LiveTile, hover effects

**Vérifié :**
- ✅ Build OK
- ⏳ Prod test: vérifier admin access (role check)
- ⏳ Prod test: clic sections → pages admin respectives

---

## 🎨 Unification style

**Avant :** RecordTile (record-tile.tsx) + AppTile (Spaces.tsx)

**Après :** LiveTile unique

**Style unifié :**
- Base: `card bg-base-100 shadow-md hover:shadow-xl`
- Hover: `-translate-y-1` + `scale-[1.02]`
- Border: `border-base-200` (default) ou `border-dashed border-base-300` (add)
- Gradient overlay: `bg-gradient-to-br from-primary/5` (opacity 0 → 100 on hover)
- Actions: `btn btn-sm` avec variants (primary, secondary, ghost, outline)
- Loading: absolute overlay `bg-base-100/80 backdrop-blur-sm`

**Tuile + (add variant) :**
- Border dashed
- Icon opacity-40
- Text "Ajouter un appareil"
- Href `/flotte/nouveau` ou onClick custom

---

## 📋 Checklist QA prod

### Pages à vérifier visuellement

- [ ] `/accueil` (HomeDashboardModern)
  - [ ] Stats Production/Lab/MQTT/HA affichées
  - [ ] Status dots corrects (online/offline)
  - [ ] Actions rapides cliquables
  - [ ] Alert si devices alerting
  - [ ] Responsive mobile

- [ ] `/flotte` (FleetModern)
  - [ ] Stats total/online/offline
  - [ ] Tuile + visible et cliquable
  - [ ] Devices en grille avec status
  - [ ] Recherche temps réel fonctionne
  - [ ] Filtres Tous/Online/Offline
  - [ ] EmptyState si vide
  - [ ] Hover effects smooth
  - [ ] Clic device → fiche

- [ ] `/admin` (AdminHomeModern)
  - [ ] Guard: redirige si non-admin
  - [ ] 6 sections visibles
  - [ ] Icons corrects
  - [ ] Hover effects
  - [ ] Clic section → page admin

- [ ] `/catalogue` (EsphomeCatalog) — déjà fait Phase 1
  - [ ] Tuiles devices
  - [ ] Recherche + filtres
  - [ ] Clic device → détail
  - [ ] Footer GPL

- [ ] `/flotte/nouveau` (CreationWizard)
  - ⏳ À refactor next (utiliser CreationWizard moderne)

- [ ] `/projets`, `/lab`
  - ⏳ À refactor next (utiliser LiveTile)

---

## 🚧 Reste à faire

### Pages non encore refactored

1. **Projets** (`/projets`)
   - Actuellement : liste basique
   - À faire : grille LiveTile par projet, tuile + pour créer

2. **Lab** (`/lab`)
   - Actuellement : similaire projets
   - À faire : grille devices lab avec status

3. **CreationWizard** (`/flotte/nouveau`)
   - Composant existe : `web/islands/CreationWizard.tsx` + wizard subfolder
   - **Pas encore branché** dans `/flotte/nouveau`
   - À faire : remplacer wizard actuel par CreationWizard moderne

### Composants créés mais non utilisés

- `web/islands/CreationWizard.tsx` ✅ existe
- `web/islands/wizard/WizardByBoard.tsx` ✅ existe
- `web/islands/wizard/WizardByFunction.tsx` ✅ existe
- `web/islands/wizard/WizardByComponent.tsx` ✅ existe

**Action :** brancher dans `/flotte/nouveau` next commit

---

## 📸 Captures attendues (prod test)

1. **Accueil dashboard** : 4 stats + 3 actions rapides
2. **Flotte grille** : tuile + + devices avec status dots
3. **Flotte recherche** : filtrage temps réel
4. **Admin hub** : 6 sections LiveTile compact
5. **Catalogue ESPHome** : tuiles devices (déjà fait Phase 1)
6. **Mobile responsive** : grille 1 col mobile, 2-4 cols desktop

---

## 🎯 Next steps

1. **QA visuelle prod** (immédiat)
   - Déployer commit `5df89f9`
   - Tester chaque page checklist ci-dessus
   - Capturer screenshots

2. **Projets/Lab pages** (Phase 4)
   - Refactor avec LiveTile
   - Grille par projet/device
   - Tuile +

3. **CreationWizard integration** (Phase 5)
   - Brancher dans `/flotte/nouveau`
   - Flow: Board → Function → Component
   - Validation + preview

4. **Retours QA** (si bugs détectés)
   - Fixes hover/responsive
   - Ajustements colors/spacing
   - Performance optimizations

---

**Statut :** Phase 3 branchée, build OK, attente QA prod visuelle avant déclarer fini.
