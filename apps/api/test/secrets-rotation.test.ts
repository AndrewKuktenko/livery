import { randomBytes } from "node:crypto";
import { describe, expect, test } from "vitest";
import { resealSecrets, secretsFromEnv, secretsFromKeyring } from "../src/secrets.ts";
import { createMemoryBundleStore } from "../src/storage/bundle-store.ts";
import { createTestApi, TEST_SECRETS_KEY } from "./harness.ts";
import { publishBooking } from "./sending-fixtures.ts";

/**
 * Provider connections' secrets survive a rotation of LIVERY_SECRETS_KEY (docs/adr/0051,
 * docs/runbook.md): the operator script's `resealSecrets` runs beside a Seam 1 API on its
 * database, and an API with only the new key still sends. `secretsFromEnv` is what main.ts
 * reads the key with (docs/adr/0030).
 */

/** Both APIs read the bundles the first one published. */
const bundles = createMemoryBundleStore();
const newKey = `test-2:${randomBytes(32).toString("base64")}`;
const booking = {
  email: "booking.confirmed",
  to: "ada@example.com",
  data: { firstName: "Ada", reference: "B-1" },
};

describe("rotating LIVERY_SECRETS_KEY", () => {
  test("resealed under the new key, connections still send once the old key is gone", async () => {
    const before = await createTestApi({ bundles });
    const workspace = await before.createWorkspace("Acme");
    await publishBooking(workspace);
    await workspace.owner.put("/v1/sending/connection", {
      provider: "resend",
      apiKey: "re_workspace_key_1111",
    });
    await workspace.owner.patch("/v1/sending", { method: "provider" });
    await workspace.owner.in("").put(`/v1/accounts/${workspace.accountId}/sending/connection`, {
      provider: "sendgrid",
      apiKey: "SG.account-key-2222",
    });
    const sendKey = await workspace.sdkKey();

    // Step 1: the new key first, the old one still in the ring. Step 2: reseal.
    const ring = secretsFromKeyring(`${newKey},${TEST_SECRETS_KEY}`);
    expect(await resealSecrets({ db: before.db, secrets: ring }, [workspace.accountId])).toEqual({
      resealed: 2,
      current: 0,
    });
    expect(await resealSecrets({ db: before.db, secrets: ring }, [workspace.accountId])).toEqual({
      resealed: 0,
      current: 2,
    });

    // Step 3: only the new key.
    const after = await createTestApi({ database: before.db, bundles, secretsKeyring: newKey });
    try {
      const sent = await after
        .fetch(new URL("http://localhost/v1/send"), {
          method: "POST",
          headers: { authorization: `Bearer ${sendKey}`, "content-type": "application/json" },
          body: JSON.stringify(booking),
        })
        .then(async (r) => ({ status: r.status, body: await r.json() }));
      expect(sent).toMatchObject({ status: 200, body: { status: "sent" } });
      expect(after.providerRequests[0]?.headers.authorization).toBe("Bearer re_workspace_key_1111");
    } finally {
      await after.close();
    }
  });

  test("an API without the key that sealed a connection can't use it, and says so", async () => {
    const before = await createTestApi({ bundles });
    const workspace = await before.createWorkspace("Acme");
    await publishBooking(workspace);
    await workspace.owner.put("/v1/sending/connection", {
      provider: "resend",
      apiKey: "re_k_1111",
    });
    await workspace.owner.patch("/v1/sending", { method: "provider" });
    const sendKey = await workspace.sdkKey();

    const after = await createTestApi({ database: before.db, bundles, secretsKeyring: newKey });
    try {
      const sent = await after.fetch(new URL("http://localhost/v1/send"), {
        method: "POST",
        headers: { authorization: `Bearer ${sendKey}`, "content-type": "application/json" },
        body: JSON.stringify(booking),
      });
      expect(sent.status).toBe(503);
      expect(await sent.json()).toMatchObject({ error: { code: "secrets_unavailable" } });
      expect(after.providerRequests).toEqual([]);

      // Entering the secret again replaces the connection, and it sends.
      const signedIn = await after.signInWithMagicLink(workspace.owner.email);
      const entered = await signedIn
        .in(workspace.workspaceId)
        .put("/v1/sending/connection", { provider: "resend", apiKey: "re_k_2222" });
      expect(entered.status).toBe(200);
      const again = await after.fetch(new URL("http://localhost/v1/send"), {
        method: "POST",
        headers: { authorization: `Bearer ${sendKey}`, "content-type": "application/json" },
        body: JSON.stringify(booking),
      });
      expect(again.status).toBe(200);
      expect(after.providerRequests[0]?.headers.authorization).toBe("Bearer re_k_2222");
    } finally {
      await after.close();
    }
  });
});

describe("secretsFromEnv", () => {
  test("reads a keyring, the first key sealing and every key opening", () => {
    const old = `old:${randomBytes(32).toString("base64")}`;
    const sealed = secretsFromKeyring(old).seal("re_secret", "row-1");
    const secrets = secretsFromEnv(
      { LIVERY_SECRETS_KEY: `${newKey},${old}` },
      { production: true },
    );

    expect(secrets?.currentKeyId).toBe("test-2");
    expect(secrets?.open(sealed, "row-1")).toBe("re_secret");
    expect(secrets?.keyIdOf(secrets.seal("x", "row-1"))).toBe("test-2");
  });

  test("a secret sealed for one row doesn't open for another", () => {
    const secrets = secretsFromKeyring(newKey);
    const sealed = secrets.seal("re_secret", "row-1");
    expect(() => secrets.open(sealed, "row-2")).toThrow(/unable to authenticate/);
    expect(sealed).not.toContain("re_secret");
  });

  test("production without it has none, so connections are refused; development gets a throwaway one", () => {
    expect(secretsFromEnv({}, { production: true })).toBeUndefined();
    const dev = secretsFromEnv({}, { production: false });
    expect(dev?.open(dev.seal("x", "r"), "r")).toBe("x");
  });

  test("a malformed key refuses to start, without repeating it", () => {
    for (const bad of [
      "just-a-key",
      "k1:c2hvcnQ=",
      `k1:${randomBytes(32).toString("base64")},k1:${randomBytes(32).toString("base64")}`,
    ]) {
      let message = "";
      try {
        secretsFromEnv({ LIVERY_SECRETS_KEY: bad }, { production: true });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/^LIVERY_SECRETS_KEY/);
      expect(message).not.toContain(bad.split(":")[1] ?? bad);
    }
  });
});
