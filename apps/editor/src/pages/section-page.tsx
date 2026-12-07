import {
  canonicalJson,
  DEFAULT_LOCALE,
  layoutBody,
  templateVariables,
  type SavedSection,
} from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ThemeFrameSettings } from "./theme-frame.tsx";
import { MoreIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { Menu, MenuItem } from "@/components/ui/popover";
import { api, call } from "../api.ts";
import {
  layoutQuery,
  queryKeys,
  sectionsQuery,
  templatesQuery,
  themeQuery,
  useRole,
} from "../data.ts";
import { BodyDesigner, type DesignerState } from "../designer/designer.tsx";
import { HTML_RUNS_CODE, textsRunCode } from "../designer/model.ts";
import { SyncIcon, syncedLabel } from "../designer/tree.tsx";
import { emailLanguages, isLanguage, textLocales } from "../languages.ts";
import { queries } from "../queries.tsx";
import { useAutosave, useSaving } from "../saving.tsx";
import { detailKeys } from "../workspace-details.ts";
import { emailName, NameDialog } from "./email-details.tsx";
import { AddLanguageDialog, LanguageSwitcher } from "./language-switcher.tsx";
import { LiveEmailsOf, PartRequests, PublishPartButton, sectionPart } from "./email-publish.tsx";
import { PageHeader } from "./page-header.tsx";
import { PreviewPane } from "./preview-pane.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/sections/$sectionId");

/** What the section page was opened from: the email whose synced block led here. */
export interface SectionSearch {
  from?: string;
  /** The language its text is shown and edited in (docs/adr/0119); absent for English. */
  language?: string;
}

/**
 * A Saved section's own page (docs/adr/0066): its blocks in the designer, saved as a draft as
 * they change, the emails using it, and Publish, which puts the change live in all of them.
 */
export function SectionPage() {
  const { workspaceId, sectionId } = route.useParams();
  const { from, language } = route.useSearch();
  const navigate = route.useNavigate();
  // A section is written in several languages as an email is: in one at a time, English first.
  const locale = isLanguage(language) ? language : DEFAULT_LOCALE;
  const [addingLanguage, setAddingLanguage] = useState(false);
  const openIn = (next: string) =>
    void navigate({
      search: (previous) => ({
        ...previous,
        language: next === DEFAULT_LOCALE ? undefined : next,
      }),
    });
  const sections = useQuery(sectionsQuery(workspaceId));
  const templates = useQuery(templatesQuery(workspaceId));
  const section = sections.data?.sections.find((saved) => saved.id === sectionId);
  const fromTemplate = templates.data?.templates.find((template) => template.key === from);
  const back = fromTemplate ? (
    <Link
      to="/w/$workspaceId/templates/$key"
      params={{ workspaceId, key: fromTemplate.key }}
      // Back in the language the section was being written in.
      search={locale === DEFAULT_LOCALE ? {} : { language: locale }}
      className="text-sm font-medium text-muted-foreground hover:text-foreground"
    >
      ← Back to {emailName(fromTemplate)}
    </Link>
  ) : (
    <Link
      to="/w/$workspaceId"
      params={{ workspaceId }}
      className="text-sm font-medium text-muted-foreground hover:text-foreground"
    >
      ← Emails
    </Link>
  );
  if (sections.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!section) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        <p className="text-sm text-muted-foreground">
          This section isn't in this workspace any more.
        </p>
      </div>
    );
  }
  const names = section.usedIn.map(
    (user) => user.name ?? emailName({ key: user.template, name: null }),
  );
  return (
    <div className="flex flex-col">
      <div className="mb-3">{back}</div>
      <PageHeader
        title={section.name}
        badge={
          <span className="inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-xs font-medium text-muted-foreground">
            <SyncIcon />
            {syncedLabel(section.usedIn.length)}
          </span>
        }
        description="Publish to show your changes in every email that uses this section."
        tip="Your changes save as drafts as you make them. Nobody gets them until you publish."
        actions={
          <>
            <SectionMenu
              workspaceId={workspaceId}
              section={section}
              from={fromTemplate?.key}
              onAddLanguage={() => setAddingLanguage(true)}
            />
            <PublishPartButton
              workspaceId={workspaceId}
              part={sectionPart(section)}
              details={<LiveEmailsOf names={names} what={`"${section.name}"`} />}
            />
          </>
        }
      />
      <PartRequests workspaceId={workspaceId} part={sectionPart(section)} />
      {section.usedIn.length > 0 && (
        <section aria-label="Emails using it" className="mb-5 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-sm text-muted-foreground">Used in</span>
          {section.usedIn.map((user) => (
            <Link
              key={user.template}
              to="/w/$workspaceId/templates/$key"
              params={{ workspaceId, key: user.template }}
              className="rounded-sm border bg-background px-2.5 py-0.5 text-xs font-medium hover:bg-muted"
            >
              {user.name ?? emailName({ key: user.template, name: null })}
            </Link>
          ))}
        </section>
      )}
      <AddLanguageDialog
        open={addingLanguage}
        has={[DEFAULT_LOCALE, ...textLocales(section.content.texts), locale]}
        onClose={() => setAddingLanguage(false)}
        onAdd={(added) => {
          setAddingLanguage(false);
          openIn(added);
        }}
      />
      <SectionDesigner
        key={section.id}
        workspaceId={workspaceId}
        section={section}
        locale={locale}
        onPickLanguage={openIn}
        onAddLanguage={() => setAddingLanguage(true)}
      />
    </div>
  );
}

