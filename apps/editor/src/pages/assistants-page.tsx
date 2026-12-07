import { DeveloperPageBanner } from "./developer.tsx";
import type { ConnectedAssistant } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { api, call } from "../api.ts";
import { connectedAssistantsQuery, queryKeys } from "../data.ts";
import { formatAgo, formatDay } from "../dates.ts";
import { queries } from "../queries.tsx";

/**
 * The MCP server's URL as the API names it (RFC 9728's `resource`), the one its tokens are for:
 * assistants check the URL they were given against it. It's this origin's `/mcp` when the API
 * serves the editor; in development the editor has an origin of its own.
 */
const mcpUrlQuery = {
  queryKey: queryKeys.mcpUrl(),
  queryFn: async (): Promise<string> => {
    const response = await fetch("/.well-known/oauth-protected-resource/mcp");
    if (!response.ok)
      throw new Error(`The MCP server's metadata answered ${String(response.status)}`);
    const { resource } = (await response.json()) as { resource?: unknown };
    if (typeof resource !== "string")
      throw new Error("The MCP server's metadata names no resource");
    return resource;
  },
  staleTime: Infinity,
  retry: false,
};

/**
 * The assistants the signed-in person connected through OAuth, in every Workspace of theirs
 * (docs/adr/0033), with when each last used its token. Disconnecting stops its tokens at once.
 */
export function AssistantsPage() {
  const assistants = useQuery(connectedAssistantsQuery);
  const list = assistants.data?.assistants ?? [];
  const mcpUrl = useQuery(mcpUrlQuery).data ?? `${window.location.origin}/mcp`;
  return (
    <div className="max-w-2xl">
      <DeveloperPageBanner />
      <div className="mb-1.5 flex items-center gap-2.5">
        <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
          Connected assistants
        </h1>
        <InfoTip about="Connected assistants">
          Each assistant you connect works as you, in one workspace. It drafts changes and asks for
          them to be published, and never publishes an email only people publish.
        </InfoTip>
      </div>
      <p className="mb-3 max-w-[68ch] text-sm text-muted-foreground">
        Let an AI assistant such as Claude or ChatGPT edit your emails for you.
      </p>
      <p className="mb-6 max-w-[68ch] text-sm text-muted-foreground">
        To connect one, give the assistant Livery&apos;s MCP server, <code>{mcpUrl}</code>, and
        approve it when it asks.
      </p>
      {assistants.isSuccess && list.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          You haven't connected an assistant yet. Assistants you connect show here.
        </p>
      ) : (
        <ul
          aria-label="Connected assistants"
          className="divide-y rounded-lg border bg-background shadow-xs"
        >
          {list.map((assistant) => (
            <AssistantRow key={assistant.grantId} assistant={assistant} />
          ))}
        </ul>
      )}
      {assistants.error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {assistants.error.message}
        </p>
      )}
    </div>
  );
}

function AssistantRow({ assistant }: { assistant: ConnectedAssistant }) {
  const [confirming, setConfirming] = useState(false);
  const revoke = useMutation({
    mutationFn: () =>
      call(
        api().v1["connected-assistants"][":grantId"].$delete({
          param: { grantId: assistant.grantId },
        }),
      ),
    onSuccess: () => queries.invalidateQueries({ queryKey: queryKeys.connectedAssistants() }),
  });
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm font-medium">{assistant.name}</span>
        <span className="rounded-sm bg-muted px-1.5 text-xs leading-5 font-medium">
          {assistant.workspaceName || "A workspace you left"}
        </span>
        <span className="text-xs text-muted-foreground">
          {"Connected "}
          <time dateTime={assistant.connectedAt}>{formatDay(assistant.connectedAt)}</time>
          {" · "}
          {assistant.lastUsedAt ? (
            <>
              {"Last used "}
              <time dateTime={assistant.lastUsedAt}>{formatAgo(assistant.lastUsedAt)}</time>
            </>
          ) : (
            "Not used yet"
          )}
        </span>
        <Button
          variant="ghost"
          size="xs"
          aria-label={`Disconnect ${assistant.name}`}
          className="ml-auto text-destructive/90 hover:bg-destructive/[0.06] hover:text-destructive"
          onClick={() => setConfirming(true)}
        >
          Disconnect
        </Button>
      </div>
      {confirming && (
        <div
          role="alertdialog"
          aria-label={`Disconnect ${assistant.name}?`}
          className="mt-3 rounded-md border border-warning/40 bg-warning/5 p-3"
        >
          <p className="text-sm">
            {assistant.name} loses access at once. To use it again, connect it again from the
            assistant.
          </p>
          <div className="mt-3 flex gap-2">
            <Button
              size="sm"
              variant="destructive"
              disabled={revoke.isPending}
              onClick={() => revoke.mutate()}
            >
              Disconnect
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {revoke.error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {revoke.error.message}
        </p>
      )}
    </li>
  );
}
