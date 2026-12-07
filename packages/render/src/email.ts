import type { Template as LiquidTemplate } from "liquidjs";
import type { Bundle, BundleEntry } from "@livery/contract/bundle-types";
import { asLimitError, htmlEngine, textEngine } from "./engine.ts";
import {
  DEFAULT_TIME_ZONE,
  LOCALE_GLOBAL,
  THEME_GLOBAL,
  TIME_ZONE_GLOBAL,
  WORKSPACE_GLOBAL,
} from "./filters.ts";
import { localeChain } from "./locale.ts";

export interface RenderInput {
  /** The Template key, such as `booking.confirmed`. */
  template: string;
  /**
   * The recipient's locale, such as `fr-CA`. Defaults to en-US. A locale with no Slot values
   * falls back along its chain (`fr-CA` → `fr` → `en-US`).
   */
  locale?: string;
  /** The payload, matching the Template's schema. Top-level keys are Liquid variables. */
  data: Record<string, unknown>;
}

export interface EmailAddress {
  /** Display name. Absent when the Theme doesn't set one. */
  name?: string;
  address: string;
}

/**
 * Sender fields from the resolved Theme, both `EmailAddress`es so one formatter serves both. Each
 * is absent when the Theme leaves it empty.
 */
export interface SenderFields {
  /** The sender name (when set) and sender address. */
  from?: EmailAddress;
  /** The reply-to address. The Theme has no reply-to name, so `name` is always absent. */
  replyTo?: EmailAddress;
}

export interface RenderedEmail extends SenderFields {
  subject: string;
  html: string;
  /** Plain-text alternative, generated from the HTML at publish and rendered with the same data. */
  text: string;
  /** The published Version that rendered this email. */
  version: number;
  /** The locale actually rendered: the first in the requested locale's chain that has an email. */
  locale: string;
}

interface ParsedEmail {
  subject: LiquidTemplate[];
  html: LiquidTemplate[];
  text: LiquidTemplate[];
}

/** The Workspace's emails and sender fields. */
export interface LoadedEntry {
  /** From the resolved Theme. */
  readonly sender: SenderFields;
  /** The resolved Theme, which Slots read as `theme.<field>`. */
  readonly theme: Readonly<Record<string, string>>;
  /** The resolved Theme's `timeZone` (UTC in bundles published before it existed). */
  readonly timeZone: string;
  /** The locales this Template has an email in, or undefined if the entry lacks the Template. */
  locales(template: string): ReadonlySet<string> | undefined;
  /** Parses on first use, then reuses the parsed email. Throws `RenderLimitError` on limits. */
  email(template: string, locale: string): ParsedEmail | undefined;
}

/** A bundle ready for many renders. */
export interface LoadedBundle {
  readonly version: number;
  readonly default: LoadedEntry;
  /** The Workspace's details, which Slots read as `workspace.<key>`. */
  readonly workspace: Readonly<Record<string, string>>;
}

/**
 * The details every bundle has, empty in one published before Slots could read them, so a
 * strict render of `workspace.phone` prints nothing rather than failing.
 */
const NO_DETAILS: Readonly<Record<string, string>> = {
  name: "",
  address: "",
  phone: "",
  email: "",
  website: "",
};

export function loadBundle(bundle: Bundle): LoadedBundle {
  return {
    version: bundle.version,
    default: loadEntry(bundle.default),
    workspace: { ...NO_DETAILS, ...bundle.workspace },
  };
}

/**
 * Liquid is parsed lazily, on an email's first render: a Workspace has many Templates and
 * locales, and most never render in a given process.
 */
