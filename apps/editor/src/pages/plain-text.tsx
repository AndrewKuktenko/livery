import { DEFAULT_LOCALE, PLAIN_TEXT_SLOT, type ResolvedValue } from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { LoadFailed } from "@/components/load-failed";
import { useId, useState } from "react";
import { ChevronRightIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Textarea } from "@/components/ui/input";
import { api, call } from "../api.ts";
import { previewQuery, queryKeys } from "../data.ts";
import { languageName } from "../languages.ts";
import { queries } from "../queries.tsx";
import { useAutosave, useSaving } from "../saving.tsx";

/** Whether "Plain text" is open: it stays as the person left it, email to email. */
let plainTextOpen = false;

/**
 * An email's plain-text part, folded under the designer: what mail apps that don't show designs
 * (and some spam filters) read. It's made from the design at every publish; a text written here
 * (the `plainText` Slot, ADR 0049) replaces it until it's emptied again.
 */
export function PlainTextPart({
  workspaceId,
  template,
  locale,
  resolved,
  readOnly = false,
}: {
  workspaceId: string;
  template: string;
  locale: string;
  /** The `plainText` Slot's value in effect, if the email has one. */
  resolved: (ResolvedValue & { locale: string }) | undefined;
  /** Shown, not changed: a Viewer's, and any language's but English's. */
  readOnly?: boolean;
}) {
  const id = useId();
  const own = resolved?.source === "workspace" && resolved.locale === locale;
  const stored = own ? resolved.value : "";
  // It's written by hand in English only (docs/adr/0119). Another language shows what its
  // readers get and says whose that is: its own (the API's doing), the one written in the
  // language it falls back to (`fr` for `fr-CA`), or the one made from the design. Never the
  // one written in English: compile gives that to English readers alone.
  const language = locale === DEFAULT_LOCALE ? undefined : languageName(locale);
  const fallback =
    language && !own && resolved?.source === "workspace" && resolved.locale !== DEFAULT_LOCALE
      ? resolved.locale
      : "";
  const from = fallback ? languageName(fallback) : undefined;
  const field = `slot/${template}/${locale}/${PLAIN_TEXT_SLOT}`;
  const { unsaved } = useSaving();
  const [value, setValue] = useState(() => unsaved(field) ?? stored);
  // Writing one starts from an empty field; the generated text shows until then.
  const [writing, setWriting] = useState(value !== "");
  const preview = useQuery(previewQuery(workspaceId, template, locale));
  const endpoint = api(workspaceId).v1.templates[":key"].slots[":slot"][":locale"];
  const param = { key: template, slot: PLAIN_TEXT_SLOT, locale };

  useAutosave(field, value.trim() === "" ? "" : value, stored, async (next) => {
    if (next === "") await call(endpoint.$delete({ param }));
    else await call(endpoint.$put({ param, json: { value: next } }));
    await Promise.all([
      queries.invalidateQueries({ queryKey: queryKeys.slots(workspaceId, template) }),
      queries.invalidateQueries({ queryKey: queryKeys.preview(workspaceId, template) }),
      queries.invalidateQueries({ queryKey: queryKeys.drafts(workspaceId) }),
    ]);
  });

  return (
    <details
      open={plainTextOpen || undefined}
      onToggle={(event) => {
        plainTextOpen = event.currentTarget.open;
      }}
      className="group/plain rounded-lg border bg-background shadow-xs"
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-3 outline-none select-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/70 [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon className="text-muted-foreground transition-transform group-open/plain:rotate-90" />
        <h2 className="text-sm font-semibold">Plain text</h2>
        <InfoTip about="Plain text">
          Mail apps that can't show your design read this version instead.
          {!language
            ? writing
              ? " Empty it to go back to the one made from your design."
              : " It's made from your design each time you publish."
            : writing
              ? ` ${language} has one of its own, written through the API or by an assistant. In the editor it's written in English only.`
              : from
                ? ` ${language} has none of its own, so its readers get the one written in ${from}.`
                : ` In ${language} it's made from your design each time you publish. One you write yourself is for English readers only.`}
        </InfoTip>
        <span className="ml-auto text-xs text-muted-foreground">
          {writing
            ? language
              ? `Written in ${language}`
              : "Written by you"
            : from
              ? `Written in ${from}`
              : "Made from your design"}
        </span>
      </summary>
      <div className="flex flex-col gap-3 border-t px-4 py-4">
        {writing ? (
          <>
            <label htmlFor={id} className="sr-only">
              Plain text
            </label>
            <Textarea
              id={id}
              value={value}
              readOnly={readOnly}
              autoFocus={stored === "" && !readOnly}
              placeholder="Write the plain-text version of this email"
              className="min-h-40 font-mono text-xs leading-relaxed"
              onChange={(event) => setValue(event.target.value)}
            />
            {!readOnly && (
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() => {
                  setValue("");
                  setWriting(false);
                }}
              >
                Use the one made from my design
              </Button>
            )}
          </>
        ) : (
          <>
            <pre
              aria-label={
                from ? `Plain text written in ${from}` : "Plain text made from your design"
              }
              className="max-h-64 overflow-auto rounded-md bg-muted/50 px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground/80"
            >
              {preview.error && !preview.data
                ? "Couldn't make it just now."
                : preview.data
                  ? preview.data.text || "Nothing yet: add some text to your design."
                  : "Making it…"}
            </pre>
            {preview.error && !preview.data && (
              <LoadFailed
                what="the plain text"
                error={preview.error}
                onRetry={() => void preview.refetch()}
              />
            )}
            {!readOnly && (
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => setWriting(true)}
              >
                Write my own
              </Button>
            )}
          </>
        )}
      </div>
    </details>
  );
}
