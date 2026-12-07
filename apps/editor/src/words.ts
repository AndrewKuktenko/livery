/** A phrase with its first letter capitalised: "Emails" from "emails". */
export function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A name's possessive: "Harbor Lodge's", "Metro Suites'" (a name ending in s takes only '). */
export function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}'` : `${name}'s`;
}
