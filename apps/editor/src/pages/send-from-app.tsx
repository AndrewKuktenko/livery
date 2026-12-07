import type { CreatedApiKey, Template } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { copyLabel, CopyProblem, useCopy } from "../clipboard.tsx";
import { Link } from "@tanstack/react-router";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { LoadFailed } from "@/components/load-failed";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import {
  accountFieldsQuery,
  draftsQuery,
  draftStatusQuery,
  queryKeys,
  useIsManager,
} from "../data.ts";
import { queries } from "../queries.tsx";
import {
  KEY_VARIABLE,
  SNIPPET_LANGUAGE_NAMES,
  SNIPPET_LANGUAGES,
  sendSnippet,
  snippetData,
  type SnippetLanguage,
} from "../send-snippets.ts";
import { sessionQuery } from "../session.ts";

/** The language picked last, for the next email's panel. */
const LANGUAGE_KEY = "livery.snippet-language";

function savedLanguage(): SnippetLanguage {
  try {
    const saved = localStorage.getItem(LANGUAGE_KEY);
    return SNIPPET_LANGUAGES.find((language) => language === saved) ?? "curl";
  } catch {
    return "curl";
  }
}

/**
 * "Send from your app" in an email's header: the call that sends this email, ready to copy in
 * curl, Node, Python or PHP, filled in with its key and its personal details' examples. A key is
 * shown only once, when it's made, so the code reads one from `LIVERY_SEND_KEY` unless a Manager
 * makes a test key here, which the code then holds.
 */
