import {
  DEFAULT_LOCALE,
  canonicalJson,
  elementIds,
  layoutBody,
  localeChain,
  schemaLists,
  templateVariables,
  syncedSections,
  type BodyDesign,
  type CommonChange,
  type SavedSection,
  type CommonTemplateWithDraft,
  type CommonTemplateWorkspace,
  type ThemeField,
  type VersionCheck,
} from "@livery/contract";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { LoadFailed } from "@/components/load-failed";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { ChevronRightIcon, MoreIcon, SendIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label, Select } from "@/components/ui/input";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/popover";
import { Toast } from "@/components/ui/toast";
import {
  chipText,
  DetailAdderProvider,
  fieldToken,
  lineInWords,
  setVariableNames,
  VariablePicker,
  valueAt,
} from "@/components/variable-picker";
import { cn } from "@/lib/utils";
import { api, ApiError, call } from "../api.ts";
import type { DesignerSections } from "../designer/context.ts";
import { InboxView } from "./inbox-preview.tsx";
import {
  accountFieldsQuery,
  accountSectionsQuery,
  accountWorkspacesQuery,
  commonTemplateQuery,
  commonWorkspacesQuery,
  detailsQuery,
  layoutQuery,
  queryKeys,
  themeQuery,
} from "../data.ts";
import { BodyDesigner, type DesignerState } from "../designer/designer.tsx";
import { HTML_RUNS_CODE, textsRunCode } from "../designer/model.ts";
import { saveDesign, type StoredDesign } from "../designer/save.ts";
import {
  commonSlots,
  commonTexts,
  emailLanguages,
  isLanguage,
  languageName,
  stillInEnglish,
  stillInEnglishNote,
} from "../languages.ts";
import type { InsertTarget } from "../designer/rich-text.tsx";
import { queries } from "../queries.tsx";
import {
  SaveProblem,
  SaveStatus,
  SavingProvider,
  useAllSaved,
  useAutosave,
  useSaving,
} from "../saving.tsx";
import {
  accountFields,
  accountFieldSample,
  setAccountFields,
  withAccountFieldKeys,
  withAccountFieldNames,
} from "../account-fields.ts";
import { dateFields, detailNames } from "../details.ts";
import { detailKeys, detailSample, setWorkspaceDetails } from "../workspace-details.ts";
import { sessionQuery } from "../session.ts";
import { track } from "../telemetry.ts";
import { InHeader } from "./account-area.tsx";
import { useCommonDetailAdder } from "./add-detail.ts";
import { DetailsDialog, detailsHint } from "./email-details.tsx";
import { audience, PublishState } from "./common-emails.tsx";
import { inWords } from "./check-list.tsx";
import { ConfirmYourEmail } from "./confirm-email.tsx";
import { uploadImage } from "./image-upload.tsx";
import { AddLanguageDialog, LanguageSwitcher, RemoveLanguageDialog } from "./language-switcher.tsx";
import { readyItems, ReadyToSend, type ReadyToSendState } from "./ready-to-send.tsx";
// Its own lazy field, not the shared one (designer/rich-text-loader.tsx): the page depends on the
// field mounting only once its code has arrived, after the draft's first read (a field that
// appeared at once took the draft from before that read, and a later edit then counted as no
// change, so Publish stayed greyed).
const ChipLineField = lazy(async () => ({
  default: (await import("../designer/rich-text.tsx")).ChipLineField,
}));

const route = getRouteApi("/_signedIn/a/$accountId/emails/$id");

/**
 * The common email page's address: the language the email is shown and edited in
 * (`?language=fr`, docs/adr/0122), absent for English.
 */
export interface CommonEmailSearch {
  language?: string;
}

function commonEndpoint() {
  return api().v1.accounts[":accountId"]["common-templates"][":id"];
}

/**
 * Stores one of a common email's draft texts (its subject, its preview text or an Element
 * Slot's) in `locale`: the English through the routes without a locale, another language's
 * beside it. An empty `value` removes it.
 */
async function writeText(
  param: { accountId: string; id: string },
  slot: string,
  locale: string,
  value: string,
): Promise<void> {
  if (locale === DEFAULT_LOCALE) {
    const english = commonEndpoint().texts[":slot"];
    if (value === "") await call(english.$delete({ param: { ...param, slot } }));
    else await call(english.$put({ param: { ...param, slot }, json: { value } }));
    return;
  }
  const other = commonEndpoint().texts[":slot"][":locale"];
  if (value === "") await call(other.$delete({ param: { ...param, slot, locale } }));
  else await call(other.$put({ param: { ...param, slot, locale }, json: { value } }));
}

/**
 * After a save: the list, the draft, its preview and its workspaces, read again. Every page here
 * starts its editors from what it first read, so reading the draft again changes none of them.
 */
async function refreshDraft(accountId: string) {
  await queries.invalidateQueries({ queryKey: queryKeys.commonTemplates(accountId) });
}

/**
 * A common email (docs/adr/0060): its subject and preview text and its design, edited as any
 * email is, shown with one workspace's logo, colours and details at a time, and published to
 * every workspace it goes to. Saves are its draft; workspaces get it when it's published.
 * It's written in one language at a time, as a Workspace's email is (docs/adr/0119): English,
 * or the one the address names, which every workspace gets with it (docs/adr/0122).
 */
export function CommonEmailPage() {
  const { accountId, id } = route.useParams();
  return (
    <SavingProvider key={id}>
      <CommonEmailEditor accountId={accountId} id={id} />
    </SavingProvider>
  );
}

