// #region readme
import { sesAdapter } from "@liverymail/send-ses";
import { createLivery } from "liverymail";

export const livery = createLivery({
  apiKey: process.env.LIVERY_SEND_KEY!,
  adapter: sesAdapter({
    region: "eu-west-1",
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
    },
    configurationSetName: "transactional",
  }),
});
// #endregion

// #region readme
export const roleAdapter = sesAdapter({
  region: "eu-west-1",
  // Called before each email, so credentials an IAM role rotates are picked up.
  credentials: async () => ({
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
    sessionToken: process.env.AWS_SESSION_TOKEN!,
  }),
  tags: { app: "roomwick" },
});
// #endregion

// #region readme
import { SesError } from "@liverymail/send-ses";

export async function sendConfirmation(to: string, retryLater: () => void) {
  const result = await livery.send({
    template: "booking.confirmed",
    data: { firstName: "Ada", reference: "B-1042", checkIn: "2027-05-12", nights: 3 },
    to,
  });

  if (!result.ok && result.stage === "deliver" && result.error instanceof SesError) {
    // "rejected": SES refused this email. "retryable": SES is throttling or down. "failed": the rest.
    if (result.error.kind === "retryable") retryLater();
    else console.error(result.error.code, result.error.message);
  }
  return result;
}
// #endregion
