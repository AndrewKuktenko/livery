import {
  DEFAULT_LOCALE,
  elementOfSlot,
  PLAIN_TEXT_SLOT,
  SlotName,
  type ListVariable,
  type ResolvedSlots,
  type ResolvedValue,
  type ThemeField,
} from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import {
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { EmailFrame } from "@/components/email-frame";
import { LoadFailed } from "@/components/load-failed";
import { ChevronRightIcon, EyeIcon, HistoryIcon, ResetIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label } from "@/components/ui/input";
import { MenuItem } from "@/components/ui/popover";
import {
  chipText,
  DetailAdderProvider,
  fieldToken,
  lineInWords,
  setVariableNames,
  valueAt,
  variableName,
  VariablePicker,
} from "@/components/variable-picker";
import {
  accountFieldSample,
  setAccountFields,
  withAccountFieldKeys,
  withAccountFieldNames,
} from "../account-fields.ts";
import { dateFields, detailNames } from "../details.ts";
import {
  accountWritesLanguages,
  emailLanguages,
  isLanguage,
  languageName,
  stillInEnglish,
  stillInEnglishNote,
  syncedSections,
} from "../languages.ts";
import { useDetailAdder } from "./add-detail.ts";
import { EmailMenu, emailName, RenameTitle } from "./email-details.tsx";
import { AddLanguageDialog, LanguageSwitcher, RemoveLanguageDialog } from "./language-switcher.tsx";
import { SendButton } from "./email-send.tsx";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import {
  accountFieldsQuery,
  bodyDesignQuery,
  detailsQuery,
  draftsQuery,
  livePreviewQuery,
  previewQuery,
  draftStatusQuery,
  layoutQuery,
  queryKeys,
  sectionsQuery,
  slotsQuery,
  templatesQuery,
  themeQuery,
  useCanEdit,
  useIsManager,
  useRole,
} from "../data.ts";
import type { DesignerState } from "../designer/designer.tsx";
import { plainText } from "../designer/model.ts";
import type { InsertTarget } from "../designer/rich-text.tsx";
import { queries } from "../queries.tsx";
import { useDeveloperDetails } from "../developer-mode.ts";
import { useAutosave, useSaving } from "../saving.tsx";
import { EmailHistory } from "./email-history.tsx";
import { CommonCopyBar } from "./common-copy.tsx";
import { emailPart, PartRequests, PublishPartButton, usePartChanges } from "./email-publish.tsx";
import {
  lossInWords,
  offerUndo,
  snapshotOf,
  writeBack,
  type DraftSnapshot,
} from "../discard-undo.ts";
import { Toast } from "@/components/ui/toast";
import { schemaLists, templateVariables } from "../variables.ts";
import { detailKeys, detailSample, setWorkspaceDetails } from "../workspace-details.ts";
import { ManagedField } from "./managed-field.tsx";
import { PageHeader } from "./page-header.tsx";
import { PreviewPane, SendTestAction } from "./preview-pane.tsx";
import { changedPaths, countChanges, DiffView, isLookAndFeel } from "./version-diff.tsx";
import { templateTitle } from "./template-title.ts";
import { inWords, useEmailNames } from "./check-list.tsx";
import { EmailDesigner, resolvedIn, startingDesign, type StartFrom } from "./template-body.tsx";
import { PlainTextPart } from "./plain-text.tsx";
// The rich editor loads with the first page that shows one, not with every page.
import { ChipLineField, RichTextField } from "../designer/rich-text-loader.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/templates/$key");

/**
 * Where a link to an email's page points (`?block=` or `?field=`, from "Ready to send?"): a block
 * of its design to select, or the subject or preview text to put the cursor in. The page takes
 * it once, then drops it from the address.
 */
export interface TemplateFocus {
  block?: string;
  field?: "subject" | "preheader";
  /** In `block`, the link to open: its address, and its words when there's more than one. */
  link?: string;
  linkText?: string;
}

/**
 * The email page's address: where to put the cursor, once, and the language the email is shown
 * and edited in (`?language=fr`, docs/adr/0119), absent for English.
 */
export interface TemplateSearch extends TemplateFocus {
  language?: string;
}

/** The autosave field of one Slot, in one locale. */
function slotField(template: string, locale: string, slot: string): string {
  return `slot/${template}/${locale}/${slot}`;
}

/** The Slots every Template's email has a place for: subject, preview text and body. */
const STANDARD_SLOTS = ["subject", "preheader", "body"];

/** What an empty Preview text field says: what to write there, in place of a starting value. */
const PREVIEW_TEXT_PLACEHOLDER = "Write the line inboxes show after the subject";

/** What each standard Slot is called, and what it's for. */
const SLOT_LABELS: Record<string, { label: string; hint?: string }> = {
  subject: { label: "Subject" },
  preheader: {
    label: "Preview text",
    hint: "The line inboxes show after the subject. Left empty, they show the email's first words.",
  },
  body: { label: "Body" },
};

/**
 * One Template's text (its subject, preview text and its Body design), with its live preview, in
 * one language at a time: English, or the one the address names (docs/adr/0119). An email with
 * English alone shows no language; "Add a language…" in its ⋯ is where a second one starts.
 */