function CommonEmailEditor({ accountId, id }: { accountId: string; id: string }) {
  const { language } = route.useSearch();
  const navigate = route.useNavigate();
  // Checked here too: the router hands on what the address says beside what it validated, so a
  // `language` that isn't one would otherwise arrive as it was typed.
  const locale = isLanguage(language) ? language : DEFAULT_LOCALE;
  const email = useQuery(commonTemplateQuery(accountId, id));
  // The languages this email has: those its draft has text in, and the one open.
  const slots = email.data && commonSlots(email.data.draft);
  const languages = emailLanguages(slots, locale);
  // Whether the open language has text in the draft: what "Remove French…" takes out.
  const written = email.data?.draft.translations?.[locale] !== undefined;
  const [addingLanguage, setAddingLanguage] = useState(false);
  const openIn = (next: string) =>
    void navigate({
      search: (previous) => ({
        ...previous,
        language: next === DEFAULT_LOCALE ? undefined : next,
      }),
    });
  // Bumped when a language is removed: the editors start again from the text that's left.
  const [revision, setRevision] = useState(0);
  const [removingLanguage, setRemovingLanguage] = useState(false);
  const { flushAll } = useSaving();
  const removeLanguage = useMutation({
    mutationFn: async () => {
      // An edit still on its way would otherwise land after its text is removed.
      await flushAll();
      await call(
        commonEndpoint().languages[":locale"].$delete({ param: { accountId, id, locale } }),
      );
    },
    onSuccess: () => {
      setRemovingLanguage(false);
      openIn(DEFAULT_LOCALE);
    },
    // Whether it went or not: the page shows the text the draft has now.
    onSettled: async () => {
      await refreshDraft(accountId);
      setRevision((n) => n + 1);
    },
  });
  // The Workspaces that made it their own version, for what "Remove French…" says they keep.
  const states = useQuery({
    ...commonWorkspacesQuery(accountId, id),
    enabled: removingLanguage,
  });
  const ownVersions = (states.data?.workspaces ?? []).filter((w) => w.state === "own");
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  const [chosen, setChosen] = useState<string>();
  const all = workspaces.data?.workspaces ?? [];
  const targets = email.data?.targets;
  const inTargets = targets?.all
    ? all
    : all.filter((w) => targets?.workspaces.includes(w.workspaceId));
  // Shown with a workspace it goes to, the first one by default.
  const shownIn = chosen ?? inTargets[0]?.workspaceId ?? all[0]?.workspaceId ?? undefined;
  const details = useQuery({ ...detailsQuery(shownIn ?? ""), enabled: !!shownIn });
  setWorkspaceDetails(details.data);
  // The Account's fields, which every email has beside its own: the Account's designer offers
  // them like a Workspace's email does. Read through the workspace it's shown with; another one
  // chosen keeps the fields already read while its own read comes (they're the same Account's),
  // so the editor isn't started again.
  const account = useQuery({
    ...accountFieldsQuery(shownIn ?? ""),
    enabled: !!shownIn,
    placeholderData: keepPreviousData,
  });
  setAccountFields(account.data);
  useEffect(() => {
    setAccountFields(account.data);
    return () => setAccountFields(undefined);
  }, [account.data]);
  // The picker and the chips call each of the email's fields and the Account's by its name,
  // while it's open.
  const schema = email.data?.draft.schema;
  const names = useMemo(
    () => withAccountFieldNames(detailNames(schema ?? {}), account.data),
    [schema, account.data],
  );
  const dates = useMemo(() => dateFields(schema ?? {}), [schema]);
  setVariableNames(names, dates);
  useEffect(() => {
    setVariableNames(names, dates);
    return () => setVariableNames(new Map());
  }, [names, dates]);
  // "Add a field…" in every Insert a field, made in the draft (docs/adr/0105).
  const addDetail = useCommonDetailAdder(accountId, email.data);

  if (email.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {email.error.message}
      </p>
    );
  }
  if (workspaces.error && !workspaces.data) {
    // It's shown with a workspace's logo and colours: without the list, there's none to use.
    return (
      <LoadFailed
        what="your workspaces"
        error={workspaces.error}
        onRetry={() => void workspaces.refetch()}
      />
    );
  }
  // The designer starts once the Account's fields are in (or failed): its pickers list them.
  if (!email.data || !shownIn || account.isPending) return null;
  return (
    <DetailAdderProvider add={addDetail}>
      <div className="flex min-w-0 flex-col">
        {/* "Saved" in the top bar, as a Workspace's email shows it. */}
        <InHeader>
          <SaveStatus />
        </InHeader>
        {/* Without them the email still opens; Insert a field lacks the Account's until they load. */}
        {account.error && !account.data && (
          <LoadFailed
            what="your account's fields"
            error={account.error}
            onRetry={() => void account.refetch()}
            className="mb-4"
          />
        )}
        <Header
          accountId={accountId}
          email={email.data}
          checkIn={inTargets[0]?.workspaceId ?? shownIn}
          shownIn={shownIn}
          workspaces={all}
          onShowIn={setChosen}
          locale={locale}
          onAddLanguage={() => setAddingLanguage(true)}
        />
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
          ownVersions={{ names: namesOf(ownVersions), count: ownVersions.length }}
          pending={removeLanguage.isPending}
          error={removeLanguage.error?.message}
          onClose={() => setRemovingLanguage(false)}
          onRemove={() => removeLanguage.mutate()}
        />
        <SaveProblem />
        <Audience accountId={accountId} email={email.data} />
        {/* A compact strip, as an inbox shows them: the email's design comes right after it. */}
        <section
          aria-label="Subject and preview text"
          className="mb-5 flex flex-col gap-2 rounded-lg border bg-background px-3 py-2.5"
        >
          {(["subject", "preheader"] as const).map((slot) => (
            <TextLine
              // Each language starts its fields again, from that language's text.
              key={`${slot}/${locale}/${String(revision)}`}
              accountId={accountId}
              email={email.data}
              slot={slot}
              locale={locale}
              shownIn={shownIn}
            />
          ))}
        </section>
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <label htmlFor={`shown-${id}`}>Shown with the logo, colours and fields of</label>
          <Select
            id={`shown-${id}`}
            className="w-auto min-w-40"
            value={shownIn}
            onChange={(event) => setChosen(event.target.value)}
          >
            {all.map((w) => (
              <option key={w.workspaceId} value={w.workspaceId}>
                {w.name}
              </option>
            ))}
          </Select>
        </div>
        <CommonDesigner
          key={revision}
          accountId={accountId}
          email={email.data}
          shownIn={shownIn}
          locale={locale}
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
                        stillInEnglishNote(stillInEnglish({ slots, state, locale: each })),
                      ]),
                    )}
                    onPick={openIn}
                    onAdd={() => setAddingLanguage(true)}
                    // Only with text of its own to remove.
                    onRemove={
                      written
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
      </div>
    </DetailAdderProvider>
  );
}

/**
 * A common email's "Ready to send?", while its Publish review is `open`: the checks its publish
 * runs (links included) in `workspaceId`, after the last edits are saved. A draft that doesn't
 * compile lists its errors to fix before publishing.
 */
function useCommonReady(
  accountId: string,
  id: string,
  workspaceId: string,
  open: boolean,
): ReadyToSendState {
  const { flushAll } = useSaving();
  const run = useQuery({
    queryKey: [...queryKeys.commonTemplates(accountId, id), "checks", workspaceId],
    queryFn: async (): Promise<VersionCheck[]> => {
      await flushAll();
      try {
        const preview = await call(
          commonEndpoint().preview.$post({
            param: { accountId, id },
            json: { workspace: workspaceId, checkLinks: true },
          }),
        );
        return preview.checks;
      } catch (error) {
        if (error instanceof ApiError && error.checks.length > 0) return error.checks;
        throw error;
      }
    },
    enabled: open,
    refetchOnMount: "always",
    staleTime: 0,
  });
  return {
    ...readyItems(run.data ?? [], { about: "everything" }),
    checking: open && run.isFetching,
    failed: run.error?.message,
  };
}

