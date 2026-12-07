import { canonicalJson, type SavedSection } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { MoreIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { Menu, MenuItem } from "@/components/ui/popover";
import { api, call } from "../api.ts";
import {
  accountSectionsQuery,
  accountWorkspacesQuery,
  commonTemplatesQuery,
  queryKeys,
  themeQuery,
} from "../data.ts";
import { BodyDesigner, type DesignerState } from "../designer/designer.tsx";
import { HTML_RUNS_CODE, textsRunCode } from "../designer/model.ts";
import { queries } from "../queries.tsx";
import { SaveProblem, SaveStatus, SavingProvider, useAutosave } from "../saving.tsx";
import { InHeader, PageTitle } from "./account-area.tsx";

const route = getRouteApi("/_signedIn/a/$accountId/sections/$sectionId");

/** What the section page was opened from: the common email whose synced block led here. */
export interface AccountSectionSearch {
  from?: string;
}

/**
 * An Account section's own page (docs/adr/0079): its blocks in the designer, saved as they
 * change. Every common email holding it shows the change, and sends it when it's published.
 */
export function AccountSectionPage() {
  const { accountId, sectionId } = route.useParams();
  const { from } = route.useSearch();
  const sections = useQuery(accountSectionsQuery(accountId));
  const commons = useQuery(commonTemplatesQuery(accountId));
  const section = sections.data?.sections.find((saved) => saved.id === sectionId);
  const fromEmail = commons.data?.commonTemplates.find((email) => email.id === from);
  const back = fromEmail ? (
    <Link
      to="/a/$accountId/emails/$id"
      params={{ accountId, id: fromEmail.id }}
      className="text-sm font-medium text-muted-foreground hover:text-foreground"
    >
      ← Back to {fromEmail.name}
    </Link>
  ) : (
    <Link
      to="/a/$accountId/emails"
      params={{ accountId }}
      className="text-sm font-medium text-muted-foreground hover:text-foreground"
    >
      ← Common emails
    </Link>
  );
  if (sections.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!section) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        <p className="text-sm text-muted-foreground">This section isn't in the account any more.</p>
      </div>
    );
  }
  return (
    <SavingProvider key={section.id}>
      <InHeader>
        <SaveStatus />
      </InHeader>
      <div className="flex min-w-0 flex-col">
        <div className="mb-3">{back}</div>
        <SectionTitle accountId={accountId} section={section} />
        <SaveProblem />
        <SectionDesigner accountId={accountId} section={section} />
      </div>
    </SavingProvider>
  );
}

function SectionTitle({ accountId, section }: { accountId: string; section: SavedSection }) {
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);
  const names = section.usedIn.map((user) => user.name ?? user.template);
  const remove = useMutation({
    mutationFn: () =>
      call(
        api().v1.accounts[":accountId"].sections[":id"].$delete({
          param: { accountId, id: section.id },
        }),
      ),
    onSuccess: async () => {
      await queries.invalidateQueries({ queryKey: queryKeys.accountSections(accountId) });
      await queries.invalidateQueries({ queryKey: queryKeys.commonTemplates(accountId) });
      await navigate({ to: "/a/$accountId/emails", params: { accountId } });
    },
  });
  return (
    <>
      <PageTitle
        title={section.name}
        intro={
          names.length === 0
            ? "No common email uses it synced yet."
            : `Used in ${names.join(", ")}. Each email sends your changes when you publish it.`
        }
        tip="Changes save as you go. Workspaces get this section locked: they can't change it."
        action={
          <Menu
            label={`More for ${section.name}`}
            align="end"
            trigger={<MoreIcon />}
            triggerClassName="size-8 border text-foreground"
          >
            {(close) => (
              <MenuItem
                tone="destructive"
                hint="Emails using it keep its blocks as they are."
                onSelect={() => {
                  close();
                  setDeleting(true);
                }}
              >
                Delete section
              </MenuItem>
            )}
          </Menu>
        }
      />
      <Dialog open={deleting} onClose={() => setDeleting(false)} title={`Delete ${section.name}?`}>
        <DialogBody>
          <p className="text-sm">
            Every common email using it keeps its blocks as they are now, so no email changes.
          </p>
          {remove.error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {remove.error.message}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setDeleting(false)}>
            Keep it
          </Button>
          <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
            Delete
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

/** The section's blocks, in the first workspace's Theme, saved to the section as they change. */
function SectionDesigner({ accountId, section }: { accountId: string; section: SavedSection }) {
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  const shownIn = workspaces.data?.workspaces[0]?.workspaceId ?? "";
  const theme = useQuery({ ...themeQuery(shownIn), enabled: !!shownIn });
  const field = `account-section/${section.id}`;
  const [stored] = useState<DesignerState>(() => ({
    design: section.content.design,
    texts: section.content.texts,
  }));
  const [current, setCurrent] = useState(stored);
  const empty = current.design.elements.length === 0;
  const touch = useAutosave(
    field,
    canonicalJson(current),
    canonicalJson(stored),
    async (value) => {
      const next = JSON.parse(value) as DesignerState;
      await call(
        api().v1.accounts[":accountId"].sections[":id"].$put({
          param: { accountId, id: section.id },
          json: { content: { design: next.design, texts: next.texts } },
        }),
      );
      await queries.invalidateQueries({ queryKey: queryKeys.accountSections(accountId) });
      await queries.invalidateQueries({ queryKey: queryKeys.commonTemplates(accountId) });
    },
    empty
      ? "A section holds at least one block: add one to save it."
      : textsRunCode(current.texts)
        ? `HTML block: ${HTML_RUNS_CODE}`
        : undefined,
  );
  const fields = theme.data?.fields;
  return (
    <BodyDesigner
      deviceKey={field}
      initial={stored}
      locale="en-US"
      variables={[]}
      lists={[]}
      theme={{
        primaryColor: fields?.primaryColor?.value,
        textColor: fields?.textColor?.value,
        backgroundColor: fields?.backgroundColor?.value,
        cardColor: fields?.cardColor?.value,
        emailWidth: fields?.emailWidth?.value,
        cardRadius: fields?.cardRadius?.value,
        cardBorderWidth: fields?.cardBorderWidth?.value,
        cardBorderColor: fields?.cardBorderColor?.value,
        cardPadding: fields?.cardPadding?.value,
        cardMargin: fields?.cardMargin?.value,
        fontFamily: fields?.fontFamily?.value,
        logoUrl: fields?.logoUrl?.value,
        senderName: fields?.senderName?.value,
      }}
      access="design"
      notice={
        empty ? "A section holds at least one block: add one from Blocks to save it." : undefined
      }
      onChange={(state) => {
        touch();
        setCurrent(state);
      }}
      preview={
        <p className="p-4 text-sm text-muted-foreground">
          Open a common email using this section to see how inboxes show it.
        </p>
      }
    />
  );
}
