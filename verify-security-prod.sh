#!/bin/bash
set -euo pipefail

PROD_URL="https://devforge-esp.jeser.app"

echo "=== Vérification sécurité prod (946fb68) ==="
echo ""

echo "1. Test health endpoint..."
HEALTH=$(curl -sS -w "%{http_code}" -o /tmp/health.json "$PROD_URL/api/health")
if [ "$HEALTH" = "200" ]; then
  echo "✅ /api/health → 200"
else
  echo "❌ /api/health → $HEALTH (attendu: 200)"
  exit 1
fi

echo ""
echo "2. Test homepage..."
HOME=$(curl -sS -w "%{http_code}" -o /dev/null "$PROD_URL/")
if [ "$HOME" = "200" ]; then
  echo "✅ / → 200"
else
  echo "❌ / → $HOME (attendu: 200)"
  exit 1
fi

echo ""
echo "3. Test login admin démo (doit échouer 403 ou 401)..."
LOGIN_RESP=$(curl -sS -w "\n%{http_code}" \
  -X POST "$PROD_URL/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@devforge.local","password":"Admin123!"}')

BODY=$(echo "$LOGIN_RESP" | head -n -1)
STATUS=$(echo "$LOGIN_RESP" | tail -n 1)

echo "Status: $STATUS"
echo "Body: $BODY"

if [ "$STATUS" = "403" ] || [ "$STATUS" = "401" ]; then
  echo "✅ Login admin démo refusé ($STATUS)"
else
  echo "❌ Login admin démo accepté (status: $STATUS) - FAILLE SÉCURITÉ"
  echo "Réponse complète: $BODY"
  exit 1
fi

echo ""
echo "4. Test login Mathieu (optionnel, nécessite mot de passe réel)..."
echo "   Skipped (ajouter credentials si souhaité)"

echo ""
echo "✅ Tous les tests passent - admin démo désactivé"
