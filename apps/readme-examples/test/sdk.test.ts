/**
 * Runs the examples in packages/sdk/README.md (src/sdk/) against the dev API, with the Workspace
 * they describe published. The production examples pass no `publicKeys`, so the SDK's built-in
 * keys are set to the dev API's here: a published liverymail carries Livery's production key
 * (the release gate refuses one without it).
 */
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLivery, type Livery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { publishBookingWorkspace, startLocalLivery, type LocalLivery } from "./local-livery.ts";
import { startSmtpServer, type LocalSmtpServer } from "./smtp-server.ts";

const trusted = vi.hoisted((): Record<string, string> => ({}));
vi.mock("../../../packages/sdk/src/verify.ts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  LIVERY_PUBLIC_KEYS: trusted,
}));

/** Node's own fetch, for a request that must really go out. */
const nodeFetch = globalThis.fetch;
const data = { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 };

let local: LocalLivery;
let smtp: LocalSmtpServer;
let project: string;
const closers: { close(): void }[] = [];

beforeAll(async () => {
  local = await startLocalLivery();
  await publishBookingWorkspace(local);
  Object.assign(trusted, local.api.publicKeys);
  smtp = await startSmtpServer();
  vi.stubGlobal("fetch", local.fetch());
  vi.stubEnv("LIVERY_SEND_KEY", local.api.dev.sdkKey);
  vi.stubEnv("LIVERY_PUBLIC_KEYS", JSON.stringify(local.api.publicKeys));
  vi.stubEnv("SMTP_URL", smtp.url);
  project = await mkdtemp(join(tmpdir(), "livery-readme-"));
  // The default disk cache lives in the OS temp directory: keep this run's in `project`.
  vi.stubEnv("TMPDIR", project);
});

afterAll(async () => {
  // close() posts pending alerts: let them fail quietly rather than reach a closed dev API.
  local.goOffline();
  for (const livery of closers) livery.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await smtp.close();
  await local.close();
  await rm(project, { recursive: true, force: true });
});

