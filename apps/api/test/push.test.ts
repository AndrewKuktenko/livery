import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));
const invalidSampleFile = fileURLToPath(
  new URL("./fixtures/livery.templates.invalid-sample.ts", import.meta.url),
);

const fixture = (name: string) =>
  fileURLToPath(new URL(`./fixtures/livery.templates.${name}.ts`, import.meta.url));
const fixtureDir = (name: string) => fileURLToPath(new URL(`./fixtures/${name}/`, import.meta.url));

describe("livery push", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("stores each Template's key, JSON Schema converted from Zod, and sample payload", async () => {
    const workspace = await api.createWorkspace("Acme");
    const output = captureOutput();

    const exitCode = await runCli(["push", "--json", "--file", templatesFile], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      ...output.streams,
    });

    expect(exitCode).toBe(0);
    expect(JSON.parse(output.stdout())).toEqual({
      pushed: ["booking.confirmed"],
      unchanged: [],
      notInFile: [],
    });
    const stored = await (await workspace.get("/v1/templates/booking.confirmed")).json();
    expect(stored).toEqual({
      key: "booking.confirmed",
      schema: {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        properties: {
          firstName: { type: "string" },
          reference: { type: "string" },
          date: { type: "string" },
        },
        required: ["firstName", "reference", "date"],
      },
      sample: { firstName: "Ada", reference: "B-1042", date: "12 May" },
      name: null,
      source: "code",
      critical: false,
      common: null,
      accountFields: [],
    });
  });

  test("every pushed Template is listed by key, with its schema and sample payload", async () => {
    const workspace = await api.createWorkspace("Acme");
    const schema = { type: "object", properties: { name: { type: "string" } } };
    await workspace.put("/v1/templates/welcome", { schema, sample: { name: "Ada" } });
    await workspace.put("/v1/templates/booking.confirmed", { schema, sample: { name: "Bo" } });

    const response = await workspace.get("/v1/templates");
    const pushed = { name: null, source: "code", critical: false, common: null };

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      templates: [
        { key: "booking.confirmed", schema, sample: { name: "Bo" }, ...pushed },
        { key: "welcome", schema, sample: { name: "Ada" }, ...pushed },
      ],
      accountFields: [],
    });
  });

  test("a sample payload that doesn't match the pushed JSON Schema is refused, naming each mismatch, and nothing is stored", async () => {
    const workspace = await api.createWorkspace("Acme");
    const schema = {
      type: "object",
      properties: {
        firstName: { type: "string" },
        nights: { type: "integer", exclusiveMinimum: 0 },
        guests: {
          type: "array",
          items: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
        },
      },
      required: ["firstName", "nights"],
    };

    const response = await workspace.put("/v1/templates/booking.confirmed", {
      schema,
      sample: { nights: "3", guests: [{}] },
    });

    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("invalid_sample");
    expect(body.error.message).toMatch(/booking\.confirmed/);
    expect(body.error.message).toMatch(/firstName/);
    expect(body.error.message).toMatch(/nights/);
    expect(body.error.message).toMatch(/guests\.0\.name/);
    expect((await workspace.get("/v1/templates/booking.confirmed")).status).toBe(404);
  });

  test("a sample payload that matches its schema is stored, extra fields included", async () => {
    const workspace = await api.createWorkspace("Acme");
    const schema = {
      type: "object",
      properties: { nights: { type: "integer", exclusiveMinimum: 0 } },
      required: ["nights"],
    };

    const response = await workspace.put("/v1/templates/booking.confirmed", {
      schema,
      sample: { nights: 3, note: "extra" },
    });

    expect(response.status).toBe(200);
  });

  test("livery push checks each sample against its schema with the schema's own validator, before pushing anything", async () => {
    const workspace = await api.createWorkspace("Acme");
    const output = captureOutput();

    const exitCode = await runCli(["push", "--json", "--file", invalidSampleFile], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      ...output.streams,
    });

    expect(exitCode).toBe(1);
    const { error } = JSON.parse(output.stderr()) as { error: { code: string; message: string } };
    // The https-only refinement can't be written in JSON Schema, so only the CLI can catch it.
    expect(error.code).toBe("invalid_sample");
    expect(error.message).toMatch(/guest\.welcome.*signInUrl/s);
    // The valid Template in the same file wasn't pushed either.
    expect((await workspace.get("/v1/templates/booking.confirmed")).status).toBe(404);
  });

  async function pushFile(workspace: WorkspaceSession, file: string, cwd?: string) {
    const output = captureOutput();
    const exitCode = await runCli(["push", "--json", ...(file ? ["--file", file] : [])], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      cwd,
      ...output.streams,
    });
    return {
      exitCode,
      stdout: output.stdout() && JSON.parse(output.stdout()),
      error: (output.stderr() ? JSON.parse(output.stderr()).error : {}) as {
        code: string;
        message: string;
      },
    };
  }

  test("a key Livery would refuse is caught, and named, before anything is pushed", async () => {
    const workspace = await api.createWorkspace("Acme");

    const { exitCode, error } = await pushFile(workspace, fixture("bad-key"));

    expect(exitCode).toBe(1);
    expect(error).toMatchObject({ code: "invalid_template_key" });
    expect(error.message).toContain('"user.Welcome"');
    expect(error.message).toContain("Nothing was pushed");
    expect((await workspace.get("/v1/templates/booking.confirmed")).status).toBe(404);
  });

  test("when Livery refuses one Template partway, the error says which were pushed and which weren't", async () => {
    const workspace = await api.createWorkspace("Acme");
    expect((await pushFile(workspace, templatesFile)).exitCode).toBe(0);
    await workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", {
      value: "<p>Hi {{ firstName }}</p>",
    });

    const { exitCode, error } = await pushFile(workspace, fixture("partial"));

    expect(exitCode).toBe(1);
    expect(error).toMatchObject({
      code: "variables_in_use",
      pushed: ["guest.welcome"],
      notPushed: ["booking.confirmed"],
    });
    expect(error.message).toContain("Pushed before this failed: guest.welcome.");
    expect(error.message).toContain("Not pushed: booking.confirmed.");
  });

  test("lists the Templates that didn't change, and leaves them as they are", async () => {
    const workspace = await api.createWorkspace("Acme");
    await pushFile(workspace, templatesFile);
    const urls: string[] = [];
    const output = captureOutput();

    const exitCode = await runCli(["push", "--json", "--file", fixture("partial")], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: (input, init) => {
        const request = new Request(input, init);
        urls.push(`${request.method} ${new URL(request.url).pathname}`);
        return api.fetch(request);
      },
      ...output.streams,
    });
    const again = await pushFile(workspace, fixture("partial"));

    expect(exitCode).toBe(0);
    expect(JSON.parse(output.stdout())).toEqual({
      pushed: ["guest.welcome", "booking.confirmed"],
      unchanged: [],
      notInFile: [],
    });
    expect(again.stdout).toEqual({
      pushed: ["guest.welcome", "booking.confirmed"],
      unchanged: ["guest.welcome", "booking.confirmed"],
      notInFile: [],
    });
    expect(urls.filter((url) => url.startsWith("PUT"))).toHaveLength(2);
  });

  test("warns about Templates in Livery that the file no longer defines", async () => {
    const workspace = await api.createWorkspace("Acme");
    await pushFile(workspace, templatesFile);
    const output = captureOutput();

    const exitCode = await runCli(["push", "--file", fixture("integers")], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      ...output.streams,
    });
    const json = await pushFile(workspace, fixture("integers"));

    expect(exitCode).toBe(0);
    expect(output.stdout()).toMatch(/booking\.confirmed.*isn't in/s);
    expect(json.stdout).toMatchObject({ notInFile: ["booking.confirmed"] });
  });

  test("the readable summary says what to do next: write the Slots, then ask a person to publish", async () => {
    const workspace = await api.createWorkspace("Acme");
    const output = captureOutput();

    await runCli(["push", "--file", templatesFile], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      ...output.streams,
    });

    expect(output.stdout()).toContain("subject");
    expect(output.stdout()).toContain("body");
    expect(output.stdout()).toContain("livery request-publish");
  });

  test("a schema JSON can't carry, such as z.date(), names the Template and what to use instead", async () => {
    const workspace = await api.createWorkspace("Acme");

    const { exitCode, error } = await pushFile(workspace, fixture("date"));

    expect(exitCode).toBe(1);
    expect(error).toMatchObject({ code: "unsupported_schema" });
    expect(error.message).toContain("booking.dated");
    expect(error.message).toContain("Date");
    expect(error.message).toContain("z.iso.date()");
  });

  test("a schema without a JSON Schema converter names the Standard JSON Schema interface it needs", async () => {
    const workspace = await api.createWorkspace("Acme");

    const { exitCode, error } = await pushFile(workspace, fixture("no-converter"));

    expect(exitCode).toBe(1);
    expect(error).toMatchObject({ code: "unsupported_schema" });
    expect(error.message).toContain("welcome");
    expect(error.message).toContain("Standard JSON Schema");
    expect(error.message).toContain("~standard.jsonSchema");
    expect(error.message).toContain("Zod 4.2");
  });

  test("a Zod 3 schema points an app that must stay on Zod 3 at the README's way out", async () => {
    const workspace = await api.createWorkspace("Acme");

    const { exitCode, error } = await pushFile(workspace, fixture("zod3"));

    expect(exitCode).toBe(1);
    expect(error).toMatchObject({ code: "unsupported_schema" });
    expect(error.message).toContain("Zod 3");
    expect(error.message).toContain("zod-v4@npm:zod@^4.2");
    expect(error.message).toContain(
      "https://github.com/AndrewKuktenko/livery/blob/main/packages/cli/README.md#an-app-on-zod-3",
    );
  });

  test("integers are pushed without the safe-integer bounds Zod adds, keeping bounds the schema sets", async () => {
    const workspace = await api.createWorkspace("Acme");

    expect((await pushFile(workspace, fixture("integers"))).exitCode).toBe(0);

    const stored = (await (await workspace.get("/v1/templates/order.receipt")).json()) as {
      schema: { properties: unknown };
    };
    expect(stored.schema.properties).toEqual({
      items: { type: "integer" },
      nights: { type: "integer", minimum: 1 },
    });
  });

  test("with no --file, it finds livery.templates.mts, which a CommonJS package needs", async () => {
    const workspace = await api.createWorkspace("Acme");

    const { exitCode, stdout } = await pushFile(workspace, "", fixtureDir("mts"));

    expect(exitCode).toBe(0);
    expect(stdout).toMatchObject({ pushed: ["booking.confirmed"] });
  });

  test("with no --file and no Templates file, it names the files it looked for", async () => {
    const workspace = await api.createWorkspace("Acme");

    const empty = await mkdtemp(join(tmpdir(), "livery-push-"));

    const { exitCode, error } = await pushFile(workspace, "", empty);
    await rm(empty, { recursive: true });

    expect(exitCode).toBe(1);
    expect(error).toMatchObject({ code: "no_templates_file" });
    expect(error.message).toContain("livery.templates.ts");
    expect(error.message).toContain("livery.templates.mts");
  });

  test("fails with a machine-readable error and a non-zero exit code when the API key is wrong", async () => {
    const output = captureOutput();

    const exitCode = await runCli(["push", "--json", "--file", templatesFile], {
      env: { LIVERY_API_KEY: "lv_wrong", LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      ...output.streams,
    });

    expect(exitCode).toBe(1);
    expect(JSON.parse(output.stderr())).toEqual({
      error: { code: "unauthorized", message: "Missing or unknown API key" },
    });
  });
});

function captureOutput() {
  let stdout = "";
  let stderr = "";
  return {
    streams: {
      stdout: { write: (chunk: string) => void (stdout += chunk) },
      stderr: { write: (chunk: string) => void (stderr += chunk) },
    },
    stdout: () => stdout,
    stderr: () => stderr,
  };
}
