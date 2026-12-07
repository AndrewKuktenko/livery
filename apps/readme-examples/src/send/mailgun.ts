// #region readme
import { mailgunAdapter } from "@liverymail/send-mailgun";
import { createLivery } from "liverymail";

export const livery = createLivery({
  apiKey: process.env.LIVERY_SEND_KEY!,
  adapter: mailgunAdapter({
    apiKey: process.env.MAILGUN_API_KEY!,
    domain: "mg.example.com",
  }),
});
// #endregion

// #region readme
export const euAdapter = mailgunAdapter({
  apiKey: process.env.MAILGUN_API_KEY!,
  domain: "mg.example.eu",
  baseUrl: "https://api.eu.mailgun.net",
});
// #endregion
