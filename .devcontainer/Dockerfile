# syntax=docker/dockerfile:1
# Dev container image: local development only, not for production.
# Packages are NOT baked in: they live in the `node_modules` named volume (see compose.yaml).
#
# NODE_VERSION matches .nvmrc. Node 24.x bundles OpenSSL 3.5, which gives
# outbound TLS the hybrid post-quantum X25519MLKEM768 key exchange.
# PNPM_VERSION matches package.json "packageManager".
ARG NODE_VERSION=24.15.0
FROM node:${NODE_VERSION}-slim

ARG PNPM_VERSION=12.26.0
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    NEXT_TELEMETRY_DISABLED=1

RUN corepack enable

WORKDIR /app
# Pre-create the volume mount points owned by `node`, so the named volumes
# start owned by the container user instead of root.
RUN mkdir -p /app/node_modules /app/.next /home/node/.local/share/pnpm \
 && chown -R node:node /app /home/node

USER node
# Pin the store to the `pnpm-store` volume, so pnpm never creates
# `.pnpm-store/` in /app (that is, on the Mac).
RUN corepack prepare pnpm@${PNPM_VERSION} --activate \
 && pnpm config set --global store-dir /home/node/.local/share/pnpm/store \
 && pnpm config set --global update-notifier false \
 && pnpm --version
