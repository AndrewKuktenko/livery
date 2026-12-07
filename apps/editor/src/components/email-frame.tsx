import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { cn } from "@/lib/utils";

/** Before the email has been measured. */
const INITIAL_HEIGHT = 480;
const MIN_HEIGHT = 120;
/** Taller emails scroll inside the frame. */
const MAX_HEIGHT = 1600;

/**
 * The email as the frame shows it: without `<meta http-equiv="refresh">`, which would take the
 * frame to another page, and with a `<base target="_blank">` before any of the email, so a click
 * on a link would open a new window, which the sandbox refuses: links stay put. The first `<base>`
 * wins, hence first; after the doctype, so the email keeps its rendering mode. The email is parsed
 * inert (DOMParser runs and loads nothing).
 */
export function framedEmail(html: string): string {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const refreshes = [...parsed.querySelectorAll("meta[http-equiv]")].filter(
    (meta) => meta.getAttribute("http-equiv")?.trim().toLowerCase() === "refresh",
  );
  for (const meta of refreshes) meta.remove();
  const email =
    refreshes.length === 0
      ? html
      : `${/^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? ""}${parsed.documentElement.outerHTML}`;
  const base = '<base target="_blank">';
  const doctype = /^\s*<!doctype[^>]*>/i.exec(email);
  if (!doctype) return base + email;
  return doctype[0] + base + email.slice(doctype[0].length);
}

/**
 * An email in a sandboxed frame as tall as the email, up to a cap. Nothing in the email runs: the
 * sandbox allows no scripts. It allows same-origin only so that this page can measure the
 * document's height; never add `allow-scripts` beside it, which would let the email reach the
 * page and its session.
 */
export function EmailFrame({
  html,
  title,
  style,
  className,
}: {
  html: string;
  title: string;
  style?: CSSProperties;
  className?: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  // Kept across renders, so a new draft doesn't make the frame jump back to its first height.
  const [height, setHeight] = useState(INITIAL_HEIGHT);
  const srcDoc = useMemo(() => framedEmail(html), [html]);
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => () => observer.current?.disconnect(), []);

  function measure() {
    observer.current?.disconnect();
    let root: HTMLElement | undefined;
    try {
      root = frame.current?.contentDocument?.documentElement ?? undefined;
    } catch {
      return; // Not the email (another origin): keep the last height.
    }
    if (!root) return;
    const element = root;
    const fit = () => setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, element.offsetHeight)));
    fit();
    if (typeof ResizeObserver === "function") {
      observer.current = new ResizeObserver(fit);
      observer.current.observe(element);
    }
  }

  return (
    <iframe
      ref={frame}
      title={title}
      sandbox="allow-same-origin"
      srcDoc={srcDoc}
      onLoad={measure}
      style={{ ...style, height }}
      className={cn("mx-auto block rounded-sm bg-white", className)}
    />
  );
}