/** Rename, and Delete (each email using it keeps a copy, so none changes). */
function SectionMenu({
  workspaceId,
  section,
  from,
  onAddLanguage,
}: {
  workspaceId: string;
  section: SavedSection;
  from: string | undefined;
  /** Opens "Add a language" (docs/adr/0119). */
  onAddLanguage: () => void;
}) {
  const role = useRole(workspaceId);
  const navigate = useNavigate();
  const [open, setOpen] = useState<"rename" | "delete">();
  const remove = useMutation({
    mutationFn: () =>
      call(api(workspaceId).v1.sections[":id"].$delete({ param: { id: section.id } })),
    onSuccess: async () => {
      // The emails that held it hold a copy now.
      await Promise.all(
        [
          queryKeys.sections(workspaceId),
          queryKeys.bodyDesign(workspaceId),
          queryKeys.slots(workspaceId),
        ].map((queryKey) => queries.invalidateQueries({ queryKey })),
      );
      setOpen(undefined);
      await (from
        ? navigate({ to: "/w/$workspaceId/templates/$key", params: { workspaceId, key: from } })
        : navigate({ to: "/w/$workspaceId", params: { workspaceId } }));
    },
  });
  if (role === undefined || role === "viewer") return null;
  const count = section.usedIn.length;
  return (
    <>
      <Menu
        label="More for this section"
        align="end"
        trigger={<MoreIcon />}
        triggerClassName="size-8 border text-foreground"
      >
        {(close) => (
          <>
            <MenuItem
              onSelect={() => {
                close();
                setOpen("rename");
              }}
            >
              Rename
            </MenuItem>
            <MenuItem
              hint="Write this section in another language too"
              onSelect={() => {
                close();
                onAddLanguage();
              }}
            >
              Add a language…
            </MenuItem>
            <MenuItem
              tone="destructive"
              onSelect={() => {
                close();
                setOpen("delete");
              }}
            >
              Delete section
            </MenuItem>
          </>
        )}
      </Menu>
      <NameDialog
        open={open === "rename"}
        onClose={() => setOpen(undefined)}
        title="Rename section"
        label="Name"
        hint="It's how the section is listed under Blocks › Sections."
        initial={section.name}
        action="Rename"
        submit={async (name) => {
          await call(
            api(workspaceId).v1.sections[":id"].$put({ param: { id: section.id }, json: { name } }),
          );
          await queries.invalidateQueries({ queryKey: queryKeys.sections(workspaceId) });
        }}
      />
      <Dialog
        open={open === "delete"}
        onClose={() => setOpen(undefined)}
        title={`Delete "${section.name}"?`}
        description={
          count === 0
            ? "It's removed from Blocks › Sections. No email uses it."
            : `It's removed from Blocks › Sections. ${count === 1 ? "The email that uses it keeps" : `The ${String(count)} emails that use it each keep`} a copy of it, so none of them changes.`
        }
      >
        <DialogBody>
          <p className="text-sm text-muted-foreground">You can't undo this.</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(undefined)}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
            Delete section
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

/** The section's blocks in the designer, each change saved as the section's draft. */
function SectionDesigner({
  workspaceId,
  section,
  locale,
  onPickLanguage,
  onAddLanguage,
}: {
  workspaceId: string;
  section: SavedSection;
  /** The language its text is shown and edited in. */
  locale: string;
  onPickLanguage: (locale: string) => void;
  onAddLanguage: () => void;
}) {
  const role = useRole(workspaceId);
  const theme = useQuery(themeQuery(workspaceId));
  const layout = useQuery(layoutQuery(workspaceId));
  const { unsaved } = useSaving();
  const field = `section/${section.id}`;
  const [stored] = useState<DesignerState>(() => ({
    design: section.content.design,
    texts: section.content.texts,
  }));
  const [initial] = useState<DesignerState>(() => {
    const kept = unsaved(field);
    return kept === undefined ? stored : (JSON.parse(kept) as DesignerState);
  });
  const [current, setCurrent] = useState(initial);
  const empty = current.design.elements.length === 0;
  const canEdit = role !== undefined && role !== "viewer";
  // English, the languages its text is written in (as it is now), and the one open.
  const languages = emailLanguages(undefined, locale, textLocales(current.texts));
  const touch = useAutosave(
    field,
    canonicalJson(current),
    canonicalJson(stored),
    async (value) => {
      const state = JSON.parse(value) as DesignerState;
      await call(
        api(workspaceId).v1.sections[":id"].$put({
          param: { id: section.id },
          json: { content: { design: state.design, texts: state.texts } },
        }),
      );
      // Both at once, so the drafts are read again once for the two (queries.tsx).
      await Promise.all([
        queries.invalidateQueries({ queryKey: queryKeys.sections(workspaceId) }),
        queries.invalidateQueries({ queryKey: queryKeys.preview(workspaceId) }),
      ]);
    },
    empty
      ? "A section holds at least one block: add one to save it."
      : textsRunCode(current.texts, locale)
        ? `HTML block: ${HTML_RUNS_CODE}`
        : undefined,
  );
  const fields = theme.data?.fields;
  const themeValues = Object.fromEntries(
    Object.entries(fields ?? {}).map(([name, value]) => [name, value?.value]),
  );
  const first = section.usedIn[0]?.template;
  return (
    <BodyDesigner
      deviceKey={`${workspaceId}/section/${section.id}`}
      initial={initial}
      locale={locale}
      // Only once the section has a second language (or one was just added).
      toolbarEnd={
        languages.length > 1 ? (
          <LanguageSwitcher
            languages={languages}
            current={locale}
            onPick={onPickLanguage}
            onAdd={canEdit ? onAddLanguage : undefined}
          />
        ) : undefined
      }
      variables={templateVariables({}, detailKeys())}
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
      themeFrame={
        role === undefined || role === "viewer"
          ? {
              whoChanges:
                "These are part of this workspace's Brand. A Manager or an Editor can change them.",
            }
          : { settings: <ThemeFrameSettings workspaceId={workspaceId} /> }
      }
      // Read-only until the role is known: a Viewer never edits, even for a moment.
      access={role === undefined || role === "viewer" ? "read" : "design"}
      notice={
        empty ? "A section holds at least one block: add one from Blocks to save it." : undefined
      }
      onChange={(state) => {
        touch();
        setCurrent(state);
      }}
      preview={
        first ? (
          <PreviewPane workspaceId={workspaceId} template={first} locale={locale} />
        ) : (
          <p className="text-sm text-muted-foreground">
            No email uses this section yet. Add it to one from Blocks › Sections to preview it.
          </p>
        )
      }
      inbox={first !== undefined}
      uploadImage={async (file) =>
        (await call(api(workspaceId).v1.images.$post({ form: { file } }))).url
      }
    />
  );
}
