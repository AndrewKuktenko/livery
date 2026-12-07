import { NoBundleError } from "liverymail";
import { afterEach, describe, expect, test } from "vitest";
import {
  closeStartedLiveries,
  createFakeBundleServer,
  sdkOptions,
  startLivery,
} from "./fake-bundle-server.ts";

afterEach(closeStartedLiveries);

const input = { template: "welcome", data: {} };

/** What Node's `fetch` rejects with when nothing listens on the port. */
function connectionRefused(): TypeError {
  const cause = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), {
    code: "ECONNREFUSED",
  });
  return new TypeError("fetch failed", { cause });
}

/** A Livery API that answers every request with `status` and the API's error body. */
function answering(status: number, body: string): typeof fetch {
  return async () =>
    new Response(body, { status, headers: { "content-type": "application/json" } });
}

describe("when the SDK can't get a bundle, the error says where it asked and what came back", () => {
  test("an unreachable API names the URL and the network error's code", async () => {
    const server = createFakeBundleServer();
    const refused = connectionRefused();
    const livery = startLivery(
      sdkOptions(server, { baseUrl: "http://localhost:1", fetch: () => Promise.reject(refused) }),
    );

    const rendering = livery.render(input);

    await expect(rendering).rejects.toThrow(NoBundleError);
    await expect(rendering).rejects.toThrow(
      "Couldn't reach Livery at http://localhost:1/v1/bundle (ECONNREFUSED). Check baseUrl and the network.",
    );
    const error = (await rendering.catch((e: unknown) => e)) as Error;
    expect((error.cause as Error).cause).toBe(refused);
  });

  test("an API that refuses the key gives its own message and a hint about the key", async () => {
    const server = createFakeBundleServer();
    const body = JSON.stringify({
      error: { code: "unauthorized", message: "Missing or unknown API key" },
    });
    const livery = startLivery(sdkOptions(server, { fetch: answering(401, body) }));

    await expect(livery.render(input)).rejects.toThrow(
      "Livery answered 401 for GET https://api.livery.test/v1/bundle: Missing or unknown API key. Check the send key; it may have been revoked.",
    );
  });

  test("an answer that isn't the API's error body gives the status and the start of the body", async () => {
    const server = createFakeBundleServer();
    const livery = startLivery(
      sdkOptions(server, { fetch: answering(502, "<html>Bad gateway</html>") }),
    );

    await expect(livery.render(input)).rejects.toThrow(
      "Livery answered 502 for GET https://api.livery.test/v1/bundle: <html>Bad gateway</html>",
    );
  });
});
