import { HEARD_FROM_SOURCES, type HeardFromSource } from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, call } from "../api.ts";
import { heardFromQuery, queryKeys, workspacesQuery } from "../data.ts";
import { queries } from "../queries.tsx";

/** Each answer as the question offers it; `skipped` is the Skip button, not a choice. */
const LABELS: Record<Exclude<HeardFromSource, "skipped">, string> = {
  search: "Search engine",
  ai_assistant: "AI assistant",
  hacker_news: "Hacker News",
  reddit: "Reddit",
  mcp_directory: "MCP directory",
  social_media: "X, LinkedIn or Bluesky",
  email_from_livery: "An email from Livery",
  friend_or_colleague: "A friend or colleague",
  other: "Somewhere else",
};
const CHOICES = HEARD_FROM_SOURCES.filter(
  (source): source is Exclude<HeardFromSource, "skipped"> => source !== "skipped",
);

/**
 * "How did you hear about Livery?" on Emails, for the Account's Owner, once: answering or
 * skipping keeps the answer with the Account, and it doesn't come back on any device. Nothing
 * shows while it's read, or if the read fails: it's a question, never in the way.
 */
export function HeardFromQuestion({ workspaceId }: { workspaceId: string }) {
  const id = useId();
  const here = useQuery(workspacesQuery).data?.workspaces.find(
    (workspace) => workspace.workspaceId === workspaceId,
  );
  const owner = here?.accountRole === "owner";
  const accountId = here?.accountId ?? "";
  const asked = useQuery({ ...heardFromQuery(accountId), enabled: owner });
  const [answeredNow, setAnsweredNow] = useState(false);
  const [other, setOther] = useState<string | null>(null);

  if (!owner || answeredNow || !asked.data || asked.data.source !== null) return null;

  function answer(source: HeardFromSource, detail?: string) {
    setAnsweredNow(true);
    void call(
      api().v1.accounts[":accountId"]["heard-from"].$put({
        param: { accountId },
        json: { source, ...(detail ? { detail } : {}) },
      }),
    )
      .then((kept) => queries.setQueryData(queryKeys.heardFrom(accountId), kept))
      .catch(() => {
        // Gone for this visit; it's asked again next time.
      });
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="mb-6 rounded-lg border bg-background px-4 py-3 shadow-xs"
    >
      <div className="flex items-start gap-3">
        <h2 id={`${id}-title`} className="min-w-0 flex-1 text-sm font-semibold">
          How did you hear about Livery?
        </h2>
        <Button size="xs" variant="ghost" onClick={() => answer("skipped")}>
          Skip
        </Button>
      </div>
      {other === null ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {CHOICES.map((source) => (
            <Button
              key={source}
              size="sm"
              variant="outline"
              onClick={() => (source === "other" ? setOther("") : answer(source))}
            >
              {LABELS[source]}
            </Button>
          ))}
        </div>
      ) : (
        <form
          className="mt-2 flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            answer("other", other.trim());
          }}
        >
          <Input
            aria-label="Where did you hear about Livery?"
            placeholder="Where? (optional)"
            maxLength={200}
            value={other}
            onChange={(event) => setOther(event.target.value)}
            className="min-w-0 flex-1 sm:max-w-sm"
            autoFocus
          />
          <Button type="submit" size="sm">
            Send
          </Button>
        </form>
      )}
    </section>
  );
}
