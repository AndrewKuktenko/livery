import { AUDIT_ACTORS, type AuditActor, type AuditEvent } from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DisclosureSummary } from "@/components/ui/disclosure";
import { InfoTip } from "@/components/ui/info-tip";
import { Label, Select } from "@/components/ui/input";
import { ApiError } from "../api.ts";
import { formatAgo, formatMoment } from "../dates.ts";
import { auditQuery, useIsManager } from "../data.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import { ActorName } from "./actor-name.tsx";
import { BeforeAfter } from "./version-diff.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/audit");

const ACTOR_LABELS: Record<AuditActor, string> = {
  agent: "AI assistants and scripts",
  person: "People, signed in",
};

/** How a change's before and after show: the words of a text, a colour's swatch, an image. */
function changeShown(path: string): "text" | "json" | "code" | "image" | "colour" | "plain" {
  // `/v1/embed/…`: the embedded editor's writes, logged before it was removed (docs/adr/0106).
  const at = path.replace(/^\/v1(\/embed)?/, "");
  if (/\/slots\//.test(at)) return "text";
  if (at.endsWith("/body-design")) return "json";
  if (at === "/layout") return "code";
  if (/^\/theme\/(logoUrl|headerImageUrl)$/.test(at)) return "image";
  if (/^\/theme\/\w+Color$/.test(at)) return "colour";
  return "plain";
}

/**
 * Every write in the Workspace, newest first, with who made it and what it changed, so a
 * Manager can review what agents did. The API refuses Editors.
 */
export function AuditPage() {
  const { workspaceId } = route.useParams();
  const [by, setBy] = useState<AuditActor | undefined>();
  const canRead = useIsManager(workspaceId);
  const audit = useQuery({ ...auditQuery(workspaceId, by), enabled: canRead });
  const events = audit.data?.events ?? [];
  const refused = audit.error instanceof ApiError && audit.error.status === 403;
  if (!canRead || refused) {
    return (
      <div className="max-w-4xl">
        <h1 className="mb-1.5 text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
          Audit log
        </h1>
        <p className="text-sm text-muted-foreground">
          Only Managers read the audit log. Ask one of them if you need to know who changed
          something.
        </p>
      </div>
    );
  }
  return (
    <div className="max-w-4xl">
      <div className="mb-1.5 flex items-center gap-2.5">
        <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
          Audit log
        </h1>
        <InfoTip about="Audit log">Only Managers can read it.</InfoTip>
      </div>
      <p className="mb-6 max-w-[68ch] text-sm text-muted-foreground">
        Every change to this workspace, newest first: who made it and what they changed.
      </p>
      <div className="mb-4 flex w-64 flex-col gap-1">
        <Label htmlFor="audit-by">Made by</Label>
        <Select
          id="audit-by"
          value={by ?? ""}
          onChange={(event) => setBy((event.target.value || undefined) as AuditActor | undefined)}
        >
          <option value="">Anyone</option>
          {AUDIT_ACTORS.map((actor) => (
            <option key={actor} value={actor}>
              {ACTOR_LABELS[actor]}
            </option>
          ))}
        </Select>
      </div>
      {audit.error && (
        <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
          <span>Couldn't load the audit log: {audit.error.message}</span>
          <Button variant="outline" size="xs" onClick={() => void audit.refetch()}>
            Try again
          </Button>
        </div>
      )}
      {audit.isSuccess && events.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nothing recorded yet. Every change to this workspace shows here.
        </p>
      )}
      <ol
        aria-label="Audit events"
        className="flex flex-col divide-y overflow-hidden rounded-lg border bg-background shadow-xs"
      >
        {events.map((event) => (
          <li key={event.eventId} className="flex flex-col gap-1 px-4 py-3 text-sm">
            <AuditEntry workspaceId={workspaceId} event={event} />
          </li>
        ))}
      </ol>
    </div>
  );
}

function AuditEntry({ workspaceId, event }: { workspaceId: string; event: AuditEvent }) {
  const developer = useDeveloperDetails();
  const shown = changeShown(event.path);
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="font-medium">{event.summary}</span>
        <time
          dateTime={event.at}
          title={formatMoment(event.at)}
          className="ml-auto text-xs text-muted-foreground tabular-nums"
        >
          {formatAgo(event.at)}
        </time>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-3 text-xs text-muted-foreground">
        <span>
          <ActorName
            workspaceId={workspaceId}
            memberId={event.memberId}
            keyId={event.keyId}
            assistantName={event.assistantName}
            detailed
          />
        </span>
      </div>
      {event.change && (
        <BeforeAfter
          value={event.change}
          text={shown === "text"}
          json={shown === "json"}
          code={shown === "code"}
          image={shown === "image"}
          colour={shown === "colour"}
        />
      )}
      {/* The request itself, for matching against API logs: folded away, for developers. */}
      {developer && (
        <details className="text-xs text-muted-foreground">
          <DisclosureSummary>Request details</DisclosureSummary>
          <code className="mt-1 block bg-transparent px-0 font-mono text-[0.6875rem] break-all whitespace-normal">
            {event.method} {event.path}
          </code>
          {event.body && (
            // Shown as text: an agent may have written it.
            <pre className="mt-1 max-h-40 overflow-auto rounded-sm bg-muted px-2 py-1 text-xs whitespace-pre-wrap">
              {JSON.stringify(event.body, null, 2)}
            </pre>
          )}
        </details>
      )}
    </>
  );
}