/** The page's title row: back to the list, the name, how saving goes, ⋯ and Publish. */
function Header({
  accountId,
  email,
  checkIn,
  shownIn,
  workspaces: everyWorkspace,
  onShowIn,
  locale,
  onAddLanguage,
}: {
  accountId: string;
  email: CommonTemplateWithDraft;
  /** The Workspace its Ready to send? checks it in: the first it goes to. */
  checkIn: string;
  /** The Workspace it's shown with, which Send test sends it as by default. */
  shownIn: string;
  workspaces: readonly { workspaceId: string; name: string }[];
  onShowIn: (workspaceId: string) => void;
  /** The language open, which Send test sends it in. */
  locale: string;
  /** Opens "Add a language" (docs/adr/0122). */
  onAddLanguage: () => void;
}) {
  const navigate = useNavigate();
  const saved = useAllSaved();
  const { flushAll } = useSaving();
  const [open, setOpen] = useState<
    "publish" | "details" | "rename" | "template" | "delete" | "test"
  >();
  const ready = useCommonReady(accountId, email.id, checkIn, open === "publish");
  const [notice, setNotice] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const [removeCopies, setRemoveCopies] = useState(false);
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  // Where it's live, for Delete's question about the copies.
  const states = useQuery({
    ...commonWorkspacesQuery(accountId, email.id),
    enabled: open === "delete" || open === "publish",
  });
  // Workspaces with an email of their own by this name: Publish says so before it goes.
  const taken = (states.data?.workspaces ?? []).filter((w) => w.state === "taken");
  const copies = copiesOf(states.data?.workspaces ?? []);
  const stillLive = (states.data?.workspaces ?? []).filter((w) => w.state === "remove_failed");
  const count = workspaces.data?.workspaces.length ?? 0;
  const goesTo = audience(email, count);
  const param = { accountId, id: email.id };

  const publish = useMutation({
    mutationFn: async () => {
      await flushAll();
      return call(commonEndpoint().publish.$post({ param }));
    },
    onSuccess: async ({ queued, taken: keeping }) => {
      setOpen(undefined);
      const kept =
        keeping.length === 0
          ? ""
          : ` ${new Intl.ListFormat("en-GB").format(keeping.map((w) => w.name))} ${keeping.length === 1 ? "keeps its" : "keep their"} own email of this name.`;
      setNotice(
        queued === 0 && keeping.length === 0
          ? "Published. No workspace gets it yet: choose who gets it."
          : `Published. On its way to ${String(queued)} ${queued === 1 ? "workspace" : "workspaces"}.${kept}`,
      );
      await queries.invalidateQueries({ queryKey: queryKeys.commonTemplates(accountId) });
    },
  });
  const remove = useMutation({
    mutationFn: () =>
      call(
        commonEndpoint().$delete({
          param,
          query: { remove: removeCopies && copies.length > 0 ? "true" : "false" },
        }),
      ),
    onSuccess: async () => {
      await queries.invalidateQueries({ queryKey: queryKeys.commonTemplates(accountId) });
      await navigate({ to: "/a/$accountId/emails", params: { accountId } });
    },
    // A removal that couldn't be published keeps it here: its workspaces say which.
    onError: () => queries.invalidateQueries({ queryKey: queryKeys.commonTemplates(accountId) }),
  });

  return (
    <>
      <Link
        to="/a/$accountId/emails"
        params={{ accountId }}
        className="mb-3 inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronRightIcon className="size-3.5 rotate-180" />
        Common emails
      </Link>
      <div className="mb-4 flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="min-w-0 text-[1.375rem] leading-tight font-semibold tracking-[-0.02em] break-words">
              {email.name}
            </h1>
            <PublishState email={email} />
          </div>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Edits save as you go. Workspaces get it when you publish.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => setOpen("test")}>
            <SendIcon />
            Send test
          </Button>
          <Menu
            label="More for this email"
            align="end"
            trigger={<MoreIcon />}
            triggerClassName="size-8 border text-foreground"
          >
            {(close) => (
              <>
                <MenuItem
                  hint={detailsHint(email.draft.schema, email.draft.sample, accountFields())}
                  onSelect={() => {
                    close();
                    setOpen("details");
                  }}
                >
                  Fields
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  onSelect={() => {
                    close();
                    setOpen("rename");
                  }}
                >
                  Rename
                </MenuItem>
                <MenuItem
                  hint="Every workspace can start new emails from it."
                  onSelect={() => {
                    close();
                    setOpen("template");
                  }}
                >
                  Save as template for all workspaces
                </MenuItem>
                <MenuItem
                  hint="Write this email in another language too"
                  onSelect={() => {
                    close();
                    onAddLanguage();
                  }}
                >
                  Add a language…
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  tone="destructive"
                  onSelect={() => {
                    close();
                    setRemoveCopies(false);
                    setOpen("delete");
                  }}
                >
                  Delete common email
                </MenuItem>
              </>
            )}
          </Menu>
          {/* A greyed Publish says why beside it. */}
          {!email.unpublishedChanges && (
            <span className="text-xs whitespace-nowrap text-muted-foreground">
              Nothing to publish
            </span>
          )}
          <Button
            disabled={!email.unpublishedChanges || publish.isPending}
            onClick={() => setOpen("publish")}
          >
            Publish
          </Button>
        </div>
      </div>
      <Dialog
        open={open === "publish"}
        onClose={() => setOpen(undefined)}
        title={
          !email.targets.all && email.targets.workspaces.length === 0
            ? `Publish "${email.name}"?`
            : `Publish to ${goesTo.toLowerCase()}?`
        }
      >
        <DialogBody>
          <GoesOut email={email} goesTo={goesTo} expanded={expanded} onExpanded={setExpanded} />
          {taken.length > 0 && (
            <p role="note" className="mb-4 text-sm text-warning">
              {new Intl.ListFormat("en-GB").format(taken.map((w) => w.name))}{" "}
              {taken.length === 1 ? "has its" : "have their"} own email called &ldquo;
              {email.name}&rdquo; and {taken.length === 1 ? "keeps it" : "keep them"}: this one
              won&apos;t go there until that email is renamed or deleted.
            </p>
          )}
          <ReadyToSend
            workspaceId={checkIn}
            ready={ready}
            alone={email.name}
            onGo={() => setOpen(undefined)}
          />
          {!saved && (
            <p className="mt-3 text-sm text-muted-foreground">Your last edits are saved first.</p>
          )}
          {publish.error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {publish.error.message}
            </p>
          )}
        </DialogBody>
        <DialogFooter
          why={
            ready.mustFix.length > 0
              ? `Fix ${String(ready.mustFix.length)} ${ready.mustFix.length === 1 ? "problem" : "problems"} to publish`
              : undefined
          }
        >
          <Button variant="ghost" onClick={() => setOpen(undefined)}>
            Cancel
          </Button>
          <Button
            data-autofocus
            disabled={publish.isPending || ready.mustFix.length > 0}
            onClick={() => publish.mutate()}
          >
            {publish.isPending ? "Publishing…" : "Publish"}
          </Button>
        </DialogFooter>
      </Dialog>
      <SendTestDialog
        open={open === "test"}
        onClose={() => setOpen(undefined)}
        accountId={accountId}
        email={email}
        shownIn={shownIn}
        workspaces={everyWorkspace}
        onShowIn={onShowIn}
        locale={locale}
      />
      <DetailsDialog
        schema={email.draft.schema}
        sample={email.draft.sample}
        accountFields={accountFields()}
        editable
        open={open === "details"}
        onClose={() => setOpen(undefined)}
        save={async (details) => {
          // A field just taken out of the text is out of the stored text first.
          await flushAll();
          await call(commonEndpoint().details.$put({ param, json: details }));
          await refreshDraft(accountId);
        }}
      />
      <NameDialog
        open={open === "rename"}
        onClose={() => setOpen(undefined)}
        title="Rename common email"
        hint="New workspaces see the new name. Each workspace keeps the name its copy has."
        initial={email.name}
        action="Rename"
        submit={async (name) => {
          await call(commonEndpoint().name.$put({ param, json: { name } }));
          await refreshDraft(accountId);
        }}
      />
      <NameDialog
        open={open === "template"}
        onClose={() => setOpen(undefined)}
        title="Save as template for all workspaces"
        description="It's saved as it is now. Every workspace finds it under New email; emails made from it are theirs to change."
        initial={email.name}
        action="Save template"
        submit={async (name) => {
          await call(
            api().v1.accounts[":accountId"].starters.$post({
              param: { accountId },
              json: { name, commonTemplate: email.id },
            }),
          );
          await queries.invalidateQueries({ queryKey: queryKeys.accountStarters(accountId) });
          await queries.invalidateQueries({ queryKey: queryKeys.everyWorkspaceStarters() });
          setNotice(`Saved "${name}" as a starting template.`);
        }}
      />
      <Dialog
        open={open === "delete"}
        onClose={() => setOpen(undefined)}
        title={`Delete ${email.name}?`}
      >
        <DialogBody>
          {states.isPending ? (
            <p className="text-sm text-muted-foreground">Looking where it's live…</p>
          ) : copies.length === 0 && stillLive.length > 0 ? (
            <p className="text-sm">
              It's still live in {namesOf(stillLive)}, where it couldn't be removed. Deleting it
              tries to remove it there again.
            </p>
          ) : copies.length === 0 ? (
            <p className="text-sm">It isn't live in any workspace, so nothing else changes.</p>
          ) : (
            <CopiesChoice copies={copies} remove={removeCopies} onRemove={setRemoveCopies} />
          )}
          {remove.error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {remove.error.message}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(undefined)}>
            Keep it
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending || states.isPending}
            onClick={() => remove.mutate()}
          >
            Delete
          </Button>
        </DialogFooter>
      </Dialog>
      {notice && (
        <Toast tone="success" role="status" title={notice} onDismiss={() => setNotice(undefined)} />
      )}
    </>
  );
}

