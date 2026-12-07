import {
  DEFAULT_LOCALE,
  type AccountField,
  type SlotUsingVariables,
  type Template,
} from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  GlobeIcon,
  IdCardIcon,
  LockIcon,
  MoreIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label, Select } from "@/components/ui/input";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/popover";
import { Toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import {
  accountFieldNamed,
  accountFieldsTitle,
  sameName,
  type AccountFields,
} from "../account-fields.ts";
import { api, ApiError, call } from "../api.ts";
import {
  accountFieldsQuery,
  accountsQuery,
  draftsQuery,
  queryKeys,
  useAppSends,
  useIsManager,
  useRole,
  workspacesQuery,
} from "../data.ts";
import { setDeveloperDetails, useDeveloperDetails } from "../developer-mode.ts";
import { joinWords } from "../discard-undo.ts";
import { languageName } from "../languages.ts";
import {
  DETAIL_TYPE_NAMES,
  DETAIL_TYPES,
  definitionOf,
  detailsOf,
  keptProperties,
  exampleProblem,
  withKeys,
  type Detail,
  type DetailType,
} from "../details.ts";
import { queries } from "../queries.tsx";
import { emailFields, useSaving } from "../saving.tsx";
import { ExportHtmlDialog } from "./email-export.tsx";
import { SendFromAppDialog } from "./send-from-app.tsx";
import { emailName } from "./template-title.ts";
import { sentence } from "./check-list.tsx";

export { emailName };

/** What each type's example field takes. */
const EXAMPLE_INPUT: Record<DetailType, { type: string; placeholder: string }> = {
  text: { type: "text", placeholder: "For example: Ada" },
  number: { type: "number", placeholder: "For example: 3" },
  date: { type: "date", placeholder: "" },
  link: { type: "url", placeholder: "For example: https://example.com" },
};

/**
 * A Workspace email's "Fields" (`DetailsDialog`), saved as its definition. An email set up in
 * code shows its fields read-only, and so does a Viewer. Its Account's fields are listed too,
 * read-only.
 */
function PersonalDetailsDialog({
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
  const role = useRole(workspaceId);
  const account = useQuery(accountFieldsQuery(workspaceId));
  const fromCode = template.source === "code";
  return (
    <DetailsDialog
      schema={template.schema}
      sample={template.sample}
      accountFields={account.data}
      fromCode={fromCode}
      editable={!fromCode && role !== undefined && role !== "viewer"}
      open={open}
      onClose={onClose}
      save={async ({ schema, sample }) => {
        await call(
          api(workspaceId).v1.templates[":key"].$put({
            param: { key: template.key },
            json: { schema, sample, source: "editor" },
          }),
        );
        await Promise.all([
          queries.invalidateQueries({ queryKey: queryKeys.templates(workspaceId) }),
          queries.invalidateQueries({ queryKey: queryKeys.preview(workspaceId, template.key) }),
        ]);
      }}
    />
  );
}

/**
 * What "Fields" says of a field it can't remove, from the texts that still use it (the refusal's
 * `slots`). Where another language's text is among them, the languages are named (docs/adr/0119):
 * someone reading the English alone would find nothing to take out. English alone goes unsaid.
 */
function stillInText(slots: readonly SlotUsingVariables[]): string {
  const locales = new Set(slots.map((slot) => slot.locale));
  const others = [...locales]
    .filter((locale) => locale !== DEFAULT_LOCALE)
    .map(languageName)
    .toSorted((a, b) => a.localeCompare(b));
  const named =
    others.length === 0
      ? []
      : [...(locales.has(DEFAULT_LOCALE) ? [languageName(DEFAULT_LOCALE)] : []), ...others];
  const text = named.length === 0 ? "text" : `${joinWords(named)} text`;
  return `A field you removed is still in the email's ${text}. Take it out of the text first, then remove it here.`;
}

/**
 * "Fields": an email's fields (First name, Booking date) and their example values, which the
 * preview and test emails show, to add, rename and remove: a Workspace's email's
 * (`PersonalDetailsDialog`) or a common email's (docs/adr/0105). `save` stores them; one still
 * in the email's text is refused (`variables_in_use`), and the dialog says so. Under them, the
 * Account's fields (`accountFields`), which every email has: locked, changed on Account › Fields.
 */
export function DetailsDialog({
  schema: storedSchema,
  sample: storedSample,
  accountFields,
  editable,
  fromCode = false,
  open,
  onClose,
  save: store,
}: {
  schema: Record<string, unknown>;
  sample: Record<string, unknown>;
  /** The Account's fields and its name; none listed while it has none. */
  accountFields?: AccountFields;
  editable: boolean;
  /** Set up by developers in code: read-only, and it says so. */
  fromCode?: boolean;
  open: boolean;
  onClose: () => void;
  save: (definition: {
    schema: Record<string, unknown>;
    sample: Record<string, unknown>;
  }) => Promise<void>;
}) {
  const [details, setDetails] = useState<Detail[]>([]);
  const [focusLast, setFocusLast] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // A list or an object in its data isn't a detail to edit here: kept as it is (a Repeat uses it).
  const kept = keptProperties(storedSchema, storedSample);
  useEffect(() => {
    if (open) {
      setDetails(
        detailsOf(storedSchema, storedSample).filter(
          (detail) => !Object.hasOwn(kept.properties, detail.key),
        ),
      );
    }
  }, [open]);
  useEffect(() => {
    if (!focusLast) return;
    setFocusLast(false);
    list.current?.querySelector<HTMLInputElement>("[data-row]:last-child input")?.focus();
  }, [focusLast]);
  // The Account's fields every email has. An email that declares one's key itself (pushed from
  // code with the same type) lists it once, as the Account's: its own declaration is kept as it
  // is when the others are saved, and never shown as a row of its own.
  const theirFields = accountFields?.fields ?? [];
  const theirKeys = new Set(theirFields.map((field) => field.key));
  const isTheirs = (detail: Detail) => detail.key !== "" && theirKeys.has(detail.key);
  const ownCount = details.filter((detail) => !isTheirs(detail)).length;
  // What each field was called when the dialog opened: one already named like the Account's
  // keeps working (it's apart from theirs by its key); a new or renamed one isn't made so.
  const storedNames = new Map(
    detailsOf(storedSchema, storedSample).map((detail) => [detail.key, detail.name]),
  );
  const names = details.map((detail) =>
    isTheirs(detail) ? undefined : detail.name.trim().toLowerCase(),
  );
  const problems = details.map((detail, index) => {
    if (isTheirs(detail)) return undefined;
    if (!detail.name.trim()) return "Give it a name.";
    if (names.indexOf(detail.name.trim().toLowerCase()) !== index) {
      return "Another field has this name.";
    }
    const theirs = accountFieldNamed(detail.name, theirFields);
    const named = !detail.key || !sameName(storedNames.get(detail.key) ?? "", detail.name);
    if (theirs && named) return `${accountFields?.account ?? ""} has this field: use theirs.`;
    return exampleProblem(detail);
  });
  const blocked = problems.some(Boolean);
  // With developer details on, each detail's key: what an app sends its value by, as saving
  // will make it (a new detail's from its name, as it's typed, never an Account field's key).
  const developer = useDeveloperDetails();
  const reserved = [...Object.keys(kept.properties), ...theirKeys];
  const keys = withKeys(details, reserved).map((detail) => detail.key);
  const save = useMutation({
    mutationFn: async () => {
      const own = withKeys(details, reserved).filter((detail) => !isTheirs(detail));
      const definition = definitionOf(own);
      const storedProperties = (storedSchema.properties ?? {}) as Record<string, unknown>;
      const declared = [...theirKeys].filter((key) => Object.hasOwn(storedProperties, key));
      const schema = {
        ...definition.schema,
        properties: {
          ...(definition.schema.properties as Record<string, unknown>),
          ...kept.properties,
          ...Object.fromEntries(declared.map((key) => [key, storedProperties[key]])),
        },
      };
      const sample = {
        ...definition.sample,
        ...kept.sample,
        ...Object.fromEntries(
          declared.filter((key) => key in storedSample).map((key) => [key, storedSample[key]]),
        ),
      };
      await store({ schema, sample });
    },
    onSuccess: onClose,
  });
  const update = (index: number, change: Partial<Detail>) =>
    setDetails((current) =>
      current.map((detail, i) =>
        i === index
          ? {
              ...detail,
              ...change,
              // A new type starts its example again: a date isn't a number.
              ...(change.type && change.type !== detail.type ? { example: "" } : {}),
            }
          : detail,
      ),
    );
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Fields"
      description={
        fromCode ? (
          "Set up by your developers: they change these in their code."
        ) : (
          <span className="inline-flex items-center gap-1.5">
            Words that change in each email, like a first name or an order number.
            <InfoTip about="Fields">
              Insert them into the text with Insert a field. The preview shows each one's example.
            </InfoTip>
          </span>
        )
      }
      className={developer ? "w-[min(56rem,calc(100vw-2rem))]" : "w-[min(46rem,calc(100vw-2rem))]"}
    >
      <DialogBody>
        {ownCount === 0 && (
          <div className="rounded-lg border border-dashed px-5 py-6 text-center">
            <p className="text-sm font-medium">
              {theirFields.length > 0 ? "No fields of its own yet" : "No fields yet"}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Add one, such as First name, to greet each recipient by name.
            </p>
          </div>
        )}
        {ownCount > 0 && (
          <div
            ref={list}
            role="list"
            aria-label="This email's fields"
            className="flex flex-col gap-3"
          >
            <div
              aria-hidden
              className={cn(
                "hidden gap-2 px-0.5 text-xs font-medium text-muted-foreground sm:grid",
                developer ? WITH_KEY_COLUMNS : COLUMNS,
              )}
            >
              <span>Name</span>
              <span>Type</span>
              <span>Example</span>
              {developer && <span>Key</span>}
            </div>
            {details.map((detail, index) =>
              isTheirs(detail) ? null : (
                <DetailRow
                  key={index}
                  detail={detail}
                  detailKey={developer ? keys[index] : undefined}
                  problem={detail.name || detail.example ? problems[index] : undefined}
                  editable={editable}
                  onChange={(change) => update(index, change)}
                  onRemove={() => setDetails((current) => current.filter((_, i) => i !== index))}
                />
              ),
            )}
          </div>
        )}
        {editable && (
          <Button
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() => {
              setDetails((current) => [
                ...current,
                { key: "", name: "", type: "text", example: "" },
              ]);
              setFocusLast(true);
            }}
          >
            <PlusIcon />
            Add a field
          </Button>
        )}
        {accountFields && accountFields.fields.length > 0 && (
          <TheirFields account={accountFields.account} fields={accountFields.fields} />
        )}
        {!developer && (ownCount > 0 || theirFields.length > 0) && (
          <div className="mt-4 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDeveloperDetails(true)}
              className="cursor-pointer rounded-sm text-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/70"
            >
              Show keys for developers
            </button>
            <InfoTip about="Keys">
              Each field's key is the name your app sends its value by, such as couponCode. This
              turns on Show developer details, which you can turn off under your name or in
              Settings.
            </InfoTip>
          </div>
        )}
        {save.error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {save.error instanceof ApiError && save.error.code === "variables_in_use"
              ? stillInText(save.error.slots)
              : save.error.message}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        {editable ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={blocked || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Saving…" : "Save fields"}
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Done</Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}

/**
 * The Account's fields in an email's Fields (`DetailsDialog`): every email has them, and they're
 * the Account's to change (Account › Fields), so each is shown locked, named as the Account's.
 * With developer details on, each one's key too.
 */
function TheirFields({ account, fields }: { account: string; fields: readonly AccountField[] }) {
  const developer = useDeveloperDetails();
  const title = accountFieldsTitle(account);
  return (
    <section className="mt-6 flex flex-col gap-2">
      <div className="flex items-center gap-1.5 text-sm font-medium">
        {title}
        <InfoTip about={title}>
          Every email has these: {account}'s app sends them with each email. The preview shows each
          one's example. {account}'s owners and admins change them on Account › Fields.
        </InfoTip>
      </div>
      <div role="list" aria-label={title} className="flex flex-col gap-2">
        {fields.map((field) => (
          <div
            key={field.key}
            role="listitem"
            className={cn(
              "grid grid-cols-2 items-center gap-2 rounded-md bg-muted/50 px-2.5 py-2 text-sm",
              developer ? ROW_WITH_KEY_COLUMNS : ROW_COLUMNS,
            )}
          >
            <span className="flex min-w-0 flex-col max-sm:col-span-2">
              <span className="truncate font-medium">{field.name}</span>
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <LockIcon className="size-3 shrink-0" />
                {account}'s field
              </span>
            </span>
            <span>{DETAIL_TYPE_NAMES[field.type]}</span>
            <span className={cn("truncate", !field.example && "text-muted-foreground")}>
              {field.example || "No example"}
            </span>
            {developer && (
              <output
                aria-label="Key"
                title={field.key}
                className="flex h-7 min-w-0 items-center truncate rounded-md bg-background px-2 font-mono text-xs select-all max-sm:col-span-2"
              >
                {field.key}
              </output>
            )}
            <span className="max-sm:hidden" />
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * The Fields dialog's columns: name, type, example and remove; with a key before remove. Each
 * written out whole, as Tailwind finds classes in the source.
 */
const COLUMNS = "grid-cols-[minmax(0,1.3fr)_8rem_minmax(0,1.3fr)_2rem]";
const WITH_KEY_COLUMNS = "grid-cols-[minmax(0,1.3fr)_8rem_minmax(0,1.3fr)_minmax(0,1fr)_2rem]";
const ROW_COLUMNS = "sm:grid-cols-[minmax(0,1.3fr)_8rem_minmax(0,1.3fr)_2rem]";
const ROW_WITH_KEY_COLUMNS =
  "sm:grid-cols-[minmax(0,1.3fr)_8rem_minmax(0,1.3fr)_minmax(0,1fr)_2rem]";

function DetailRow({
  detail,
  detailKey,
  problem,
  editable,
  onChange,
  onRemove,
}: {
  detail: Detail;
  /** Its key, shown with developer details on. */
  detailKey: string | undefined;
  problem: string | undefined;
  editable: boolean;
  onChange: (change: Partial<Detail>) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const input = EXAMPLE_INPUT[detail.type];
  return (
    <div role="listitem" data-row className="flex flex-col gap-1">
      <div
        className={cn(
          "grid grid-cols-2 gap-2",
          detailKey === undefined ? ROW_COLUMNS : ROW_WITH_KEY_COLUMNS,
        )}
      >
        <Input
          aria-label="Name"
          className="max-sm:col-span-2"
          value={detail.name}
          readOnly={!editable}
          maxLength={60}
          placeholder="For example: First name"
          aria-invalid={problem !== undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onChange={(event) => onChange({ name: event.target.value })}
        />
        <Select
          aria-label="Type"
          value={detail.type}
          disabled={!editable}
          onChange={(event) => onChange({ type: event.target.value as DetailType })}
        >
          {DETAIL_TYPES.map((type) => (
            <option key={type} value={type}>
              {DETAIL_TYPE_NAMES[type]}
            </option>
          ))}
        </Select>
        <Input
          aria-label="Example"
          type={input.type}
          value={detail.example}
          readOnly={!editable}
          placeholder={input.placeholder}
          onChange={(event) => onChange({ example: event.target.value })}
        />
        {detailKey !== undefined && (
          // What an app sends its value by: selectable, to copy.
          <output
            aria-label="Key"
            title={detailKey}
            className="flex h-9 min-w-0 items-center truncate rounded-md bg-muted px-2.5 font-mono text-xs select-all max-sm:col-span-2"
          >
            {detailKey}
          </output>
        )}
        {editable ? (
          <button
            type="button"
            aria-label={`Remove ${detail.name.trim() || "this field"}`}
            onClick={onRemove}
            className="flex size-9 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-destructive focus-visible:ring-3 focus-visible:ring-ring/70 max-sm:col-span-2 max-sm:w-auto max-sm:justify-start max-sm:px-2 max-sm:text-xs"
          >
            <TrashIcon />
            <span className="sm:hidden">Remove</span>
          </button>
        ) : (
          <span className="max-sm:hidden" />
        )}
      </div>
      {problem && (
        <p id={`${id}-problem`} className="text-xs text-destructive">
          {/* Some come from the contract without a full stop ("Use a number"): one is added. */}
          {sentence(problem)}
        </p>
      )}
    </div>
  );
}

/**
 * What an email's ⋯ menu says under Fields: how many of its own it has (one with an Account
 * field's key is the Account's), and, with none, whether its Account's are there.
 */
export function detailsHint(
  schema: Record<string, unknown>,
  sample: Record<string, unknown>,
  accountFields?: AccountFields,
) {
  const theirs = new Set((accountFields?.fields ?? []).map((field) => field.key));
  const details = detailsOf(schema, sample).filter((detail) => !theirs.has(detail.key)).length;
  if (details === 0) {
    return theirs.size > 0
      ? `None of its own yet, but it has ${accountFields?.account ?? ""}'s fields`
      : "Fields this email uses, such as a first name";
  }
  return `${String(details)} ${details === 1 ? "field" : "fields"} this email uses`;
}

/** What the ⋯ menu opens. */
type EmailDialog = "details" | "app" | "rename" | "save" | "export" | "delete";

/**
 * The email's "⋯", for everything but sending and publishing: its Details, what
 * changed since it went live (`changes`: compare, go back, History), Send from your app, Rename,
 * Save as template (its design, text and personal details, for New email's gallery), Add a
 * language, Export HTML
 * and Delete (docs/adr/0064). Viewers see what they can't change too, read-only.
 */
export function EmailMenu({
  workspaceId,
  template,
  changes,
  language,
}: {
  workspaceId: string;
  template: Template;
  /** The menu items for this email's changes, given `close`. */
  changes?: (close: () => void) => ReactNode;
  /**
   * "Add a language…" (docs/adr/0119): opens the page's dialog, or greyed, says why this email
   * can't take one (`refused`).
   */
  language?: { add: () => void; refused?: string };
}) {
  const role = useRole(workspaceId);
  const isManager = useIsManager(workspaceId);
  const developer = useDeveloperDetails();
  const appSends = useAppSends(workspaceId);
  const account = useQuery(accountFieldsQuery(workspaceId));
  const drafts = useQuery(draftsQuery(workspaceId));
  // Live once a publish included it (docs/adr/0053).
  const live =
    drafts.data !== undefined && !drafts.data.changes.added.includes(`templates/${template.key}`);
  const cantDelete =
    template.source === "code"
      ? "Your developers manage this email"
      : template.common
        ? `${template.common.account} sends this email here: only they can remove it`
        : live && !isManager
          ? "It's live: a Manager can delete it"
          : undefined;
  const workspaces = useQuery(workspacesQuery);
  const membership = workspaces.data?.workspaces.find((w) => w.workspaceId === workspaceId);
  // An Account's Owners and Admins may put it in every Workspace's gallery (docs/adr/0060).
  const accounts = useQuery({ ...accountsQuery, enabled: Boolean(membership?.accountRole) });
  const accountName = accounts.data?.accounts.find(
    (a) => a.accountId === membership?.accountId,
  )?.name;
  const [forAll, setForAll] = useState(false);
  const [open, setOpen] = useState<EmailDialog>();
  const [saved, setSaved] = useState<{ name: string; forAll: boolean }>();
  if (role === undefined) return null;
  const viewer = role === "viewer";
  return (
    <>
      <Menu
        label="More for this email"
        align="end"
        trigger={<MoreIcon />}
        triggerClassName="size-8 border text-foreground"
      >
        {(close) => (
          <>
            <MenuItem
              icon={<IdCardIcon />}
              hint={detailsHint(template.schema, template.sample, account.data)}
              onSelect={() => {
                close();
                setOpen("details");
              }}
            >
              Fields
            </MenuItem>
            {changes && (
              <>
                <MenuSeparator />
                {changes(close)}
              </>
            )}
            <MenuSeparator />
            {/* For developers, or whoever's app sends this workspace's emails. */}
            {(developer || appSends) && (
              <>
                <MenuItem
                  icon={<CodeIcon />}
                  hint="The one call your app makes to send it"
                  onSelect={() => {
                    close();
                    setOpen("app");
                  }}
                >
                  Send from your app
                </MenuItem>
                <MenuSeparator />
              </>
            )}
            {!viewer && (
              <>
                <MenuItem
                  icon={<PencilIcon />}
                  onSelect={() => {
                    close();
                    setOpen("rename");
                  }}
                >
                  Rename
                </MenuItem>
                <MenuItem
                  icon={<CopyIcon />}
                  hint="Start new emails from this one"
                  onSelect={() => {
                    close();
                    setOpen("save");
                  }}
                >
                  Save as template
                </MenuItem>
                {language && (
                  <MenuItem
                    icon={<GlobeIcon />}
                    hint={language.refused ?? "Write this email in another language too"}
                    disabled={language.refused !== undefined}
                    onSelect={() => {
                      close();
                      language.add();
                    }}
                  >
                    Add a language…
                  </MenuItem>
                )}
                <MenuSeparator />
              </>
            )}
            <MenuItem
              icon={<DownloadIcon />}
              hint="Download or copy it, for another tool"
              onSelect={() => {
                close();
                setOpen("export");
              }}
            >
              {developer ? "Export HTML" : "Download a copy"}
            </MenuItem>
            {!viewer && (
              <>
                <MenuSeparator />
                <MenuItem
                  icon={<TrashIcon />}
                  tone="destructive"
                  disabled={cantDelete !== undefined || drafts.data === undefined}
                  hint={cantDelete}
                  onSelect={() => {
                    close();
                    setOpen("delete");
                  }}
                >
                  Delete email
                </MenuItem>
              </>
            )}
          </>
        )}
      </Menu>
      <PersonalDetailsDialog
        workspaceId={workspaceId}
        template={template}
        open={open === "details"}
        onClose={() => setOpen(undefined)}
      />
      <SendFromAppDialog
        workspaceId={workspaceId}
        template={template}
        open={open === "app"}
        onClose={() => setOpen(undefined)}
      />
      <ExportHtmlDialog
        workspaceId={workspaceId}
        template={template}
        name={emailName(template)}
        open={open === "export"}
        onClose={() => setOpen(undefined)}
      />
      <DeleteEmailDialog
        open={open === "delete"}
        onClose={() => setOpen(undefined)}
        workspaceId={workspaceId}
        template={template}
        live={live}
      />
      <NameDialog
        open={open === "rename"}
        onClose={() => setOpen(undefined)}
        title="Rename email"
        label="Name"
        hint="Only your team sees it. Your developers' name for it stays the same."
        initial={emailName(template)}
        action="Rename"
        submit={async (name) => {
          await call(
            api(workspaceId).v1.templates[":key"].name.$put({
              param: { key: template.key },
              json: { name },
            }),
          );
          await queries.invalidateQueries({ queryKey: queryKeys.templates(workspaceId) });
        }}
      />
      <NameDialog
        open={open === "save"}
        onClose={() => setOpen(undefined)}
        title="Save as template"
        label="Name"
        description="It's saved as it is now: its design, text and fields. New email offers it under Your templates."
        initial={emailName(template)}
        action="Save template"
        submit={async (name) => {
          const everywhere = Boolean(membership?.accountRole) && forAll;
          await call(
            api(workspaceId).v1.starters.$post({
              json: { name, template: template.key, forAllWorkspaces: everywhere },
            }),
          );
          await queries.invalidateQueries({ queryKey: queryKeys.everyWorkspaceStarters() });
          if (membership && everywhere) {
            await queries.invalidateQueries({
              queryKey: queryKeys.accountStarters(membership.accountId),
            });
          }
          setSaved({ name, forAll: everywhere });
          setForAll(false);
        }}
      >
        {membership?.accountRole && (
          <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={forAll}
              onChange={(event) => setForAll(event.target.checked)}
            />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">Save as template for all workspaces</span>
              <span className="text-xs text-muted-foreground">
                Every workspace{accountName ? ` in ${accountName}` : ""} can start new emails from
                it.
              </span>
            </span>
          </label>
        )}
      </NameDialog>
      {saved && (
        <Toast
          tone="success"
          role="status"
          title={`Saved "${saved.name}" as a template.`}
          onDismiss={() => setSaved(undefined)}
        >
          <p className="mt-1 text-xs text-muted-foreground">
            {saved.forAll
              ? "Every workspace finds it under New email."
              : "Find it under New email, in Your templates."}
          </p>
        </Toast>
      )}
    </>
  );
}

/**
 * Delete email's confirmation: it says whether the email is live, and what that means for the
 * app that sends it. Deleted, it's gone from Emails, and the page goes back there.
 */
function DeleteEmailDialog({
  open,
  onClose,
  workspaceId,
  template,
  live,
}: {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  template: Template;
  live: boolean;
}) {
  const navigate = useNavigate();
  const name = emailName(template);
  const { discard } = useSaving();
  const run = useMutation({
    mutationFn: () =>
      call(api(workspaceId).v1.templates[":key"].$delete({ param: { key: template.key } })),
    onSuccess: async () => {
      // Its edits not stored yet have nowhere to go: they'd fail for good, and hold Publish back.
      discard(emailFields(template.key));
      onClose();
      await navigate({ to: "/w/$workspaceId", params: { workspaceId } });
      await Promise.all([
        queries.invalidateQueries({ queryKey: queryKeys.templates(workspaceId) }),
        queries.invalidateQueries({ queryKey: queryKeys.drafts(workspaceId) }),
      ]);
    },
  });
  useEffect(() => {
    if (open) run.reset();
  }, [open]);
  return (
    <Dialog open={open} onClose={onClose} title={`Delete “${name}”?`}>
      <DialogBody>
        {live ? (
          <div className="flex flex-col gap-2 text-sm">
            <p>
              <span className="font-medium">This email is live.</span> It keeps going out until the
              next time you publish anything here; after that, it's gone and your app can't send it
              any more.
            </p>
            <p className="text-muted-foreground">
              Its design and text are deleted now. Your earlier versions keep a copy.
            </p>
          </div>
        ) : (
          <p className="text-sm">
            It has never been published, so nobody gets it. Its design and text are deleted for
            good.
          </p>
        )}
        {run.error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {run.error.message}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="destructive" disabled={run.isPending} onClick={() => run.mutate()}>
          <TrashIcon />
          {run.isPending ? "Deleting…" : "Delete email"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * An email's name as its page's title: a click makes it a field with the name selected, ready to
 * type over; Enter or a click elsewhere renames it, Escape leaves it as it was.
 */
export function RenameTitle({
  workspaceId,
  template,
  name,
}: {
  workspaceId: string;
  template: string;
  name: string;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const field = useRef<HTMLInputElement>(null);
  const rename = useMutation({
    mutationFn: async (next: string) => {
      await call(
        api(workspaceId).v1.templates[":key"].name.$put({
          param: { key: template },
          json: { name: next },
        }),
      );
      await queries.invalidateQueries({ queryKey: queryKeys.templates(workspaceId) });
    },
    onSuccess: () => setEditing(false),
  });
  useEffect(() => {
    if (editing) field.current?.select();
  }, [editing]);
  if (!editing) {
    return (
      <button
        type="button"
        title="Rename"
        onClick={() => {
          setValue(name);
          rename.reset();
          setEditing(true);
        }}
        className="relative -mx-1.5 cursor-text rounded-md px-1.5 text-left pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2 [font:inherit] tracking-[inherit] break-words outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/70"
      >
        {name}
      </button>
    );
  }
  const done = () => {
    const next = value.trim();
    if (!next || next === name) setEditing(false);
    else if (!rename.isPending) rename.mutate(next);
  };
  return (
    <>
      <input
        ref={field}
        aria-label="Email name"
        value={value}
        maxLength={100}
        disabled={rename.isPending}
        onChange={(event) => setValue(event.target.value)}
        onBlur={done}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            done();
          }
          if (event.key === "Escape") setEditing(false);
        }}
        // A ring, not a border: the title's row keeps its height, and nothing under it moves.
        className="-mx-1.5 w-96 max-w-[calc(100%+0.75rem)] rounded-md bg-background px-1.5 [font:inherit] tracking-[inherit] ring-1 ring-ring/50 outline-none focus-visible:ring-3 focus-visible:ring-ring/70"
      />
      {rename.error && (
        <span
          role="alert"
          className="mt-1 block text-sm font-normal tracking-normal text-destructive"
        >
          {rename.error.message}
        </span>
      )}
    </>
  );
}

/** A dialog asking for one name, for Rename and Save as template. */
export function NameDialog({
  open,
  onClose,
  title,
  label,
  hint,
  description,
  initial,
  action,
  submit,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  label: string;
  /** Help about the name, in an "i" beside its label. */
  hint?: string;
  /** What the dialog's action does, under its title. */
  description?: string;
  initial: string;
  action: string;
  submit: (name: string) => Promise<void>;
  /** More to choose, under the name. */
  children?: ReactNode;
}) {
  const id = useId();
  const [name, setName] = useState(initial);
  useEffect(() => {
    if (open) setName(initial);
  }, [open]);
  const run = useMutation({
    mutationFn: () => submit(name.trim()),
    onSuccess: onClose,
  });
  useEffect(() => {
    if (open) run.reset();
  }, [open]);
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (name.trim() && !run.isPending) run.mutate();
  }
  return (
    <Dialog open={open} onClose={onClose} title={title} description={description}>
      <form onSubmit={onSubmit}>
        <DialogBody>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <Label htmlFor={id}>{label}</Label>
              {hint && (
                <InfoTip about={label} id={`${id}-hint`} side="beside">
                  {hint}
                </InfoTip>
              )}
            </div>
            <Input
              id={id}
              aria-describedby={hint ? `${id}-hint` : undefined}
              data-autofocus
              value={name}
              maxLength={100}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {children}
          {run.error && (
            <p role="alert" className={cn("mt-3 text-sm text-destructive")}>
              {run.error.message}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!name.trim() || run.isPending}>
            {run.isPending ? "Saving…" : action}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
