# The API, the pg-boss worker and the hosted Render server (apps/render-server) share this image;
# fly.toml picks the process. The self-hosted Render server has its own, slimmer image
# (apps/render-server/Dockerfile). The API also
# serves the built editor on its own origin (docs/adr/0029).
# Build context is the repo root (fly.toml sets `dockerfile = "apps/api/Dockerfile"`).
#
# No build step for the API: Node runs the TypeScript sources directly (docs/adr/0001). pnpm
# links workspace packages by symlink, so their .ts files stay outside node_modules, where
# Node's type stripping works. The editor is the one thing built, in its own stage, so Vite and
# the editor's other build tools never reach the final image.

FROM node:24-slim AS editor
WORKDIR /app
# Keep in step with "packageManager" in package.json.
RUN npm install --global pnpm@11.1.0 && npm cache clean --force
COPY . .
# The editor and the workspace packages it depends on, dev dependencies included (Vite).
RUN pnpm install --frozen-lockfile --filter "@livery/editor..." \
    && pnpm --filter @livery/editor build

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app

# Keep in step with "packageManager" in package.json.
RUN npm install --global pnpm@11.1.0 && npm cache clean --force

# The whole workspace (narrowed by .dockerignore): a frozen install needs every workspace
# package's manifest, and new packages then need no change here.
COPY . .
# The link step: the `render` process group (the hosted Render server, fly.toml) runs the SDK's
# sources, whose workspace imports a production install leaves out (see the script). The API runs
# the send adapters' sources too, and @liverymail/send-smtp imports its peer nodemailer, which only
# the API installs (scripts/docker/link-peer-dependencies.ts).
RUN pnpm install --frozen-lockfile --prod \
    && node scripts/docker/link-workspace-dev-packages.ts packages/sdk \
    && node scripts/docker/link-peer-dependencies.ts apps/api packages/send-smtp

# The built editor: index.html and content-hashed assets, served by main.ts (src/editor.ts).
COPY --from=editor /app/apps/editor/dist /app/apps/editor/dist
ENV LIVERY_EDITOR_DIR=/app/apps/editor/dist

# Preview screenshots (the MCP `preview` tool's `screenshot`) render in headless Chromium through
# playwright-core (apps/api/src/screenshots.ts). Off by default: without a browser the API still
# runs, and previews answer `screenshot_unavailable`. `--build-arg SCREENSHOTS=1` (or
# `[build.args]` in fly.toml) adds Chromium's headless shell and its system libraries, a few
# hundred MB; give the app machines 2 GB (docs/runbook.md).
ARG SCREENSHOTS=0
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN if [ "$SCREENSHOTS" = "1" ]; then \
      cd apps/api && pnpm exec playwright-core install --with-deps --only-shell chromium \
      && rm -rf /var/lib/apt/lists/*; \
    fi

USER node
WORKDIR /app/apps/api
EXPOSE 8080
ENV PORT=8080
# fly.toml overrides this per process group (app, worker) and for the release command.
CMD ["node", "--import", "./src/instrument.ts", "src/main.ts"]
