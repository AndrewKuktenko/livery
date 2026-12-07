import { defineConfig, devices } from "@playwright/test";
import { apiUrl, editorUrl, ports } from "./e2e/seed.ts";

/**
 * Editor smoke tests (`pnpm test:e2e`). Starts its own API (in-memory PGlite, nothing shared with
 * `pnpm dev`) and `vite preview` of the built editor, proxying to it. Needs Chromium once:
 * `pnpm --filter @livery/editor exec playwright install chromium`.
 *
 * The API also serves the built editor (dist/, built first), as production does.
 * The editor's page is that build, not the Vite dev server: with several workers, the dev
 * server's per-module transforms on every page load made the pages slow enough to time out.
 *
 * Its workers share the two servers: each test signs up its own person (`seedPerson`, with a
 * random address), so no test sees another's Account, Workspaces or mail. A file's tests run in
 * order in one worker. The ports come from the checkout's path (e2e/seed.ts).
 */
export default defineConfig({
  testDir: "e2e",
  workers: process.env.CI ? 2 : "50%",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: { baseURL: editorUrl, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "vite build --logLevel warn && node ../api/src/main.ts",
      url: `${apiUrl}/openapi.json`,
      // The build and the API's start take longer than the default minute on a busy machine.
      timeout: 240_000,
      env: {
        PORT: String(ports.api),
        LIVERY_EDITOR_DIR: "dist",
        LIVERY_EDITOR_ORIGINS: editorUrl,
        LIVERY_EDITOR_URL: editorUrl,
        // The suite stays offline: the drafts' links aren't fetched.
        LIVERY_LINK_CHECKS: "off",
      },
      reuseExistingServer: false,
      stdout: "ignore",
    },
    {
      command: `vite preview --port ${String(ports.editor)} --strictPort`,
      url: editorUrl,
      env: { LIVERY_API_URL: apiUrl },
      reuseExistingServer: false,
    },
  ],
});
