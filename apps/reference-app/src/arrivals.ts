/**
 * Did every email the reference app sent arrive? Compares what `runScenario()` sent with what a
 * mailbox (Mailpit, or the test's local SMTP server) received.
 */
import type { Sent } from "./scenario.ts";

/** One received email, as Mailpit or a local SMTP server reports it. */
export interface ReceivedEmail {
  to: string[];
  /** The From address. */
  from: string;
  subject: string;
}

/**
 * One line per email that didn't arrive exactly once with a subject, or that `send()` reported
 * as failed. Empty when everything arrived.
 */
export function missingArrivals(
  sent: readonly Sent[],
  received: readonly ReceivedEmail[],
): string[] {
  const problems: string[] = [];
  for (const { template, property, to, result } of sent) {
    const label = `${template} from ${property} (${to})`;
    if (!result.ok) {
      problems.push(`${label}: send() failed at ${result.stage}: ${result.error.message}`);
      continue;
    }
    const arrived = received.filter((email) => email.to.includes(to));
    if (arrived.length !== 1) {
      problems.push(`${label}: arrived ${arrived.length} times, expected once`);
    } else if (!arrived[0]!.subject.trim()) {
      problems.push(`${label}: arrived with an empty subject`);
    }
  }
  return problems;
}
