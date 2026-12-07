import type { CommonTemplate, Starter } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { LoadFailed } from "@/components/load-failed";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { FrameIcon, MailIcon, PlusIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label } from "@/components/ui/input";
import { api, call } from "../api.ts";
import {
  accountStartersQuery,
  accountWorkspacesQuery,
  commonTemplatesQuery,
  queryKeys,
  startersQuery,
} from "../data.ts";
import { formatDay } from "../dates.ts";
import { queries } from "../queries.tsx";
import { PageTitle, useAccountName } from "./account-area.tsx";
import { Gallery, StarterCard } from "./new-email.tsx";

const emailsRoute = getRouteApi("/_signedIn/a/$accountId/emails");

/** "All 3 workspaces", "2 workspaces": who a common email goes to. */
export function audience(email: Pick<CommonTemplate, "targets">, workspaceCount: number): string {
  if (email.targets.all) {
    return workspaceCount === 1 ? "Your workspace" : `All ${String(workspaceCount)} workspaces`;
  }
  const count = email.targets.workspaces.length;
  return count === 0
    ? "No workspaces yet"
    : `${String(count)} ${count === 1 ? "workspace" : "workspaces"}`;
}

/**
 * The Account's common emails (docs/adr/0060): each designed once here and sent by every
 * workspace with its own logo, colours and details. "New common email" starts one.
 */
