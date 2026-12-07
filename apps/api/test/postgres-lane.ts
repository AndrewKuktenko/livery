/**
 * The Testcontainers lane (`pnpm test:pg`, run in CI): the same API tests against postgres:17,
 * matching production, with the app logged in as the real non-owner role.
 *
 * Global setup starts one container, migrates a template database once, and each test file
 * clones it with CREATE DATABASE ... TEMPLATE. The default PGlite lane skips all of this.
 */
import { randomUUID } from "node:crypto";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { Client } from "pg";
import type { TestProject } from "vitest/node";
import { APP_ROLE, migratePostgres } from "../src/db/client.ts";

declare module "vitest" {
  export interface ProvidedContext {
    postgresOwnerUrl: string;
  }
}

const TEMPLATE_DB = "livery_template";
const APP_PASSWORD = "livery_app";

let container: StartedPostgreSqlContainer | undefined;

export async function setup(project: TestProject): Promise<void> {
  if (process.env.LIVERY_TEST_DB !== "postgres") return;
  // Imported lazily so the default PGlite lane never loads Testcontainers.
  const { PostgreSqlContainer } = await import("@testcontainers/postgresql");
  container = await new PostgreSqlContainer("postgres:17").start();
  const ownerUrl = container.getConnectionUri();

  await adminQuery(ownerUrl, `create database ${TEMPLATE_DB}`);
  await migratePostgres(withDatabase(ownerUrl, TEMPLATE_DB));
  await adminQuery(ownerUrl, `alter role ${APP_ROLE} login password '${APP_PASSWORD}'`);
  project.provide("postgresOwnerUrl", ownerUrl);
}

export async function teardown(): Promise<void> {
  await container?.stop();
}

/** Clones the migrated template into a fresh database and returns the app role's URL for it. */
export async function createTestDatabaseUrl(ownerUrl: string): Promise<string> {
  const name = `test_${randomUUID().replaceAll("-", "")}`;
  await adminQuery(ownerUrl, `create database ${name} template ${TEMPLATE_DB}`);
  const url = new URL(withDatabase(ownerUrl, name));
  url.username = APP_ROLE;
  url.password = APP_PASSWORD;
  return url.toString();
}

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

async function adminQuery(url: string, query: string): Promise<void> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(query);
  } finally {
    await client.end();
  }
}