export function SendFromAppDialog({
  workspaceId,
  template,
  open,
  onClose,
}: {
  workspaceId: string;
  template: Template;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Send from your app"
      description="Your app sends this email with one call. Copy it in your app's language."
      className="w-[min(46rem,calc(100vw-2rem))]"
    >
      {open && <SendFromApp workspaceId={workspaceId} template={template} />}
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Done
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function SendFromApp({ workspaceId, template }: { workspaceId: string; template: Template }) {
  const id = useId();
  const manager = useIsManager(workspaceId);
  const session = useQuery(sessionQuery);
  const status = useQuery(draftStatusQuery(workspaceId));
  const drafts = useQuery(draftsQuery(workspaceId));
  const accountFields = useQuery(accountFieldsQuery(workspaceId));
  const [language, setLanguage] = useState<SnippetLanguage>(savedLanguage);
  const [made, setMade] = useState<CreatedApiKey>();
  const { state: copied, copy: copyText, reset: forgetCopied } = useCopy();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const make = useMutation({
    mutationFn: () =>
      call(
        api(workspaceId).v1.keys.$post({
          json: { kind: "send", mode: "test", name: "Send key (test)" },
        }),
      ),
    onSuccess: async (created) => {
      setMade(created);
      forgetCopied();
      await queries.invalidateQueries({ queryKey: queryKeys.keys(workspaceId) });
    },
  });
  // The app sends what's published: an email never published yet isn't there to send.
  const unpublished =
    status.data?.publishedVersion === null ||
    (drafts.data?.changes.added.includes(`templates/${template.key}`) ?? false);
  const code = sendSnippet(language, {
    origin: window.location.origin,
    email: template.key,
    to: session.data?.user.email ?? "someone@example.com",
    data: snippetData(template.sample, accountFields.data?.fields ?? []),
    key: made?.key,
  });

  function pick(next: SnippetLanguage) {
    setLanguage(next);
    forgetCopied();
    try {
      localStorage.setItem(LANGUAGE_KEY, next);
    } catch {
      // Remembering the language is a nicety.
    }
  }

  function onTabKeys(event: KeyboardEvent, index: number) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (index + step + SNIPPET_LANGUAGES.length) % SNIPPET_LANGUAGES.length;
    pick(SNIPPET_LANGUAGES[next]!);
    tabs.current[next]?.focus();
  }

  function copy() {
    copyText(code);
  }

  return (
    <DialogBody>
      <div className="flex flex-col gap-4">
        {unpublished && (
          <p
            role="note"
            className="flex items-start gap-2 rounded-md bg-warning/10 px-3 py-2 text-sm text-foreground"
          >
            <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning" />
            Your app sends the live email. Publish this one first, or the call answers that there's
            nothing published to send.
          </p>
        )}
        {accountFields.error && !accountFields.data && (
          <LoadFailed
            what="your account's fields"
            error={accountFields.error}
            onRetry={() => void accountFields.refetch()}
          />
        )}

        <div className="overflow-hidden rounded-lg border">
          <div className="flex items-center gap-2 border-b bg-canvas/60 px-2">
            <div role="tablist" aria-label="Language" className="flex min-w-0 flex-1 gap-1">
              {SNIPPET_LANGUAGES.map((option, index) => (
                <button
                  key={option}
                  ref={(element) => {
                    tabs.current[index] = element;
                  }}
                  type="button"
                  role="tab"
                  id={`${id}-${option}`}
                  aria-selected={language === option}
                  aria-controls={`${id}-code`}
                  tabIndex={language === option ? 0 : -1}
                  onClick={() => pick(option)}
                  onKeyDown={(event) => onTabKeys(event, index)}
                  className={cn(
                    "-mb-px cursor-pointer border-b-2 border-transparent px-2.5 py-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70 focus-visible:ring-inset",
                    language === option && "border-primary font-medium text-foreground",
                  )}
                >
                  {SNIPPET_LANGUAGE_NAMES[option]}
                </button>
              ))}
            </div>
            <InfoTip about="This code">
              It sends to {session.data?.user.email ?? "the address in “to”"} with this email&apos;s
              fields&apos; examples: put your recipient and their values in their place. Each email
              it sends is listed under Sent.
            </InfoTip>
            <Button size="xs" variant="outline" onClick={copy}>
              {copyLabel(copied, "Copy")}
            </Button>
          </div>
          <CopyProblem state={copied} className="border-b px-3 py-1.5" />
          <pre
            id={`${id}-code`}
            role="tabpanel"
            aria-labelledby={`${id}-${language}`}
            tabIndex={0}
            className="max-h-80 overflow-auto bg-canvas p-4 font-mono text-xs leading-relaxed text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/70 focus-visible:ring-inset"
          >
            <code>{code}</code>
          </pre>
        </div>

        {made ? (
          <div
            role="status"
            className="rounded-md border border-success/40 bg-success/5 px-3 py-2.5 text-sm"
          >
            <p className="font-medium">Your test key is in the code above.</p>
            <p className="mt-0.5 text-muted-foreground">
              Copy it now: this is the only time it's shown. Its emails go to{" "}
              <TestInboxLink workspaceId={workspaceId} />, not to anyone's inbox. Once it works,
              keep the key with your app's other secrets, as {KEY_VARIABLE}.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2 rounded-md bg-canvas/60 px-3 py-2.5 text-sm sm:flex-row sm:items-center">
            <p className="min-w-0 flex-1 text-muted-foreground">
              The code reads your send key from{" "}
              <span className="whitespace-nowrap">
                {KEY_VARIABLE}.{" "}
                <InfoTip about="Test keys">
                  Start with a test key: its emails go to Sent › From test keys, never to a real
                  inbox.
                </InfoTip>
              </span>
            </p>
            {manager ? (
              <div className="flex shrink-0 items-center gap-3">
                <Button size="sm" disabled={make.isPending} onClick={() => make.mutate()}>
                  {make.isPending ? "Making…" : "Make a test key"}
                </Button>
                <Link
                  to="/w/$workspaceId/keys"
                  params={{ workspaceId }}
                  className="text-xs text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
                >
                  All keys
                </Link>
              </div>
            ) : (
              <Link
                to="/w/$workspaceId/keys"
                params={{ workspaceId }}
                className="shrink-0 text-xs text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
              >
                Keys: ask a Manager for one
              </Link>
            )}
          </div>
        )}
        {make.error && (
          <p role="alert" className="text-sm text-destructive">
            {make.error.message}
          </p>
        )}
      </div>
    </DialogBody>
  );
}

function TestInboxLink({ workspaceId }: { workspaceId: string }) {
  return (
    <Link
      to="/w/$workspaceId/sent"
      params={{ workspaceId }}
      search={{ view: "test" }}
      className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
    >
      Sent › From test keys
    </Link>
  );
}
