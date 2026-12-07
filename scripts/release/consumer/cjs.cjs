// A CommonJS app using the installed packages: the ESM-only packages load through require(esm).
// Run by scripts/release/consumer-smoke.ts.
const assert = require("node:assert").strict;
const { readFileSync } = require("node:fs");
const { mailgunAdapter } = require("@liverymail/send-mailgun");
const { resendAdapter } = require("@liverymail/send-resend");
const { sendgridAdapter } = require("@liverymail/send-sendgrid");
const { SesError, sesAdapter } = require("@liverymail/send-ses");
const { smtpAdapter } = require("@liverymail/send-smtp");
// #region readme
const { createLivery } = require("liverymail");
// #endregion

const delivered = [];
const livery = createLivery({
  snapshot: "livery.snapshot.json",
  publicKeys: JSON.parse(readFileSync("public-keys.json", "utf8")),
  strict: true,
  adapter: { deliver: async (email) => (delivered.push(email), { id: "1" }) },
});

async function main() {
  const email = await livery.render({ template: "welcome", data: { name: "Ada" } });
  assert.equal(email.subject, "Welcome, Ada");

  const result = await livery.send({
    template: "welcome",
    data: { name: "Ada" },
    to: "a@x.example",
  });
  assert.deepEqual(result, { ok: true, version: 1, delivery: { id: "1" } });
  assert.equal(delivered[0].from.address, "hello@stayline.example");

  assert.equal(typeof smtpAdapter, "function");
  assert.equal(typeof mailgunAdapter, "function");
  assert.equal(typeof resendAdapter, "function");
  assert.equal(typeof sendgridAdapter, "function");
  await assertSesAdapterSigns();
  livery.close();
  console.log(JSON.stringify({ consumer: "cjs", node: process.version, ok: true }));
}

/** As in esm.mjs: @liverymail/send-ses signs, and SES's refusal is an SesError. */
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

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
