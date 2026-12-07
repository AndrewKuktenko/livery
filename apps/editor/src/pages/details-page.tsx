import {
  MAX_WORKSPACE_SLUG,
  type DetailField,
  type DetailType,
  type WorkspaceDetails,
} from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useId, useRef, useState, type ComponentProps, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import {
  currentMemberQuery,
  detailsQuery,
  queryKeys,
  useIsManager,
  workspacesQuery,
} from "../data.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import { DevelopersSection } from "./developer.tsx";
import { SharedPartPublish } from "./email-publish.tsx";
import { queries } from "../queries.tsx";
import { useAutosave, useSaving } from "../saving.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/details");

/** How each kind of detail is asked for. */
const INPUTS: Record<DetailType, ComponentProps<"input">> = {
  text: {},
  phone: { type: "tel", autoComplete: "tel", placeholder: "For example: +1 555 0100" },
  email: { type: "email", autoComplete: "email", placeholder: "For example: hello@example.com" },
  link: { inputMode: "url", autoComplete: "url", placeholder: "For example: example.com" },
  number: { inputMode: "decimal" },
  date: { type: "date" },
};

const PLACEHOLDERS: Partial<Record<string, string>> = {
  address: "For example: 12 Harbor Street, Portland, OR 97201",
};

/** The fields that take a whole row: the rest sit two to a row on a wide screen. */
const WIDE = new Set(["name", "address"]);

async function refreshDetails(workspaceId: string): Promise<void> {
  await Promise.all([
    queries.invalidateQueries({ queryKey: queryKeys.details(workspaceId) }),
    // Previews show the details, and the name is the Workspace's.
    queries.invalidateQueries({ queryKey: queryKeys.preview(workspaceId) }),
    queries.invalidateQueries(workspacesQuery),
  ]);
}

/**
 * Settings › Fields (docs/adr/0056): the Workspace's name, address, phone, email and website,
 * and the fields its Account adds, which emails show where "Insert a field" put them.
 * Managers fill them in; the Account's Owners and Admins add and remove fields on Account ›
 * Fields, which this page links to.
 */
export function DetailsPage() {
  const { workspaceId } = route.useParams();
  const details = useQuery(detailsQuery(workspaceId));
  const workspaces = useQuery(workspacesQuery);
  const membership = workspaces.data?.workspaces.find((w) => w.workspaceId === workspaceId);
  const canChange = useIsManager(workspaceId);
  const accountId = membership?.accountRole ? membership.accountId : undefined;
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      {/* The details publish from here, on their own (docs/adr/0053). */}
      <SharedPartPublish workspaceId={workspaceId} kind="details">
        {(requests, publish) => (
          <div>
            <div className="mb-1.5 flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
                  Fields
                </h1>
                <InfoTip about="Fields">
                  Emails show your fields wherever you add them: in an email's text, choose{" "}
                  <span className="font-medium">Insert a field › Your workspace's fields</span>.
                </InfoTip>
              </div>
              {publish}
            </div>
            <p className="max-w-[64ch] text-sm text-muted-foreground">
              Your name and how people reach you.
            </p>
            <div className="mt-4 -mb-5 empty:hidden">{requests}</div>
          </div>
        )}
      </SharedPartPublish>
      {details.error && (
        <p role="alert" className="text-sm text-destructive">
          Couldn't load the fields: {details.error.message}
        </p>
      )}
      {details.data && (
        <DetailsForm
          // A field added or removed starts the form again from what's stored.
          key={details.data.fields.map((field) => field.key).join(",")}
          workspaceId={workspaceId}
          details={details.data}
          canChange={canChange}
          accountId={accountId}
        />
      )}
      {/* Under the fields, once those are in (or couldn't be read): never drawn above, then moved. */}
      {(details.data || details.error) && (
        <>
          <WorkspaceSlug workspaceId={workspaceId} canChange={canChange} />
          <DevelopersSection workspaceId={workspaceId} />
        </>
      )}
    </div>
  );
}

/**
 * The Workspace's slug as "Workspace ID for developers" (docs/adr/0062), with developer details
 * on: what an account key names it by and built-in sending sends from. A Manager changes it.
 */
