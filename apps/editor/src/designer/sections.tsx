/**
 * Saved sections in the designer (docs/adr/0066): the palette's Sections, "Save as section"
 * for the selected blocks, adding one with "Keep in sync" (off unless turned on), and a synced
 * block's properties, where it's changed in every email or made this email's own.
 */
import type { SavedSection } from "@livery/contract";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { cardColour, type DesignTheme } from "./context.ts";
import { SectionIcon } from "./palette.tsx";
import { SectionPreview, SyncIcon, syncedLabel } from "./tree.tsx";

/** "Keep in sync": off unless turned on, with what it means under it. */
function SyncSwitch({
  checked,
  onChange,
  refused,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Why it can't be turned on here, if it can't. */
  refused?: string;
}) {
  const hint = useId();
  return (
    <div className="flex flex-col gap-1 rounded-md border px-3 py-2.5">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={hint}
        disabled={refused !== undefined}
        onClick={() => onChange(!checked)}
        className="relative inline-flex cursor-pointer items-center gap-2 rounded-sm text-left text-sm pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-3 font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span
          aria-hidden="true"
          className={cn(
            "relative inline-block h-4 w-7 shrink-0 rounded-full border transition-colors",
            checked ? "border-primary bg-primary" : "border-field bg-muted",
          )}
        >
          <span
            className={cn(
              "absolute top-px size-3 rounded-full shadow-sm transition-[left] forced-colors:bg-[ButtonText]",
              checked ? "left-[calc(100%-0.8125rem)] bg-background" : "left-px bg-foreground/60",
            )}
          />
        </span>
        Keep in sync
      </button>
      <p id={hint} className="pl-9 text-xs text-muted-foreground">
        {refused ??
          (checked
            ? "Changes to the section show in every email that uses it."
            : "Off: this email gets its own copy, which you change here only.")}
      </p>
    </div>
  );
}

