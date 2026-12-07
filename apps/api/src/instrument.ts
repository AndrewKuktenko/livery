/**
 * Starts Sentry before anything else loads, as Sentry v11 requires:
 *
 *   node --import ./src/instrument.ts src/main.ts     (and the same for src/worker.ts)
 *
 * Does nothing unless SENTRY_DSN is set. The settings (no request bodies, cookies or headers)
 * are in sentry.ts.
 */
import { init } from "@sentry/node";
import { sentryOptions } from "./sentry.ts";

const options = sentryOptions(process.env);
if (options) init(options);
