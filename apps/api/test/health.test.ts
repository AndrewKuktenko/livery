import { afterAll, beforeAll, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi } from "./harness.ts";

let api: TestApi;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

test("the health check Fly polls answers without an API key", async () => {
  const response = await api.fetch(`${BASE_URL}/healthz`);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});