/** "Save as section": a name, and whether this email keeps the blocks in sync with it. */
export function SaveSectionDialog({
  open,
  count,
  syncRefused,
  onClose,
  onSave,
}: {
  open: boolean;
  /** How many blocks are saved. */
  count: number;
  /** Why these blocks can't stay in sync here, if they can't (inside columns). */
  syncRefused?: string;
  onClose: () => void;
  onSave: (name: string, sync: boolean) => Promise<void>;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [sync, setSync] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const close = () => {
    setName("");
    setSync(false);
    setProblem(undefined);
    onClose();
  };
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setProblem("Give the section a name, like My footer.");
      return;
    }
    setBusy(true);
    try {
      await onSave(name.trim(), sync);
      close();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The section couldn't be saved.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={close}
      // While it saves it stays: closed then, the section would still be made.
      closable={!busy}
      title="Save as section"
      description={`Save ${count === 1 ? "this block" : `these ${String(count)} blocks`} to add ${count === 1 ? "it" : "them"} to any email from Blocks › Sections.`}
    >
      <form onSubmit={(event) => void submit(event)}>
        <DialogBody>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-name`}>Name</Label>
              <Input
                id={`${id}-name`}
                data-autofocus
                value={name}
                maxLength={100}
                placeholder="For example: My footer"
                aria-invalid={problem !== undefined || undefined}
                onChange={(event) => {
                  setName(event.target.value);
                  setProblem(undefined);
                }}
              />
              {problem && (
                <p role="alert" className="text-xs text-destructive">
                  {problem}
                </p>
              )}
            </div>
            <SyncSwitch checked={sync} onChange={setSync} refused={syncRefused} />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save section"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/**
 * Adding a Saved section: how it looks, and "Keep in sync", on for a section other emails hold
 * synced (as it was saved), else off. Keyed by the section, so each starts afresh.
 */
export function AddSectionDialog({
  section,
  theme,
  locale,
  chipLabel,
  syncRefused,
  onClose,
  onAdd,
}: {
  section: SavedSection | undefined;
  theme: DesignTheme;
  locale: string;
  chipLabel?: (source: string) => string | undefined;
  syncRefused?: string;
  onClose: () => void;
  onAdd: (sync: boolean) => void;
}) {
  const [sync, setSync] = useState(
    () => section !== undefined && section.usedIn.length > 0 && syncRefused === undefined,
  );
  const close = () => onClose();
  return (
    <Dialog
      open={section !== undefined}
      onClose={close}
      title={section ? `Add "${section.name}"` : "Add a section"}
      description="It goes below the selected block, or at the end of the email."
    >
      <DialogBody>
        {section && (
          <div className="flex flex-col gap-4">
            <div
              aria-label={`${section.name}, as it looks`}
              role="img"
              className="max-h-64 overflow-hidden rounded-md border p-3"
              style={{ backgroundColor: theme.backgroundColor ?? "#f3f4f6" }}
            >
              <div
                className="pointer-events-none mx-auto max-w-[600px] rounded-sm p-1"
                style={{ backgroundColor: cardColour(theme) }}
              >
                <SectionPreview
                  elements={section.content.design.elements}
                  texts={section.content.texts}
                  theme={theme}
                  locale={locale}
                  label={chipLabel}
                />
              </div>
            </div>
            <SyncSwitch
              checked={sync && syncRefused === undefined}
              onChange={setSync}
              refused={syncRefused}
            />
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button
          data-autofocus
          onClick={() => {
            onAdd(sync && syncRefused === undefined);
            close();
          }}
        >
          Add section
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** The palette's Saved sections, under the blocks. */
export function PaletteSections({
  sections,
  loading,
  error,
  onPick,
}: {
  sections: readonly SavedSection[];
  loading: boolean;
  error?: string;
  onPick: (section: SavedSection) => void;
}) {
  return (
    <section aria-label="Sections" className="mt-3 border-t pt-2">
      <div className="mb-2 flex items-center gap-1.5">
        <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Sections
        </h2>
        <InfoTip about="Sections">
          Blocks you save once, like a footer, and add to any email. To save some, select a block
          (Shift-click another to select several), then Save as section.
        </InfoTip>
      </div>
      {error !== undefined ? (
        <p role="alert" className="max-w-48 text-[0.6875rem] leading-snug text-destructive">
          Couldn't load your sections: {error}
        </p>
      ) : loading ? (
        <p className="max-w-48 text-[0.6875rem] leading-snug text-muted-foreground">Loading…</p>
      ) : sections.length === 0 ? (
        <p className="max-w-48 text-[0.6875rem] leading-snug text-muted-foreground">
          No saved sections yet.
        </p>
      ) : (
        <ul className="flex flex-wrap gap-1.5 group-data-[side]/palette:flex-col">
          {sections.map((section) => (
            <li key={section.id}>
              <Button
                variant="outline"
                size="sm"
                title={`Add "${section.name}"`}
                onClick={() => onPick(section)}
                className="max-w-full justify-start group-data-[side]/palette:w-full"
              >
                <SectionIcon />
                <span className="truncate">{section.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * A synced block's properties: what it is, "Edit section" (asking first where other emails hold
 * it too, since it changes each of them), and "Edit for this email only". Moving and removing it are on its toolbar
 * on the canvas.
 */
export function SyncedProperties({
  section,
  missing,
  emails,
  canEdit,
  canDesign,
  onEdit,
  onDetach,
}: {
  section: SavedSection | undefined;
  /**
   * Why `section` is absent: sections aren't offered here, they're loading, they
   * couldn't be loaded, or it's gone from the Workspace.
   */
  missing: "elsewhere" | "loading" | "failed" | "gone";
  /** The emails holding it synced, this one included, by name. */
  emails: readonly string[];
  /** Its text may change here (Edit section); `canDesign`, its place and copy too. */
  canEdit: boolean;
  canDesign: boolean;
  onEdit: () => void;
  onDetach: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!section) {
    return (
      <div className="flex flex-col gap-4">
        <h3 className="text-sm font-medium">Synced section</h3>
        <p className="text-sm text-muted-foreground">
          {missing === "elsewhere"
            ? "Other emails share this section, so you can't change it here."
            : missing === "loading"
              ? "Loading the section…"
              : missing === "failed"
                ? "The section couldn't be loaded just now. Reload the page to try again."
                : "This section isn't in this workspace any more. Delete the block, or add another section."}
        </p>
      </div>
    );
  }
  const count = emails.length;
  const all = count === 1 ? "this email" : `all ${String(count)} emails`;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium break-words">{section.name}</h3>
        <p className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <SyncIcon />
          {syncedLabel(count)}
        </p>
      </div>
      {canEdit && (
        <div className="flex flex-col gap-2">
          {/* Only this email holds it: nothing else changes, so there's nothing to ask. */}
          <Button size="sm" onClick={() => (count > 1 ? setAsking(true) : onEdit())}>
            Edit section
          </Button>
          {canDesign && (
            <>
              <span className="flex items-center gap-1.5">
                <Button size="sm" variant="outline" className="flex-1" onClick={onDetach}>
                  Edit for this email only
                </Button>
                <InfoTip about="Edit for this email only">
                  Makes it this email's own copy, which you change here. Changes to the section stop
                  showing in this email.
                </InfoTip>
              </span>
            </>
          )}
        </div>
      )}
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title={`Update ${all}?`}
        description={`"${section.name}" is synced: what you change shows in ${all} once you publish it.`}
      >
        <DialogBody>
          <ul aria-label="Emails using it" className="flex flex-wrap gap-1.5">
            {emails.map((email) => (
              <li
                key={email}
                className="rounded-sm border bg-background px-2 py-0.5 text-xs font-medium"
              >
                {email}
              </li>
            ))}
          </ul>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setAsking(false)}>
            Cancel
          </Button>
          {canDesign && (
            <Button
              variant="outline"
              onClick={() => {
                setAsking(false);
                onDetach();
              }}
            >
              Edit for this email only
            </Button>
          )}
          <Button
            data-autofocus
            onClick={() => {
              setAsking(false);
              onEdit();
            }}
          >
            {count === 1 ? "Edit section" : `Edit all ${String(count)} emails`}
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

/**
 * Several blocks selected together (Shift-click): save them as a section, or delete them. What
 * can't be done with these blocks stays in sight, greyed, with why under it.
 */
export function RunProperties({
  count,
  onSave,
  saveRefused,
  onDelete,
  deleteRefused,
}: {
  count: number;
  /** Absent: sections aren't offered here. */
  onSave?: () => void;
  /** Why these can't be saved as a section, if they can't (a synced section is among them). */
  saveRefused?: string;
  onDelete: () => void;
  /** Why these can't be deleted, if they can't (a Locked block is among them). */
  deleteRefused?: string;
}) {
  const why = useId();
  const refused = [saveRefused, deleteRefused].filter((reason) => reason !== undefined);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-medium">{count} blocks selected</h3>
        <InfoTip about="selecting several blocks">
          Shift-click another block to change which ones are selected.
        </InfoTip>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {onSave && (
          <Button
            size="sm"
            disabled={saveRefused !== undefined}
            aria-describedby={saveRefused ? why : undefined}
            onClick={onSave}
          >
            Save as section
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={deleteRefused !== undefined}
          aria-label={`Delete these ${String(count)} blocks`}
          aria-describedby={deleteRefused ? why : undefined}
          className="border-destructive/40 text-destructive hover:bg-destructive/5 hover:text-destructive"
          onClick={onDelete}
        >
          Delete
        </Button>
      </div>
      {refused.length > 0 && (
        <p id={why} className="text-xs text-muted-foreground">
          {refused.join(" ")}
        </p>
      )}
    </div>
  );
}
