/** `url` without its query or fragment, where filters, tokens and addresses can sit. */
export function withoutQuery(url: string): string;
export function withoutQuery(url: string | undefined): string | undefined;
export function withoutQuery(url: string | undefined): string | undefined {
  return url?.split(/[?#]/, 1)[0];
}
