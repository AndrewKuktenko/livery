/**
 * `fetchPublic`, the one way the API fetches a URL a draft or a person gave it (link checks and
 * preview screenshots): http(s) only, never to a private, loopback, link-local or
 * metadata address, checked again after every redirect, at most 3 of them, in 5 seconds, and
 * no bigger than its size cap. Run against a local fixture site (fixtures/sites.ts).
 */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { fetchPublic, PublicFetchError } from "../src/public-fetch.ts";
import { startFixtureSites, type FixtureSites } from "./fixtures/sites.ts";

let sites: FixtureSites;
beforeAll(async () => {
  sites = await startFixtureSites();
});
afterAll(() => sites.close());

/** Why `fetchPublic` refused or failed. */
async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PublicFetchError) return error.reason;
    throw error;
  }
  throw new Error("It fetched");
}

describe("fetchPublic", () => {
  test("fetches an https page and an http one, with the status, headers and body", async () => {
    sites.on("/hello", { status: 200, headers: { "content-type": "text/plain" }, body: "Hi" });
    const network = sites.network();

    for (const origin of [sites.https(), sites.http()]) {
      const response = await fetchPublic(`${origin}/hello`, { network });
      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toBe("text/plain");
      expect(new TextDecoder().decode(response.body)).toBe("Hi");
      expect(response.url).toBe(`${origin}/hello`);
    }
  });

  test("refuses anything but http and https", async () => {
    const network = sites.network();
    for (const url of [
      "ftp://site.test/x",
      "file:///etc/passwd",
      "data:text/plain,hi",
      "gopher://site.test/",
    ]) {
      expect(await refusal(fetchPublic(url, { network }))).toBe("scheme");
    }
    expect(await refusal(fetchPublic("not a url", { network }))).toBe("scheme");
  });

  test("refuses a name that resolves to a private, loopback, link-local or metadata address", async () => {
    const hosts = {
      "intranet.example": ["10.0.0.7"],
      "router.example": ["192.168.1.1"],
      "metadata.example": ["169.254.169.254"],
      "loopback.example": ["::1"],
      "fly.example": ["fdaa::3"],
      // One private answer among public ones is enough to refuse it.
      "mixed.example": ["93.184.215.14", "10.0.0.8"],
    };
    const network = sites.network(hosts);
    for (const host of Object.keys(hosts)) {
      expect(await refusal(fetchPublic(`https://${host}/`, { network }))).toBe("not_public");
    }
  });

  test("refuses private and loopback IP literals, and loopback on other ports", async () => {
    const network = sites.network();
    for (const url of [
      "http://127.0.0.1:9/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
      "http://[::ffff:10.0.0.1]/",
      "http://10.1.2.3/",
      "http://0.0.0.0/",
    ]) {
      expect(await refusal(fetchPublic(url, { network }))).toBe("not_public");
    }
  });

  test("a name that doesn't resolve fails as dns", async () => {
    expect(
      await refusal(fetchPublic("https://nowhere.example/", { network: sites.network() })),
    ).toBe("dns");
  });

  test("follows up to 3 redirects, checking each new address again", async () => {
    sites.on("/one", { status: 301, headers: { location: "/two" } });
    sites.on("/two", { status: 302, headers: { location: `${sites.http("other.test")}/three` } });
    sites.on("/three", { status: 307, headers: { location: "/end" } });
    sites.on("/end", { status: 200, body: "here" });
    const network = sites.network({ "inside.example": ["10.0.0.9"] });

    const response = await fetchPublic(`${sites.https()}/one`, { network });
    expect(response.status).toBe(200);
    expect(response.url).toBe(`${sites.http("other.test")}/end`);
    expect(response.redirects).toBe(3);

    sites.on("/four", { status: 301, headers: { location: "/one" } });
    expect(await refusal(fetchPublic(`${sites.https()}/four`, { network }))).toBe("redirects");

    sites.on("/inside", { status: 302, headers: { location: "http://inside.example/admin" } });
    expect(await refusal(fetchPublic(`${sites.https()}/inside`, { network }))).toBe("not_public");
    sites.on("/metadata", { status: 302, headers: { location: "http://169.254.169.254/" } });
    expect(await refusal(fetchPublic(`${sites.https()}/metadata`, { network }))).toBe("not_public");
    sites.on("/ftp", { status: 302, headers: { location: "ftp://site.test/file" } });
    expect(await refusal(fetchPublic(`${sites.https()}/ftp`, { network }))).toBe("scheme");
  });

  test("with redirect: manual, a redirect comes back as it is", async () => {
    sites.on("/away", { status: 302, headers: { location: "/end" } });
    const response = await fetchPublic(`${sites.https()}/away`, {
      network: sites.network(),
      redirect: "manual",
    });
    expect(response.status).toBe(302);
    expect(response.headers.location).toBe("/end");
  });

  test("gives up after its time, 5 seconds unless told otherwise", async () => {
    sites.on("/slow", { status: 200, body: "late", delay: 1000 });
    const started = Date.now();
    expect(
      await refusal(
        fetchPublic(`${sites.https()}/slow`, { network: sites.network(), timeoutMs: 200 }),
      ),
    ).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(900);
  });

  test("refuses a body over its size cap, and reads none for HEAD or without readBody", async () => {
    sites.on("/big", { status: 200, body: new Uint8Array(200_000) });
    const network = sites.network();
    expect(await refusal(fetchPublic(`${sites.https()}/big`, { network, maxBytes: 100_000 }))).toBe(
      "too_large",
    );

    const head = await fetchPublic(`${sites.https()}/big`, {
      network,
      method: "HEAD",
      maxBytes: 10,
    });
    expect(head.status).toBe(200);
    expect(head.body.length).toBe(0);
    const headers = await fetchPublic(`${sites.https()}/big`, {
      network,
      readBody: false,
      maxBytes: 10,
    });
    expect(headers.status).toBe(200);
  });

  test("checks the site's certificate", async () => {
    // Without the fixture's certificate authority, its self-signed certificate isn't trusted.
    const { ca: _ca, ...untrusting } = sites.network();
    expect(await refusal(fetchPublic(`${sites.https()}/hello`, { network: untrusting }))).toBe(
      "network",
    );
  });
});
