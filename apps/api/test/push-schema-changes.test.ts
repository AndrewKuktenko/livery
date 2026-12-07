import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const original = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));
const renamed = fileURLToPath(new URL("./fixtures/livery.templates.renamed.ts", import.meta.url));

async function push(api: TestApi, workspace: WorkspaceSession, file: string) {
  let stdout = "";
  let stderr = "";
  const exitCode = await runCli(["push", "--json", "--file", file], {
    env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
    fetch: api.fetch,
    stdout: { write: (chunk: string) => void (stdout += chunk) },
    stderr: { write: (chunk: string) => void (stderr += chunk) },
  });
  return { exitCode, stdout, stderr };
}

async function setSlots(workspace: WorkspaceSession, values: Record<string, string>) {
  for (const [path, value] of Object.entries(values)) {
    const response = await workspace.put(`/v1/templates/booking.confirmed/slots/${path}`, {
      value,
    });
    expect({ path, status: response.status }).toEqual({ path, status: 200 });
  }
}

/** A JSON Schema with a nested `booking` object, with or without `booking.date`. */
function bookingSchema(date: boolean) {
  return {
    type: "object",
    properties: {
      booking: {
        type: "object",
        properties: { reference: { type: "string" }, ...(date && { date: { type: "string" } }) },
      },
    },
  };
}

describe("livery push that changes a Template's variables", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("is rejected with every Slot that still uses a removed or renamed variable, and changes nothing", async () => {
    const workspace = await api.createWorkspace("Acme");
    expect((await push(api, workspace, original)).exitCode).toBe(0);
    await setSlots(workspace, {
      "subject/en-US": "Booking {{ reference }} is confirmed",
      "body/en-US": "<p>Hi {{ firstName }}, see you on {{ date }}</p>",
      "body/fr": "<p>Salut {{ firstName | upcase }}</p>",
    });

    const { exitCode, stderr } = await push(api, workspace, renamed);

    expect(exitCode).toBe(1);
    const { error } = JSON.parse(stderr) as {
      error: { code: string; message: string; slots: unknown[] };
    };
    expect(error.code).toBe("variables_in_use");
    expect(error.slots).toEqual([
      {
        template: "booking.confirmed",
        slot: "body",
        locale: "en-US",
        variables: ["date", "firstName"],
      },
      { template: "booking.confirmed", slot: "body", locale: "fr", variables: ["firstName"] },
    ]);
    expect(error.message).toContain('Slot "body" (en-US) uses date, firstName');
    // A rename takes two pushes: add the new variable, move the Slots to it, then drop the old.
    expect(error.message).toMatch(
      /add the new variable.*push.*Slots.*publish.*remove the old.*push again/is,
    );
    const stored = (await (await workspace.get("/v1/templates/booking.confirmed")).json()) as {
      sample: unknown;
    };
    expect(stored.sample).toEqual({ firstName: "Ada", reference: "B-1042", date: "12 May" });
  });

  test("is accepted when no Slot uses the removed variables", async () => {
    const workspace = await api.createWorkspace("Acme");
    expect((await push(api, workspace, original)).exitCode).toBe(0);
    await setSlots(workspace, {
      "subject/en-US": "Booking {{ reference }} is confirmed",
      "body/en-US": "{% for line in lines limit: 5 %}<p>{{ line }}</p>{% endfor %}",
    });

    const { exitCode, stdout } = await push(api, workspace, renamed);

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({ pushed: ["booking.confirmed"] });
  });

  test("counts the published Version's Slots too, so a live email can't break before the next publish", async () => {
    const workspace = await api.createWorkspace("Acme");
    expect((await push(api, workspace, original)).exitCode).toBe(0);
    await setSlots(workspace, {
      "subject/en-US": "Welcome",
      "body/en-US": "<p>Hi {{ firstName }}</p>",
    });
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
    await setSlots(workspace, { "body/en-US": "<p>Hi there</p>" });

    const { exitCode, stderr } = await push(api, workspace, renamed);

    expect(exitCode).toBe(1);
    expect((JSON.parse(stderr) as { error: { slots: unknown } }).error.slots).toEqual([
      { template: "booking.confirmed", slot: "body", locale: "en-US", variables: ["firstName"] },
    ]);
  });

  test("checks nested properties: removing booking.date breaks a Slot that uses it", async () => {
    const workspace = await api.createWorkspace("Acme");
    const sample = { booking: { reference: "B-1042" } };
    expect(
      (
        await workspace.put("/v1/templates/booking.confirmed", {
          schema: bookingSchema(true),
          sample,
        })
      ).status,
    ).toBe(200);
    await setSlots(workspace, {
      "body/en-US": "<p>{{ booking.reference }} on {{ booking.date }}</p>",
    });

    const response = await workspace.put("/v1/templates/booking.confirmed", {
      schema: bookingSchema(false),
      sample,
    });

    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: { slots: unknown } }).error.slots).toEqual([
      {
        template: "booking.confirmed",
        slot: "body",
        locale: "en-US",
        variables: ["booking.date"],
      },
    ]);
  });
});