function WorkspaceSlug({ workspaceId, canChange }: { workspaceId: string; canChange: boolean }) {
  const developer = useDeveloperDetails();
  const me = useQuery(currentMemberQuery(workspaceId));
  const id = useId();
  const [editing, setEditing] = useState<string>();
  const save = useMutation({
    mutationFn: (slug: string) => call(api(workspaceId).v1.workspace.$patch({ json: { slug } })),
    onSuccess: async () => {
      setEditing(undefined);
      await Promise.all([
        queries.invalidateQueries({ queryKey: queryKeys.me(workspaceId) }),
        queries.invalidateQueries({ queryKey: queryKeys.everyAccountWorkspaces() }),
      ]);
    },
  });
  if (!developer || !me.data) return null;
  const slug = me.data.workspaceSlug;
  const problem = editing === undefined ? undefined : slugProblem(editing);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (editing !== undefined && !problem) save.mutate(editing);
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-lg border bg-background p-5 shadow-xs"
    >
      <div className="flex items-center gap-1.5">
        <h2 id={`${id}-title`} className="text-sm font-semibold">
          Workspace ID for developers
        </h2>
        <InfoTip about="Workspace ID for developers">
          An account key names this workspace by it, and Livery's own sending sends from{" "}
          <span className="font-mono">{slug}@</span> until you verify a domain.
        </InfoTip>
      </div>
      {editing === undefined ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <code className="rounded-md border bg-muted/50 px-2.5 py-1.5 font-mono text-sm">
            {slug}
          </code>
          {canChange && (
            <Button variant="outline" size="sm" onClick={() => setEditing(slug)}>
              Change
            </Button>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="mt-3 flex flex-col gap-2">
          <Label htmlFor={id}>Workspace ID</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={id}
              autoFocus
              className="max-w-xs font-mono"
              value={editing}
              aria-invalid={problem ? true : undefined}
              aria-describedby={`${id}-hint`}
              onChange={(event) => setEditing(event.target.value)}
            />
            <Button type="submit" size="sm" disabled={Boolean(problem) || save.isPending}>
              Save
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(undefined)}>
              Cancel
            </Button>
          </div>
          <p
            id={`${id}-hint`}
            className={cn("text-xs", problem ? "text-destructive" : "text-warning")}
          >
            {problem ?? "Apps that name this workspace by its old ID stop finding it."}
          </p>
          {save.error && (
            <p role="alert" className="text-sm text-destructive">
              {save.error.message}
            </p>
          )}
        </form>
      )}
    </section>
  );
}

/** Why `slug` can't be a Workspace ID, as the API checks it (contract `WorkspaceSlug`). */
function slugProblem(slug: string): string | undefined {
  if (slug === "") return "Type an ID.";
  if (slug.length > MAX_WORKSPACE_SLUG) {
    return `At most ${String(MAX_WORKSPACE_SLUG)} characters`;
  }
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
    return "Lowercase letters and numbers, with single hyphens between words, such as maple-court";
  }
  return undefined;
}

function DetailsForm({
  workspaceId,
  details,
  canChange,
  accountId,
}: {
  workspaceId: string;
  details: WorkspaceDetails;
  canChange: boolean;
  /** The Account, when the person may add fields to it: it links to where they do. */
  accountId: string | undefined;
}) {
  return (
    <section
      aria-label="Your workspace's fields"
      className="rounded-lg border bg-background shadow-xs"
    >
      <div className="grid gap-x-4 gap-y-4 p-5 sm:grid-cols-2">
        {details.fields.map((field) => (
          <DetailInput
            key={field.key}
            workspaceId={workspaceId}
            field={field}
            stored={details.values[field.key] ?? ""}
            canChange={canChange}
          />
        ))}
      </div>
      <p className="border-t bg-canvas/60 px-5 py-3 text-xs text-muted-foreground">
        {canChange
          ? "Saved as you type. Publish to use them in your emails."
          : "Only Managers change these."}
      </p>
      {accountId && (
        <p className="border-t px-5 py-3 text-xs text-muted-foreground">
          <Link
            to="/a/$accountId/fields"
            params={{ accountId }}
            className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
          >
            Add fields every workspace fills in on Account › Fields
          </Link>
        </p>
      )}
    </section>
  );
}

/** One detail, saved as it's typed (saving.tsx), like every other field in the editor. */
function DetailInput({
  workspaceId,
  field,
  stored,
  canChange,
}: {
  workspaceId: string;
  field: DetailField;
  stored: string;
  canChange: boolean;
}) {
  const id = useId();
  const developer = useDeveloperDetails();
  const name = `details/${field.key}`;
  const { unsaved } = useSaving();
  const [value, setValue] = useState(() => unsaved(name) ?? stored);
  const typed = useRef(value);
  typed.current = value;
  // A value the API stored in its own form ("example.com" as a link): shown so once the field
  // is left, so the text doesn't change under the cursor.
  const written = useRef<{ from: string; to: string }>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const showWritten = () => {
    if (written.current && typed.current === written.current.from) setValue(written.current.to);
    written.current = undefined;
  };
  const invalid =
    field.key === "name" && value.trim() === "" ? "Your workspace needs a name." : undefined;
  useAutosave(
    name,
    value,
    stored,
    async (next) => {
      const saved = await call(
        api(workspaceId).v1.details.$patch({ json: { values: { [field.key]: next } } }),
      );
      queries.setQueryData(queryKeys.details(workspaceId), saved);
      const kept = saved.values[field.key] ?? next;
      if (kept !== next) {
        written.current = { from: next, to: kept };
        if (document.activeElement !== input.current) showWritten();
      }
      await refreshDetails(workspaceId);
    },
    invalid,
  );
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", WIDE.has(field.key) && "sm:col-span-2")}>
      <div className="flex min-h-7 items-center gap-2">
        <Label htmlFor={id} className="min-w-0 flex-1 truncate">
          {field.label}
        </Label>
        {developer && (
          <code className="shrink-0 font-mono text-[0.6875rem] text-muted-foreground">
            workspace.{field.key}
          </code>
        )}
      </div>
      <Input
        id={id}
        {...INPUTS[field.type]}
        placeholder={PLACEHOLDERS[field.key] ?? INPUTS[field.type].placeholder}
        value={value}
        readOnly={!canChange}
        aria-invalid={invalid ? true : undefined}
        maxLength={field.key === "name" ? 100 : 500}
        ref={input}
        onChange={(event) => setValue(event.target.value)}
        onBlur={showWritten}
      />
      {invalid && <p className="text-xs text-destructive">{invalid}</p>}
    </div>
  );
}