export function TemplatePage() {
  const { workspaceId, key } = route.useParams();
  const { block, field, link, linkText, language } = route.useSearch();
  const navigate = route.useNavigate();
  const manager = useIsManager(workspaceId);
  const focus: TemplateFocus = {
    ...(block && { block }),
    ...(field && { field }),
    ...(link && { link }),
    ...(linkText && { linkText }),
  };
  const focused = () =>
    void navigate({
      search: (previous) => ({
        ...previous,
        block: undefined,
        field: undefined,
        link: undefined,
        linkText: undefined,
      }),
      replace: true,
    });
  // Checked here too: the router hands on what the address says beside what it validated, so a
  // `language` that isn't one would otherwise arrive as it was typed.
  const locale = isLanguage(language) ? language : DEFAULT_LOCALE;
  const templates = useQuery(templatesQuery(workspaceId));
  const template = templates.data?.templates.find((t) => t.key === key);
  // The languages this email has: those its texts are written in, and the one open.
  const slots = useQuery(slotsQuery(workspaceId, key));
  // And those of the Saved sections it keeps in sync: a French footer goes to French readers.
  const savedSections = useQuery(sectionsQuery(workspaceId));
  const storedDesign = useQuery(bodyDesignQuery(workspaceId, key));
  const synced = syncedSections(storedDesign.data?.design, savedSections.data?.sections);
  const syncedLocales = synced.flatMap((section) => section.locales);
  // A copy of a common email (docs/adr/0122): its Account writes its languages, so none is added
  // here, and one the Account's email has isn't removed here (its Locked text couldn't be).
  const common = template?.common;
  const addRefused = common ? accountWritesLanguages(common.account) : undefined;
  // They are the copy's languages whether it has text in them or not: a version the Workspace
  // made its own before the Account wrote French has none, and is the Workspace's to write.
  const theirLanguages = common?.languages ?? [];
  const languages = emailLanguages(slots.data, locale, [...syncedLocales, ...theirLanguages]);
  const [addingLanguage, setAddingLanguage] = useState(false);
  const openIn = (next: string) =>
    void navigate({
      search: (previous) => ({
        ...previous,
        language: next === DEFAULT_LOCALE ? undefined : next,
      }),
    });
  // The open language's own texts in this email: what "Remove French…" takes out, as drafts.
  const ownIn = Object.entries(slots.data?.locales[locale] ?? {})
    .filter(([, value]) => value.locale === locale && value.source === "workspace")
    .map(([slot]) => slot);
  const [removingLanguage, setRemovingLanguage] = useState(false);
  const { flushAll } = useSaving();
  const removeLanguage = useMutation({
    mutationFn: async () => {
      // An edit still on its way would otherwise land after its text is removed.
      await flushAll();
      const endpoint = api(workspaceId).v1.templates[":key"].slots[":slot"][":locale"];
      for (const slot of ownIn) await call(endpoint.$delete({ param: { key, slot, locale } }));
    },
    onSuccess: () => {
      setRemovingLanguage(false);
      openIn(DEFAULT_LOCALE);
    },
    // Whether it finished or stopped midway: the page shows the text that's left, not what
    // was there (a second try removes the rest).
    onSettled: async () => {
      await Promise.all([
        queries.invalidateQueries({ queryKey: queryKeys.slots(workspaceId, key) }),
        queries.invalidateQueries({ queryKey: queryKeys.preview(workspaceId, key) }),
        queries.invalidateQueries({ queryKey: queryKeys.drafts(workspaceId) }),
      ]);
      // The editors start again, from the text that's left.
      setRevision((n) => n + 1);
    },
  });
  const bodyDesign = useQuery(bodyDesignQuery(workspaceId, key));
  const canEdit = useCanEdit(workspaceId);
  // The shell's query: the designer starts once the Workspace's details are in, custom fields
  // included, so its picker offers them and chips show them. Set here too, before the email's
  // editors render: the shell's own render may come after this page's when they arrive.
  const details = useQuery(detailsQuery(workspaceId));
  setWorkspaceDetails(details.data);
  // The Account's fields, which every email has beside its own: the designer starts once they're
  // in too, so its pickers offer them in their own group and chips show their examples.
  const account = useQuery(accountFieldsQuery(workspaceId));
  setAccountFields(account.data);
  useEffect(() => {
    setAccountFields(account.data);
    return () => setAccountFields(undefined);
  }, [account.data]);
  const detailsIn = (details.isSuccess || details.isError) && !account.isPending;
  // Bumped by "Discard changes": the editors start again from what's stored.
  const [revision, setRevision] = useState(0);
  // The designer takes the page's width, with the preview inside it.
  // A design shown but not stored yet (Visual designer just chosen) counts too.
  const [starting, setStarting] = useState(false);
  // What the designer starts from couldn't be read: the preview shows beside what went wrong.
  const [unread, setUnread] = useState(false);
  // While the email loads it counts as well: every email opens in the designer (ADR 0049), so
  // the page keeps one width from the start and the header's buttons stay where they are.
  const designing = Boolean(bodyDesign.data?.design) || starting || !(unread || bodyDesign.isError);
  // The picker and the chips call each field by the name it was given: this email's and its
  // Account's, while it's open, and nobody's once it isn't (another page, another Workspace).
  const names = useMemo(
    () => withAccountFieldNames(detailNames(template?.schema ?? {}), account.data),
    [template?.schema, account.data],
  );
  const dates = useMemo(() => dateFields(template?.schema ?? {}), [template?.schema]);
  setVariableNames(names, dates);
  useEffect(() => {
    setVariableNames(names, dates);
    return () => setVariableNames(new Map());
  }, [names, dates]);
  // "Add a detail…" in Insert personal info, where this email's details are the editor's to add.
  const addDetail = useDetailAdder(
    workspaceId,
    canEdit && template?.source !== "code" ? template : undefined,
  );
  const name = template ? emailName(template) : templateTitle(key);
  const part = emailPart(key, name);
  const changes = useEmailChanges({
    workspaceId,
    template: key,
    name,
    locale,
    onReset: () => setRevision((n) => n + 1),
  });

  if (templates.error && !templates.data) {
    return (
      <LoadFailed
        what="this email"
        error={templates.error}
        onRetry={() => void templates.refetch()}
      />
    );
  }
  if (templates.data && !template) return <NoSuchEmail workspaceId={workspaceId} />;

  return (
    <DetailAdderProvider add={addDetail}>
      {/* Without them the email still opens; Insert a field lacks the Account's until they load. */}
      {account.error && !account.data && (
        <LoadFailed
          what="your account's fields"
          error={account.error}
          onRetry={() => void account.refetch()}
          className="mb-6"
        />
      )}
      <div
        className={cn(
          "grid gap-8",
          !designing && "min-[1080px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]",
        )}
      >
        <div className="min-w-0">
          <PageHeader
            className="max-sm:mb-10"
            title={name}
            titleAs={
              canEdit && template ? (
                <RenameTitle workspaceId={workspaceId} template={key} name={name} />
              ) : undefined
            }
            description={
              !canEdit
                ? "You can look at this email and send yourself a test."
                : manager
                  ? "Edits save as drafts as you type. Publish to make them live."
                  : "Edits save as drafts as you type. A Manager publishes them to make them live."
            }
            actions={
              // The row comes whole, once the email is in: no button moves aside for a later one.
              <>
                {template && (
                  <SendTestAction workspaceId={workspaceId} template={key} locale={locale} />
                )}
                {template && (
                  <SendButton
                    workspaceId={workspaceId}
                    template={template}
                    name={name}
                    // The languages it has text in: one just added has nothing to send yet.
                    languages={emailLanguages(slots.data, DEFAULT_LOCALE, syncedLocales)}
                    language={locale}
                  />
                )}
                {template && (
                  <EmailMenu
                    workspaceId={workspaceId}
                    template={template}
                    changes={changes.items}
                    language={{
                      add: () => setAddingLanguage(true),
                      ...(addRefused && { refused: addRefused }),
                    }}
                  />
                )}
                {/* The page's one action: this email alone goes live (docs/adr/0053). */}
                <PublishPartButton workspaceId={workspaceId} part={part} />
              </>
            }
          />
          {changes.dialogs}
          <AddLanguageDialog
            open={addingLanguage}
            has={languages}
            onClose={() => setAddingLanguage(false)}
            onAdd={(added) => {
              setAddingLanguage(false);
              openIn(added);
            }}
          />
          <RemoveLanguageDialog
            open={removingLanguage}
            locale={locale}
            keeps={synced
              .filter((section) => section.locales.includes(locale))
              .map((section) => section.name)}
            pending={removeLanguage.isPending}
            error={removeLanguage.error?.message}
            onClose={() => setRemovingLanguage(false)}
            onRemove={() => removeLanguage.mutate()}
          />
          <PartRequests workspaceId={workspaceId} part={part} />
          {template?.common && (
            <CommonCopyBar
              workspaceId={workspaceId}
              template={template}
              onReplaced={() => setRevision((n) => n + 1)}
              locale={locale}
              // The languages it has text in and the Account's email doesn't: going back to
              // theirs takes that text away.
              otherLanguages={emailLanguages(slots.data, DEFAULT_LOCALE)
                .slice(1)
                .filter((each) => !theirLanguages.includes(each))
                .map(languageName)}
            />
          )}
          {template && detailsIn && (
            <TemplateSlots
              // A different Template or Workspace starts a fresh editor.
              key={`${workspaceId}/${key}/${String(revision)}`}
              workspaceId={workspaceId}
              template={key}
              locale={locale}
              variables={withAccountFieldKeys(
                templateVariables(template.schema, detailKeys()),
                account.data,
              )}
              lists={schemaLists(template.schema)}
              schema={template.schema}
              sample={template.sample}
              onStarting={setStarting}
              onUnread={setUnread}
              focus={focus}
              onFocused={focused}
              // Only once the email has a second language: one-language emails show none.
              languageSwitcher={
                languages.length > 1
                  ? (state) => (
                      <LanguageSwitcher
                        languages={languages}
                        current={locale}
                        // Each other language: how much of it still reads in English.
                        notes={Object.fromEntries(
                          languages.map((each) => [
                            each,
                            stillInEnglishNote(
                              stillInEnglish({
                                slots: slots.data,
                                state,
                                locale: each,
                                locked: template.common?.locked,
                              }),
                            ),
                          ]),
                        )}
                        onPick={openIn}
                        onAdd={canEdit ? () => setAddingLanguage(true) : undefined}
                        addRefused={addRefused}
                        // Only with text of its own to remove, for who may change it, and
                        // never a language the Account wrote its email in.
                        onRemove={
                          canEdit && ownIn.length > 0 && !theirLanguages.includes(locale)
                            ? () => {
                                removeLanguage.reset();
                                setRemovingLanguage(true);
                              }
                            : undefined
                        }
                      />
                    )
                  : undefined
              }
            />
          )}
          {template && (
            <TemplateSettings
              workspaceId={workspaceId}
              template={key}
              critical={template.critical}
            />
          )}
        </div>
        {!designing && <PreviewPane workspaceId={workspaceId} template={key} locale={locale} />}
      </div>
    </DetailAdderProvider>
  );
}