function loadEntry(entry: BundleEntry): LoadedEntry {
  const templates = new Map(
    Object.entries(entry.templates).map(([key, { locales }]) => [
      key,
      new Map(Object.entries(locales)),
    ]),
  );
  const parsed = new Map<string, ParsedEmail>();
  return {
    sender: senderFields(entry.theme),
    theme: entry.theme,
    timeZone: entry.theme["timeZone"] || DEFAULT_TIME_ZONE,
    locales(template) {
      const locales = templates.get(template);
      return locales && new Set(locales.keys());
    },
    email(template, locale) {
      const cacheKey = JSON.stringify([template, locale]);
      let email = parsed.get(cacheKey);
      const source = templates.get(template)?.get(locale);
      if (!email && source) {
        try {
          email = {
            subject: textEngine.parse(source.subject),
            html: htmlEngine.parse(source.html),
            text: textEngine.parse(source.text),
          };
        } catch (error) {
          throw asLimitError(error);
        }
        parsed.set(cacheKey, email);
      }
      return email;
    },
  };
}

function senderFields(theme: Record<string, string>): SenderFields {
  const { senderName: name, senderAddress: address, replyTo } = theme;
  return {
    ...(address && { from: name ? { name, address } : { address } }),
    ...(replyTo && { replyTo: { address: replyTo } }),
  };
}

export interface RenderOptions {
  /**
   * Fail on any variable the data lacks, except alone in `if`/`unless` or before `default`.
   * For the server's publish checks, and the SDK's `strict` mode.
   */
  strictVariables?: boolean;
  /**
   * The IANA time zone dates show in, such as `America/New_York`, instead of the Theme's
   * `timeZone`. A date with no time (`2026-01-01`) shows as written in any time zone.
   */
  timeZone?: string;
}

/** The bundle has no Template or en-US email for what was asked. */
export class MissingEntryError extends Error {
  override name = "MissingEntryError";
}

/** Renders the Workspace's email for the Template and locale. */
export async function renderEmail(
  bundle: LoadedBundle,
  input: RenderInput,
  options: RenderOptions = {},
): Promise<RenderedEmail> {
  return renderEntry(bundle, bundle.default, input, options);
}

async function renderEntry(
  { version, workspace }: LoadedBundle,
  entry: LoadedEntry,
  input: RenderInput,
  options: RenderOptions,
): Promise<RenderedEmail> {
  const locales = entry.locales(input.template);
  if (!locales) {
    throw new MissingEntryError(
      `Template "${input.template}" is not in published Version ${version}. Push it and publish first.`,
    );
  }
  const locale = localeChain(input.locale).find((candidate) => locales.has(candidate));
  const parsed = locale === undefined ? undefined : entry.email(input.template, locale);
  if (locale === undefined || !parsed) {
    throw new MissingEntryError(
      `Template "${input.template}" has no en-US email in published Version ${version}.`,
    );
  }
  // The email's own locale and time zone, for the date and currency filters (filters.ts), and
  // the Theme and the Workspace's details. Globals, so a payload's own `theme` or `workspace`
  // wins.
  const renderOptions = {
    strictVariables: options.strictVariables,
    globals: {
      [LOCALE_GLOBAL]: locale,
      [TIME_ZONE_GLOBAL]: options.timeZone ?? entry.timeZone,
      [THEME_GLOBAL]: entry.theme,
      [WORKSPACE_GLOBAL]: workspace,
    },
  };
  const [subject, html, text] = await Promise.all([
    textEngine.render(parsed.subject, input.data, renderOptions) as Promise<string>,
    htmlEngine.render(parsed.html, input.data, renderOptions) as Promise<string>,
    textEngine.render(parsed.text, input.data, renderOptions) as Promise<string>,
  ]).catch((error: unknown) => {
    throw asLimitError(error);
  });
  return { subject, html, text: tidyText(text), ...entry.sender, version, locale };
}

/**
 * A Liquid tag between two blocks sits on its own paragraph in the text, so a tag that renders
 * nothing leaves blank lines behind. Keep at most one blank line in a row.
 */
function tidyText(text: string): string {
  return text
    .replaceAll(/[ \t]+$/gm, "")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim();
}
