#!/bin/sh
# Runs a command (the hosted Render server, fly.toml's `render` process) with only the
# environment variables the Render server reads. Every process of a Fly app shares every
# secret, the API's database URLs, signing key and cloud credentials among them; the process
# that renders untrusted Liquid with recipient data must not hold them (docs/adr/0041).
#
#   sh render-env.sh node --import ./src/instrument.ts ./src/main.ts
#
# Variables that are unset stay unset. A test (test/render-env.test.ts) fails when the server
# reads a variable this list leaves out. `exec` replaces this shell, so no process keeps the
# full environment.
set -eu

# What apps/render-server/src reads (config.ts, main.ts, sentry.ts), and what Node needs.
ALLOWED="PATH NODE_ENV PORT LIVERY_RENDER_MODE LIVERY_SDK_KEY LIVERY_WORKSPACE LIVERY_CACHE_DIR LIVERY_API_URL LIVERY_PUBLIC_KEYS LIVERY_MAX_WORKSPACES LIVERY_RATE_LIMIT_PER_SECOND LIVERY_RATE_LIMIT_BURST SENTRY_DSN SENTRY_ENVIRONMENT SENTRY_RELEASE SENTRY_TRACES_SAMPLE_RATE FLY_IMAGE_REF"

# The command is "$@". Append NAME=value for each allowed variable that is set, then move the
# command's words behind them: env -i NAME=value ... command ...
words=$#
for name in $ALLOWED; do
  if eval "[ -n \"\${$name+set}\" ]"; then
    eval "set -- \"\$@\" \"$name=\${$name}\""
  fi
done
while [ "$words" -gt 0 ]; do
  set -- "$@" "$1"
  shift
  words=$((words - 1))
done
exec env -i "$@"
