import { defineConfig } from "vitest/config";

// One Vitest project per workspace package that has tests.
// `pnpm test` runs all of them; `pnpm vitest run --project sdk` runs one.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "api",
          root: "apps/api",
          include: ["test/**/*.test.ts"],
          // A no-op unless LIVERY_TEST_DB=postgres (`pnpm test:pg`).
          globalSetup: ["test/postgres-lane.ts"],
          // PGlite boots a WASM Postgres per test file; give it room on slow machines.
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
      {
        test: { name: "sdk", root: "packages/sdk", include: ["test/**/*.test.ts"] },
      },
      {
        test: { name: "cli", root: "packages/cli", include: ["test/**/*.test.ts"] },
      },
      {
        test: {
          name: "render-server",
          root: "apps/render-server",
          include: ["test/**/*.test.ts"],
        },
      },
      {
        test: { name: "site", root: "apps/site", include: ["test/**/*.test.ts"] },
      },
      {
        test: { name: "scripts", root: "scripts", include: ["test/**/*.test.ts"] },
      },
      {
        test: { name: "send-smtp", root: "packages/send-smtp", include: ["test/**/*.test.ts"] },
      },
      {
        test: {
          name: "send-mailgun",
          root: "packages/send-mailgun",
          include: ["test/**/*.test.ts"],
        },
      },
      {
        test: { name: "send-ses", root: "packages/send-ses", include: ["test/**/*.test.ts"] },
      },
      {
        test: {
          name: "send-resend",
          root: "packages/send-resend",
          include: ["test/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "send-sendgrid",
          root: "packages/send-sendgrid",
          include: ["test/**/*.test.ts"],
        },
      },
      {
        test: {
          // Runs every code example in the READMEs (apps/readme-examples/test/readmes.test.ts).
          name: "readme",
          root: "apps/readme-examples",
          include: ["test/**/*.test.ts"],
          // Most files boot the dev API (PGlite).
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
      {
        test: {
          name: "reference-app",
          root: "apps/reference-app",
          include: ["test/**/*.test.ts"],
          // Boots the dev API (PGlite) and sends 15 emails over SMTP.
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
