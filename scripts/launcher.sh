#!/usr/bin/env bash
# Shared launcher logic used by start.command (macOS) and start.sh (Linux/WSL).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ ! -f .env.local ]]; then
  printf "\n\033[33m✗\033[0m  .env.local is missing. Copy .env.example to .env.local and fill it in.\n\n"
  printf "   cp .env.example .env.local\n\n"
  exit 1
fi

if ! command -v pnpm >/dev/null 2>&1; then
  printf "\n\033[33m✗\033[0m  pnpm is not installed. Run ./setup.sh (Linux) or ./setup.command (macOS) first.\n\n"
  exit 1
fi

HOST=${HOST:-127.0.0.1}
PORT=${PORT:-3000}
URL="http://${HOST}:${PORT}"

# Refuse before touching anything unless the port is plainly free: most
# likely another launch from this checkout holds it, and the install below
# would swap node_modules underneath it. Only "connection refused" (curl exit
# 7) counts as free; an answer, or a timeout from a busy server, does not.
# --noproxy keeps a configured HTTP proxy from answering in its place.
if command -v curl >/dev/null 2>&1; then
  probe=0
  curl -s -o /dev/null --noproxy '*' --connect-timeout 2 --max-time 5 "$URL" || probe=$?
  if [[ $probe -ne 7 ]]; then
    printf "\n\033[33m✗\033[0m  Something is already listening at %s" "$URL"
    [[ $probe -ne 0 ]] && printf " (curl exit %d)" "$probe"
    printf ".\n   If it's Financial Coach, use that window. Otherwise stop it, or start on\n"
    printf "   another port, for example:  PORT=3018 ./start.sh\n\n"
    exit 1
  fi
fi

# Sync dependencies with the lockfile on every start, not only the first
# one: after a pull that changes them, `pnpm start` / `pnpm dev` would stop
# with ERR_PNPM_VERIFY_DEPS_BEFORE_RUN (verifyDepsBeforeRun: error). When
# nothing changed this is a quick no-op.
printf "\n➤  checking dependencies…\n"
if ! pnpm install --frozen-lockfile --prefer-offline; then
  printf "\n\033[33m✗\033[0m  Couldn't install dependencies. Fix the error above, then run:\n\n"
  printf "   pnpm install --frozen-lockfile\n\n"
  exit 1
fi

if [[ ! -f data/financial-coach.db ]]; then
  printf "\n➤  running database migrations…\n"
  pnpm db:migrate
fi

# If the user configured Ollama, nudge them if it isn't running.
if grep -qE "^LLM_PROVIDER=ollama" .env.local 2>/dev/null; then
  OLLAMA_URL=$(grep -E "^OLLAMA_BASE_URL=" .env.local | cut -d= -f2- || true)
  OLLAMA_URL=${OLLAMA_URL:-http://127.0.0.1:11434}
  if ! curl -fsS "${OLLAMA_URL}/api/tags" >/dev/null 2>&1; then
    printf "\n\033[33m!\033[0m  Ollama is configured but not responding at %s\n" "$OLLAMA_URL"
    printf "   Start it with:  ollama serve\n\n"
  fi
fi

printf "\n➤  starting Financial Coach at %s\n\n" "$URL"

# Open the browser once this app answers (best effort, non-fatal): its
# /api/health names it, so another program on the port never gets the tab.
# The server below replaces this shell (exec), so it keeps this PID: stop
# waiting as soon as it exits, and never open a page with no server behind it.
# Gives up after about 10 minutes (a rebuild comes first sometimes).
LAUNCHER_PID=$$
(
  command -v curl >/dev/null 2>&1 || exit 0
  for _ in $(seq 1 600); do
    kill -0 "$LAUNCHER_PID" 2>/dev/null || exit 0
    if curl -fsS --noproxy '*' --connect-timeout 2 --max-time 120 "$URL/api/health" 2>/dev/null |
      grep -q '"app":"financial-coach"'; then
      # The server may have exited while that request was in flight.
      kill -0 "$LAUNCHER_PID" 2>/dev/null || exit 0
      if command -v open >/dev/null 2>&1; then
        open "$URL" >/dev/null 2>&1 || true
      elif command -v xdg-open >/dev/null 2>&1; then
        xdg-open "$URL" >/dev/null 2>&1 || true
      fi
      exit 0
    fi
    sleep 1
  done
) &

# Prefer a production start if already built; otherwise dev. A build older
# than any of its inputs (a pull changed the code or the dependencies, and
# the install above just applied that) would serve stale code: rebuild first.
BUILD_INPUTS=(src public package.json pnpm-lock.yaml next.config.ts postcss.config.mjs tsconfig.json)
if [[ -f .next/BUILD_ID ]]; then
  if [[ -n "$(find "${BUILD_INPUTS[@]}" -newer .next/BUILD_ID -print -quit 2>/dev/null)" ]]; then
    printf "➤  the code or dependencies changed since the last build; rebuilding…\n\n"
    exec pnpm start:prod
  fi
  exec pnpm start
else
  exec pnpm dev
fi
