/**
 * How the checks word a link's or an image's address, in plain words: where a link goes, where
 * an image comes from, and why a mail app can't follow or show it.
 */

/**
 * A link's or an image's address as a message shows it: without its `http://` (the reader typed a
 * place, not a scheme), its path left out when long ("localhost:5295/…"); anything that isn't a
 * web address in quotes, as written.
 */
export function shownAddress(address: string): string {
  const url = address.trim();
  if (/^https?:\/\//i.test(url) && URL.canParse(url)) {
    const { host, pathname, search, hash } = new URL(url);
    const rest = `${pathname}${search}${hash}`;
    if (rest === "/" || rest === "") return host;
    return host.length + rest.length <= 40 ? `${host}${rest}` : `${host}/…`;
  }
  return `"${url.length <= 60 ? url : `${url.slice(0, 60)}…`}"`;
}

/**
 * Whether a web address is one only this computer or its own network can open: `localhost`, a
 * `.local` name, or a private or loopback IP address. The whole host is read: `10.example.com`
 * is a name anyone can open, `10.0.0.5` isn't.
 */
function isLocalAddress(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "[::1]") return true;
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return (
    a === 127 ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31)
  );
}

/**
 * Whether an address could harm whoever opens the email, rather than only go nowhere
 * (docs/adr/0092): nothing holding one is sent, not even a test.
 *
 * A link is unsafe when it names a scheme other than the web's, mail's and the phone's:
 * `javascript:`, `data:`, `vbscript:`, `file:` and the like. An image is unsafe when it names any
 * scheme but `https:` (`http://` is read by anyone on the way, and `data:` or `javascript:` is
 * no picture's address), or leaves the scheme to the reader (`//host/…`). The scheme is read as
 * a browser reads it: tabs and line breaks anywhere, and spaces before it, don't hide it. An
 * address with no scheme at all ("example.com", "room.jpg") reaches nothing: unfinished, not
 * unsafe. Liquid before the first `:` isn't read as a scheme: what it renders is checked on the
 * email itself.
 */
export function isUnsafeAddress(address: string, kind: "link" | "image"): boolean {
  // eslint-disable-next-line no-control-regex
  const url = address.replaceAll(/[\t\n\r]/g, "").replace(/^[\u0000-\u0020]+/, "");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
  if (kind === "image") {
    return scheme === undefined ? url.startsWith("//") : scheme !== "https";
  }
  return scheme !== undefined && !SAFE_LINK_SCHEMES.has(scheme);
}

const SAFE_LINK_SCHEMES: ReadonlySet<string> = new Set(["https", "http", "mailto", "tel"]);

/**
 * What the `urls` check says of an address a mail app can't follow or load, after the email's
 * name. `what` names the thing in words ("a link", 'the link "Book now"', "an image"); a link
 * says where it goes, an image where it comes from.
 */
export function badAddressMessage(what: string, kind: "link" | "image", address: string): string {
  const url = address.trim();
  if (kind === "image") {
    if (url === "") return `${what} has no address: choose the image again`;
    return `${what} comes from ${shownAddress(url)}, which mail apps won't load. Its address needs to start with https://`;
  }
  if (url === "") return `${what} goes nowhere: give it an address`;
  if (isUnsafeAddress(url, "link")) {
    return `${what} goes to ${shownAddress(url)}, which isn't a web address and could harm whoever clicks it. Links need to start with https://`;
  }
  const why = isLocalAddress(url)
    ? "which recipients can't open"
    : /^http:\/\//i.test(url)
      ? "which isn't a secure address"
      : "which isn't a full web address";
  return `${what} goes to ${shownAddress(url)}, ${why}. Links need to start with https://`;
}

/** A link as a message names it: by the words a person clicks, when it has some. */
export function linkNamed(text?: string): string {
  return text ? `the link "${shortWords(text)}"` : "a link";
}

/** At most 40 characters of a link's words, cut at a word with "…". */
function shortWords(text: string): string {
  if (text.length <= 40) return text;
  const cut = text.slice(0, 40);
  const space = cut.lastIndexOf(" ");
  return `${(space > 20 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
