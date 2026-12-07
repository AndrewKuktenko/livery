/**
 * The Docker image, run as docs/render-api.md says, and every example there run against it, each
 * in its language's official image: `pnpm test:render-image` builds the image and runs this
 * (CI's `render-image` job). Skipped unless LIVERY_RENDER_IMAGE names an image, so `pnpm check`
 * needs no Docker.
 *
 * The container polls Seam 2's fake bundle server, served on a port on this machine and reached
 * as host.docker.internal. The examples run on a Docker network beside the container.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { serve, type ServerType } from "@hono/node-server";
import { apiKeyPrefix, type Bundle } from "@livery/contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createFakeBundleServer, makeBundle } from "./harness.ts";

const IMAGE = process.env.LIVERY_RENDER_IMAGE;
const EXAMPLES = join(import.meta.dirname, "../examples");
const DOC = join(import.meta.dirname, "../../../docs/render-api.md");
/** The image docs/render-api.md runs; replaced by the one under test. */
const PUBLISHED_IMAGE = "ghcr.io/andrewkuktenko/livery-render-server:latest";

/** What every example renders: booking.confirmed for Harbour View, in French. */
const SUBJECT = "Réservation B-1042 confirmée";
/** What the programs print: the subject, then the Version and locale. */
const PRINTED = `${SUBJECT}\nVersion 1, locale fr\n`;

/** Each example, the official image it runs in, and what it prints for the booking email. */
const RUNNERS = [
  {
    example: "render.sh",
    image: "curlimages/curl:8.16.0",
    command: ["sh"],
    prints: `"subject":"${SUBJECT}"`,
  },
  { example: "render.py", image: "python:3.13-alpine", command: ["python"], prints: PRINTED },
  { example: "render.rb", image: "ruby:3.4-alpine", command: ["ruby"], prints: PRINTED },
  { example: "render.php", image: "php:8.4-cli-alpine", command: ["php"], prints: PRINTED },
  // GOTOOLCHAIN=local: never download another Go to run one file.
  { example: "render.go", image: "golang:1.25-alpine", command: ["go", "run"], prints: PRINTED },
];

const run = promisify(execFile);

