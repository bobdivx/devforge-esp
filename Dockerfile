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
# Force rebuild: firmware 2.2.0-ld2451 (1,135,328 bytes, SHA ee63c56)
RUN echo "Firmware 2.2.0-ld2451 SHA ee63c56" > /tmp/firmware-version.txt
RUN npx astro build
# Statique : dist/. Serveur Astro : dist/client. Le lab sert une racine plate.
RUN mkdir -p /site \
  && if [ -f dist/client/index.html ] || [ -d dist/client/accueil ]; then cp -a dist/client/. /site/; \
     else cp -a dist/. /site/; fi

FROM node:22-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=api /src/backend/target/release/dfesp /app/dfesp
COPY --from=web /site /app/dist
COPY --from=web /src/node_modules /app/node_modules
COPY --from=web /src/scripts /app/scripts
COPY --from=web /src/package.json /app/package.json
COPY --from=web /src/public /app/public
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
