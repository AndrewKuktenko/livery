// #region readme
import { resendAdapter } from "@liverymail/send-resend";
import { createLivery } from "liverymail";

export const livery = createLivery({
  apiKey: process.env.LIVERY_SEND_KEY!,
  adapter: resendAdapter({ apiKey: process.env.RESEND_API_KEY! }),
});
// #endregion
