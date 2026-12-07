import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RENDER_ERROR_CODES, RENDER_SERVER_ROUTES } from "@livery/contract";
import { Validator } from "@seriousme/openapi-schema-validator";
import { afterEach, describe, expect, test } from "vitest";
import { closeRenderServers, createFakeBundleServer, hostedServer } from "./harness.ts";

afterEach(closeRenderServers);

interface Document {
  openapi: string;
  paths: Record<string, Record<string, { security?: unknown[] }>>;
  components: {
    schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }>;
    securitySchemes: Record<string, unknown>;
  };
}

async function served(): Promise<Document> {
  const response = await hostedServer(createFakeBundleServer()).fetch("/openapi.json");
  expect(response.status).toBe(200);
  return (await response.json()) as Document;
}

/** The copy in the repo that docs link to; `pnpm --filter @livery/render-server openapi` writes it. */
const COMMITTED = join(import.meta.dirname, "..", "openapi.json");

describe("the OpenAPI document", () => {
  test("is a valid OpenAPI 3.1 document", async () => {
    const document = await served();

    const result = await new Validator().validate(document as unknown as Record<string, unknown>);

    expect(result.errors).toBeUndefined();
    expect(result.valid).toBe(true);
    expect(document.openapi).toBe("3.1.0");
  });

  test("lists exactly the contract's Render server routes", async () => {
    const document = await served();
    const paths = Object.entries(document.paths).flatMap(([path, methods]) =>
      Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`),
    );

    expect(paths.toSorted()).toEqual(
      RENDER_SERVER_ROUTES.map(({ method, path }) => `${method.toUpperCase()} ${path}`).toSorted(),
    );
  });

  test("describes the request, the result and every error code from the contract", async () => {
    const { components } = await served();

    expect(components.schemas.RenderRequest?.required?.toSorted()).toEqual(["data", "template"]);
    expect(Object.keys(components.schemas.RenderRequest?.properties ?? {}).toSorted()).toEqual([
      "data",
      "locale",
      "strict",
      "template",
      "timeZone",
      "workspace",
    ]);
    expect(components.schemas.RenderResult?.required?.toSorted()).toEqual([
      "html",
      "locale",
      "subject",
      "text",
      "version",
    ]);
    expect(JSON.stringify(components.schemas.RenderError)).toContain(
      JSON.stringify([...RENDER_ERROR_CODES]),
    );
  });

  test("says /v1/render takes an SDK key as a Bearer token, and the health checks take none", async () => {
    const document = await served();

    expect(document.components.securitySchemes).toEqual({
      sdkKey: expect.objectContaining({ type: "http", scheme: "bearer" }),
    });
    expect(document.paths["/v1/render"]?.post?.security).toEqual([{ sdkKey: [] }]);
    expect(document.paths["/healthz"]?.get?.security).toEqual([]);
    expect(document.paths["/readyz"]?.get?.security).toEqual([]);
  });

  test("the committed openapi.json is the one the server serves", async () => {
    const committed: unknown = JSON.parse(readFileSync(COMMITTED, "utf8"));

    expect(
      committed,
      "openapi.json is stale: run pnpm --filter @livery/render-server openapi",
    ).toEqual(await served());
  });
});
