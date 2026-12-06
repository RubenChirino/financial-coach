# syntax=docker/dockerfile:1
# Image for the git hooks (see compose.hooks.yaml and .githooks/pre-commit).
# Local checks only, not for production.
#
# The official Node image, pinned by digest. NODE_VERSION matches .nvmrc and
# PNPM_VERSION matches package.json "packageManager"; bump the digest with
# them:  docker buildx imagetools inspect node:<version>-slim
FROM node:24.15.0-slim@sha256:4e6b70dd6cbfc88c8157ba19aa3d9f9cce6ba4703576d55459e45efcbc9c5f5d

ARG PNPM_VERSION=12.26.0
# pnpm is prepared into the image, outside $HOME, so it is there when the
# container runs with no network and a read-only root filesystem.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    COREPACK_HOME=/opt/corepack \
    NEXT_TELEMETRY_DISABLED=1 \
    CI=true

RUN corepack enable \
 && mkdir -p /opt/corepack /snap/node_modules /home/node/.local/share/pnpm \
 && chown -R node:node /opt/corepack /snap /home/node

USER node
# Mount points above are owned by `node`, so the named volumes start owned by
# the container user instead of root.
RUN corepack prepare pnpm@${PNPM_VERSION} --activate \
 && pnpm config set --global store-dir /home/node/.local/share/pnpm/store \
 && pnpm config set --global update-notifier false \
 && pnpm --version

WORKDIR /snap