/** An email that isn't in the Workspace: deleted, or a link that was never right. */
function NoSuchEmail({ workspaceId }: { workspaceId: string }) {
  return (
    <div className="flex max-w-xl flex-col items-start gap-2 rounded-lg border border-dashed px-5 py-6">
      <h1 className="text-lg font-semibold tracking-tight">This email isn't here</h1>
      <p className="text-sm text-muted-foreground">
        It may have been deleted, or the link is wrong. Your emails are all on Emails.
      </p>
      <Link
        to="/w/$workspaceId"
        params={{ workspaceId }}
        className="text-sm font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
      >
        Go to Emails
      </Link>
    </div>
  );
}

/** What the email's changes items open. */
type ChangesDialog = "compare" | "discard" | "history";

/**
 * The email's changes, as items of its ⋯ menu: see what changed (compare with live), go back to
 * the live version (discard), and its History (compare, go back), with the dialogs they open.
 * The count is the one the header and Publish show. Undo and Redo stay with the edits themselves.
 */
function useEmailChanges({
  workspaceId,
  template,
  name,
  locale,
  onReset,
}: {
  workspaceId: string;
  template: string;
  name: string;
  locale: string;
  onReset: () => void;
}): { items: (close: () => void) => ReactNode; dialogs: ReactNode } {
  const [open, setOpen] = useState<ChangesDialog>();
  const canDiscard = useIsManager(workspaceId);
  const drafts = useQuery(draftsQuery(workspaceId));
  // This email is live once a publish included it (docs/adr/0053), whatever else is.
  const live =
    drafts.data !== undefined &&
    Object.hasOwn(drafts.data.values, `templates/${template}`) &&
    !drafts.data.changes.added.includes(`templates/${template}`);
  const mine = usePartChanges(workspaceId, emailPart(template, name));
  const counted = `${String(mine)} ${mine === 1 ? "change" : "changes"} not live yet`;
  const why = !live
    ? "Not live yet"
    : mine === 0
      ? "Nothing changed since it went live"
      : undefined;
  const items = (close: () => void) => (
    <>
      <MenuItem
        icon={<EyeIcon />}
        disabled={why !== undefined}
        hint={why ?? counted}
        onSelect={() => {
          close();
          setOpen("compare");
        }}
      >
        See what changed
      </MenuItem>
      {canDiscard && (
        <MenuItem
          icon={<ResetIcon />}
          disabled={why !== undefined}
          hint={why ?? `Undoes ${counted}`}
          onSelect={() => {
            close();
            setOpen("discard");
          }}
        >
          Go back to the live version
        </MenuItem>
      )}
      <MenuItem
        icon={<HistoryIcon />}
        hint="Each time it was published: compare, or go back to one"
        onSelect={() => {
          close();
          setOpen("history");
        }}
      >
        History
      </MenuItem>
    </>
  );
  const dialogs = (
    <>
      <DiscardChanges
        workspaceId={workspaceId}
        template={template}
        locale={locale}
        open={open === "compare" || open === "discard" ? open : undefined}
        onClose={() => setOpen(undefined)}
        onDiscarded={onReset}
      />
      <EmailHistory
        workspaceId={workspaceId}
        template={template}
        name={name}
        open={open === "history"}
        onClose={() => setOpen(undefined)}
        onWentBack={onReset}
      />
    </>
  );
  return { items, dialogs };
}

