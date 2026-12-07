import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { createLivery, type OutgoingEmail } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));
const quiet = { write: () => true };

describe("publish → SDK send()", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("delivers with the sender name, sender address and reply-to from the published Theme", async () => {
    const workspace = await api.createWorkspace("Acme");
    const env = { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL };
    expect(
      await runCli(["push", "--file", templatesFile], {
        env,
        fetch: api.fetch,
        stdout: quiet,
        stderr: quiet,
      }),
    ).toBe(0);
    const drafts = await Promise.all([
      workspace.put("/v1/theme/senderName", { value: "Acme Bookings" }),
      workspace.put("/v1/theme/senderAddress", { value: "bookings@acme.example" }),
      workspace.put("/v1/theme/replyTo", { value: "help@acme.example" }),
      workspace.put("/v1/templates/booking.confirmed/slots/subject/en-US", {
        value: "Booking {{ reference }} is confirmed",
      }),
      workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", {
        value: "<p>Hi {{ firstName }}</p>",
      }),
    ]);
    expect(drafts.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);

    const deliveries: OutgoingEmail[] = [];
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
      adapter: {
        async deliver(email) {
          deliveries.push(email);
          return {};
        },
      },
    });
    const result = await livery.send({
      template: "booking.confirmed",
      data: { firstName: "Ada", reference: "B-1042", date: "12 May" },
      to: "ada@example.com",
    });

    expect(result).toEqual({ ok: true, version: 1, delivery: {} });
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({
      from: { name: "Acme Bookings", address: "bookings@acme.example" },
      replyTo: { address: "help@acme.example" },
      to: ["ada@example.com"],
      subject: "Booking B-1042 is confirmed",
    });
    expect(deliveries[0]?.html).toContain("<p>Hi Ada</p>");
  });
});
