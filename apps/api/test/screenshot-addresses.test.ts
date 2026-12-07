/**
 * Preview screenshots and link checks fetch only from public addresses (ADR 0022's screenshot
 * notes, docs/adr/0058). `isPublicAddress` is that rule; `fetchPublic` applies it to every
 * address a name resolves to, so one wrong answer here refuses every host, or lets a private one
 * through.
 */
import { describe, expect, test } from "vitest";
import { isPublicAddress } from "../src/public-fetch.ts";
import { ownImageKey } from "../src/screenshots.ts";

describe("which images a screenshot reads from Livery's own store", () => {
  const hostedAt = "http://localhost:8787/images";
  const key = `ws_1/${"ab".repeat(32)}.png`;

  test("an image Livery hosts, by its key, query or not", () => {
    expect(ownImageKey(`${hostedAt}/${key}`, hostedAt)).toBe(key);
    expect(ownImageKey(`${hostedAt}/${key}?v=2`, hostedAt)).toBe(key);
  });

  test("not another host's, nor a path that isn't an uploaded image's", () => {
    const others = [
      `https://cdn.example/${key}`,
      `http://localhost:8787/imagesx/${key}`,
      `${hostedAt}/../secrets/${"ab".repeat(32)}.png`,
      `${hostedAt}/ws_1/abc.png`,
      `${hostedAt}/ws_1/${"ab".repeat(32)}.svg`,
      `${hostedAt}/${key}/more`,
    ];
    expect(others.map((url) => ownImageKey(url, hostedAt))).toEqual(others.map(() => undefined));
  });
});

describe("which addresses preview screenshots may load from", () => {
  test("public IPv4 and IPv6 addresses", () => {
    const addresses = ["8.8.8.8", "142.250.80.46", "1.1.1.1", "2606:4700:4700::1111"];
    expect(addresses.filter((address) => !isPublicAddress(address))).toEqual([]);
  });

  test("not loopback, private, link-local or reserved ones, in either family or IPv4-mapped", () => {
    const addresses = [
      "127.0.0.1",
      "10.0.0.1",
      "172.16.5.4",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "::127.0.0.1",
      "fc00::1",
      "fe80::1",
      "not an address",
    ];
    expect(addresses.filter(isPublicAddress)).toEqual([]);
  });
});