describe("the liverymail README", () => {
  test("render() returns the email in the first locale of the chain that has copy", async () => {
    const { renderExample } = await import("../src/sdk/render.ts");
    closers.push((await import("../src/sdk/livery.ts")).livery);

    const email = await renderExample();

    expect(email).toMatchObject({
      subject: "Réservation B-1042 confirmée",
      text: "Bonjour Ada, à bientôt pour 3 nuits.\n\nRoomwick · Questions? Just reply to this email.",
      from: { name: "Roomwick", address: "bookings@roomwick.example" },
      locale: "fr",
      version: 1,
    });
    expect(email.html).toContain("Bonjour Ada");
    expect(email.replyTo).toEqual({ address: "help@roomwick.example" });
    expect(email.unknownLocale).toBeUndefined();
  });

  test("an unknown locale renders en-US and says so", async () => {
    const { unknownLocaleExample } = await import("../src/sdk/render.ts");

    const email = await unknownLocaleExample();

    expect(email.subject).toBe("Booking B-1042 is confirmed");
    expect(email.text).toBe(
      "Hi Ada, see you on May 12, 2027 for 3 nights.\n\nRoomwick · Questions? Just reply to this email.",
    );
    expect(email.unknownLocale).toBe("french");
  });

  test("send() delivers through the SMTP adapter with the Theme's sender", async () => {
    const { sendExample } = await import("../src/sdk/send.ts");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    const result = await sendExample();

    expect(result).toMatchObject({ ok: true, version: 1, delivery: { id: expect.any(String) } });
    expect(log).toHaveBeenCalledWith("sent", expect.any(String), "from Version", 1);
    log.mockRestore();
    const [arrived] = smtp.received;
    expect(arrived?.to).toEqual(["ada@example.com"]);
    expect(arrived?.mail.from?.value).toEqual([
      { name: "Roomwick", address: "bookings@roomwick.example" },
    ]);
    expect(arrived?.mail.subject).toBe("Booking B-1042 is confirmed");
  });

  test("the local-dev SDK reads bundles from the dev API and trusts the key it printed", async () => {
    const { livery } = await import("../src/sdk/local.ts");
    closers.push(livery);

    // `publicKeys` replaces the built-in keys, so only the printed one verifies here.
    const email = await livery.render({ template: "booking.confirmed", data });

    expect(email.version).toBe(1);
  });

  test("onError hears about a send() that couldn't render, with no recipient data", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { livery } = await import("../src/sdk/on-error.ts");
    closers.push(livery);

    const result = await livery.send({
      template: "booking.cancelled" as "booking.confirmed",
      data,
      to: "ada@example.com",
    });

    expect(result).toMatchObject({ ok: false, stage: "render" });
    expect(warn).toHaveBeenCalledWith(
      'Livery render: Template "booking.cancelled" is not in published Version 1. Push it and publish first.',
    );
    warn.mockRestore();
  });

  test("snapshot mode renders the file `livery snapshot` wrote, strictly, with no network", async () => {
    const out = join(project, "livery.snapshot.json");
    expect((await local.cli(["snapshot", "--out", out])).exitCode).toBe(0);
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("fetch failed")));
    const cwd = process.cwd();
    process.chdir(project);
    try {
      const { email, livery } = await import("../src/sdk/snapshot.ts");
      closers.push(livery);
      expect(email.from).toEqual({ name: "Roomwick", address: "bookings@roomwick.example" });

      // What strict mode throws for, where production would send something anyway.
      await expect(
        livery.render({
          template: "booking.confirmed",
          data: { firstName: "Ada" } as typeof data,
        }),
      ).rejects.toThrow("undefined variable: reference");
    } finally {
      process.chdir(cwd);
      vi.stubGlobal("fetch", local.fetch());
    }
  });

  test("the disk cache keeps the last bundle, so a restart while Livery is down still renders", async () => {
    // The production example ran with the default cacheDir, under TMPDIR (set to `project`).
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("fetch failed")));
    try {
      const restarted = createLivery({
        apiKey: local.api.dev.sdkKey,
        baseUrl: "https://api.liverymail.com",
      });
      closers.push(restarted);
      const email = await restarted.render({ template: "booking.confirmed", data });
      expect(email.version).toBe(1);
    } finally {
      vi.stubGlobal("fetch", local.fetch());
    }
  });

  test("without the dev API's public key, nothing verifies", async () => {
    const builtIn = { ...trusted };
    for (const key of Object.keys(trusted)) delete trusted[key];
    try {
      const livery = createLivery({
        apiKey: local.api.dev.sdkKey,
        baseUrl: "http://localhost:8787",
        cacheDir: false,
      });
      closers.push(livery);
      await expect(livery.render({ template: "booking.confirmed", data })).rejects.toThrow(
        'No usable Livery bundle is loaded: Bundle manifest is signed with key "dev", which this SDK doesn\'t trust.',
      );
    } finally {
      Object.assign(trusted, builtIn);
    }
  });

  test("the errors the README lists say what it says they say", async () => {
    const workspace = local.api.dev.workspaceId;
    const render = (livery: Livery) => {
      closers.push(livery);
      return livery.render({ template: "booking.confirmed", data });
    };

    expect(() => createLivery({ apiKey: "" })).toThrow("apiKey is empty");
    expect(() => createLivery({ apiKey: local.api.dev.cliKey })).toThrow("This is a developer key");
    expect(() => createLivery({ apiKey: local.api.dev.sdkKey, baseUrl: "localhost:8787" })).toThrow(
      "isn't an http or https URL",
    );
    expect(() => createLivery({ apiKey: local.api.dev.sdkKey, publicKeys: { dev: "x" } })).toThrow(
      "isn't a base64url Ed25519 public key",
    );

    const revoked = createLivery({ apiKey: `lv_sdk_${workspace}_nope`, cacheDir: false });
    await expect(render(revoked)).rejects.toThrow(
      "Livery answered 401 for GET https://api.liverymail.com/v1/bundle: Missing or unknown API key. Check the send key; it may have been revoked.",
    );
    const closedPort = await freePort();
    const down = createLivery({
      apiKey: local.api.dev.sdkKey,
      baseUrl: `http://127.0.0.1:${closedPort}`,
      fetch: nodeFetch,
      cacheDir: false,
    });
    await expect(render(down)).rejects.toThrow(
      `Couldn't reach Livery at http://127.0.0.1:${closedPort}/v1/bundle (ECONNREFUSED)`,
    );

    const empty = await startLocalLivery();
    try {
      const unpublished = createLivery({
        apiKey: empty.api.dev.sdkKey,
        baseUrl: "http://localhost:8787",
        fetch: empty.fetch(),
        publicKeys: empty.api.publicKeys,
        cacheDir: false,
      });
      await expect(render(unpublished)).rejects.toThrow(
        "Livery answered 404 for GET http://localhost:8787/v1/bundle: Nothing has been published yet",
      );
      await expect(render(unpublished)).rejects.toMatchObject({ name: "NoBundleError" });
    } finally {
      empty.goOffline();
      await empty.close();
    }

    await expect(
      (await import("../src/sdk/livery.ts")).livery.render({
        template: "booking.cancelled" as "booking.confirmed",
        data,
      }),
    ).rejects.toThrow('Template "booking.cancelled" is not in published Version 1.');
  });
});

/** A port nothing listens on: one the OS just handed out and took back. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
