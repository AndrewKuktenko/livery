// #region readme
import type { EmailAddress, SendAdapter } from "liverymail";

/** `"Name" <address>`, or the bare address: `from` and `replyTo` have the same shape. */
const formatted = ({ name, address }: EmailAddress) =>
  name ? `${JSON.stringify(name)} <${address}>` : address;

export const postmarkAdapter: SendAdapter = {
  async deliver(email) {
    const response = await fetch("https://api.postmarkapp.com/email", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "x-postmark-server-token": process.env.POSTMARK_SERVER_TOKEN!,
      },
      body: JSON.stringify({
        From: formatted(email.from),
        To: email.to.join(", "),
        ReplyTo: email.replyTo && formatted(email.replyTo),
        Subject: email.subject,
        HtmlBody: email.html,
        TextBody: email.text,
      }),
    });
    // Throw when the provider refuses: send() resolves { ok: false, stage: "deliver" }.
    if (!response.ok) throw new Error(`Postmark answered ${response.status}`);
    const { MessageID } = (await response.json()) as { MessageID: string };
    return { id: MessageID };
  },
};
// #endregion
