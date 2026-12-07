/**
 * A failure the CLI reports as `{"error":{"code","message",...details}}` on stderr. `details`
 * carries any extra fields of the API's error, such as the Slots a push would break.
 */
export class CliError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;
  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
