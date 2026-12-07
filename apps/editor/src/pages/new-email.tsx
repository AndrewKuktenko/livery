import { templateKeyFromName, type Starter } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { framedEmail } from "@/components/email-frame";
import { CheckIcon, PlusIcon, TrashIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { api, ApiError, call } from "../api.ts";
import {
  queryKeys,
  starterPreviewQuery,
  startersQuery,
  templatesQuery,
  themeQuery,
  useRole,
} from "../data.ts";
import { queries } from "../queries.tsx";
import { track } from "../telemetry.ts";

/** What a new email starts with: no personal details (they're added in the editor). */
const NO_DETAILS = { schema: { type: "object", properties: {} }, sample: {} };

/** The width an email is designed at: thumbnails show it scaled down. */
const EMAIL_WIDTH = 600;

/**
 * "New email": a button that opens the gallery. Hidden from Viewers, who change nothing.
 * `children` replaces the button's words (the empty state's larger button).
 */
export function NewEmailButton({
  workspaceId,
  size = "sm",
  children,
}: {
  workspaceId: string;
  size?: "sm" | "default";
  children?: ReactNode;
}) {
  const role = useRole(workspaceId);
  const [open, setOpen] = useState(false);
  if (role === undefined || role === "viewer") return null;
  return (
    <>
      <Button size={size} onClick={() => setOpen(true)}>
        <PlusIcon />
        {children ?? "New email"}
      </Button>
      <NewEmailDialog workspaceId={workspaceId} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/**
 * The gallery: a name, then Blank, the built-in templates and the Workspace's own, each shown as
 * a thumbnail of the email in the Workspace's Brand. "Create email" makes it and opens it.
 */
function NewEmailDialog({
  workspaceId,
  open,
  onClose,
}: {
  workspaceId: string;
  open: boolean;
  onClose: () => void;
}) {
  const nameId = useId();
  const starters = useQuery({ ...startersQuery(workspaceId), enabled: open });
  const templates = useQuery(templatesQuery(workspaceId));
  const theme = useQuery({ ...themeQuery(workspaceId), enabled: open });
  const navigate = useNavigate();
  const [chosen, setChosen] = useState("blank");
  const [name, setName] = useState("");
  // Until someone types a name, the name follows the template chosen.
  const [typed, setTyped] = useState(false);
  useEffect(() => {
    if (!open) return;
    setChosen("blank");
    setName("");
    setTyped(false);
    create.reset();
  }, [open]);
  const list = starters.data?.starters ?? [];
  const builtIn = list.filter((starter) => !starter.saved);
  // The Account's common templates (docs/adr/0060): every Workspace of it has them.
  const fromAccount = list.filter((starter) => starter.account !== undefined);
  const saved = list.filter((starter) => starter.saved && starter.account === undefined);
  const choose = (starter: Starter) => {
    setChosen(starter.id);
    if (!typed) setName(starter.id === "blank" ? "" : starter.name);
  };

  const create = useMutation({
    mutationFn: async () => {
      const title = name.trim() || "Untitled email";
      const taken = new Set((templates.data?.templates ?? []).map((t) => t.key));
      // Someone else may take the key first: the next free one is tried, a few times.
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const key = templateKeyFromName(title, taken);
        try {
          await call(
            api(workspaceId).v1.templates[":key"].$put({
              param: { key },
              json: { ...NO_DETAILS, name: title, source: "editor", starter: chosen },
            }),
          );
          return key;
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== "template_exists") throw error;
          taken.add(key);
        }
      }
      throw new Error("Couldn't find a free name for the email. Try another name.");
    },
    onSuccess: async (key) => {
      track("email created");
      await queries.invalidateQueries({ queryKey: queryKeys.templates(workspaceId) });
      onClose();
      await navigate({
        to: "/w/$workspaceId/templates/$key",
        params: { workspaceId, key },
      });
    },
  });

  // One email per choice: a second double click, or Enter, while it's being made makes no other.
  const startCreate = () => {
    if (create.status === "idle" || create.status === "error") create.mutate();
  };

  const remove = useMutation({
    mutationFn: (id: string) =>
      call(api(workspaceId).v1.starters[":id"].$delete({ param: { id } })),
    onSuccess: async (_, id) => {
      if (chosen === id) setChosen("blank");
      await queries.invalidateQueries({ queryKey: queryKeys.starters(workspaceId) });
    },
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New email"
      description="Start from a blank email or a template. Everything in it can be changed."
      // Opened from the centred empty state: the gallery reads left to right.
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
            <InfoTip about="Name" id={`${nameId}-hint`} side="beside">
              Only your team sees it. Rename it any time.
            </InfoTip>
          </div>
          <Input
            id={nameId}
            aria-describedby={`${nameId}-hint`}
            data-autofocus
            value={name}
            maxLength={100}
            placeholder="For example: Welcome"
            onChange={(event) => {
              setName(event.target.value);
              setTyped(event.target.value !== "");
            }}
          />
        </form>
        <fieldset aria-label="Start from" className="min-w-0">
          <legend className="mb-3 flex items-center gap-1.5 text-sm font-medium">
            Start from
            {theme.data && !theme.data.fields.logoUrl?.value && (
              <InfoTip about="Start from">
                Each one shows in your Brand's colours. Your logo goes at the top once you{" "}
                <Link
                  to="/w/$workspaceId/theme"
                  params={{ workspaceId }}
                  className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
                >
                  add it in Brand
                </Link>
                .
              </InfoTip>
            )}
          </legend>
          {starters.isPending && (
            <p className="text-sm text-muted-foreground" role="status">
              Loading templates…
            </p>
          )}
          {starters.error && (
            <p role="alert" className="text-sm text-destructive">
              Couldn't load the templates: {starters.error.message}
            </p>
          )}
          <Gallery>
            {builtIn.map((starter) => (
              <StarterCard
                key={starter.id}
                workspaceId={workspaceId}
                starter={starter}
                chosen={chosen === starter.id}
                onChoose={() => choose(starter)}
                onOpen={startCreate}
                radioName={nameId}
              />
            ))}
          </Gallery>
          {fromAccount.length > 0 && (
            <>
              <h3 className="mt-7 mb-3 text-sm font-medium">From {fromAccount[0]!.account}</h3>
              <Gallery>
                {fromAccount.map((starter) => (
                  <StarterCard
                    key={starter.id}
                    workspaceId={workspaceId}
                    starter={starter}
                    chosen={chosen === starter.id}
                    onChoose={() => choose(starter)}
                    onOpen={startCreate}
                    radioName={nameId}
                  />
                ))}
              </Gallery>
            </>
          )}
          {saved.length > 0 && (
            <>
              <h3 className="mt-7 mb-3 text-sm font-medium">Your templates</h3>
              <Gallery>
                {saved.map((starter) => (
                  <StarterCard
                    key={starter.id}
                    workspaceId={workspaceId}
                    starter={starter}
                    chosen={chosen === starter.id}
                    onChoose={() => choose(starter)}
                    onOpen={startCreate}
                    radioName={nameId}
                    onRemove={() => remove.mutate(starter.id)}
                    removing={remove.isPending && remove.variables === starter.id}
                  />
                ))}
              </Gallery>
            </>
          )}
          {remove.error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              Couldn't remove it: {remove.error.message}
            </p>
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

export function Gallery({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">{children}</div>;
}

/**
 * One template in the gallery: its thumbnail and name, a radio button underneath. A double click
 * creates the email at once.
 */
export function StarterCard({
  workspaceId,
  starter,
  chosen,
  onChoose,
  onOpen,
  radioName,
  onRemove,
  removing,
}: {
  workspaceId: string;
  starter: Starter;
  chosen: boolean;
  onChoose: () => void;
  onOpen: () => void;
  radioName: string;
  onRemove?: () => void;
  removing?: boolean;
}) {
  return (
    <div className="group/card relative min-w-0">
      <label
        onDoubleClick={onOpen}
        className={cn(
          "flex cursor-pointer flex-col overflow-hidden rounded-lg border bg-background transition-[border-color,box-shadow]",
          "hover:border-foreground/25 hover:shadow-sm",
          "has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/70",
          chosen && "border-primary ring-1 ring-primary hover:border-primary",
        )}
      >
        <input
          type="radio"
          name={radioName}
          value={starter.id}
          checked={chosen}
          onChange={onChoose}
          className="sr-only"
          aria-label={starter.name}
          aria-describedby={starter.description ? `${radioName}-${starter.id}` : undefined}
        />
        <Thumbnail workspaceId={workspaceId} id={starter.id} />
        <span className="flex items-start gap-2 border-t px-3 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{starter.name}</span>
            {starter.description && (
              <span
                id={`${radioName}-${starter.id}`}
                className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground"
              >
                {starter.description}
              </span>
            )}
          </span>
          <span
            aria-hidden
            className={cn(
              "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
              chosen ? "border-primary bg-primary text-primary-foreground" : "border-field",
            )}
          >
            {chosen && <CheckIcon className="size-3" />}
          </span>
        </span>
      </label>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${starter.name}`}
          title="Remove from your templates"
          disabled={removing}
          onClick={onRemove}
          className="absolute top-2 right-2 flex size-7 cursor-pointer items-center justify-center rounded-md border bg-background/95 text-muted-foreground opacity-0 shadow-sm transition-opacity outline-none group-hover/card:opacity-100 hover:text-destructive focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/70 max-sm:opacity-100"
        >
          <TrashIcon className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/**
 * The email, rendered in the Workspace's Brand and scaled down to the card: its top, as an inbox
 * would show it first. Nothing in it runs or takes the pointer.
 */
function Thumbnail({ workspaceId, id }: { workspaceId: string; id: string }) {
  const preview = useQuery(starterPreviewQuery(workspaceId, id));
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.35);
  useEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setScale(entry.contentRect.width / EMAIL_WIDTH);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const srcDoc = useMemo(
    () => (preview.data ? framedEmail(preview.data.html) : ""),
    [preview.data],
  );
  return (
    <div ref={box} aria-hidden className="relative aspect-[4/5] overflow-hidden bg-muted/60">
      {preview.data ? (
        <iframe
          title=""
          tabIndex={-1}
          sandbox=""
          srcDoc={srcDoc}
          className="pointer-events-none absolute top-0 left-0 origin-top-left border-0 bg-white"
          style={{
            width: EMAIL_WIDTH,
            // The card is 4:5, so it shows the email's top 750 pixels.
            height: EMAIL_WIDTH * 1.25,
            transform: `scale(${String(scale)})`,
          }}
        />
      ) : preview.error ? (
        <span className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-muted-foreground">
          No preview
        </span>
      ) : (
        <span className="absolute inset-x-6 top-8 flex flex-col gap-2">
          <span className="mx-auto h-3 w-16 animate-pulse rounded-sm bg-foreground/10" />
          <span className="mt-3 h-4 w-3/4 animate-pulse rounded-sm bg-foreground/10" />
          <span className="h-2.5 w-full animate-pulse rounded-sm bg-foreground/[0.07]" />
          <span className="h-2.5 w-5/6 animate-pulse rounded-sm bg-foreground/[0.07]" />
          <span className="mt-2 h-6 w-24 animate-pulse rounded-sm bg-foreground/10" />
        </span>
      )}
    </div>
  );
}
