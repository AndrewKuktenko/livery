// #region readme
import { sendgridAdapter } from "@liverymail/send-sendgrid";
import { createLivery } from "liverymail";

export const livery = createLivery({
  apiKey: process.env.LIVERY_SEND_KEY!,
  adapter: sendgridAdapter({ apiKey: process.env.SENDGRID_API_KEY! }),
});
// #endregion

// #region readme
export const euAdapter = sendgridAdapter({
  apiKey: process.env.SENDGRID_API_KEY!,
  baseUrl: "https://api.eu.sendgrid.com",
});
// #endregion
