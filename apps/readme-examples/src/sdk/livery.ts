// #region readme
import { smtpAdapter } from "@liverymail/send-smtp";
import { createLivery } from "liverymail";
import type * as templates from "./livery.templates.ts";

export const livery = createLivery<typeof templates>({
  apiKey: process.env.LIVERY_SEND_KEY!,
  adapter: smtpAdapter(process.env.SMTP_URL!),
});
// #endregion
