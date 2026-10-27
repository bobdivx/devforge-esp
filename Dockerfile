FROM rust:1-bookworm AS api
WORKDIR /src
COPY backend/Cargo.toml backend/Cargo.lock* backend/
COPY backend/src backend/src
WORKDIR /src/backend
RUN cargo build --release

FROM node:22-bookworm AS web
WORKDIR /src
COPY package.json package-lock.json* ./
RUN npm ci || npm install
COPY . .
# Force rebuild: firmware 2.3.0-ld2451 (1,174,672 bytes, SHA 5d14fe9)
RUN echo "Firmware 2.3.0-ld2451 SHA 5d14fe9" > /tmp/firmware-version.txt
RUN node scripts/build-shared.mjs && node scripts/test-links.mjs && npx astro build
# Statique : dist/. Serveur Astro : dist/client. Le lab sert une racine plate.
RUN mkdir -p /site \
  && if [ -f dist/client/index.html ] || [ -d dist/client/accueil ]; then cp -a dist/client/. /site/; \
     else cp -a dist/. /site/; fi

# Debian 13 (trixie) : Python 3.13, exigé par ESPHome ≥ 2026.7 (bookworm n'a que 3.11 → bloqué en 2026.6.5).
FROM node:22-trixie-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
     ca-certificates \
     ccache \
     git \
     python3 \
     python3-pip \
     python3-venv \
  && rm -rf /var/lib/apt/lists/*

# ESPHome dans un venv Python, version FIXÉE : sans numéro, la couche Docker en cache gardait une
# ancienne version (2026.6.5) indéfiniment. 2026.10.0 corrige notamment l'abonnement aux notifications
# BLE (services libérés avant l'écriture du CCCD) utilisé par matelas365. Monter de version = changer ici.
ARG ESPHOME_VERSION=2026.10.0
RUN python3 -m venv /opt/esphome-venv \
  && /opt/esphome-venv/bin/pip install --no-cache-dir "esphome==${ESPHOME_VERSION}"

ENV PATH="/opt/esphome-venv/bin:$PATH"
ENV PLATFORMIO_CORE_DIR="/app/.platformio"
# Caches de compilation persistants (à monter en volume : /app/.platformio) :
#  - /app/.platformio/cache          outils ESP-IDF + ccache partagé entre appareils (XDG_CACHE_HOME)
#  - /app/.platformio/esphome-builds dossier de build stable par appareil (recompilation incrémentale)
ENV XDG_CACHE_HOME="/app/.platformio/cache" \
    DFESP_ESPHOME_BUILDS_DIR="/app/.platformio/esphome-builds" \
    CCACHE_MAXSIZE="5G"

WORKDIR /app
COPY --from=api /src/backend/target/release/dfesp /app/dfesp
COPY --from=web /site /app/dist
COPY --from=web /src/node_modules /app/node_modules
COPY --from=web /src/scripts /app/scripts
COPY --from=web /src/package.json /app/package.json
COPY --from=web /src/public /app/public
COPY --from=web /src/data /app/data
# Composants ESPHome maison (components/ld2451…), versionnés avec l'app, en lecture seule :
# le compilateur les référence en `type: local`, sans GitHub, même hors ligne.
COPY --from=web /src/components /app/esphome-components
RUN chmod -R a-w /app/esphome-components
ENV DFESP_ESPHOME_COMPONENTS_DIR=/app/esphome-components
# Force firmware binaries at runtime (prevent auto-recompile overwrite)
ENV SKIP_FIRMWARE_BUILD=1
ENV PORT=8080
ENV DFESP_STATIC=/app/dist
ENV DFESP_BIN=/app/dfesp
ENV DFESP_MQTT_PORT=1883
EXPOSE 8080
EXPOSE 1883
# Turso : TURSO_DATABASE_URL + TURSO_AUTH_TOKEN (pas de volume SQLite métier).
# MQTT 1883 : broker lab pour ESP réels en réseau Docker.
CMD ["node", "/app/scripts/serve.mjs"]
