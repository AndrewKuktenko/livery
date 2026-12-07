import type { Drafts, ResolvedValue } from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { MoreIcon, ResetIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuNote, MenuSeparator } from "@/components/ui/popover";
import { draftsQuery } from "../data.ts";
import { plainText } from "../designer/model.ts";

/** What a field is, in the drafts' own paths (GET /v1/drafts). */
export type DraftTarget =
  | { kind: "theme"; field: string }
  | { kind: "slot"; template: string; slot: string; locale: string }
  | { kind: "design"; template: string };

/** The draft path of `target` (GET /v1/drafts), as its diff names it. */
export function draftPath(target: DraftTarget): string {
  if (target.kind === "theme") return `theme/${target.field}`;
  if (target.kind === "design") return `templates/${target.template}/body-design`;
  return `templates/${target.template}/slots/${target.slot}/${target.locale}`;
}

/**
 * What the published Version has for `target`, when the draft differs from it: its value, or ""
 * when it had none. Undefined when the draft is as live.
 */
export function liveValueOf(drafts: Drafts | undefined, target: DraftTarget): string | undefined {
  if (!drafts || drafts.publishedVersion === null) return undefined;
  const path = draftPath(target);
  const { added, changed, removed, values } = drafts.changes;
  if (![...added, ...changed, ...removed].includes(path)) return undefined;
  return values[path]?.before ?? "";
}

const UNDO_MS = 8000;

/** At most 60 characters of `text`, with "…" when cut. */
function shorten(text: string): string {
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

/**
 * A field of the Workspace's drafts (a Theme field or a Slot): its label, a "⋯" menu that removes
 * the value or puts the live one back, and the control in between. The menu's first line is the
 * field's description (`id`).
 */
export function ManagedField({
  id,
  label,
  name,
  workspaceId,
  resolved,
  target,
  value,
  clearedMeans = "no value",
  onClear,
  onRestore,
  hint,
  inline = false,
  readOnly = false,
  children,
}: {
  id: string;
  /** The field's label element. */
  label: ReactNode;
  /** What the menu's items name: "Footer", "the subject". */
  name: string;
  workspaceId: string;
  resolved: ResolvedValue | undefined;
  target: DraftTarget;
  /** The Workspace's own value as being edited ("" when it has none). */
  value: string;
  /** What emails get once the value is removed. */
  clearedMeans?: string;
  onClear: () => void;
  /** Puts back the value a removal took away (Undo). */
  onRestore: (value: string) => void;
  /** Under the label. */
  hint?: ReactNode;
  /** One row: the label, the control and the menu side by side (the email's subject strip). */
  inline?: boolean;
  /** Shown, not changed (a Viewer's): no menu to remove or restore it. */
  readOnly?: boolean;
  children: ReactNode;
}) {
  const drafts = useQuery(draftsQuery(workspaceId));
  const [confirm, setConfirm] = useState(false);
  const [cleared, setCleared] = useState<string>();
  const [said, setSaid] = useState<string>();

  useEffect(() => {
    if (cleared === undefined && said === undefined) return undefined;
    const timer = setTimeout(() => {
      setCleared(undefined);
      setSaid(undefined);
    }, UNDO_MS);
    return () => clearTimeout(timer);
  }, [cleared, said]);

  function clear() {
    setConfirm(false);
    setSaid(undefined);
    setCleared(value);
    onClear();
  }

  const own = resolved?.source === "workspace";
  const notSet = !resolved || (resolved.source === "default" && !resolved.value);
  const source = notSet ? "Not set" : own ? "" : "The default";
  const live = liveValueOf(drafts.data, target);
  const restorable = live !== undefined && live !== value;
  const resettable = own && !confirm;

  // A field's own menu (Brand, the details) shows only while it has something to offer; the
  // email's subject strip keeps its, so its rows line up.
  const offers = inline || resettable || restorable || confirm;
  const menu =
    readOnly || !offers ? null : (
      <Menu
        label={`Options for ${name}`}
        trigger={<MoreIcon />}
        // On a phone the field row sits right under it: its touch area stops at its own foot.
        triggerClassName={
          inline ? "shrink-0" : "-my-1 -mr-1.5 max-sm:pointer-coarse:after:bottom-0"
        }
      >
        {(close) => (
          <>
            {source && <MenuNote>{source}</MenuNote>}
            {resettable && (
              <>
                {source && <MenuSeparator />}
                <MenuItem
                  icon={<ResetIcon />}
                  hint={`Emails then get ${clearedMeans}`}
                  onSelect={() => {
                    close();
                    setConfirm(true);
                  }}
                >
                  <ButtonText visible="Remove this value…" full={`Remove this value: ${name}`} />
                </MenuItem>
              </>
            )}
            {restorable && (
              <>
                <MenuSeparator />
                <MenuItem
                  icon={<ResetIcon />}
                  hint={live ? `Live: ${shorten(plainText(live))}` : "Live: no value"}
                  onSelect={() => {
                    close();
                    setCleared(undefined);
                    onRestore(live);
                    setSaid("Back to the live value.");
                  }}
                >
                  <ButtonText
                    visible="Restore the live value"
                    full={`Restore the live value: ${name}`}
                  />
                </MenuItem>
              </>
            )}
            {!resettable && !restorable && (
              <p className="px-2.5 pb-1.5 text-xs text-muted-foreground">
                Nothing else to do here: type in the field to change it.
              </p>
            )}
          </>
        )}
      </Menu>
    );
  return (
    <div className="flex flex-col gap-1.5">
      {inline ? (
        // Side by side on wider screens; on a phone, the label and menu over the field.
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 sm:grid-cols-[6rem_minmax(0,1fr)_auto] sm:items-start">
          <div className="col-start-1 row-start-1 flex min-h-7 items-center sm:h-9">{label}</div>
          <div className="col-span-2 row-start-2 flex min-w-0 items-start gap-1.5 sm:col-span-1 sm:col-start-2 sm:row-start-1">
            {children}
          </div>
          <div className="col-start-2 row-start-1 flex items-center sm:col-start-3 sm:h-9">
            {menu}
          </div>
        </div>
      ) : (
        <>
          {/* In a narrow column (the designer's Properties) a long label wraps; its menu stays
              at the end of its first line. */}
          <div className="flex min-h-7 items-start gap-x-2">
            <div className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-x-1">
              {label}
            </div>
            <div className="flex h-7 shrink-0 items-center">{menu}</div>
          </div>
          {hint}
          {children}
        </>
      )}
      <p id={id} className="sr-only">
        {source}
      </p>
      {confirm && (
        <div
          role="alertdialog"
          aria-label={`Remove ${name}?`}
          className="flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-xs"
        >
          <span className="flex-1">Every email then gets {clearedMeans}.</span>
          <Button size="xs" variant="destructive" onClick={clear}>
            Remove
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setConfirm(false)}>
            Cancel
          </Button>
        </div>
      )}
      {cleared !== undefined && !own && (
        <p role="status" className="flex items-center gap-2 text-xs">
          Removed.
          <Button
            size="xs"
            variant="link"
            className="h-auto px-0"
            onClick={() => {
              onRestore(cleared);
              setCleared(undefined);
            }}
          >
            Undo
          </Button>
        </p>
      )}
      {said && (
        <p role="status" className="text-xs text-success">
          {said}
        </p>
      )}
    </div>
  );
}

/** A short visible label, read out in full ("Remove this value: Footer") to name its field. */
export function ButtonText({ visible, full }: { visible: string; full: string }) {
  return (
    <>
      <span aria-hidden="true">{visible}</span>
      <span className="sr-only">{full}</span>
    </>
  );
}