/** The target Workspaces that have a copy of the email, live there. */
function copiesOf(states: readonly CommonTemplateWorkspace[]): CommonTemplateWorkspace[] {
  return states.filter((workspace) => workspace.revision !== null);
}

/** "Maple Court", "Maple Court and Harbor Lodge", "Maple Court, Harbor Lodge and 3 more". */
function namesOf(workspaces: readonly { name: string }[]): string {
  const names = workspaces.map((workspace) => workspace.name);
  if (names.length <= 1) return names.join("");
  if (names.length <= 3) return `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;
  return `${names.slice(0, 2).join(", ")} and ${String(names.length - 2)} more`;
}

/**
 * What happens to the copies of the Workspaces a common email stops going to (docs/adr/0085):
 * they keep them, as their own emails, unless "Remove it from them too" is ticked, which removes
 * it where the Workspace still uses the Account's email unchanged. An own version always stays.
 */
function CopiesChoice({
  copies,
  remove,
  onRemove,
}: {
  copies: readonly CommonTemplateWorkspace[];
  remove: boolean;
  onRemove: (remove: boolean) => void;
}) {
  const id = useId();
  const own = copies.filter((workspace) => workspace.state === "own");
  const unchanged = copies.filter((workspace) => workspace.state !== "own");
  const kept = remove ? own : copies;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div>
        <p className="font-medium">
          {kept.length === 0
            ? "No workspace will keep its copy"
            : kept.length === 1
              ? "1 workspace will keep its copy"
              : `${String(kept.length)} workspaces will keep their copy`}
        </p>
        {kept.length > 0 && (
          <p className="mt-0.5 text-muted-foreground">
            {namesOf(kept)} {kept.length === 1 ? "keeps" : "keep"} it as{" "}
            {kept.length === 1 ? "its" : "their"} own email, live as it is, with no more updates
            from here.
          </p>
        )}
      </div>
      {unchanged.length > 0 ? (
        <div className="flex items-start gap-2 rounded-md border px-3 py-2.5">
          <input
            id={id}
            type="checkbox"
            checked={remove}
            onChange={(event) => onRemove(event.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          <div className="min-w-0">
            <label htmlFor={id} className="cursor-pointer font-medium">
              Remove it from them too
            </label>
            <p className="mt-0.5 text-muted-foreground">
              {namesOf(unchanged)} {unchanged.length === 1 ? "uses" : "use"} it as you made it:
              there it's deleted and stops being sent.
              {own.length > 0 &&
                ` ${namesOf(own)} made ${own.length === 1 ? "its" : "their"} own version, which always stays.`}
            </p>
          </div>
        </div>
      ) : (
        <p className="text-muted-foreground">
          {own.length === 1 ? "It" : "Each"} made its own version, which always stays.
        </p>
      )}
    </div>
  );
}

/** "2 blocks changed · 1 added": a Publish's changes in one line, by what happened. */
function changeSummary(changes: readonly CommonChange[]): string {
  return (["changed", "added", "removed", "locked", "unlocked"] as const)
    .flatMap((kind) => {
      const count = changes.filter((change) => change.kind === kind).length;
      return count === 0 ? [] : [`${String(count)} ${CHANGE_WORDS[kind].toLowerCase()}`];
    })
    .join(" · ");
}

/**
 * What a common email's Publish sends out, as an email's own Publish says it (email-publish.tsx):
 * the first time, that it goes to its workspaces, with no list (nothing was there to compare
 * with); after that its changes in one line, with the list behind "See what changed".
 */
function GoesOut({
  email,
  goesTo,
  expanded,
  onExpanded,
}: {
  email: CommonTemplateWithDraft;
  goesTo: string;
  expanded: boolean;
  onExpanded: (expanded: boolean) => void;
}) {
  const id = useId();
  const count = email.changes.length;
  return (
    <section aria-label="What goes out" className="mb-5 flex flex-col gap-2.5 text-sm">
      {email.revision === 0 ? (
        !email.targets.all && email.targets.workspaces.length === 0 ? (
          <p>
            <span className="font-medium">{email.name}</span> is published, but no workspace gets it
            until you choose who under "Goes to".
          </p>
        ) : (
          <div>
            <p>
              <span className="font-medium">{email.name}</span> goes to {goesTo.toLowerCase()} for
              the first time.
            </p>
            <p className="mt-0.5 text-muted-foreground">
              Each sends it with its own logo, colours and fields.
            </p>
          </div>
        )
      ) : (
        <div>
          <p className="flex items-center gap-1.5 font-medium text-pretty">
            {count === 1 ? "1 change goes out" : `${String(count)} changes go out`}:{" "}
            {changeSummary(email.changes)}
            <InfoTip about="who gets the update">
              Workspaces using this email get it at once, each with its own logo, colours and
              fields. Workspaces that made their own version keep theirs and are told you updated
              it, so they can compare and choose.
            </InfoTip>
          </p>
          {count > 0 && (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={`${id}-changes`}
              onClick={() => onExpanded(!expanded)}
              className="mt-1 -ml-1 inline-flex items-center gap-1 rounded-sm px-1 py-0.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/70"
            >
              <ChevronRightIcon aria-hidden className={cn("size-3.5", expanded && "rotate-90")} />
              See what changed
            </button>
          )}
          {expanded && (
            <div id={`${id}-changes`} className="mt-3">
              <ChangeList changes={email.changes} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

const CHANGE_WORDS: Record<CommonChange["kind"], string> = {
  added: "Added",
  changed: "Changed",
  removed: "Removed",
  locked: "Locked",
  unlocked: "Unlocked",
};

/** What the Publish sends, a line each, behind "See what changed". */
function ChangeList({ changes }: { changes: readonly CommonChange[] }) {
  if (changes.length === 0) return null;
  return (
    <section aria-label="What changes">
      <ul className="flex flex-col divide-y rounded-md border text-sm">
        {changes.map((change, index) => (
          <li
            key={`${change.kind}-${String(index)}`}
            className="flex items-baseline gap-2.5 px-3 py-2"
          >
            <span
              className={cn(
                "w-[4.5rem] shrink-0 text-xs font-medium",
                change.kind === "added" && "text-success",
                change.kind === "removed" && "text-destructive",
                change.kind !== "added" && change.kind !== "removed" && "text-muted-foreground",
              )}
            >
              {CHANGE_WORDS[change.kind]}
            </span>
            <span className="min-w-0 break-words">{change.what}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Send test (docs/adr/0071's rules): the draft, as the chosen workspace would send it, in the
 * language open, to the person's own sign-in email once it's confirmed.
 */
function SendTestDialog({
  open,
  onClose,
  accountId,
  email,
  shownIn,
  workspaces: everyWorkspace,
  onShowIn,
  locale,
}: {
  open: boolean;
  onClose: () => void;
  accountId: string;
  email: CommonTemplateWithDraft;
  shownIn: string;
  workspaces: readonly { workspaceId: string; name: string }[];
  onShowIn: (workspaceId: string) => void;
  locale: string;
}) {
  const id = useId();
  const { flushAll } = useSaving();
  const session = useQuery(sessionQuery);
  const me = session.data?.user;
  // The last test sent: who to, and the language it went in.
  const [sent, setSent] = useState<{ to: string; locale: string }>();
  const [wasOpen, setWasOpen] = useState(open);
  const send = useMutation({
    mutationFn: async () => {
      await flushAll();
      return call(
        commonEndpoint().test.$post({
          param: { accountId, id: email.id },
          json: { workspace: shownIn, ...(locale !== DEFAULT_LOCALE && { locale }) },
        }),
      );
    },
    onSuccess: setSent,
  });
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSent(undefined);
      send.reset();
    }
  }
  const unconfirmed = me?.emailVerified === false;
  const name = everyWorkspace.find((w) => w.workspaceId === shownIn)?.name ?? "";
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Send a test"
      description={me ? `It goes to you, at ${me.email}, marked as a test.` : undefined}
    >
      <DialogBody>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <Label htmlFor={`${id}-as`}>Show it as</Label>
            <InfoTip about="Show it as">
              With that workspace's logo, colours and fields, as it would send it.
            </InfoTip>
          </div>
          <Select
            id={`${id}-as`}
            value={shownIn}
            onChange={(event) => {
              onShowIn(event.target.value);
              setSent(undefined);
            }}
          >
            {everyWorkspace.map((w) => (
              <option key={w.workspaceId} value={w.workspaceId}>
                {w.name}
              </option>
            ))}
          </Select>
        </div>
        {unconfirmed && (
          <ConfirmYourEmail
            className="mt-4"
            why="Confirm your email first: tests go only to an address you've confirmed."
            onConfirmed={() => void session.refetch()}
          />
        )}
        {sent && (
          <p role="status" className="mt-4 rounded-md bg-success/10 px-3 py-2 text-sm text-success">
            Sent to {sent.to}, as {name} would send it
            {sent.locale !== DEFAULT_LOCALE && `, in ${languageName(sent.locale)}`}. It takes a
            minute or so to arrive.
          </p>
        )}
        {send.error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {inWords(send.error.message)}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          {sent ? "Done" : "Cancel"}
        </Button>
        <Button
          data-autofocus
          disabled={send.isPending || unconfirmed}
          onClick={() => send.mutate()}
        >
          {send.isPending ? "Sending…" : sent ? "Send again" : "Send test"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

const STATE_WORDS: Record<CommonTemplateWorkspace["state"], string> = {
  waiting: "Gets it when you publish",
  updating: "Updating…",
  using: "Uses this email",
  own: "Has its own version",
  retrying: "Trying again…",
  failed: "Couldn't update",
  removing: "Removing it…",
  remove_failed: "Couldn't remove it",
  taken: "Keeps its own email of this name",
};

/** A Workspace the email was taken back from, its removal not yet published there. */
const isLeaving = (workspace: CommonTemplateWorkspace) =>
  workspace.state === "removing" || workspace.state === "remove_failed";

/** Who gets it, and how each of them stands: one line, with the details a click away. */
function Audience({ accountId, email }: { accountId: string; email: CommonTemplateWithDraft }) {
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  const states = useQuery(commonWorkspacesQuery(accountId, email.id));
  const [open, setOpen] = useState<"who" | "where">();
  const count = workspaces.data?.workspaces.length ?? 0;
  const list = states.data?.workspaces ?? [];
  // The workspaces that get it; the ones it's being removed from are counted apart.
  const getting = list.filter((workspace) => !isLeaving(workspace));
  const tally = (state: CommonTemplateWorkspace["state"]) =>
    list.filter((w) => w.state === state).length;
  const removing = tally("removing");
  const notRemoved = list.filter((w) => w.state === "remove_failed");
  const using = tally("using");
  const own = tally("own");
  const failed = tally("failed");
  const updating = tally("updating");
  const retrying = tally("retrying");
  // Before the first publish the title says "Not published yet": once is enough.
  const parts =
    email.revision === 0
      ? []
      : [
          `Live in ${String(using)} of ${String(getting.length)}`,
          ...(own > 0
            ? [`${String(own)} ${own === 1 ? "has its" : "have their"} own version`]
            : []),
          ...(updating > 0 ? [`${String(updating)} updating`] : []),
          ...(retrying > 0 ? [`${String(retrying)} trying again`] : []),
          ...(failed > 0 ? [`${String(failed)} couldn't update`] : []),
          ...(removing > 0 ? [`removing it from ${String(removing)}`] : []),
          ...(notRemoved.length > 0 ? [`Couldn't remove it from ${namesOf(notRemoved)}`] : []),
        ];
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border bg-canvas px-4 py-2.5 text-sm">
      <span className="flex flex-wrap items-center gap-x-2">
        <span className="text-muted-foreground">Goes to</span>
        <span className="font-medium">{audience(email, count)}</span>
        {email.targets.all && count > 1 && (
          <span className="text-muted-foreground">(and new ones)</span>
        )}
        <Button size="xs" variant="link" className="px-0" onClick={() => setOpen("who")}>
          Change
        </Button>
      </span>
      {parts.length > 0 && <span aria-hidden className="hidden h-4 w-px bg-border sm:block" />}
      <span
        className={cn(
          "flex flex-wrap items-center gap-x-2",
          (failed > 0 || notRemoved.length > 0) && "text-destructive",
        )}
      >
        {parts.join(" · ")}
        {list.length > 0 && email.revision > 0 && (
          <Button size="xs" variant="link" className="px-0" onClick={() => setOpen("where")}>
            See workspaces
          </Button>
        )}
      </span>
      <WhoGetsIt
        accountId={accountId}
        email={email}
        states={list}
        open={open === "who"}
        onClose={() => setOpen(undefined)}
      />
      <Dialog
        open={open === "where"}
        onClose={() => setOpen(undefined)}
        title="Where it's live"
        description="Workspaces with their own version see your updates and choose whether to take them."
        className="w-[min(36rem,calc(100vw-2rem))]"
      >
        <DialogBody>
          <ul aria-label="Workspaces" className="flex flex-col divide-y rounded-md border">
            {list.map((workspace) => (
              <WorkspaceState
                key={workspace.workspaceId}
                accountId={accountId}
                email={email}
                workspace={workspace}
              />
            ))}
          </ul>
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => setOpen(undefined)}>Done</Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

