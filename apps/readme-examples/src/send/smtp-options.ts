import { smtpAdapter } from "@liverymail/send-smtp";

// #region readme
export const adapter = smtpAdapter({
  host: "smtp.example.com",
  port: 465,
  secure: true,
  auth: { user: process.env.SMTP_USER!, pass: process.env.SMTP_PASSWORD! },
  pool: true, // keep connections open between sends
});
// #endregion