export function CommonEmailsPage() {
  const { accountId } = emailsRoute.useParams();
  const accountName = useAccountName(accountId);
  const emails = useQuery(commonTemplatesQuery(accountId));
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  const [creating, setCreating] = useState(false);
  const list = emails.data?.commonTemplates ?? [];
  const count = workspaces.data?.workspaces.length ?? 0;
  return (
    <div className="flex max-w-3xl flex-col">
      <PageTitle
        title="Common emails"
        intro={`Design an email once for every workspace in ${accountName}.`}
        tip="Each workspace sends it with its own logo, colours and fields, and can make its own version."
        action={
          list.length > 0 && (
            <Button onClick={() => setCreating(true)}>
              <PlusIcon />
              New common email
            </Button>
          )
        }
      />
      {emails.error && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {emails.error.message}
        </p>
      )}
      {emails.isSuccess && list.length === 0 && (
        <div className="flex flex-col items-center rounded-lg border border-dashed px-6 py-12 text-center">
          <span
            aria-hidden
            className="mb-3 flex size-10 items-center justify-center rounded-md bg-primary/10 text-primary"
          >
            <MailIcon />
          </span>
          <h2 className="text-base font-semibold">No common emails yet</h2>
          <p className="mt-1 mb-5 max-w-md text-sm text-muted-foreground">
            Make a booking confirmation, a welcome or a reminder once, and every workspace gets it
            with its own Brand.
          </p>
          <Button onClick={() => setCreating(true)}>
            <PlusIcon />
            New common email
          </Button>
        </div>
      )}
      {list.length > 0 && (
        <ul
          aria-label="Common emails"
          className="flex flex-col divide-y overflow-hidden rounded-lg border bg-background shadow-xs"
        >
          {list.map((email) => (
            <li key={email.id}>
              <Link
                to="/a/$accountId/emails/$id"
                params={{ accountId, id: email.id }}
                className="flex items-center gap-4 px-4 py-3.5 outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/70 focus-visible:ring-inset"
              >
                <span
                  aria-hidden
                  className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/[0.07] text-primary"
                >
                  <MailIcon />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium">{email.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {audience(email, count)}
                    {email.publishedAt && ` · Published ${formatDay(email.publishedAt)}`}
                  </span>
                </span>
                <PublishState email={email} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      <NewCommonEmailDialog
        accountId={accountId}
        open={creating}
        onClose={() => setCreating(false)}
      />
      <TemplatesForNewEmails accountId={accountId} />
    </div>
  );
}

/** Whether workspaces have it yet, as the list says it. */
export function PublishState({ email }: { email: CommonTemplate }) {
  if (email.revision === 0) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-sm bg-muted px-2 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground">
        Not published yet
      </span>
    );
  }
  if (email.unpublishedChanges) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-sm bg-warning/10 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-warning">
        <span aria-hidden className="size-1.5 rounded-full bg-warning" />
        Unpublished changes
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-sm bg-success/10 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-success">
      <span aria-hidden className="size-1.5 rounded-full bg-success" />
      Published
    </span>
  );
}

/**
 * The gallery for a common email: a name, then Blank, the built-in templates and the Account's
 * common templates, shown in the first workspace's brand. "Create email" makes it and opens it.
 */
function NewCommonEmailDialog({
  accountId,
  open,
  onClose,
}: {
  accountId: string;
  open: boolean;
  onClose: () => void;
}) {
  const nameId = useId();
  const navigate = useNavigate();
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  // Thumbnails need a workspace's brand: the first one's.
  const shownIn = workspaces.data?.workspaces[0]?.workspaceId;
  const starters = useQuery({ ...startersQuery(shownIn ?? ""), enabled: open && !!shownIn });
  const [chosen, setChosen] = useState("blank");
  const [name, setName] = useState("");
  const [typed, setTyped] = useState(false);
  useEffect(() => {
    if (!open) return;
    setChosen("blank");
    setName("");
    setTyped(false);
    create.reset();
  }, [open]);
  // Only what every workspace has: no one workspace's own templates.
  const list = (starters.data?.starters ?? []).filter((s) => !s.saved || s.account !== undefined);
  const choose = (starter: Starter) => {
    setChosen(starter.id);
    if (!typed) setName(starter.id === "blank" ? "" : starter.name);
  };
  const create = useMutation({
    mutationFn: () =>
      call(
        api().v1.accounts[":accountId"]["common-templates"].$post({
          param: { accountId },
          json: { name: name.trim() || "Untitled email", starter: chosen },
        }),
      ),
    onSuccess: async (made) => {
      await queries.invalidateQueries({ queryKey: queryKeys.commonTemplates(accountId) });
      onClose();
      await navigate({ to: "/a/$accountId/emails/$id", params: { accountId, id: made.id } });
    },
  });
  // One email per choice: a second double click, or Enter, while it's being made makes no other.
  const startCreate = () => {
    if (create.status === "idle" || create.status === "error") create.mutate();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New common email"
      description="Start from a blank email or a template. Nothing reaches the workspaces until you publish it."
      className="w-[min(64rem,calc(100vw-2rem))] text-left"
    >
      <DialogBody>
        <form
          id={`${nameId}-form`}
          onSubmit={(event) => {
            event.preventDefault();
            startCreate();
          }}
          className="mb-6 flex max-w-md flex-col gap-1.5"
        >
          <div className="flex items-center gap-1.5">
            <Label htmlFor={nameId}>Name</Label>
            <InfoTip about="Name" id={`${nameId}-hint`}>
              Workspaces see this name. Each one can rename its copy.
            </InfoTip>
          </div>
          <Input
            id={nameId}
            aria-describedby={`${nameId}-hint`}
            data-autofocus
            value={name}
            maxLength={100}
            placeholder="For example: Booking confirmed"
            onChange={(event) => {
              setName(event.target.value);
              setTyped(event.target.value !== "");
            }}
          />
        </form>
        <fieldset aria-label="Start from" className="min-w-0">
          <legend className="mb-3 text-sm font-medium">Start from</legend>
          {workspaces.error ? (
            <LoadFailed
              what="the templates"
              error={workspaces.error}
              onRetry={() => void workspaces.refetch()}
            />
          ) : starters.error ? (
            <LoadFailed
              what="the templates"
              error={starters.error}
              onRetry={() => void starters.refetch()}
            />
          ) : (
            starters.isPending &&
            open && (
              <p className="text-sm text-muted-foreground" role="status">
                Loading templates…
              </p>
            )
          )}
          {shownIn && (
            <Gallery>
              {list.map((starter) => (
                <StarterCard
                  key={starter.id}
                  workspaceId={shownIn}
                  starter={starter}
                  chosen={chosen === starter.id}
                  onChoose={() => choose(starter)}
                  onOpen={startCreate}
                  radioName={nameId}
                />
              ))}
            </Gallery>
          )}
        </fieldset>
      </DialogBody>
      <DialogFooter>
        {create.error && (
          <p role="alert" className="mr-auto text-sm text-destructive">
            {create.error.message}
          </p>
        )}
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" form={`${nameId}-form`} disabled={create.isPending}>
          {create.isPending ? "Creating…" : "Create email"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * Below the common emails: the Account's templates for new emails (Starters), which every
 * workspace finds in its New email gallery. Unlike a common email, an email made from one is the
 * workspace's own from the start. They're saved from an email's ⋯ menu ("Save as template for all
 * workspaces") or a common email's.
 */
function TemplatesForNewEmails({ accountId }: { accountId: string }) {
  const starters = useQuery(accountStartersQuery(accountId));
  const remove = useMutation({
    mutationFn: (id: string) =>
      call(api().v1.accounts[":accountId"].starters[":id"].$delete({ param: { accountId, id } })),
    onSuccess: async () => {
      await Promise.all([
        queries.invalidateQueries({ queryKey: queryKeys.accountStarters(accountId) }),
        queries.invalidateQueries({ queryKey: queryKeys.everyWorkspaceStarters() }),
      ]);
    },
  });
  const list = starters.data?.starters ?? [];
  return (
    <section id="templates" aria-labelledby="templates-title" className="mt-10 scroll-mt-20">
      <div className="mb-4 flex items-center gap-1.5">
        <h2 id="templates-title" className="text-base font-semibold">
          Starting templates
        </h2>
        <InfoTip about="Starting templates">
          Starting points every workspace finds under New email, beside Livery's own. Unlike a
          common email, an email started from one is the workspace's own: changing the template
          later doesn't change it.
        </InfoTip>
      </div>
      {starters.error && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {starters.error.message}
        </p>
      )}
      {starters.isSuccess && list.length === 0 && (
        <p className="rounded-lg border border-dashed px-4 py-5 text-sm text-muted-foreground">
          None yet. Save one from any email:{" "}
          <span className="font-medium text-foreground">
            ⋯ › Save as template for all workspaces
          </span>
          .
        </p>
      )}
      {list.length > 0 && (
        <ul aria-label="Starting templates" className="flex flex-col divide-y rounded-lg border">
          {list.map((starter) => (
            <li key={starter.id} className="flex items-center gap-4 px-4 py-3">
              <span
                aria-hidden
                className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
              >
                <FrameIcon />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{starter.name}</span>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Remove ${starter.name}`}
                disabled={remove.isPending && remove.variables === starter.id}
                onClick={() => remove.mutate(starter.id)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      {remove.error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          Couldn't remove it: {remove.error.message}
        </p>
      )}
    </section>
  );
}