async function docker(args: string[], env: Record<string, string> = {}) {
  try {
    const { stdout, stderr } = await run("docker", args, {
      env: { ...process.env, ...env },
      timeout: 180_000,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string };
    return { exitCode: failed.code ?? 1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
  }
}

async function dockerOk(args: string[], env: Record<string, string> = {}): Promise<string> {
  const result = await docker(args, env);
  expect(result, `docker ${args.join(" ")}`).toMatchObject({ exitCode: 0 });
  return result.stdout.trim();
}

/** Booking confirmed, with Fernwick House's sender and French copy, as the doc's example. */
function bookingBundle(): Bundle {
  const fr = {
    subject: "Réservation {{ reference }} confirmée",
    html: "<p>Bonjour {{ firstName }}, à bientôt pour {{ nights }} nuits.</p>",
    text: "Bonjour {{ firstName }}, à bientôt pour {{ nights }} nuits.",
  };
  const enUS = {
    subject: "Booking {{ reference }} is confirmed",
    html: "<p>Hi {{ firstName }}</p>",
    text: "Hi {{ firstName }}",
  };
  return makeBundle(
    1,
    { "booking.confirmed": { locales: { "en-US": enUS, fr } } },
    {
      senderName: "Fernwick House",
      senderAddress: "stay@fernwickhouse.example",
      replyTo: "help@fernwickhouse.example",
    },
  );
}

/** The doc's shell lines as words, its `\` line continuations joined. */
function words(script: string): string[] {
  return script.replace(/\\\n/g, " ").trim().split(/\s+/);
}

/** Replaces `from` (which must be there) with `to` in `args`. */
function swap(args: string[], from: string[], to: string[]): string[] {
  const at = args.findIndex((_, i) => from.every((word, j) => args[i + j] === word));
  expect(at, `${from.join(" ")} in examples/docker-run.sh`).not.toBe(-1);
  return [...args.slice(0, at), ...to, ...args.slice(at + from.length)];
}

async function waitUntilReady(url: string): Promise<void> {
  const deadline = Date.now() + 60_000;
  let last = "";
  while (Date.now() < deadline) {
    const response = await fetch(`${url}/readyz`).catch((error: unknown) => String(error));
    if (typeof response !== "string" && response.status === 200) return;
    last = typeof response === "string" ? response : `${response.status} ${await response.text()}`;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${url}/readyz never answered 200: ${last}`);
}

describe.skipIf(!IMAGE)("the Render server's Docker image", () => {
  const id = randomUUID().slice(0, 8);
  const name = `livery-render-test-${id}`;
  const network = `livery-render-test-${id}`;
  const volume = `livery-render-test-${id}`;
  // The Workspace the doc's examples name, whose own send key they run with.
  const livery = createFakeBundleServer({ slug: "fernwick-house" });
  let liveryServer: ServerType;
  let url: string;

  beforeAll(async () => {
    livery.publish(bookingBundle());
    liveryServer = serve({
      fetch: (request) => livery.fetch(request),
      port: 0,
      hostname: "0.0.0.0",
    });
    await new Promise((resolve) => liveryServer.once("listening", resolve));
    const { port } = liveryServer.address() as AddressInfo;
    await dockerOk(["network", "create", network]);

    // The doc's `docker run`, with this test's names, a free port, and the fake Livery.
    let args = words(readFileSync(join(EXAMPLES, "docker-run.sh"), "utf8"));
    args = swap(args, ["docker"], []);
    args = swap(args, ["--name", "livery-render"], ["--name", name]);
    args = swap(args, ["-p", "8788:8788"], ["-p", "127.0.0.1::8788"]);
    args = swap(
      args,
      ["-v", "livery-render-cache:/var/cache/livery"],
      ["-v", `${volume}:/var/cache/livery`],
    );
    args = swap(
      args,
      [PUBLISHED_IMAGE],
      [
        "--network",
        network,
        "--add-host",
        "host.docker.internal:host-gateway",
        "-e",
        "LIVERY_API_URL",
        "-e",
        "LIVERY_PUBLIC_KEYS",
        IMAGE!,
      ],
    );
    await dockerOk(args, {
      LIVERY_SDK_KEY: livery.apiKey,
      LIVERY_API_URL: `http://host.docker.internal:${port}`,
      LIVERY_PUBLIC_KEYS: JSON.stringify(livery.publicKeys),
    });
    const published = await dockerOk(["port", name, "8788/tcp"]);
    url = `http://${published.split("\n")[0]}`;
    await waitUntilReady(url);
  }, 120_000);

  afterAll(async () => {
    await docker(["rm", "--force", name]);
    await docker(["volume", "rm", volume]);
    await docker(["network", "rm", network]);
    liveryServer?.close();
  });

  test("runs as a user that isn't root", async () => {
    expect(await dockerOk(["exec", name, "id", "-u"])).not.toBe("0");
  });

  test("adds under 120 MB to Node's image: the Render server's packages and nothing else", async () => {
    // node:24-alpine itself is about 150 MB unpacked; what this image adds is all under /app.
    const [kilobytes] = (await dockerOk(["exec", name, "du", "-sk", "/app"])).split(/\s/);
    expect(Number(kilobytes)).toBeLessThan(120 * 1024);
    expect(await dockerOk(["exec", name, "ls", "/app/apps", "/app/node_modules"])).not.toMatch(
      /\b(api|editor|vitest|typescript)\b/,
    );
  });

  test("renders an email", async () => {
    const response = await fetch(`${url}/v1/render`, {
      method: "POST",
      headers: { authorization: `Bearer ${livery.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        template: "booking.confirmed",
        workspace: livery.slug,
        locale: "fr-CA",
        data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
      }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ subject: SUBJECT, version: 1, locale: "fr" });
  });

  /** Runs an example in its image on the container's network, with `sdkKey`. */
  async function runExample({ example, image, command }: (typeof RUNNERS)[number], sdkKey: string) {
    return docker([
      "run",
      "--rm",
      "--network",
      network,
      "-e",
      `LIVERY_RENDER_URL=http://${name}:8788`,
      "-e",
      `LIVERY_SDK_KEY=${sdkKey}`,
      "-e",
      "GOTOOLCHAIN=local",
      "-v",
      `${EXAMPLES}:/examples:ro`,
      "--entrypoint",
      command[0]!,
      image,
      ...command.slice(1),
      `/examples/${example}`,
    ]);
  }

  describe.each(RUNNERS)("the $example example", (runner) => {
    test("renders the booking email", async () => {
      const result = await runExample(runner, livery.apiKey);

      expect(result).toMatchObject({ exitCode: 0, stdout: expect.stringContaining(runner.prints) });
    }, 180_000);

    test("fails with the error's code for a key the server doesn't accept", async () => {
      const result = await runExample(
        runner,
        `${apiKeyPrefix({ mode: "live", kind: "send" }, randomUUID())}wrong`,
      );

      expect(result.exitCode).not.toBe(0);
      expect(result.stdout + result.stderr).toContain("unauthorized");
    }, 180_000);
  });

  test("curl's answer is the doc's JSON block, but for the HTML and text", async () => {
    const [json] = /^```json\n([\s\S]*?)^```$/m.exec(readFileSync(DOC, "utf8"))!.slice(1);
    const { html: _html, text: _text, ...shown } = JSON.parse(json!) as Record<string, unknown>;

    const result = await runExample(RUNNERS[0]!, livery.apiKey);

    expect(JSON.parse(result.stdout)).toMatchObject(shown);
  }, 180_000);

  test("restarts while Livery is down and renders from its cache volume", async () => {
    livery.goOffline();
    await dockerOk(["restart", name]);
    const published = await dockerOk(["port", name, "8788/tcp"]);
    url = `http://${published.split("\n")[0]}`;
    await waitUntilReady(url);

    const response = await fetch(`${url}/v1/render`, {
      method: "POST",
      headers: { authorization: `Bearer ${livery.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ template: "booking.confirmed", data: { reference: "B-1042" } }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ subject: "Booking B-1042 is confirmed" });
  }, 120_000);
});
