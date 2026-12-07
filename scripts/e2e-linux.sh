#!/usr/bin/env bash
# The editor's Playwright tests on Linux, the way CI runs them: Microsoft's Playwright image at
# this checkout's @playwright/test version, held to 2 CPUs like GitHub's ubuntu-latest runner.
# For failures that only show on CI; needs Docker.
#
#   pnpm test:e2e:linux                                      # the whole suite
#   pnpm test:e2e:linux e2e/designer.spec.ts:264 --repeat-each 5 --retries 0
#   LIVERY_LINUX_CPUS=0.7 pnpm test:e2e:linux e2e/x.spec.ts  # slower still, to shake out races
#
# Arguments go to `playwright test`. The checkout is copied into the container (read-only mount,
# no node_modules), so edits on the host need another run. pnpm's store is kept in the Docker
# volume livery-e2e-pnpm-store between runs. Failed tests' traces land in
# apps/editor/test-results-linux/ (open with `pnpm --filter @livery/editor exec playwright show-trace`).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
playwright="$(node -p "require('$root/apps/editor/node_modules/@playwright/test/package.json').version")"
pnpm_version="$(node -p "require('$root/package.json').packageManager.split('@')[1]")"
results="$root/apps/editor/test-results-linux"
rm -rf "$results" && mkdir -p "$results"

docker run --rm --ipc=host --cpus="${LIVERY_LINUX_CPUS:-2}" \
  -v "$root:/src:ro" \
  -v "$results:/results" \
  -v livery-e2e-pnpm-store:/pnpm-store \
  -e CI=1 -e PNPM_VERSION="$pnpm_version" \
  "mcr.microsoft.com/playwright:v$playwright-noble" \
  bash -c '
    set -euo pipefail
    mkdir /work
    tar -C /src --exclude=node_modules --exclude=dist --exclude=test-results --exclude=test-results-linux \
      --exclude=.git --exclude=.claude --exclude=.release --exclude=.emit -cf - . | tar -C /work -xf -
    npm install -g "pnpm@$PNPM_VERSION" --silent >/dev/null 2>&1
    cd /work
    pnpm config set store-dir /pnpm-store >/dev/null
    pnpm install --frozen-lockfile --reporter=silent
    cd apps/editor
    status=0
    pnpm exec playwright test "$@" || status=$?
    if [ -d test-results ]; then cp -R test-results/. /results/; fi
    exit $status
  ' bash "$@"
