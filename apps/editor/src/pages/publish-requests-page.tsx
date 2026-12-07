import { useDeveloperDetails } from "../developer-mode.ts";
import { EmailFrame } from "@/components/email-frame";
import type { PublishRequest } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { DisclosureSummary } from "@/components/ui/disclosure";
import { InfoTip } from "@/components/ui/info-tip";
import { Label, Select, Textarea } from "@/components/ui/input";
import { api, ApiError, call } from "../api.ts";
import { formatMoment } from "../dates.ts";
import {
  publishRequestPreviewQuery,
  publishRequestsQuery,
  queryKeys,
  settingsQuery,
  templatesQuery,
  useIsManager,
} from "../data.ts";
import { queries } from "../queries.tsx";
import { ActorName } from "./actor-name.tsx";
import { CheckList, inWords, useEmailNames } from "./check-list.tsx";
import { describePath, DiffView } from "./version-diff.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/publish-requests");

/**
 * Agents' and Editors' publish requests, and the rules for agents: whether they may publish
 * without approval, and which Templates are critical (only people publish those). Managers
 * decide; Editors see what's waiting.
 */
export function PublishRequestsPage() {
  const { workspaceId } = route.useParams();
  const requests = useQuery(publishRequestsQuery(workspaceId));
  const canDecide = useIsManager(workspaceId);
  const developer = useDeveloperDetails();
  const list = requests.data?.requests ?? [];
  const pending = list.filter((request) => request.status === "pending");
  const decided = list.filter((request) => request.status !== "pending");
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <section>
        <div className="mb-1.5 flex items-center gap-2.5">
          <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
            Publish requests
          </h1>
          <InfoTip about="Publish requests">
            Approving publishes the changes exactly as they were when someone asked. If they've
            changed since, review them and publish them yourself.
          </InfoTip>
        </div>
        <p className="mb-6 max-w-[68ch] text-sm text-muted-foreground">
          Editors, AI assistants and scripts ask a Manager here to publish their changes.
        </p>
        {requests.error && (
          <div role="alert" className="mb-4 flex items-center gap-3 text-sm text-destructive">
            <span>Couldn't load publish requests: {requests.error.message}</span>
            <Button variant="outline" size="xs" onClick={() => void requests.refetch()}>
              Try again
            </Button>
          </div>
        )}
        {requests.isSuccess && pending.length === 0 && (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            Nothing is waiting for approval. When an Editor, AI assistant or script asks to publish,
            it shows here.
          </p>
        )}
        <ol aria-label="Waiting for approval" className="flex flex-col gap-4">
          {pending.map((request) => (
            <li key={request.requestId}>
              <RequestCard workspaceId={workspaceId} request={request} canDecide={canDecide} />
            </li>
          ))}
        </ol>
        {decided.length > 0 && (
          <>
            <h2 className="mt-8 mb-3 font-semibold">Decided</h2>
            <ol aria-label="Decided" className="flex flex-col gap-4">
              {decided.map((request) => (
                <li key={request.requestId}>
                  <RequestCard workspaceId={workspaceId} request={request} canDecide={false} />
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
      {developer && <AgentRules workspaceId={workspaceId} canChange={canDecide} />}
    </div>
  );
}

const STATUS_LABELS: Record<PublishRequest["status"], string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  rejected: "Declined",
  published: "Published without approval",
  superseded: "Replaced by a newer request",
};

function RequestCard({
  workspaceId,
  request,
  canDecide,
}: {
  workspaceId: string;
  request: PublishRequest;
  canDecide: boolean;
}) {
  const id = useId();
  const developer = useDeveloperDetails();
  const nameOf = useEmailNames(workspaceId);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [discard, setDiscard] = useState(true);
  // Discarding resets drafts anywhere: refresh everything of this Workspace.
  const refresh = () =>
    queries.invalidateQueries({ predicate: (query) => query.queryKey[1] === workspaceId });
  const param = { requestId: request.requestId };
  const approve = useMutation({
    mutationFn: () =>
      call(api(workspaceId).v1["publish-requests"][":requestId"].approve.$post({ param })),
    onSuccess: refresh,
  });
  const reject = useMutation({
    mutationFn: () =>
      call(
        api(workspaceId).v1["publish-requests"][":requestId"].reject.$post({
          param,
          json: {
            ...(reason.trim() ? { reason: reason.trim() } : {}),
            discardChanges: discard,
          },
        }),
      ),
    onSuccess: refresh,
  });
  const error = approve.error ?? reject.error;

  function submitReject(event: FormEvent) {
    event.preventDefault();
    reject.mutate();
  }

  const pending = request.status === "pending";
  const paths = [...request.diff.added, ...request.diff.changed, ...request.diff.removed];
  const fromRequester = request.fromRequester ? new Set(request.fromRequester) : undefined;
  const others = fromRequester ? paths.filter((path) => !fromRequester.has(path)) : [];
  const { requestedBy } = request;
  const byAgent = requestedBy.keyId !== null;
  const source = byAgent ? "AI assistant or script" : "Person";
  const critical = new Set(request.criticalTemplates);
  // What reaches a critical Template: its own Slots, and anything every email shares.
  const criticalCauses = paths.filter((path) => {
    const [kind, key] = path.split("/");
    return kind !== "templates" || critical.has(key ?? "");
  });
  const name = (path: string) => describePath(path, request.diff).what;
  // A reset writes Theme fields, Slots and the Layout; nothing else in a diff.
  const kept = paths.filter((path) => !/^(theme|layout|templates\/[^/]+\/slots)\b/.test(path));
  return (
    <article
      aria-label={`Publish request from ${formatMoment(request.createdAt)}`}
      className="rounded-md border p-4"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span
          className={
            pending
              ? "rounded-sm bg-warning/10 px-1.5 text-xs leading-5 font-medium text-warning"
              : "rounded-sm bg-muted px-1.5 text-xs leading-5 font-medium"
          }
        >
          {STATUS_LABELS[request.status]}
        </span>
        <span className="rounded-sm border px-1.5 text-xs leading-5">{source}</span>
        <span className="ml-auto text-sm text-muted-foreground">
          <ActorName
            workspaceId={workspaceId}
            memberId={requestedBy.memberId}
            keyId={requestedBy.keyId}
            assistantName={requestedBy.assistantName}
          />
          {" · "}
          <time dateTime={request.createdAt}>{formatMoment(request.createdAt)}</time>
        </span>
      </div>

      {/* Written by an agent: shown as text, never as markup. */}
      {request.note !== null && (
        <blockquote className="mt-3 border-l-2 pl-3 text-sm whitespace-pre-wrap">
          {request.note}
        </blockquote>
      )}

      {request.criticalTemplates.length > 0 && (
        <p className="mt-3 rounded-md border border-warning/40 bg-warning/[0.06] px-3 py-2 text-sm">
          This changes{" "}
          {request.criticalTemplates.map((key, index) => (
            <span key={key}>
              {index > 0 && ", "}
              <Link
                to="/w/$workspaceId/templates/$key"
                params={{ workspaceId, key }}
                title={developer ? `In your code: ${key}` : undefined}
                className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
              >
                {nameOf(key)}
              </Link>
            </span>
          ))}
          {request.criticalTemplates.length === 1
            ? ", an email only people publish"
            : ", emails only people publish"}
          {/* Only an agent's request waits for that reason: an Editor's waits for a Manager. */}
          {byAgent ? ", so only a person can publish it." : "."} The change that does it:{" "}
          {criticalCauses.map(name).join("; ")}.{" "}
          <span className="text-muted-foreground">
            It's set in the email's settings, for emails such as a password reset.
          </span>
        </p>
      )}

      {fromRequester ? (
        <>
          <section
            aria-label={byAgent ? "From this assistant or script" : "From them"}
            className="mt-4"
          >
            <h3 className="mb-2 text-sm font-semibold">
              {byAgent ? "From this assistant or script" : "From them"}
            </h3>
            <DiffView
              diff={request.diff}
              only={(path) => fromRequester.has(path)}
              empty="None: every change here was saved by someone else."
            />
          </section>
          {others.length > 0 && (
            <section aria-label="Other drafts" className="mt-4 border-t pt-3">
              <h3 className="mb-1 text-sm font-semibold">Other drafts</h3>
              <p className="mb-2 text-xs text-muted-foreground">
                Saved by other people or keys. They're part of this request too.
              </p>
              <DiffView diff={request.diff} only={(path) => !fromRequester.has(path)} />
            </section>
          )}
        </>
      ) : (
        <div className="mt-3">
          <DiffView diff={request.diff} />
        </div>
      )}
      {pending && (
        <p className="mt-3 text-xs text-muted-foreground">
          Approving publishes every draft listed here
          {others.length > 0 ? ", the other drafts too" : ""}.
        </p>
      )}
      {pending && request.editedSince.length > 0 && (
        <p className="mt-3 rounded-md border border-warning/40 bg-warning/[0.06] px-3 py-2 text-sm">
          Edited since the request: {request.editedSince.map(name).join("; ")}. Approving would
          publish something different, so you can't. Decline this request and publish the changes
          yourself.
        </p>
      )}
      {request.checks.length > 0 && <CheckList checks={request.checks} className="mt-3" />}
      <RequestPreview workspaceId={workspaceId} request={request} />

      {request.version !== null && (
        <p className="mt-3 text-sm">Published as Version {request.version}.</p>
      )}
      {request.reason !== null && (
        <p className="mt-3 text-sm whitespace-pre-wrap">Decline note: {request.reason}</p>
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error.message}
        </p>
      )}

      {pending && canDecide && !rejecting && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" onClick={() => approve.mutate()} disabled={approve.isPending}>
            {approve.isPending ? "Publishing…" : "Approve and publish"}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setRejecting(true)}>
            Decline
          </Button>
        </div>
      )}
      {pending && canDecide && rejecting && (
        <form onSubmit={submitReject} className="mt-3 flex flex-col gap-2">
          <Label htmlFor={`reason-${request.requestId}`}>Note for them (optional)</Label>
          <Textarea
            id={`reason-${request.requestId}`}
            className="min-h-16 font-sans"
            maxLength={2000}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <label className="mt-1 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              checked={discard}
              onChange={(event) => setDiscard(event.target.checked)}
              aria-describedby={`${id}-discard`}
            />
            <span>Discard the changes in this request</span>
          </label>
          <div id={`${id}-discard`} className="ml-6 text-xs text-muted-foreground">
            {discard ? (
              <>
                <p>Its drafts go back to what's live, so they aren't in the next publish.</p>
                {request.editedSince.length > 0 && (
                  <p className="mt-1 text-foreground">
                    Edited since the request, so kept as they are now:{" "}
                    {request.editedSince.map(name).join("; ")}.
                  </p>
                )}
                {kept.length > 0 && (
                  <p className="mt-1">Template definitions stay: {kept.map(name).join("; ")}.</p>
                )}
              </>
            ) : (
              <p>Its drafts stay, and go live with the next publish by anyone.</p>
            )}
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={reject.isPending}>
              Decline request
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setRejecting(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </article>
  );
}

/** The Templates a request changes, from its draft paths; every Template if it changes them all. */
function changedTemplates(request: PublishRequest, all: readonly string[]): string[] {
  const paths = [...request.diff.added, ...request.diff.changed, ...request.diff.removed];
  const keys = new Set<string>();
  for (const path of paths) {
    const [kind, key] = path.split("/");
    // The Theme and the Layout reach every email.
    if (kind !== "templates" || key === undefined) return [...all];
    keys.add(key);
  }
  return all.filter((key) => keys.has(key));
}

/**
 * The email as approving publishes it, from the request's drafts as they were when asked, never
 * the drafts as they are now.
 */
function RequestPreview({
  workspaceId,
  request,
}: {
  workspaceId: string;
  request: PublishRequest;
}) {
  const [open, setOpen] = useState(false);
  const nameOf = useEmailNames(workspaceId);
  const templates = useQuery({ ...templatesQuery(workspaceId), enabled: open });
  const keys = changedTemplates(request, templates.data?.templates.map(({ key }) => key) ?? []);
  const [picked, setPicked] = useState<string>();
  const template = picked ?? keys[0];
  return (
    <details className="mt-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <DisclosureSummary className="text-sm font-medium text-foreground">Preview</DisclosureSummary>
      {open && (
        <div className="mt-2 flex flex-col gap-2">
          {keys.length > 1 && (
            <Select
              aria-label="Preview email"
              className="w-56"
              value={template}
              onChange={(event) => setPicked(event.target.value)}
            >
              {keys.map((key) => (
                <option key={key} value={key}>
                  {nameOf(key)}
                </option>
              ))}
            </Select>
          )}
          {template ? (
            <RequestEmail workspaceId={workspaceId} request={request} template={template} />
          ) : (
            templates.isSuccess && (
              <p className="text-sm text-muted-foreground">No email to preview.</p>
            )
          )}
        </div>
      )}
    </details>
  );
}

function RequestEmail({
  workspaceId,
  request,
  template,
}: {
  workspaceId: string;
  request: PublishRequest;
  template: string;
}) {
  const preview = useQuery(publishRequestPreviewQuery(workspaceId, request.requestId, template));
  if (preview.error) {
    return (
      <div role="alert" className="text-sm text-destructive">
        This request's email can't be shown: {inWords(preview.error.message)}
        {preview.error instanceof ApiError && preview.error.checks.length > 0 && (
          <CheckList checks={preview.error.checks} className="mt-2" />
        )}
      </div>
    );
  }
  if (!preview.data) return <p className="text-sm text-muted-foreground">Rendering…</p>;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm">
        <span className="text-muted-foreground">Subject:</span> {preview.data.subject}
      </p>
      <div className="overflow-x-auto rounded-lg border bg-canvas p-3">
        <EmailFrame
          title={`Preview of ${template} as approving publishes it`}
          html={preview.data.html}
          className="w-full"
        />
      </div>
    </div>
  );
}

/** `saving` key for the Workspace setting; Template keys are lowercase and dotted, so never this. */
const AGENTS_MAY_PUBLISH = "Agents may publish";

/** The Workspace setting for agents, and the critical flag on each Template. */
function AgentRules({ workspaceId, canChange }: { workspaceId: string; canChange: boolean }) {
  const settings = useQuery(settingsQuery(workspaceId));
  const templates = useQuery(templatesQuery(workspaceId));
  // What was just clicked, shown at once while it saves (and dropped if saving fails).
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const settle = (name: string) => setSaving(({ [name]: _settled, ...rest }) => rest);
  const setAgentsMayPublish = useMutation({
    mutationFn: (agentsMayPublish: boolean) =>
      call(api(workspaceId).v1.settings.$patch({ json: { agentsMayPublish } })),
    onSuccess: (saved) => queries.setQueryData(settingsQuery(workspaceId).queryKey, saved),
    onSettled: () => settle(AGENTS_MAY_PUBLISH),
  });
  const setCritical = useMutation({
    mutationFn: ({ key, critical }: { key: string; critical: boolean }) =>
      call(
        api(workspaceId).v1.templates[":key"].critical.$put({ param: { key }, json: { critical } }),
      ),
    onSuccess: () => queries.invalidateQueries({ queryKey: queryKeys.templates(workspaceId) }),
    onSettled: (_data, _error, { key }) => settle(key),
  });
  const error = setAgentsMayPublish.error ?? setCritical.error;
  return (
    <section>
      <p className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        For developers
      </p>
      <h2 className="mb-1 font-semibold">AI assistants and scripts</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Tools that change emails for you: connected assistants such as Claude, and scripts that use
        a developer key.{" "}
        {canChange
          ? "Only Managers, signed in, change these; no API key can."
          : "Managers change these."}
      </p>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-primary"
          disabled={!canChange || !settings.isSuccess || AGENTS_MAY_PUBLISH in saving}
          checked={saving[AGENTS_MAY_PUBLISH] ?? settings.data?.agentsMayPublish ?? false}
          onChange={(event) => {
            setSaving((now) => ({ ...now, [AGENTS_MAY_PUBLISH]: event.target.checked }));
            setAgentsMayPublish.mutate(event.target.checked);
          }}
          aria-describedby="agents-may-publish-help"
        />
        <span>Let AI assistants and scripts publish without approval</span>
      </label>
      <p id="agents-may-publish-help" className="mt-1 ml-6 text-sm text-muted-foreground">
        What they ask to publish then goes live at once, unless it changes an email only people
        publish.
      </p>

      <fieldset className="mt-6">
        <legend className="mb-1 text-sm font-medium">Emails only people publish</legend>
        <p className="mb-2 text-sm text-muted-foreground">
          Only people publish changes to these, such as a password reset. Changes every email
          shares, such as its logo, colours or Layout, count too.
        </p>
        <ul className="flex flex-col gap-1">
          {templates.data?.templates.map((template) => (
            <li key={template.key}>
              <label className="flex items-center gap-2 font-mono text-sm">
                <input
                  type="checkbox"
                  disabled={!canChange || template.key in saving}
                  checked={saving[template.key] ?? template.critical}
                  onChange={(event) => {
                    const critical = event.target.checked;
                    setSaving((now) => ({ ...now, [template.key]: critical }));
                    setCritical.mutate({ key: template.key, critical });
                  }}
                />
                {template.key}
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error.message}
        </p>
      )}
    </section>
  );
}
