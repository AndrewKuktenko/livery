import { API_ROUTES, type ApiRoutes } from "@livery/contract";
import { hc } from "hono/client";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi } from "./harness.ts";

describe("hc<ApiRoutes>, the typed API caller the editor uses", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("the contract's route list is exactly the routes the API serves", async () => {
    const document = (await (await api.fetch(new URL("/openapi.json", BASE_URL))).json()) as {
      paths: Record<string, Record<string, unknown>>;
    };
    const served = Object.entries(document.paths).flatMap(([path, methods]) =>
      Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`),
    );

    expect(
      API_ROUTES.map(({ method, path }) => `${method.toUpperCase()} ${path}`).toSorted(),
    ).toEqual(served.toSorted());
  });

  test("the OpenAPI document says how to authenticate: a Bearer API key", async () => {
    const document = (await (await api.fetch(new URL("/openapi.json", BASE_URL))).json()) as {
      components?: { securitySchemes?: Record<string, unknown> };
      security?: unknown;
    };

    expect(document.components?.securitySchemes).toEqual({
      bearer: expect.objectContaining({
        type: "http",
        scheme: "bearer",
        description: expect.stringContaining("developer key"),
      }),
    });
    expect(document.security).toEqual([{ bearer: [] }]);
  });

  test("calls routes with typed requests and typed responses", async () => {
    const workspace = await api.createWorkspace("Acme");
    const typed = hc<ApiRoutes>(BASE_URL, { fetch: workspace.fetch });

    const pushed = await typed.v1.templates[":key"].$put({
      param: { key: "booking.confirmed" },
      json: { schema: {}, sample: { firstName: "Ada" } },
    });
    expect(pushed.status).toBe(200);

    const listed = await typed.v1.templates.$get();
    if (listed.status !== 200) throw new Error(`Listing failed with ${String(listed.status)}`);
    const { templates } = await listed.json();
    expect(templates.map((template) => template.key)).toEqual(["booking.confirmed"]);

    const theme = await typed.v1.theme.$get({ query: {} });
    if (theme.status !== 200) throw new Error(`Theme failed with ${String(theme.status)}`);
    expect((await theme.json()).fields.primaryColor.source).toBe("default");
  });
});