/**
 * "Discard changes": this Template's drafts (its text and Body design, in every language) go
 * back to what's live. Managers, while it has unpublished changes.
 */
function DiscardChanges({
  workspaceId,
  template,
  locale,
  open,
  onClose,
  onDiscarded,
}: {
  workspaceId: string;
  template: string;
  locale: string;
  open: "compare" | "discard" | undefined;
  onClose: () => void;
  onDiscarded: () => void;
}) {
  const drafts = useQuery(draftsQuery(workspaceId));
  const name = useEmailNames(workspaceId)(template);
  const comparing = open === "compare";
  const status = useQuery(draftStatusQuery(workspaceId));
  const { flushAll } = useSaving();
  const asking = open === "discard";
  // What the last discard set back, for its Undo, while its toast shows.
  const [undo, setUndo] = useState<{ snapshot: DraftSnapshot; at: number }>();
  const discard = useMutation({
    mutationFn: async () => {
      // An edit still on its way would otherwise land after the discard.
      await flushAll();
      const latest = await queries.fetchQuery({ ...draftsQuery(workspaceId), staleTime: 0 });
      const snapshot = snapshotOf(latest, template);
      await call(
        api(workspaceId).v1.templates[":key"].discard.$post({ param: { key: template }, json: {} }),
      );
      return snapshot;
    },
    onSuccess: async (snapshot) => {
      onClose();
      setUndo({ snapshot, at: Date.now() });
      await refresh();
      onDiscarded();
    },
  });
  const restore = useMutation({
    mutationFn: (snapshot: DraftSnapshot) => writeBack(workspaceId, snapshot),
    onSettled: async () => {
      setUndo(undefined);
      await refresh();
      onDiscarded();
    },
  });
  // The toast's Undo lasts about 30 seconds.
  useEffect(() => {
    const timer = undo ? setTimeout(() => setUndo(undefined), 30_000) : undefined;
    return () => clearTimeout(timer);
  }, [undo]);
  // While it shows, the designer's Undo brings the changes back too.
  const restoreRef = useRef(restore.mutate);
  restoreRef.current = restore.mutate;
  useEffect(() => {
    if (!undo || undo.snapshot.length === 0) return undefined;
    offerUndo(workspaceId, template, () => restoreRef.current(undo.snapshot));
    return () => offerUndo(workspaceId, template, undefined);
  }, [undo, workspaceId, template]);
  async function refresh() {
    await Promise.all([
      queries.invalidateQueries({ queryKey: queryKeys.slots(workspaceId, template) }),
      queries.invalidateQueries({ queryKey: queryKeys.bodyDesign(workspaceId, template) }),
      queries.invalidateQueries({ queryKey: queryKeys.preview(workspaceId, template) }),
      queries.invalidateQueries({ queryKey: queryKeys.drafts(workspaceId) }),
      queries.invalidateQueries({ queryKey: queryKeys.draftStatus(workspaceId) }),
    ]);
  }
  if (!drafts.data || status.data?.publishedVersion == null) return null;
  const mine = changedPaths(drafts.data.changes).filter((path) =>
    path.startsWith(`templates/${template}/`),
  );
  const count = countChanges(drafts.data.changes, mine);
  return (
    <>
      <Dialog
        open={comparing}
        onClose={() => onClose()}
        title="Your draft beside what recipients get now"
        description={`${name}: what recipients get now, beside your draft, then each change. Brand changes aren't shown here.`}
        className="w-[min(72rem,calc(100vw-2rem))]"
      >
        <DialogBody>
          <SideBySide workspaceId={workspaceId} template={template} locale={locale} />
          <DiffView
            diff={drafts.data.changes}
            writers={drafts.data.writers}
            only={(path) => path.startsWith(`templates/${template}/`)}
            empty="Nothing waiting to publish in this email."
          />
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => onClose()}>Done</Button>
        </DialogFooter>
      </Dialog>
      {undo && (
        <Toast
          tone="success"
          role="status"
          title="Back to the live version"
          onDismiss={() => setUndo(undefined)}
        >
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={restore.isPending || undo.snapshot.length === 0}
              onClick={() => restore.mutate(undo.snapshot)}
            >
              {restore.isPending ? "Bringing them back…" : "Undo"}
            </Button>
            <span className="text-xs text-muted-foreground">
              Brings back the {undo.snapshot.length === 1 ? "change" : "changes"} you dropped.
            </span>
          </div>
        </Toast>
      )}
      {restore.error && (
        <p role="alert" className="text-xs text-destructive">
          Couldn't bring them all back: {restore.error.message}
        </p>
      )}
      <Dialog
        open={asking}
        onClose={() => onClose()}
        title="Go back to the live version?"
        // Said only when there's a Brand change it might be mistaken to undo too.
        description={
          changedPaths(drafts.data.changes).some(isLookAndFeel)
            ? "Changes to Brand aren't undone here."
            : undefined
        }
      >
        <DialogBody>
          <p className="text-sm">
            Undo {count === 1 ? "the 1" : `all ${String(count)}`} unpublished{" "}
            {count === 1 ? "change" : "changes"} to {name}.
          </p>
          <p className="mt-2 text-sm">
            <span className="font-medium">You'll lose:</span> {lossInWords(drafts.data, template)}.
            For 30 seconds after, Undo brings them back.
          </p>
          {discard.error && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {discard.error.message}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onClose()}>
            Keep them
          </Button>
          <Button
            variant="destructive"
            data-autofocus
            disabled={discard.isPending}
            onClick={() => discard.mutate()}
          >
            {discard.isPending ? "Going back…" : "Go back to the live version"}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

/** The live email and the draft, side by side, in this language. */
function SideBySide({
  workspaceId,
  template,
  locale,
}: {
  workspaceId: string;
  template: string;
  locale: string;
}) {
  const live = useQuery(livePreviewQuery(workspaceId, template, locale));
  const draft = useQuery(previewQuery(workspaceId, template, locale));
  const sides = [
    ["Live now", live],
    ["Your draft", draft],
  ] as const;
  return (
    <div className="mb-5 grid gap-4 sm:grid-cols-2">
      {sides.map(([title, query]) => (
        <section key={title} aria-label={title} className="flex min-w-0 flex-col gap-1.5">
          <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
          <div className="overflow-hidden rounded-lg border bg-canvas p-2">
            {query.data ? (
              <EmailFrame title={`${title}: the email`} html={query.data.html} />
            ) : (
              <p className="p-4 text-sm text-muted-foreground">
                {query.error ? `Can't show it: ${inWords(query.error.message)}` : "Rendering…"}
              </p>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

/** The Template setting a Critical Template turns on, as operators read it. */
const ONLY_PEOPLE = "Only people can publish this email, not AI assistants or scripts";

/**
 * What's set once per Template, folded away, for developers (with developer details on): its
 * key, whether it's Critical, and adding a text field (a Slot) for the Layout to place.
 */
function TemplateSettings({
  workspaceId,
  template,
  critical,
}: {
  workspaceId: string;
  template: string;
  critical: boolean;
}) {
  const developer = useDeveloperDetails();
  // Who may publish it, its name in code and more text fields are all developers' settings.
  if (!developer) return null;
  return (
    <details className="group mt-6 rounded-lg border bg-background shadow-xs">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-3 text-sm font-medium outline-none select-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/70 [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon className="text-muted-foreground transition-transform group-open:rotate-90" />
        <span className="shrink-0 whitespace-nowrap">Email settings</span>
        <span className="font-normal text-muted-foreground">
          {critical ? "Only people can publish this email" : "Publishing"}, name in your code, more
          Slots
        </span>
      </summary>
      <div className="flex flex-col gap-6 border-t px-4 py-4">
        <p className="flex flex-wrap items-center gap-x-1.5 text-sm">
          <span className="font-medium">Name in your code</span>
          <InfoTip about="Name in your code">
            What your developers call this email when they send it.
          </InfoTip>
          <span className="font-mono text-muted-foreground">{template}</span>
        </p>
        <CriticalToggle workspaceId={workspaceId} template={template} critical={critical} />
        <AddSlotForm workspaceId={workspaceId} template={template} />
      </div>
    </details>
  );
}

/** Managers flag a Template critical here, signed in. */
function CriticalToggle({
  workspaceId,
  template,
  critical,
}: {
  workspaceId: string;
  template: string;
  critical: boolean;
}) {
  const canChange = useIsManager(workspaceId);
  const [saving, setSaving] = useState<boolean>();
  const set = useMutation({
    mutationFn: (next: boolean) =>
      call(
        api(workspaceId).v1.templates[":key"].critical.$put({
          param: { key: template },
          json: { critical: next },
        }),
      ),
    onMutate: (next) => setSaving(next),
    onSuccess: () => queries.invalidateQueries({ queryKey: queryKeys.templates(workspaceId) }),
    onSettled: () => setSaving(undefined),
  });
  return (
    <div className="flex flex-col gap-1">
      <label className="inline-flex items-start gap-2.5 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-primary"
          checked={saving ?? critical}
          disabled={!canChange || saving !== undefined}
          onChange={(event) => set.mutate(event.target.checked)}
        />
        <span>
          <span className="font-medium">{ONLY_PEOPLE}</span>
          <span className="block text-muted-foreground">
            AI assistants and scripts can draft changes and ask a Manager, but never publish them.
            Use it for emails such as a password reset.
            {!canChange && " Only Managers change it."}
          </span>
        </span>
      </label>
      {set.error && <p className="text-xs text-destructive">{set.error.message}</p>}
    </div>
  );
}

/** A Slot added here waits for a value: until then it's only in this browser's page. */
const addedSlots = new Map<string, string[]>();

function AddSlotForm({ workspaceId, template }: { workspaceId: string; template: string }) {
  const id = useId();
  const [name, setName] = useState("");
  const [added, setAdded] = useState<string>();
  const parsed = SlotName.safeParse(name);
  const problem = !name
    ? undefined
    : !parsed.success
      ? "Start with a lowercase letter; use letters, digits and _"
      : STANDARD_SLOTS.includes(name)
        ? "That text field is already there"
        : undefined;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name || problem) return;
    const key = `${workspaceId}/${template}`;
    addedSlots.set(key, [...(addedSlots.get(key) ?? []), name]);
    window.dispatchEvent(new CustomEvent("livery:slot-added", { detail: { key, slot: name } }));
    setAdded(name);
    setName("");
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={id}>Add a Slot</Label>
        <InfoTip about="Add a Slot">
          For copy the Layout places in this email beyond its subject and body, such as a footer
          note. A developer places it in the Layout with <code>{"{{ slot.<name> }}"}</code>.
        </InfoTip>
      </div>
      <div className="flex gap-2">
        <Input
          id={id}
          className="max-w-60 font-mono"
          value={name}
          placeholder="footer_note"
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" variant="outline" disabled={!name || Boolean(problem)}>
          Add
        </Button>
      </div>
      {problem && <p className="text-xs text-destructive">{problem}</p>}
      {added && (
        <p role="status" className="text-xs text-success">
          Added "{added}" above the settings. Write its text to keep it.
        </p>
      )}
    </form>
  );
}

function TemplateSlots({
  workspaceId,
  template,
  locale,
  variables,
  lists,
  schema,
  sample,
  onStarting,
  onUnread,
  focus,
  onFocused,
  languageSwitcher,
}: {
  workspaceId: string;
  template: string;
  locale: string;
  /**
   * The email's languages to switch between, beside the designer's views, given the design and
   * its text as they are now; absent with one language.
   */
  languageSwitcher?: (state: DesignerState) => ReactNode;
  /** Whether a design is shown but not stored yet: the page gives the designer its width. */
  onStarting: (starting: boolean) => void;
  /** Whether what the designer starts from couldn't be read: the page shows the preview. */
  onUnread: (unread: boolean) => void;
  /** A block to select or a field to put the cursor in, once (`TemplateFocus`). */
  focus: TemplateFocus;
  /** Called once `focus` is taken. */
  onFocused: () => void;
  variables: string[];
  /** The lists among `variables`, for the designer's repeats. */
  lists: ListVariable[];
  /** The Template's schema: whether it declares an Account field's key itself. */
  schema: Record<string, unknown>;
  /** The Template's sample payload: what the preview fills variables with. */
  sample: Record<string, unknown>;
}) {
  const slots = useQuery(slotsQuery(workspaceId, template));
  const developerDetails = useDeveloperDetails();
  // A Viewer looks and sends themselves tests: nothing here changes under them (docs/adr/0048).
  const role = useRole(workspaceId);
  const canEdit = role !== undefined && role !== "viewer";
  const bodyDesign = useQuery(bodyDesignQuery(workspaceId, template));
  const layout = useQuery(layoutQuery(workspaceId));
  const theme = useQuery(themeQuery(workspaceId));
  // A first design shown but not edited yet: shown, not stored (template-body.tsx).
  const [start, setStart] = useState<DesignerState>();
  const storedDesign = bodyDesign.data?.design;
  // One function for the designer's life, reading the latest samples: the canvas's chips.
  const samples = useRef<(path: string) => unknown>(() => undefined);
  const [chipLabel] = useState(() => (source: string) => chipText(source, samples.current));
  // Once a design is stored, the start is the design the API has. Only when it's stored: a
  // design undone back to its start (and so removed) goes back to being the start it was, set
  // while the removed design is still the one loaded.
  useEffect(() => {
    if (storedDesign) setStart(undefined);
  }, [storedDesign]);
  useEffect(() => {
    onStarting(start !== undefined && !storedDesign);
    return () => onStarting(false);
  }, [start, storedDesign]);
  // What a first design starts from besides the body text: the Layout and the Brand.
  const startFrom: StartFrom | undefined =
    layout.data && theme.data
      ? {
          layout: layout.data.mjml,
          theme: Object.fromEntries(
            Object.entries(theme.data.fields).map(([name, value]) => [name, value?.value]),
          ),
        }
      : undefined;
  // The designer is the only editor (ADR 0049): a Template with no design opens with one made
  // from its text, its logo and a footer. Nothing is stored until the first edit.
  const autoDesign =
    !start &&
    startFrom !== undefined &&
    slots.data !== undefined &&
    slots.isFetchedAfterMount &&
    bodyDesign.data !== undefined &&
    bodyDesign.isFetchedAfterMount &&
    !bodyDesign.data.design;
  useEffect(() => {
    if (autoDesign && slots.data && startFrom) setStart(startingDesign(slots.data, startFrom));
  }, [autoDesign]);
  const failed = [slots, bodyDesign, layout, theme].find((query) => query.error && !query.data);
  const unread = Boolean(failed?.error);
  useEffect(() => {
    onUnread(unread);
    return () => onUnread(false);
  }, [unread]);
  if (failed?.error) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
        <span>Couldn't load this email's text: {failed.error.message}</span>
        <Button variant="outline" size="xs" onClick={() => void failed.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (!slots.data || !slots.isFetchedAfterMount) return null;
  if (!bodyDesign.data || !bodyDesign.isFetchedAfterMount || !startFrom) return null;
  // The designer opens once on what may change: not read-only first and editable after.
  if (role === undefined) return null;
  const sampleOf = (path: string): unknown => {
    if (path.startsWith("theme.")) return theme.data?.fields[path.slice(6) as ThemeField]?.value;
    // The Account's field shows the Account's example, as the preview does (unless the email
    // declares the key itself: then its own sample, as the preview too).
    return detailSample(path) ?? accountFieldSample(path, schema) ?? valueAt(sample, path);
  };
  samples.current = sampleOf;
  // Once its first edit has stored the design, the start is the design the API has.
  const unstored = start && !bodyDesign.data.design ? start : undefined;
  const design = unstored?.design ?? bodyDesign.data.design;
  return (
    // The designer's sticky panes sit below the app header.
    <div className="flex flex-col gap-6 [--designer-top:var(--sticky-top)]">
      <div>
        <SlotsEditor
          // Each language starts its fields again, from that language's text.
          key={locale}
          workspaceId={workspaceId}
          template={template}
          locale={locale}
          resolved={slots.data}
          variables={variables}
          sampleOf={sampleOf}
          focus={focus}
          onFocused={onFocused}
          readOnly={!canEdit}
        />
      </div>
      {design && (
        <EmailDesigner
          workspaceId={workspaceId}
          template={template}
          locale={locale}
          variables={variables}
          lists={lists}
          resolved={{ ...bodyDesign.data, design, source: "workspace" }}
          slots={slots.data}
          access={canEdit ? "design" : "read"}
          unstored={unstored}
          onBackToStart={setStart}
          chipLabel={chipLabel}
          select={focus.block}
          selectLink={focus.link ? { url: focus.link, text: focus.linkText } : undefined}
          onSelected={onFocused}
          toolbarEnd={languageSwitcher}
        />
      )}
      {/* Made by itself, so it's a developer's detail, unless someone wrote this email's own. */}
      {(developerDetails ||
        resolvedIn(slots.data, locale, PLAIN_TEXT_SLOT)?.source === "workspace") && (
        <PlainTextPart
          // Each locale starts it again, from what's stored now.
          key={locale}
          workspaceId={workspaceId}
          template={template}
          locale={locale}
          resolved={resolvedIn(slots.data, locale, PLAIN_TEXT_SLOT)}
          // Written by hand in English only: another language's is made from its text.
          readOnly={!canEdit || locale !== DEFAULT_LOCALE}
        />
      )}
    </div>
  );
}

function SlotsEditor({
  workspaceId,
  template,
  locale,
  resolved,
  variables,
  sampleOf,
  focus,
  onFocused,
  readOnly,
}: {
  workspaceId: string;
  template: string;
  locale: string;
  resolved: ResolvedSlots;
  variables: string[];
  sampleOf: (path: string) => unknown;
  /** The subject or preview text to put the cursor in, once (`TemplateFocus`). */
  focus: TemplateFocus;
  onFocused: () => void;
  /** Shown, not changed: a Viewer's. */
  readOnly: boolean;
}) {
  // Element Slots are edited in the designer, and the plain text under it: never here.
  const known = Object.values(resolved.locales)
    .flatMap((slots) => Object.keys(slots))
    .filter(
      (slot) =>
        elementOfSlot(slot) === undefined &&
        !STANDARD_SLOTS.includes(slot) &&
        slot !== PLAIN_TEXT_SLOT,
    );
  const addedKey = `${workspaceId}/${template}`;
  const [extra, setExtra] = useState(() => [
    ...new Set([...known.toSorted(), ...(addedSlots.get(addedKey) ?? [])]),
  ]);
  useSlotAdded(addedKey, (slot) =>
    setExtra((current) => (current.includes(slot) ? current : [...current, slot])),
  );
  const names = [...STANDARD_SLOTS, ...extra];
  const stored = Object.fromEntries(
    names.map((slot) => {
      const value = resolvedIn(resolved, locale, slot);
      const own = value?.locale === locale && value.source === "workspace";
      return [slot, own ? value.value : ""];
    }),
  );
  const { unsaved } = useSaving();
  // An edit whose save hasn't landed yet comes back with its field (saving.tsx).
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.entries(stored).map(([slot, value]) => [
        slot,
        unsaved(slotField(template, locale, slot)) ?? value,
      ]),
    ),
  );
  // Bumped when a value changes from outside its editor (cleared, put back), to start it again.
  const [revisions, setRevisions] = useState<Record<string, number>>({});

  function field(slot: string, inline = false) {
    return (
      <SlotField
        key={slot}
        inline={inline}
        workspaceId={workspaceId}
        template={template}
        locale={locale}
        slot={slot}
        revision={revisions[slot] ?? 0}
        value={values[slot] ?? ""}
        stored={stored[slot] ?? ""}
        resolved={resolvedIn(resolved, locale, slot)}
        variables={variables}
        sampleOf={sampleOf}
        focused={focus.field === slot}
        onFocused={onFocused}
        readOnly={readOnly}
        onChange={(value) => setValues((current) => ({ ...current, [slot]: value }))}
        onReplace={(value) => {
          setValues((current) => ({ ...current, [slot]: value }));
          setRevisions((current) => ({ ...current, [slot]: (current[slot] ?? 0) + 1 }));
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-7">
      {/* A compact strip, as an inbox shows them: the email's design comes right after it. */}
      <section
        aria-label="Subject and preview text"
        className="flex flex-col gap-2 rounded-lg border bg-background px-3 py-2.5"
      >
        {field("subject", true)}
        {field("preheader", true)}
      </section>
      {extra.length > 0 && (
        <section aria-label="More text" className="flex flex-col gap-5 border-t pt-6">
          <h2 className="text-base font-semibold">More text</h2>
          {extra.map((slot) => field(slot))}
        </section>
      )}
    </div>
  );
}

/** Calls `onAdd` with each Slot the Template settings add to this Template. */
function useSlotAdded(key: string, onAdd: (slot: string) => void) {
  const latest = useRef(onAdd);
  latest.current = onAdd;
  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; slot: string }>).detail;
      if (detail.key === key) latest.current(detail.slot);
    };
    window.addEventListener("livery:slot-added", listener);
    return () => window.removeEventListener("livery:slot-added", listener);
  }, [key]);
}

/**
 * Puts the cursor in the field `id` once `when` turns true (the field may still be loading), in
 * view, then calls `done`.
 */
function useFocusWhen(when: boolean, id: string, done: (() => void) | undefined) {
  const latest = useRef(done);
  latest.current = done;
  useEffect(() => {
    if (!when) return undefined;
    let tries = 0;
    const timer = setInterval(() => {
      const field = document.getElementById(id);
      tries += 1;
      if (!field && tries < 40) return;
      clearInterval(timer);
      field?.scrollIntoView({ block: "center" });
      field?.focus();
      latest.current?.();
    }, 50);
    return () => clearInterval(timer);
  }, [when, id]);
}

function SlotField({
  workspaceId,
  template,
  locale,
  slot,
  revision,
  value,
  stored,
  resolved,
  variables,
  sampleOf,
  focused = false,
  onFocused,
  onChange,
  onReplace,
  inline = false,
  readOnly,
}: {
  workspaceId: string;
  template: string;
  locale: string;
  slot: string;
  /** Shown, not changed: a Viewer's. */
  readOnly: boolean;
  /** In the subject strip: its label beside it, its hint on hover, its picker a mark. */
  inline?: boolean;
  /** Put the cursor in it now, and say so with `onFocused`. */
  focused?: boolean;
  onFocused?: () => void;
  /** Changes when the value was replaced from outside the editor. */
  revision: number;
  value: string;
  stored: string;
  /** The value in effect, possibly from another locale in the chain. */
  resolved: (ResolvedValue & { locale: string }) | undefined;
  variables: string[];
  sampleOf: (path: string) => unknown;
  onChange: (value: string) => void;
  /** Sets the value from outside the editor (a clear, an undo). */
  onReplace: (value: string) => void;
}) {
  const id = useId();
  const statusId = useId();
  const richTarget = useRef<InsertTarget | undefined>(undefined);
  const endpoint = api(workspaceId).v1.templates[":key"].slots[":slot"][":locale"];
  const param = { key: template, slot, locale };
  const line = slot === "subject" || slot === "preheader";
  const labels = SLOT_LABELS[slot] ?? { label: variableName(slot) };
  useFocusWhen(focused, id, onFocused);

  async function refresh() {
    await Promise.all([
      queries.invalidateQueries({ queryKey: queryKeys.slots(workspaceId, template) }),
      queries.invalidateQueries({ queryKey: queryKeys.preview(workspaceId, template) }),
      queries.invalidateQueries({ queryKey: queryKeys.drafts(workspaceId) }),
    ]);
  }

  // In English, with no text of its own, the field starts from the text it falls back to (the
  // email's own default, from its code); until it differs, nothing is saved. In another language
  // what it falls back to is the English: that stays the placeholder, as it isn't a translation,
  // and whatever is typed is saved, the same words as the English included (docs/adr/0119).
  const base = locale === DEFAULT_LOCALE;
  const inherited = base && stored === "" ? resolved?.value : undefined;
  // What the field shows faintly while it has no text of its own.
  const fallback = stored === "" ? resolved?.value : undefined;
  // English first: publishing refuses a text another language has and English lacks, so a text
  // English doesn't have (an empty preview text) can't be started in another language.
  const englishFirst = !base && stored === "" && value === "" && !resolved?.value;
  const locked = readOnly || englishFirst;
  const effective = inherited !== undefined && value === inherited ? "" : value;

  useAutosave(slotField(template, locale, slot), effective, stored, async (next) => {
    if (next === "") await call(endpoint.$delete({ param }));
    else await call(endpoint.$put({ param, json: { value: next } }));
    await refresh();
  });

  function insert(variable: string) {
    const token = fieldToken(variable);
    const target = richTarget.current;
    if (target?.connected() && !target.readOnly()) target.insert(token);
  }

  const shownValue = value;
  const developer = useDeveloperDetails();
  const label = (
    <span className="flex min-w-0 flex-col">
      <span className="flex items-center gap-1.5">
        <Label
          id={`${id}-label`}
          htmlFor={id}
          className={cn(slot === "body" && "sr-only", inline && "text-xs text-muted-foreground")}
        >
          {labels.label}
        </Label>
        {(englishFirst || labels.hint) && (
          <InfoTip about={labels.label}>
            {englishFirst
              ? `Write the English ${labels.label.toLowerCase()} first: every other language falls back to it.`
              : labels.hint}
          </InfoTip>
        )}
        {!SLOT_LABELS[slot] && developer && (
          <span className="font-mono text-[0.6875rem] text-muted-foreground">{slot}</span>
        )}
      </span>
    </span>
  );

  return (
    <ManagedField
      id={statusId}
      label={label}
      // Not the field's own label: tests and screen readers find the field by that alone.
      name={
        /text$/i.test(labels.label)
          ? `the ${labels.label.toLowerCase()}`
          : `the ${labels.label.toLowerCase()} text`
      }
      workspaceId={workspaceId}
      resolved={resolved}
      target={{ kind: "slot", template, slot, locale }}
      value={value}
      clearedMeans="no text"
      onClear={() => onReplace("")}
      onRestore={onReplace}
      inline={inline}
      readOnly={readOnly}
    >
      {line ? (
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <Suspense
            // As tall as the field and, for a developer, its "Show code", so nothing below moves
            // as it loads (a click aimed at the canvas meanwhile lands where it was aimed).
            fallback={
              <div aria-busy="true" className="flex flex-1 flex-col gap-1">
                <div className="h-9 rounded-md border" />
                {developer && <div className="h-4" />}
              </div>
            }
          >
            <ChipLineField
              key={String(revision)}
              id={id}
              labelId={`${id}-label`}
              describedBy={statusId}
              value={shownValue}
              startFrom={inherited}
              readOnly={locked}
              chipLabel={(source) => chipText(source, sampleOf)}
              placeholder={
                englishFirst
                  ? "Write the English first"
                  : resolved?.value
                    ? lineInWords(resolved.value, sampleOf)
                    : slot === "preheader"
                      ? PREVIEW_TEXT_PLACEHOLDER
                      : ""
              }
              onChange={onChange}
              register={(target) => {
                richTarget.current = target;
              }}
            />
          </Suspense>
          {!locked && (
            <VariablePicker
              className={inline ? "size-9 justify-center px-0" : "h-9"}
              compact={inline}
              variables={variables}
              sampleOf={sampleOf}
              onInsert={insert}
            />
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Suspense
            fallback={<div aria-busy="true" className="min-h-40 rounded-md border bg-muted/40" />}
          >
            <RichTextField
              key={String(revision)}
              label={labels.label}
              labelId={`${id}-label`}
              describedBy={statusId}
              value={shownValue}
              startFrom={inherited}
              chipLabel={(source) => chipText(source, sampleOf)}
              // Inherited text reads as the email does: variables in words with their sample.
              placeholder={
                englishFirst
                  ? "Write the English first"
                  : fallback
                    ? lineInWords(plainText(fallback), sampleOf)
                    : "Write your text here"
              }
              codePlaceholder={fallback ? plainText(fallback) : "Write your text here"}
              readOnly={locked}
              onChange={onChange}
              register={(target) => {
                richTarget.current = target;
              }}
            />
          </Suspense>
          {!locked && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <VariablePicker variables={variables} sampleOf={sampleOf} onInsert={insert} />
              <InfoTip about="fields">
                Fields are filled in for each email; the preview shows their examples.
              </InfoTip>
            </div>
          )}
        </div>
      )}
    </ManagedField>
  );
}

export { templateTitle };
