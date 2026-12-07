import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { ChevronRightIcon, CodeIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Textarea } from "@/components/ui/input";
import { api, call } from "../api.ts";
import { layoutQuery, queryKeys } from "../data.ts";
import { queries } from "../queries.tsx";
import { useAutosave, useSaving } from "../saving.tsx";
import { PageHeader } from "./page-header.tsx";
import { PreviewPane } from "./preview-pane.tsx";
import { DeveloperPageBanner } from "./developer.tsx";
import { LOOK_AND_FEEL } from "./workspace-shell.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/layout");

/**
 * The Workspace's Layout: the frame around every email, in code (MJML), for developers. The
 * default one is a shell, since a design owns the whole email (docs/adr/0049); its own Slots
 * (Shared Slots) are written through the API (developer docs).
 */
export function LayoutPage() {
  const { workspaceId } = route.useParams();
  const layout = useQuery(layoutQuery(workspaceId));
  return (
    <div className="grid gap-8 min-[1080px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col">
        <PageHeader title="Layout code" description="The frame around every email, in code." />
        <DeveloperPageBanner className="mb-6">
          The colours, logo and sender are on{" "}
          <Link
            to="/w/$workspaceId/theme"
            params={{ workspaceId }}
            className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
          >
            {LOOK_AND_FEEL}
          </Link>
          ; this page is the code around each email's design.
        </DeveloperPageBanner>
        {layout.error && (
          <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
            <span>Couldn't load the Layout: {layout.error.message}</span>
            <Button variant="outline" size="xs" onClick={() => void layout.refetch()}>
              Try again
            </Button>
          </div>
        )}
        {layout.data && layout.isFetchedAfterMount && (
          <LayoutContent workspaceId={workspaceId} stored={layout.data.mjml} />
        )}
      </div>
      <PreviewPane workspaceId={workspaceId} />
    </div>
  );
}

/** Matches the Layout placing the body Slot: `{{ slot.body }}`, filters allowed. */
const PLACES_BODY = /\{\{-?\s*slot\.body\b/;

/** The Layout's MJML, saved as it's edited. */
function LayoutContent({ workspaceId, stored }: { workspaceId: string; stored: string }) {
  const { unsaved } = useSaving();
  // An edit whose save hasn't landed yet comes back with the page (saving.tsx).
  const [mjml, setMjml] = useState(() => unsaved("layout") ?? stored);
  useAutosave("layout", mjml, stored, async (next) => {
    await call(api(workspaceId).v1.layout.$put({ json: { mjml: next } }));
    await queries.invalidateQueries({ queryKey: queryKeys.preview(workspaceId) });
  });
  const missingBody = !PLACES_BODY.test(mjml);
  return (
    <>
      <details
        className="group rounded-lg border bg-background shadow-xs"
        open={missingBody || undefined}
      >
        <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-lg px-4 py-3 text-sm outline-none select-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/70 [&::-webkit-details-marker]:hidden">
          <ChevronRightIcon className="text-muted-foreground transition-transform group-open:rotate-90" />
          <CodeIcon className="text-muted-foreground" />
          <span className="font-medium">Layout code</span>
          <InfoTip about="Layout code">
            Each email&apos;s design holds its own logo and footer, so most workspaces never change
            it. It&apos;s written in MJML, a markup for email that publishing turns into HTML every
            inbox shows the same way, Outlook included.
          </InfoTip>
          <span className="text-muted-foreground">MJML, for developers</span>
        </summary>
        <div className="flex flex-col gap-3 border-t px-4 py-4">
          <p className="text-sm text-muted-foreground">
            Use <code>{"{{ theme.<field> }}"}</code> for the Theme,{" "}
            <code>{"{{ workspace.<field> }}"}</code> for the workspace&apos;s fields and{" "}
            <code>{"{{ slot.<name> }}"}</code> for text.
          </p>
          <LayoutEditor mjml={mjml} onChange={setMjml} missingBody={missingBody} />
        </div>
      </details>
    </>
  );
}

function LayoutEditor({
  mjml,
  onChange,
  missingBody,
}: {
  mjml: string;
  onChange: (mjml: string) => void;
  missingBody: boolean;
}) {
  const gutter = useRef<HTMLDivElement>(null);
  const lines = mjml.split("\n").length;
  return (
    <div className="flex flex-col gap-3">
      {missingBody && (
        <p role="alert" className="rounded-md bg-warning/[0.08] px-3 py-2 text-sm">
          The Layout doesn't place <code>{"{{ slot.body }}"}</code>, so every email goes out without
          its body. Put it back where the content belongs.
        </p>
      )}
      {/* Line numbers, so "line 21" in an MJML error can be found; lines don't wrap. */}
      <div className="flex min-h-[560px] overflow-hidden rounded-md border border-field focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/15">
        <div
          ref={gutter}
          aria-hidden
          className="shrink-0 overflow-hidden border-r bg-canvas py-2 pr-2 pl-3 text-right font-mono text-xs leading-5 text-muted-foreground select-none"
        >
          {Array.from({ length: lines }, (_, index) => (
            <div key={index}>{index + 1}</div>
          ))}
        </div>
        <Textarea
          aria-label="Layout MJML"
          spellCheck={false}
          wrap="off"
          value={mjml}
          onChange={(event) => onChange(event.target.value)}
          onScroll={(event) => {
            if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop;
          }}
          className="min-h-[560px] flex-1 resize-none rounded-none border-0 text-xs leading-5 whitespace-pre focus-visible:ring-0"
        />
      </div>
    </div>
  );
}
