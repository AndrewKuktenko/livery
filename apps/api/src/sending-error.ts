/** A request refused, or a send that failed: the route turns it into the error body. */
export class SendingError extends Error {
  readonly status: 400 | 404 | 409 | 422 | 429 | 502 | 503;
  readonly code: string;
  readonly sentId: string | undefined;
  constructor(status: SendingError["status"], code: string, message: string, sentId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.sentId = sentId;
  }
}
