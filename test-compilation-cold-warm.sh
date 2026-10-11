#!/bin/bash
set -euo pipefail

PROD_URL="https://devforge-esp.jeser.app"
COOKIE_JAR="/tmp/test-user-cookies.txt"
TEST_EMAIL="compile-test-$(date +%s)@devforge.local"
TEST_PASSWORD="TestCompile2026!"

rm -f "$COOKIE_JAR"

echo "=== Création compte de test: $TEST_EMAIL ==="
SIGNUP_RESP=$(curl -s -c "$COOKIE_JAR" -b "$COOKIE_JAR" \
  -X POST "$PROD_URL/api/auth/signup" \
  -H "Content-Type: application/json" \
  -d "{\"name\":\"Compile Test\",\"email\":\"$TEST_EMAIL\",\"password\":\"$TEST_PASSWORD\"}")

if echo "$SIGNUP_RESP" | grep -q '"user"'; then
  echo "✅ Compte créé et connecté: $TEST_EMAIL"
  USER_ID=$(echo "$SIGNUP_RESP" | jq -r '.user.id')
else
  echo "❌ Signup failed: $SIGNUP_RESP"
  exit 1
fi

echo ""
echo "=== Test 1: Compilation COLD - Sonoff BASIC R2 (ESP8266) ==="
COLD_YAML=$(cat <<'YAML'
esphome:
  name: sonoff-basic-cold
  platform: ESP8266
  board: esp01_1m

wifi:
  ssid: !secret wifi_ssid
  password: !secret wifi_password

logger:
api:
  encryption:
    key: !secret api_encryption_key
ota:
  password: !secret ota_password

switch:
  - platform: gpio
    name: "Relay"
    pin: GPIO12
    id: relay
YAML
)

COLD_START=$(date +%s)
COLD_JOB=$(curl -s -c "$COOKIE_JAR" -b "$COOKIE_JAR" \
  -X POST "$PROD_URL/api/esphome/compile" \
  -H "Content-Type: application/json" \
  -d "{\"yamlContent\":$(echo "$COLD_YAML" | jq -Rs .),\"chip\":\"esp8266\"}" \
  | jq -r '.id // empty')

if [ -z "$COLD_JOB" ]; then
  echo "❌ Échec création job cold"
  exit 1
fi

echo "Job cold: $COLD_JOB"
while true; do
  JOB_DATA=$(curl -s -b "$COOKIE_JAR" "$PROD_URL/api/esphome/compile/$COLD_JOB")
  STATUS=$(echo "$JOB_DATA" | jq -r '.status // "null"')
  if [ "$STATUS" = "completed" ] || [ "$STATUS" = "failed" ]; then
    break
  fi
  echo "  Status: $STATUS"
  sleep 10
done

COLD_END=$(date +%s)
COLD_DURATION=$((COLD_END - COLD_START))
COLD_BIN_SIZE=$(echo "$JOB_DATA" | jq -r '.binSize // 0')

echo "✅ Compilation COLD terminée en ${COLD_DURATION}s - Taille: ${COLD_BIN_SIZE} octets"

echo ""
echo "=== Test 2: Compilation WARM - Generic ESP32 ==="
WARM_YAML=$(cat <<'YAML'
esphome:
  name: esp32-warm
  platform: ESP32
  board: esp32dev

wifi:
  ssid: !secret wifi_ssid
  password: !secret wifi_password

logger:
api:
  encryption:
    key: !secret api_encryption_key
ota:
  password: !secret ota_password

sensor:
  - platform: dht
    pin: GPIO4
    temperature:
      name: "Temperature"
    humidity:
      name: "Humidity"
    update_interval: 60s
YAML
)

WARM_START=$(date +%s)
WARM_JOB=$(curl -s -c "$COOKIE_JAR" -b "$COOKIE_JAR" \
  -X POST "$PROD_URL/api/esphome/compile" \
  -H "Content-Type: application/json" \
  -d "{\"yamlContent\":$(echo "$WARM_YAML" | jq -Rs .),\"chip\":\"esp32\"}" \
  | jq -r '.id // empty')

if [ -z "$WARM_JOB" ]; then
  echo "❌ Échec création job warm"
  exit 1
fi

echo "Job warm: $WARM_JOB"
while true; do
  JOB_DATA=$(curl -s -b "$COOKIE_JAR" "$PROD_URL/api/esphome/compile/$WARM_JOB")
  STATUS=$(echo "$JOB_DATA" | jq -r '.status // "null"')
  if [ "$STATUS" = "completed" ] || [ "$STATUS" = "failed" ]; then
    break
  fi
  echo "  Status: $STATUS"
  sleep 10
done

WARM_END=$(date +%s)
WARM_DURATION=$((WARM_END - WARM_START))
WARM_BIN_SIZE=$(echo "$JOB_DATA" | jq -r '.binSize // 0')

echo "✅ Compilation WARM terminée en ${WARM_DURATION}s - Taille: ${WARM_BIN_SIZE} octets"

echo ""
echo "=== RÉSUMÉ ==="
echo "COLD (ESP8266): ${COLD_DURATION}s, ${COLD_BIN_SIZE} octets"
echo "WARM (ESP32): ${WARM_DURATION}s, ${WARM_BIN_SIZE} octets"
echo "Gain: $((COLD_DURATION - WARM_DURATION))s ($((100 - WARM_DURATION * 100 / COLD_DURATION))%)"

echo ""
echo "=== Nettoyage compte test ==="
if [ -n "$USER_ID" ]; then
  curl -s -b "$COOKIE_JAR" \
    -X PATCH "$PROD_URL/api/admin/users/$USER_ID" \
    -H "Content-Type: application/json" \
    -d '{"disabled":true}' > /dev/null
  echo "✅ Compte $TEST_EMAIL désactivé"
fi
rm -f "$COOKIE_JAR"
