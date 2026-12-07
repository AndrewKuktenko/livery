# The Render server, self-hosted: ghcr.io/andrewkuktenko/livery-render-server (MIT), published by
# .github/workflows/release.yml with the SDK's version. docs/render-api.md says how to run it;
# `pnpm test:render-image` builds this and runs the docs' examples against it.
# Build context is the repo root: docker build -f apps/render-server/Dockerfile .
#
# No build step: Node runs the TypeScript sources directly (docs/adr/0001). pnpm links workspace
# packages by symlink, so their .ts files stay outside node_modules, where Node's type stripping
# works. The first stage installs only the Render server and the workspace packages it imports;
# the second copies those, without pnpm, onto a bare Node.

FROM node:24-alpine AS install
WORKDIR /app
# Keep in step with "packageManager" in package.json.
RUN npm install --global pnpm@11.1.0 && npm cache clean --force
# The whole workspace (narrowed by .dockerignore): a frozen install needs every manifest.
COPY . .
# Production dependencies of the Render server and the workspace packages it reaches, then the
# SDK's own workspace imports, which it lists as dev dependencies (see the script). Then that
# set alone goes to /out: the root manifest, the root node_modules (only this filter's
# packages) and each workspace package's directory.
RUN pnpm install --frozen-lockfile --prod --filter "@livery/render-server..." \
    && node scripts/docker/link-workspace-dev-packages.ts packages/sdk \
    && mkdir /out \
    && cp package.json /out/ \
    && pnpm --silent -r --filter "@livery/render-server..." exec pwd | sed "s|^/app/||" > /tmp/packages \
    && tar -cf - node_modules $(cat /tmp/packages) | tar -xf - -C /out

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=install /out /app

# Self-hosted, the last good bundle is kept here, so a restart while Livery is down still renders.
# Mount a volume on it (docs/render-api.md); a new named volume copies this owner and mode. The
# SDK refuses a cache directory others can write to.
RUN mkdir -p /var/cache/livery && chown node:node /var/cache/livery && chmod 700 /var/cache/livery
ENV LIVERY_CACHE_DIR=/var/cache/livery

ARG VERSION=dev
LABEL org.opencontainers.image.title="Livery Render server" \
      org.opencontainers.image.description="POST /v1/render over the liverymail SDK, for platforms that don't run Node." \
      org.opencontainers.image.source="https://github.com/AndrewKuktenko/livery" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="$VERSION"
ENV SENTRY_RELEASE="livery-render-server@$VERSION"

USER node
WORKDIR /app/apps/render-server
EXPOSE 8788
ENV PORT=8788
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# SIGTERM (docker stop) stops polling and finishes in-flight requests (src/main.ts).
CMD ["node", "--import", "./src/instrument.ts", "src/main.ts"]