function WorkspaceState({
  accountId,
  email,
  workspace,
}: {
  accountId: string;
  email: CommonTemplateWithDraft;
  workspace: CommonTemplateWorkspace;
}) {
  const retry = useMutation({
    mutationFn: () =>
      call(
        commonEndpoint().workspaces[":workspaceId"].retry.$post({
          param: { accountId, id: email.id, workspaceId: workspace.workspaceId },
        }),
      ),
    onSuccess: () =>
      queries.invalidateQueries({ queryKey: queryKeys.commonTemplates(accountId, email.id) }),
  });
  const behind =
    workspace.state === "own" && workspace.revision !== null && workspace.revision < email.revision;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm">
      <span className="min-w-0 flex-1 truncate font-medium">{workspace.name}</span>
      <span
        className={cn(
          "text-xs",
          workspace.state === "failed" || workspace.state === "remove_failed"
            ? "text-destructive"
            : workspace.state === "taken"
              ? "text-warning"
              : workspace.state === "using"
                ? "text-success"
                : "text-muted-foreground",
        )}
      >
        {workspace.state === "remove_failed"
          ? `Couldn't remove it from ${workspace.name}`
          : STATE_WORDS[workspace.state]}
        {behind && ", not your latest"}
      </span>
      {workspace.state === "removing" && workspace.error && (
        <p className="basis-full text-xs text-muted-foreground">
          {workspace.error} Livery tries again on its own.
        </p>
      )}
      {workspace.state === "taken" && workspace.error && (
        <p className="basis-full text-xs text-muted-foreground">{workspace.error}</p>
      )}
      {workspace.state === "retrying" && workspace.error && (
        <p className="basis-full text-xs text-muted-foreground">
          {workspace.error} Livery tries again on its own.
        </p>
      )}
      {(workspace.state === "failed" || workspace.state === "remove_failed") && (
        <>
          <Button
            size="xs"
            variant="outline"
            disabled={retry.isPending}
            onClick={() => retry.mutate()}
          >
            Try again
          </Button>
          {workspace.error && (
            <p className="basis-full text-xs text-muted-foreground">
              {workspace.error}
              {workspace.state === "remove_failed" && " It's still live there."}
            </p>
          )}
        </>
      )}
      {retry.error && (
        <p role="alert" className="basis-full text-xs text-destructive">
          {retry.error.message}
        </p>
      )}
    </li>
  );
}

