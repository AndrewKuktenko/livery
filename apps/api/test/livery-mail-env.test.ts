import { describe, expect, test } from "vitest";
import { DEFAULT_MAIL_FROM, liveryMailFromEnv } from "../src/mail/from-env.ts";

/**
 * Livery's own mail from the environment, at its entry point (docs/adr/0030): `main.ts` and the
 * worker (which sends the notifications that waited, docs/adr/0065) pass the environment.
 */
describe("Livery's own mail from the environment", () => {
  test("no SES region: no transport, so the caller picks the dev outbox or refuses to send", () => {
    expect(liveryMailFromEnv({})).toEqual({ sender: undefined, from: DEFAULT_MAIL_FROM });
    expect(liveryMailFromEnv({ LIVERY_MAIL_FROM: "Livery <hi@mail.example>" }).from).toBe(
      "Livery <hi@mail.example>",
    );
  });

  test("an SES region needs its credentials", () => {
    expect(() => liveryMailFromEnv({ LIVERY_SES_REGION: "eu-west-1" })).toThrow(
      "LIVERY_SES_REGION needs AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY",
    );
    const { sender } = liveryMailFromEnv({
      LIVERY_SES_REGION: "eu-west-1",
      AWS_ACCESS_KEY_ID: "AKIDEXAMPLE",
      AWS_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
    });
    expect(sender).toEqual({ send: expect.any(Function) });
  });
});
