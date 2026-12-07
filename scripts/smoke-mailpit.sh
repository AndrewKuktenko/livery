#!/usr/bin/env bash
# The reference app's Mailpit smoke test: every Template of every Workspace is sent into Mailpit,
# then checked. CI runs the same `pnpm --filter @livery/reference-app smoke` against a Mailpit
# service container instead of this script. Starts Mailpit in Docker unless one already answers on 8025,
# and stops it afterwards. Open http://localhost:8025 while it runs to see the emails.
#
# Usage: pnpm smoke:mailpit   (KEEP_MAILPIT=1 leaves the container running)
set -euo pipefail

image="axllent/mailpit:v1.32.0"
name="livery-mailpit-smoke"
started=""

if ! curl -fsS http://localhost:8025/api/v1/messages?limit=1 >/dev/null 2>&1; then
  docker run -d --rm --name "$name" -p 1025:1025 -p 8025:8025 "$image" >/dev/null
  started=1
  for _ in $(seq 1 50); do
    curl -fsS http://localhost:8025/api/v1/messages?limit=1 >/dev/null 2>&1 && break
    sleep 0.2
  done
fi

cleanup() {
  if [[ -n "$started" && -z "${KEEP_MAILPIT:-}" ]]; then docker stop "$name" >/dev/null; fi
}
trap cleanup EXIT

pnpm --filter @livery/reference-app smoke
