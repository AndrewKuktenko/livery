import { Hono } from "hono";
import { describe, expect, test } from "vitest";
import { builtinSendingFromEnv, sesBuiltinSending } from "../src/builtin-sending-env.ts";

/**
 * Whether built-in sending reaches real inboxes (docs/adr/0059), at its entry point (docs/adr/0030):
 * `main.ts` and the worker pass the environment. With it on, Livery's SES is driven here against
 * a fake SES v2 over an injected `fetch`: no network, no AWS.
 */

const on = {
  LIVERY_BUILTIN_SENDING: "on",
  LIVERY_SES_REGION: "eu-west-1",
  AWS_ACCESS_KEY_ID: "AKIDEXAMPLE",
  AWS_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
  LIVERY_BUILTIN_CONFIGURATION_SET: "livery-builtin",
  LIVERY_SES_NOTIFICATIONS_TOPIC: "arn:aws:sns:eu-west-1:123456789012:livery-ses",
};

/** A fake SES v2: SendEmail and the identity calls, answering as SES does. */
function createFakeSes() {
  const requests: { method: string; path: string; body: any; authorization: string }[] = [];
  const identities = new Map<string, { mailFrom?: string }>();
  const app = new Hono();
  app.use(async (c, next) => {
    const text = await c.req.raw.clone().text();
    requests.push({
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      body: text ? JSON.parse(text) : undefined,
      authorization: c.req.header("authorization") ?? "",
    });
    await next();
  });
  app.post("/v2/email/outbound-emails", (c) => c.json({ MessageId: "0102-builtin-0001" }));
  app.post("/v2/email/identities", async (c) => {
    const { EmailIdentity } = (await c.req.json()) as { EmailIdentity: string };
    if (identities.has(EmailIdentity)) {
      return c.json({ message: `Email identity ${EmailIdentity} already exist.` }, 400, {
        "x-amzn-ErrorType":
          "AlreadyExistsException:http://internal.amazon.com/coral/com.amazon.ses/",
      });
    }
    identities.set(EmailIdentity, {});
    return c.json({
      IdentityType: "DOMAIN",
      VerifiedForSendingStatus: false,
      DkimAttributes: {
        SigningEnabled: true,
        Status: "PENDING",
        Tokens: ["tokena", "tokenb", "tokenc"],
        SigningAttributesOrigin: "AWS_SES",
      },
    });
  });
  app.put("/v2/email/identities/:domain/mail-from", async (c) => {
    const body = (await c.req.json()) as { MailFromDomain: string };
    identities.get(c.req.param("domain"))!.mailFrom = body.MailFromDomain;
    return c.json({});
  });
  app.get("/v2/email/identities/:domain", (c) => {
    const found = identities.get(c.req.param("domain"));
    if (!found) {
      return c.json({ message: "Email identity does not exist." }, 404, {
        "x-amzn-ErrorType": "NotFoundException:",
      });
    }
    return c.json({
      IdentityType: "DOMAIN",
      VerifiedForSendingStatus: true,
      DkimAttributes: { Status: "SUCCESS", Tokens: ["tokena", "tokenb", "tokenc"] },
      MailFromAttributes: {
        MailFromDomain: found.mailFrom,
        MailFromDomainStatus: "PENDING",
        BehaviorOnMxFailure: "USE_DEFAULT_VALUE",
      },
    });
  });
  app.delete("/v2/email/identities/:domain", (c) => {
    identities.delete(c.req.param("domain"));
    return c.json({});
  });
  const fakeFetch: typeof fetch = async (input, init) => app.fetch(new Request(input, init));
  return { requests, identities, fetch: fakeFetch };
}

describe("built-in sending from the environment", () => {
  test("is off with Postgres until LIVERY_BUILTIN_SENDING=on", () => {
    expect(builtinSendingFromEnv({}, { production: true })).toEqual({ mode: "off" });
    expect(builtinSendingFromEnv({ LIVERY_BUILTIN_SENDING: "off" }, { production: true })).toEqual({
      mode: "off",
    });
    expect(() =>
      builtinSendingFromEnv({ LIVERY_BUILTIN_SENDING: "yes" }, { production: true }),
    ).toThrow("LIVERY_BUILTIN_SENDING is on or off");
  });

  test("switched on, it needs SES, a configuration set and the notifications topic", () => {
    expect(builtinSendingFromEnv(on, { production: true })).toEqual({
      mode: "ses",
      region: "eu-west-1",
      credentials: {
        accessKeyId: "AKIDEXAMPLE",
        secretAccessKey: on.AWS_SECRET_ACCESS_KEY,
        sessionToken: undefined,
      },
      configurationSet: "livery-builtin",
      topicArn: on.LIVERY_SES_NOTIFICATIONS_TOPIC,
    });
    const {
      LIVERY_SES_NOTIFICATIONS_TOPIC: _,
      LIVERY_BUILTIN_CONFIGURATION_SET: __,
      ...partial
    } = on;
    expect(() => builtinSendingFromEnv(partial, { production: true })).toThrow(
      "LIVERY_BUILTIN_SENDING=on needs LIVERY_BUILTIN_CONFIGURATION_SET, LIVERY_SES_NOTIFICATIONS_TOPIC",
    );
  });

  test("development never reaches SES, even with it set", () => {
    expect(builtinSendingFromEnv(on, { production: false })).toEqual({ mode: "development" });
  });

  test("on, it sends through the configuration set and keeps own domains as SES identities", async () => {
    const config = builtinSendingFromEnv(on, { production: true });
    if (config.mode !== "ses") throw new Error("expected SES");
    const ses = createFakeSes();
    const { sender, identities, notifications } = sesBuiltinSending(config, ses.fetch);

    expect(notifications.topicArn).toBe(on.LIVERY_SES_NOTIFICATIONS_TOPIC);
    await sender.send({
      from: '"Acme" <acme-1@mail.liverymail.com>',
      to: "ada@example.com",
      subject: "Hi",
      text: "Hello",
      tags: { kind: "send", workspace: "ws-1" },
    });
    expect(ses.requests.at(-1)?.body).toMatchObject({
      ConfigurationSetName: "livery-builtin",
      EmailTags: [
        { Name: "kind", Value: "send" },
        { Name: "workspace", Value: "ws-1" },
      ],
    });

    expect(await identities.create("acme.example", "livery.acme.example")).toEqual({
      dkimTokens: ["tokena", "tokenb", "tokenc"],
      dkimStatus: "pending",
      mailFromStatus: "pending",
      verified: false,
    });
    expect(ses.identities.get("acme.example")).toEqual({ mailFrom: "livery.acme.example" });
    expect(identities.mailFromMx).toBe("feedback-smtp.eu-west-1.amazonses.com");
    // Every call is signed for SES in the region.
    for (const request of ses.requests) {
      expect(request.authorization).toMatch(/Credential=AKIDEXAMPLE\/\d{8}\/eu-west-1\/ses\//);
    }

    expect(await identities.get("acme.example")).toEqual({
      dkimTokens: ["tokena", "tokenb", "tokenc"],
      dkimStatus: "verified",
      mailFromStatus: "pending",
      verified: true,
    });
    // An identity left over from before is started over.
    await identities.create("acme.example", "livery.acme.example");
    expect(ses.requests.slice(-4).map((r) => `${r.method} ${r.path}`)).toEqual([
      "POST /v2/email/identities",
      "DELETE /v2/email/identities/acme.example",
      "POST /v2/email/identities",
      "PUT /v2/email/identities/acme.example/mail-from",
    ]);

    await identities.remove("acme.example");
    expect(await identities.get("acme.example")).toBeUndefined();
  });
});
