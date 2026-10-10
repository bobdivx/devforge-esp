#!/bin/bash
set -e

BASE_URL="${1:-https://devforge-esp.jeser.app}"

echo "🔍 Test prod: $BASE_URL"
echo ""

PAGES=(
  "/"
  "/connexion"
  "/accueil"
  "/flotte"
  "/flotte/flash"
  "/admin"
  "/projets"
  "/catalogue"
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
echo "🔍 Firmware size:"
SIZE=$(curl -sI "$BASE_URL/firmware/dfesp.bin" | grep -i content-length | awk '{print $2}' | tr -d '\r')
if [ -n "$SIZE" ]; then
  SIZE_MB=$(echo "scale=2; $SIZE / 1024 / 1024" | bc)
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
