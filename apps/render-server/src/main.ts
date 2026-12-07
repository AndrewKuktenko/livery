/**
 * Serves the Render server on PORT (default 8788, beside the dev API's 8787). The environment
 * is read by config.ts, which lists every variable; a value it can't use stops the start.
 *
 *   node --import ./src/instrument.ts src/main.ts      (Sentry when SENTRY_DSN is set)
 *
 * Against the dev API (`pnpm dev`), with the SDK key and publicKeys it prints on start:
 *
 *   LIVERY_SDK_KEY=lv_sdk_… LIVERY_API_URL=http://localhost:8787 \
 *   LIVERY_PUBLIC_KEYS='{"dev-…":"…"}' pnpm --filter @livery/render-server start
 */
import { serve } from "@hono/node-server";
import { createRenderServer } from "./app.ts";
import { configFromEnv } from "./config.ts";

let config;
try {
  config = configFromEnv(process.env);
} catch (error) {
  console.error(`The Render server can't start: ${(error as Error).message}`);
  process.exit(1);
}
const port = Number(process.env.PORT ?? 8788);
const renderServer = createRenderServer(config);

const server = serve({ fetch: renderServer.fetch, port }, (info) => {
  console.log(JSON.stringify({ listening: `http://localhost:${info.port}`, mode: config.mode }));
});

// Fly stops machines with SIGINT on deploy, Docker with SIGTERM: finish in-flight requests.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    renderServer.close();
    server.close(() => process.exit(0));
  });
}
