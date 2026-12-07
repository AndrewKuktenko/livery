// An ESM app using the installed packages. Run by scripts/release/consumer-smoke.ts.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { mailgunAdapter } from "@liverymail/send-mailgun";
import { resendAdapter } from "@liverymail/send-resend";
import { sendgridAdapter } from "@liverymail/send-sendgrid";
import { SesError, sesAdapter } from "@liverymail/send-ses";
import { smtpAdapter } from "@liverymail/send-smtp";
import { createLivery } from "liverymail";

const delivered = [];
const livery = createLivery({
  snapshot: "livery.snapshot.json",
  publicKeys: JSON.parse(readFileSync("public-keys.json", "utf8")),
  strict: true,
  adapter: { deliver: async (email) => (delivered.push(email), { id: "1" }) },
});

const email = await livery.render({ template: "welcome", data: { name: "Ada" } });
assert.equal(email.subject, "Welcome, Ada");
assert.equal(email.html, "<p>Hi Ada</p>");

const result = await livery.send({ template: "welcome", data: { name: "Ada" }, to: "a@x.example" });
assert.deepEqual(result, { ok: true, version: 1, delivery: { id: "1" } });
assert.equal(delivered[0].from.address, "hello@stayline.example");

assert.equal(typeof smtpAdapter, "function");
assert.equal(typeof mailgunAdapter, "function");
assert.equal(typeof resendAdapter, "function");
assert.equal(typeof sendgridAdapter, "function");
await assertSesAdapterSigns();
livery.close();
console.log(JSON.stringify({ consumer: "esm", node: process.version, ok: true }));

/**
 * @liverymail/send-ses signs with its installed aws4fetch and turns SES's refusal into an SesError,
 * against a stand-in SES behind `fetch`.
 */
async function assertSesAdapterSigns() {
  const requests = [];
  const answers = [
    Response.json({ MessageId: "ses-1" }),
    Response.json(
      { message: "Email address is not verified." },
      { status: 400, headers: { "x-amzn-ErrorType": "MessageRejected:" } },
    ),
  ];
  const adapter = sesAdapter({
    region: "eu-west-1",
    credentials: async () => ({ accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret" }),
    fetch: async (request) => (requests.push(request), answers.shift()),
  });
  const message = {
    from: { address: "a@x.example" },
    to: ["b@x.example"],
    subject: "s",
    html: "h",
  };
  assert.deepEqual(await adapter.deliver(message), { id: "ses-1" });
  assert.equal(requests[0].url, "https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails");
  assert.match(
    requests[0].headers.get("authorization"),
    /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/eu-west-1\/ses\/aws4_request, /,
  );
  await assert.rejects(adapter.deliver(message), (error) => {
    assert.ok(error instanceof SesError);
    assert.equal(error.kind, "rejected");
    return true;
  });
}
