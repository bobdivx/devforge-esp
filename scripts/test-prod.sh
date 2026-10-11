#!/bin/bash
set -e

BASE_URL="${1:-https://devforge-esp.jeser.app}"

echo "🔍 Test prod: $BASE_URL"
echo ""

PAGES=(
  "/"
  "/connexion"
  "/accueil"
  "/appareils"
  "/appareils/flash"
  "/appareils/fiche"
  "/appareils/composants"
  "/lab"
  "/prod"
  "/admin"
  "/catalogue"
  "/catalogue/composants"
  "/api/health"
)

FAIL=0

for page in "${PAGES[@]}"; do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" -L "$BASE_URL$page")
  if [ "$CODE" = "200" ] || [ "$CODE" = "307" ]; then
    echo "✅ $page → $CODE"
  else
    echo "❌ $page → $CODE"
    FAIL=1
  fi
done

echo ""
echo "🔍 Redirections /flotte → /appareils (301, query conservée) :"
check_redirect() {
  local from="$1" to="$2"
  local out code location
  out=$(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" "$BASE_URL$from")
  code="${out%% *}"
  location="${out#* }"
  if [ "$code" = "301" ] && [ "$location" = "$BASE_URL$to" ]; then
    echo "✅ $from → 301 $to"
  else
    echo "❌ $from → $code $location (attendu 301 $to)"
    FAIL=1
  fi
}
check_redirect "/flotte" "/appareils"
check_redirect "/flotte/flash" "/appareils/flash"
check_redirect "/flotte/flash?device=abc" "/appareils/flash?device=abc"
check_redirect "/flotte/fiche?id=abc" "/appareils/fiche?id=abc"
check_redirect "/flotte/composants" "/appareils/composants"
check_redirect "/flotte/nouveau" "/appareils/flash"
check_redirect "/projets" "/prod"
check_redirect "/projets/nouveau?stage=lab" "/appareils/flash?stage=lab"

echo ""
echo "🔍 /prod et /lab listent les appareils (grille StageDevices, plus la liste de projets) :"
for page in /prod /lab; do
  if curl -sL "$BASE_URL$page" | grep -q "StageDevices"; then
    echo "✅ $page → grille d'appareils"
  else
    echo "❌ $page → grille d'appareils absente"
    FAIL=1
  fi
done

echo ""
echo "🔍 Sécurité Wi‑Fi (sans session) :"
check_status() {
  local label="$1" expected="$2"
  shift 2
  local code
  code=$(curl -s -o /tmp/dfesp-prod-body -w "%{http_code}" "$@")
  if [ "$code" = "$expected" ]; then
    echo "✅ $label → $code"
  else
    echo "❌ $label → $code (attendu $expected)"
    FAIL=1
  fi
}
check_status "GET /api/wifi-networks" 401 "$BASE_URL/api/wifi-networks"
check_status "POST /api/devices/x/provisioning" 401 -X POST -H "content-type: application/json" -d '{"wifiId":"x"}' "$BASE_URL/api/devices/x/provisioning"
WIFI_BODY=$(curl -s "$BASE_URL/api/admin/wifi-secrets?passwords=true")
if echo "$WIFI_BODY" | grep -qi '"password"'; then
  echo "❌ /api/admin/wifi-secrets?passwords=true renvoie un champ password"
  FAIL=1
else
  echo "✅ /api/admin/wifi-secrets?passwords=true → aucun mot de passe"
fi
check_status "POST /api/devices/x/heartbeat (jeton faux)" 404 -X POST -H "x-device-token: faux" -H "content-type: application/json" -d '{}' "$BASE_URL/api/devices/inconnu-test/heartbeat"
check_status "POST /api/devices/x/native sans session" 401 -X POST -H "content-type: application/json" -d '{"path":"/api/status"}' "$BASE_URL/api/devices/inconnu-test/native"
check_status "POST /api/devices/x/detect sans session" 401 -X POST -H "content-type: application/json" -d '{}' "$BASE_URL/api/devices/inconnu-test/detect"
check_status "GET /api/esphome/reference (public)" 200 "$BASE_URL/api/esphome/reference"
check_status "GET /api/devices/x/yaml sans session" 401 "$BASE_URL/api/devices/inconnu-test/yaml"
check_status "PUT /api/devices/x/yaml sans session" 401 -X PUT -H "content-type: application/json" -d '{}' "$BASE_URL/api/devices/inconnu-test/yaml"
check_status "GET /api/devices/x/esphome/stream sans session" 401 "$BASE_URL/api/devices/inconnu-test/esphome/stream"
check_status "POST /api/devices/x/esphome/command sans session" 401 -X POST -H "content-type: application/json" -d '{}' "$BASE_URL/api/devices/inconnu-test/esphome/command"
check_status "POST /api/devices/x/migrate/ota sans session" 401 -X POST -H "content-type: application/json" -d '{}' "$BASE_URL/api/devices/inconnu-test/migrate/ota"
check_status "GET /api/devices/x/yaml/export.zip sans session" 401 "$BASE_URL/api/devices/inconnu-test/yaml/export.zip"

echo ""
echo "🔍 Composants ESPHome maison embarqués (sans GitHub) :"
HEALTH=$(curl -s "$BASE_URL/api/health")
if echo "$HEALTH" | grep -q '"esphomeComponents":{"dir":"/app/esphome-components","components":\[[^]]*"ld2451"'; then
  echo "✅ /api/health : /app/esphome-components contient ld2451"
else
  echo "❌ /api/health : composants maison absents ($(echo "$HEALTH" | grep -o '"esphomeComponents":{[^}]*}'))"
  FAIL=1
fi
check_status "GET OTA de migration, jeton inconnu" 404 "$BASE_URL/api/esphome/compile/inconnu/ota/aaaaaaaaaaaaaaaaaaaaaaaa.bin"
check_status "POST /api/esp-relay (relais ouvert supprimé)" 405 -X POST -H "content-type: application/json" -d '{"espUrl":"http://10.0.0.1","path":"/"}' "$BASE_URL/api/esp-relay"

echo ""
echo "🔍 Firmware size:"
SIZE=$(curl -sI "$BASE_URL/firmware/dfesp.bin" | grep -i content-length | awk '{print $2}' | tr -d '\r')
if [ -n "$SIZE" ]; then
  SIZE_MB=$(awk "BEGIN { printf \"%.2f\", $SIZE / 1048576 }")
  if [ "$SIZE" -gt "1100000" ]; then
    echo "✅ /firmware/dfesp.bin → ${SIZE_MB} MB (OK: > 1.1 MB)"
  else
    echo "❌ /firmware/dfesp.bin → ${SIZE_MB} MB (STALE: < 1.1 MB)"
    FAIL=1
  fi
else
  echo "❌ /firmware/dfesp.bin → size unknown"
  FAIL=1
fi

echo ""
if [ $FAIL -eq 0 ]; then
  echo "✅ All checks passed"
  exit 0
else
  echo "❌ Some checks failed"
  exit 1
fi
