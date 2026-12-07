import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label, Select } from "@/components/ui/input";
import { api, call } from "../api.ts";
import { queryKeys } from "../data.ts";
import { ROLE_NAMES } from "../roles.ts";
import { sessionQuery } from "../session.ts";
import { AuthPage } from "./sign-in.tsx";

/**
 * The query string the authorization server signed when it sent the browser here. Read from the
 * address bar itself, not the router, so it reaches the API exactly as it was signed.
 */
function signedQuery(): string {
  return window.location.search.replace(/^\?/, "");
}

/**
 * Where an assistant (an MCP client such as Claude) sends a Member to connect it to Livery
 * (docs/adr/0033). Signed out, the router sends them to sign in and back here. They choose one
 * of their Workspaces, see what the assistant may do there, and approve or deny; either way the
 * browser goes back to the assistant.
 */
export function ConsentPage() {
  const session = useQuery(sessionQuery);
  const [oauthQuery] = useState(signedQuery);
  const request = useQuery({
    queryKey: queryKeys.assistantConsent(oauthQuery),
    queryFn: () => call(api().v1["assistant-consent"].$get({ query: { oauthQuery } })),
    enabled: oauthQuery !== "",
    retry: false,
  });
  const [workspaceId, setWorkspaceId] = useState("");
  const workspaces = request.data?.workspaces ?? [];
  useEffect(() => {
    if (!workspaceId && workspaces[0]) setWorkspaceId(workspaces[0].workspaceId);
  }, [workspaceId, workspaces]);
  const decide = useMutation({
    mutationFn: (decision: "approve" | "deny") =>
      call(
        api().v1["assistant-consent"].$post({
          json: { oauthQuery, decision, ...(decision === "approve" ? { workspaceId } : {}) },
        }),
      ),
    onSuccess: ({ redirectUrl }) => window.location.assign(redirectUrl),
  });

  const user = session.data?.user;
  if (!user) return null;
  const details = request.data;
  const chosen = workspaces.find((w) => w.workspaceId === workspaceId);
  const leaving = decide.isPending || decide.isSuccess;

  if (oauthQuery === "" || request.error) {
    return (
      <AuthPage title="Connect an assistant">
        {request.error ? (
          <p role="alert" className="text-sm text-destructive">
            {request.error.message}
          </p>
        ) : (
          // Not an error: someone opened the page directly.
          <p className="text-sm text-muted-foreground">
            This page opens when an assistant asks to connect. Start connecting from the assistant.
          </p>
        )}
      </AuthPage>
    );
  }
  if (!details) return <AuthPage title="Connect an assistant">{null}</AuthPage>;

  return (
    <AuthPage
      title={`Connect ${details.assistantName}`}
      intro={
        <>
          An assistant calling itself <strong>{details.assistantName}</strong> wants to work in
          Livery as you, <strong>{user.email}</strong>. Livery can't confirm that name. Approving or
          denying returns you to <strong>{details.redirectHost}</strong>.
        </>
      }
    >
      {workspaces.length === 0 ? (
        <p className="mb-4 text-sm">
          You aren't in any workspace yet, so there is nothing to connect it to.
        </p>
      ) : (
        <div className="mb-4 flex flex-col gap-1">
          <Label htmlFor="consent-workspace">Workspace</Label>
          <Select
            id="consent-workspace"
            value={workspaceId}
            onChange={(event) => setWorkspaceId(event.target.value)}
          >
            {workspaces.map((w) => (
              <option key={w.workspaceId} value={w.workspaceId}>
                {w.name} ({ROLE_NAMES[w.role]})
              </option>
            ))}
          </Select>
        </div>
      )}
      {chosen && (
        <section aria-label="What it can do" className="mb-6 rounded-md bg-muted/60 p-3 text-sm">
          <p className="mb-2 font-medium">In {chosen.name}, it can:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Read the emails, the Brand and the versions, as you can</li>
            {chosen.role === "viewer" ? (
              <li>Not edit or publish anything, since your role can't</li>
            ) : (
              <>
                <li>Edit drafts and ask a Manager to publish them</li>
                {chosen.role === "manager" ? (
                  <>
                    <li>Publish only if this workspace lets AI assistants and scripts publish</li>
                    <li>Never publish an email only people publish</li>
                  </>
                ) : (
                  <li>Not publish, since your role can't</li>
                )}
              </>
            )}
          </ul>
          <p className="mt-2 text-muted-foreground">
            You can disconnect it at any time under Connected assistants.
          </p>
        </section>
      )}
      <div className="flex gap-2">
        <Button
          className="flex-1"
          disabled={!chosen || leaving}
          onClick={() => decide.mutate("approve")}
        >
          Approve
        </Button>
        <Button
          variant="outline"
          className="flex-1"
          disabled={leaving}
          onClick={() => decide.mutate("deny")}
        >
          Deny
        </Button>
      </div>
      {decide.error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {decide.error.message}
        </p>
      )}
    </AuthPage>
  );
}