/**
 * Every workspace (new ones too), or only the ones ticked. A new common email starts with none
 * ticked; one that's live starts with the workspaces that get it now, so nothing is taken off by
 * accident. Taking it off workspaces where it's live asks first what happens to their copies.
 */
function WhoGetsIt({
  accountId,
  email,
  states,
  open,
  onClose,
}: {
  accountId: string;
  email: CommonTemplateWithDraft;
  /** How each Workspace it goes to now stands with it. */
  states: readonly CommonTemplateWorkspace[];
  open: boolean;
  onClose: () => void;
}) {
  const id = useId();
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  const [all, setAll] = useState(email.targets.all);
  const getsIt = () =>
    new Set(
      email.targets.all && email.revision > 0
        ? (workspaces.data?.workspaces ?? []).map((w) => w.workspaceId)
        : email.targets.workspaces,
    );
  const [ticked, setTicked] = useState<ReadonlySet<string>>(getsIt);
  // Set while it asks what happens to the copies of the workspaces taken off.
  const [removing, setRemoving] = useState<boolean>();
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setAll(email.targets.all);
      setTicked(getsIt());
      setRemoving(undefined);
    }
  }
  const leaving = copiesOf(states).filter((w) => !all && !ticked.has(w.workspaceId));
  const save = useMutation({
    mutationFn: () =>
      call(
        commonEndpoint().targets.$put({
          param: { accountId, id: email.id },
          json: {
            all,
            workspaces: all ? [] : [...ticked],
            remove: removing === true && leaving.length > 0,
          },
        }),
      ),
    onSuccess: async () => {
      await queries.invalidateQueries({ queryKey: queryKeys.commonTemplates(accountId) });
      onClose();
    },
  });
  const list = workspaces.data?.workspaces ?? [];
  if (removing !== undefined) {
    return (
      <Dialog
        open={open}
        onClose={onClose}
        title={`Take it off ${leaving.length === 1 ? leaving[0]!.name : `${String(leaving.length)} workspaces`}?`}
      >
        <DialogBody>
          <CopiesChoice copies={leaving} remove={removing} onRemove={setRemoving} />
          {save.error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {save.error.message}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" className="mr-auto" onClick={() => setRemoving(undefined)}>
            Back
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={removing ? "destructive" : "default"}
            disabled={save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? "Saving…" : "Take it off"}
          </Button>
        </DialogFooter>
      </Dialog>
    );
  }
  return (
    <Dialog open={open} onClose={onClose} title="Who gets this email">
      <DialogBody>
        <fieldset className="flex flex-col gap-3">
          <legend className="sr-only">Who gets this email</legend>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input
              type="radio"
              name={`${id}-who`}
              className="mt-0.5 size-4 accent-primary"
              checked={all}
              onChange={() => setAll(true)}
            />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">All workspaces</span>
              <span className="text-xs text-muted-foreground">
                New workspaces get it too, as soon as they're made.
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input
              type="radio"
              name={`${id}-who`}
              className="mt-0.5 size-4 accent-primary"
              checked={!all}
              onChange={() => setAll(false)}
            />
            <span className="font-medium">Only the workspaces you choose</span>
          </label>
          {!all && (
            <ul aria-label="Workspaces" className="ml-6 flex flex-col gap-2">
              {list.map((w) => (
                <li key={w.workspaceId}>
                  <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={ticked.has(w.workspaceId)}
                      onChange={(event) => {
                        const next = new Set(ticked);
                        if (event.target.checked) next.add(w.workspaceId);
                        else next.delete(w.workspaceId);
                        setTicked(next);
                      }}
                    />
                    {w.name}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        {email.revision > 0 && (
          <p className="mt-4 text-xs text-muted-foreground">
            A workspace you add gets it at once. Taking one off asks what happens to its copy.
          </p>
        )}
        {save.error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {save.error.message}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button
          disabled={save.isPending}
          // Live somewhere it's being taken off: asked first what happens to those copies.
          onClick={() => (leaving.length > 0 ? setRemoving(false) : save.mutate())}
        >
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

const LINES = {
  subject: { label: "Subject", empty: "" },
  preheader: { label: "Preview text", empty: "None" },
} as const;

/**
 * The subject or the preview text, with personal details and workspace details as chips, in one
 * language: the English, or another language's beside it, which shows faintly what its readers
 * get until it's written (docs/adr/0122).
 */
function TextLine({
  accountId,
  email,
  slot,
  locale,
  shownIn,
}: {
  accountId: string;
  email: CommonTemplateWithDraft;
  slot: "subject" | "preheader";
  locale: string;
  shownIn: string;
}) {
  const id = useId();
  const base = locale === DEFAULT_LOCALE;
  const field = base ? `common/${email.id}/${slot}` : `common/${email.id}/${slot}/${locale}`;
  const { unsaved } = useSaving();
  const [stored] = useState(
    base ? email.draft[slot] : (email.draft.translations?.[locale]?.[slot] ?? ""),
  );
  const [value, setValue] = useState(() => unsaved(field) ?? stored);
  // In another language, what it falls back to: the nearest language that has the line, down to
  // the English. It stays the placeholder, as it isn't a translation.
  const lines = commonSlots(email.draft).locales;
  const fallback = localeChain(locale)
    .filter((candidate) => candidate !== locale)
    .map((candidate) => lines[candidate]?.[slot]?.value)
    .find(Boolean);
  // English first: publishing refuses a text another language has and English lacks, so a line
  // English doesn't have (an empty preview text) can't be started in another language.
  const englishFirst = !base && stored === "" && value === "" && !fallback;
  const target = useRef<InsertTarget | undefined>(undefined);
  const theme = useQuery(themeQuery(shownIn));
  const sampleOf = (path: string): unknown =>
    path.startsWith("theme.")
      ? theme.data?.fields[path.slice(6) as ThemeField]?.value
      : (detailSample(path) ??
        accountFieldSample(path, email.draft.schema) ??
        valueAt(email.draft.sample, path));
  useAutosave(field, value, stored, async (next) => {
    await writeText({ accountId, id: email.id }, slot, locale, next);
    await refreshDraft(accountId);
  });
  return (
    // Side by side on wider screens; on a phone, the label over the field.
    <div className="grid min-w-0 grid-cols-1 gap-x-2 gap-y-1 sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-start">
      <div className="flex min-h-7 items-center gap-1 sm:h-9">
        <Label id={`${id}-label`} htmlFor={id} className="text-xs text-muted-foreground">
          {LINES[slot].label}
        </Label>
        {englishFirst && (
          <InfoTip about={LINES[slot].label}>
            Write the English {LINES[slot].label.toLowerCase()} first: every other language falls
            back to it.
          </InfoTip>
        )}
      </div>
      <div className="flex min-w-0 items-start gap-1.5">
        <Suspense fallback={<div aria-busy="true" className="h-9 flex-1 rounded-md border" />}>
          <ChipLineField
            id={id}
            labelId={`${id}-label`}
            value={value}
            readOnly={englishFirst}
            chipLabel={(source) => chipText(source, sampleOf)}
            placeholder={
              englishFirst
                ? "Write the English first"
                : fallback
                  ? lineInWords(fallback, sampleOf)
                  : LINES[slot].empty
            }
            onChange={setValue}
            register={(registered) => {
              target.current = registered;
            }}
          />
        </Suspense>
        {!englishFirst && (
          <VariablePicker
            className="size-9 justify-center px-0"
            compact
            variables={withAccountFieldKeys(
              templateVariables(email.draft.schema, detailKeys()),
              accountFields(),
            )}
            sampleOf={sampleOf}
            onInsert={(variable) => {
              const into = target.current;
              if (into?.connected() && !into.readOnly()) into.insert(fieldToken(variable));
            }}
          />
        )}
      </div>
    </div>
  );
}

/** One click on Lock that isn't stored yet: the block, Locked or not, and its place in order. */
interface LockChange {
  id: string;
  on: boolean;
  at: number;
}

/** Counts the clicks on Lock, so each change has its place in order and none looks like another. */
let lockClicks = 0;

/** The Locked blocks the server holds, with the clicks not stored yet made to them. */
function withLockChanges(locked: readonly string[], changes: readonly LockChange[]): string[] {
  const ids = new Set(locked);
  for (const change of changes) {
    if (change.on) ids.add(change.id);
    else ids.delete(change.id);
  }
  return [...ids];
}

/** What a Locked block's lock says in the Account's designer. */
const LOCKED_LABEL = "Workspaces can't change this";

/**
 * The designer, saving to the common email's draft; its canvas in the chosen workspace's Theme.
 * The selected block's toolbar Locks it (docs/adr/0067). It holds the text of every language the
 * email has, and shows and edits `locale`'s (docs/adr/0122).
 */
function CommonDesigner({
  accountId,
  email,
  shownIn,
  locale,
  languageSwitcher,
}: {
  accountId: string;
  email: CommonTemplateWithDraft;
  shownIn: string;
  locale: string;
  /**
   * The email's languages to switch between, beside the designer's views, given the design and
   * its text as they are now; absent with one language.
   */
  languageSwitcher?: (state: DesignerState) => ReactNode;
}) {
  const field = `common/${email.id}/design`;
  const { unsaved } = useSaving();
  const theme = useQuery(themeQuery(shownIn));
  const locked = email.draft.locked ?? [];
  const layout = useQuery(layoutQuery(shownIn));
  const [stored] = useState<DesignerState>(() => ({
    design: email.draft.design,
    texts: commonTexts(email.draft),
  }));
  const [initial] = useState<DesignerState>(() => {
    const kept = unsaved(field);
    return kept ? (JSON.parse(kept) as DesignerState) : stored;
  });
  const [current, setCurrent] = useState(initial);
  const server = useRef<StoredDesign>({ ...stored, own: stored.design });
  const touch = useAutosave(
    field,
    canonicalJson(current),
    canonicalJson(stored),
    async (value) => {
      const next = JSON.parse(value) as DesignerState;
      const param = { accountId, id: email.id };
      await saveDesign(
        email.key,
        server,
        next,
        {
          putDesign: async (design) =>
            (await call(commonEndpoint().design.$put({ param, json: { design } }))).removedSlots,
          putText: (slot, textLocale, text) => writeText(param, slot, textLocale, text),
          deleteText: (slot, textLocale) => writeText(param, slot, textLocale, ""),
        },
        stored.texts,
      );
      track("design saved", { email: "common" });
      await refreshDraft(accountId);
    },
    textsRunCode(current.texts, locale) ? `HTML block: ${HTML_RUNS_CODE}` : undefined,
  );
  // A Lock is saved as the one change its click made (docs/adr/0060): "lock this block" or
  // "unlock it", never the whole set, so Locks set in another tab stay. The button and the
  // canvas follow each click at once, "Saving…" shows meanwhile and Publish waits. Each change
  // goes after the design's own save, so the block it Locks is stored by then.
  const lockField = `common/${email.id}/locks`;
  const { flush, pending: unsavedFields, failed: failedFields } = useSaving();
  const [changes, setChanges] = useState<LockChange[]>(() => {
    const kept = unsaved(lockField);
    return kept ? (JSON.parse(kept) as LockChange[]) : [];
  });
  const inDesign = elementIds(current.design);
  const wantedHere = withLockChanges(locked, changes)
    .filter((id) => inDesign.has(id))
    .toSorted();
  const live = useRef({ inDesign, unsavedFields, failedFields });
  live.current = { inDesign, unsavedFields, failedFields };
  const touchLocks = useAutosave(lockField, canonicalJson(changes), "[]", async (value) => {
    const sending = JSON.parse(value) as LockChange[];
    if (sending.length === 0) return;
    // The design first: a Lock on a block the server doesn't hold yet would be refused.
    const waiting = new Error("The lock is saved right after the design");
    if (live.current.failedFields.get(field)?.retrying === false) throw waiting;
    if (live.current.unsavedFields.has(field) || live.current.failedFields.has(field)) {
      await flush(field).catch(() => {
        throw waiting;
      });
    }
    for (const change of sending) {
      const param = { accountId, id: email.id, elementId: change.id };
      const done = () => setChanges((was) => was.filter((other) => other.at !== change.at));
      // A block that's gone has nothing to lock: its Lock went with it.
      if (!live.current.inDesign.has(change.id)) {
        done();
        continue;
      }
      try {
        await call(
          change.on
            ? commonEndpoint().locks[":elementId"].$put({ param })
            : commonEndpoint().locks[":elementId"].$delete({ param }),
        );
      } catch (error) {
        // Refused because its block isn't stored yet (the design changed again meanwhile):
        // tried again after the design's save, never given up while the block is there.
        const status = (error as { status?: unknown } | null)?.status;
        if (status === 400 && live.current.inDesign.has(change.id)) throw waiting;
        throw error;
      }
      // What's shown comes from the server again, the Locks set elsewhere with it.
      await refreshDraft(accountId);
      done();
    }
  });
  const changeLock = (id: string, on: boolean) => {
    // "Saving…" from the click on, so Publish never goes before the lock is stored.
    touchLocks();
    lockClicks += 1;
    const change = { id, on, at: lockClicks };
    setChanges((was) => [...was.filter((other) => other.id !== id), change]);
  };
  // A Locked block deleted and brought back (Undo) comes back Locked: the design's save dropped
  // its Lock with the block, so it's Locked again.
  const gone = useRef(new Set<string>());
  const shownLocked = useRef(wantedHere);
  useEffect(() => {
    const back = [...gone.current].filter((id) => inDesign.has(id));
    for (const id of shownLocked.current) if (!inDesign.has(id)) gone.current.add(id);
    for (const id of back) {
      gone.current.delete(id);
      changeLock(id, true);
    }
    shownLocked.current = wantedHere;
  });
  const lockedKey = wantedHere.join(" ");
  const locks = useMemo(
    () => ({
      ids: new Set(lockedKey.split(" ").filter(Boolean)),
      enforced: false,
      label: LOCKED_LABEL,
    }),
    [lockedKey],
  );
  const fields = theme.data?.fields;
  const themeValues = Object.fromEntries(
    Object.entries(fields ?? {}).map(([name, resolved]) => [name, resolved?.value]),
  );
  const sampleOf = (path: string): unknown =>
    path.startsWith("theme.")
      ? fields?.[path.slice(6) as ThemeField]?.value
      : (detailSample(path) ??
        accountFieldSample(path, email.draft.schema) ??
        valueAt(email.draft.sample, path));
  const samples = useRef(sampleOf);
  samples.current = sampleOf;
  const [chipLabel] = useState(() => (source: string) => chipText(source, samples.current));
  const sections = useAccountSections(accountId, email, current.design);
  return (
    <BodyDesigner
      deviceKey={`common/${email.id}`}
      sections={sections}
      initial={initial}
      locale={locale}
      variables={withAccountFieldKeys(
        templateVariables(email.draft.schema, detailKeys()),
        accountFields(),
      )}
      lists={schemaLists(email.draft.schema)}
      theme={{
        primaryColor: fields?.primaryColor?.value,
        textColor: fields?.textColor?.value,
        backgroundColor: fields?.backgroundColor?.value,
        cardColor: fields?.cardColor?.value,
        fontFamily: fields?.fontFamily?.value,
        logoUrl: fields?.logoUrl?.value,
        senderName: fields?.senderName?.value,
        layoutBody: layout.data && layoutBody(layout.data.mjml, themeValues),
      }}
      // Drawn in one workspace's Brand: each workspace has its own, changed there.
      themeFrame={{
        whoChanges:
          "A common email takes each workspace's own Brand, and these are part of it. To change them, open that workspace and go to Brand.",
      }}
      access="design"
      locks={locks}
      locking={{
        locked: (id) => wantedHere.includes(id),
        set: (id, on) => {
          changeLock(id, on);
        },
        busy: false,
      }}
      notice="Select a block and press Lock to keep it the same in every workspace."
      chipLabel={chipLabel}
      onChange={(state) => {
        touch();
        setCurrent(state);
      }}
      preview={
        <CommonPreview accountId={accountId} id={email.id} shownIn={shownIn} locale={locale} />
      }
      inbox
      toolbarEnd={languageSwitcher?.(current)}
      // The Account's image, whichever Workspace the preview shows the email in.
      uploadImage={(file) => uploadImage({ accountId }, file)}
    />
  );
}

/**
 * The designer's Saved sections in a common email (docs/adr/0079): the Account's, counted with
 * this email wherever its design holds one synced, and edited on their own page.
 */
function useAccountSections(
  accountId: string,
  email: CommonTemplateWithDraft,
  design: BodyDesign,
): DesignerSections {
  const navigate = useNavigate();
  const sections = useQuery(accountSectionsQuery(accountId));
  const users = (section: SavedSection) => {
    const names = new Map(section.usedIn.map((user) => [user.template, user.name ?? ""]));
    if (syncedSections(design).includes(section.id)) names.set(email.key, email.name);
    else names.delete(email.key);
    return [...names.values()];
  };
  return {
    list: sections.data?.sections ?? [],
    loading: !sections.data && !sections.error,
    error: sections.error && !sections.data ? sections.error.message : undefined,
    usedIn: (section) => users(section).length,
    emailNames: users,
    save: async (name, content) => {
      const saved = await call(
        api().v1.accounts[":accountId"].sections.$post({
          param: { accountId },
          json: { name, content },
        }),
      );
      await queries.invalidateQueries({ queryKey: queryKeys.accountSections(accountId) });
      return saved;
    },
    edit: (section) =>
      void navigate({
        to: "/a/$accountId/sections/$sectionId",
        params: { accountId, sectionId: section.id },
        search: { from: email.id },
      }),
  };
}

/** The common email's preview query, as the chosen workspace would send the draft in `locale`. */
function commonPreviewQuery(accountId: string, id: string, shownIn: string, locale: string) {
  return {
    queryKey: [...queryKeys.commonTemplates(accountId, id), "preview", shownIn, locale],
    queryFn: () =>
      call(
        commonEndpoint().preview.$post({
          param: { accountId, id },
          json: {
            workspace: shownIn,
            published: false,
            ...(locale !== DEFAULT_LOCALE && { locale }),
          },
        }),
      ),
  };
}

/**
 * The designer's Inbox view: how a phone's inbox shows the email the chosen workspace would send
 * a reader in `locale`, and the email opened in dark mode, as a Workspace's email shows it.
 */
function CommonPreview({
  accountId,
  id,
  shownIn,
  locale,
}: {
  accountId: string;
  id: string;
  shownIn: string;
  locale: string;
}) {
  const preview = useQuery(commonPreviewQuery(accountId, id, shownIn, locale));
  const theme = useQuery(themeQuery(shownIn)).data?.fields;
  if (preview.data) {
    return (
      <InboxView
        inbox={preview.data.inbox}
        html={preview.data.html}
        checks={preview.data.checks}
        sender={theme?.senderName?.value || undefined}
        color={theme?.primaryColor?.value || undefined}
      />
    );
  }
  return (
    <p className="p-4 text-sm text-muted-foreground">
      {preview.error ? `Can't show it: ${inWords(preview.error.message)}` : "Rendering…"}
    </p>
  );
}

/** A dialog asking for one name. */
function NameDialog({
  open,
  onClose,
  title,
  hint,
  description,
  initial,
  action,
  submit,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Help about the name, in an "i" beside its label. */
  hint?: ReactNode;
  /** What the dialog's action does, under its title. */
  description?: string;
  initial: string;
  action: string;
  submit: (name: string) => Promise<void>;
}) {
  const id = useId();
  const [name, setName] = useState(initial);
  const [wasOpen, setWasOpen] = useState(open);
  const run = useMutation({ mutationFn: () => submit(name.trim()), onSuccess: onClose });
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName(initial);
      run.reset();
    }
  }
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
              <Label htmlFor={id}>Name</Label>
              {hint && (
                <InfoTip about="Name" id={`${id}-hint`}>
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
          <Button type="submit" disabled={!name.trim() || run.isPending}>
            {run.isPending ? "Saving…" : action}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
