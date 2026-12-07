import { DEFAULT_LOCALE } from "@livery/contract";
import { useEffect, useId, useState } from "react";
import { CheckIcon, ChevronDownIcon, GlobeIcon, PlusIcon, TrashIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { MenuItem, onMenuKeys, POPOVER_PANEL, usePopover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { findLanguages, languageName } from "../languages.ts";

/**
 * Which language of an email is shown and edited (docs/adr/0119), by name: shown only once the
 * email has more than English. Each other language says how much of it still shows the English
 * (`notes`), and the menu adds another or removes the open one's text.
 */
export function LanguageSwitcher({
  languages,
  current,
  notes = {},
  onPick,
  onAdd,
  addRefused,
  onRemove,
}: {
  /** English first, then the email's other languages. */
  languages: readonly string[];
  current: string;
  /** What a language's row says after its name, such as "2 texts still in English". */
  notes?: Readonly<Record<string, string | undefined>>;
  onPick: (locale: string) => void;
  /** Opens "Add a language"; absent, the menu doesn't offer it. */
  onAdd?: () => void;
  /** Why a language can't be added here: the item is greyed and says it. */
  addRefused?: string;
  /** Removes the open language's text from this email; absent, it isn't offered. */
  onRemove?: () => void;
}) {
  const { open, close, triggerProps, panelProps } = usePopover({ align: "end" });
  useEffect(() => {
    if (!open) return;
    panelProps.ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [open]);
  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        {...triggerProps}
        aria-label={`Language: ${languageName(current)}`}
        className="inline-flex h-7 max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md border bg-background pr-1.5 pl-2 text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
      >
        <GlobeIcon className="size-3.5 text-muted-foreground" />
        <span className="truncate">{languageName(current)}</span>
        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
      </button>
      <div
        {...panelProps}
        role="menu"
        aria-label="Language"
        onKeyDown={(event) => onMenuKeys(event)}
        className={cn(POPOVER_PANEL, "w-72")}
      >
        {open && (
          <>
            {languages.map((locale) => (
              <button
                key={locale}
                type="button"
                role="menuitemradio"
                aria-checked={locale === current}
                onClick={() => {
                  close();
                  if (locale !== current) onPick(locale);
                }}
                className="flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-1.5 text-left outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:py-3"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{languageName(locale)}</span>
                  {notes[locale] && (
                    <span className="text-xs text-muted-foreground">{notes[locale]}</span>
                  )}
                </span>
                <CheckIcon
                  className={cn("mt-0.5 text-primary", locale !== current && "invisible")}
                />
              </button>
            ))}
            {(onAdd || onRemove) && <div role="separator" className="my-1 border-t" />}
            {onAdd && (
              <MenuItem
                icon={<PlusIcon />}
                disabled={addRefused !== undefined}
                hint={addRefused}
                onSelect={() => {
                  close();
                  onAdd();
                }}
              >
                Add a language…
              </MenuItem>
            )}
            {onRemove && current !== DEFAULT_LOCALE && (
              <MenuItem
                icon={<TrashIcon />}
                tone="destructive"
                onSelect={() => {
                  close();
                  onRemove();
                }}
              >
                Remove {languageName(current)}…
              </MenuItem>
            )}
          </>
        )}
      </div>
    </>
  );
}

/**
 * "Add a language": found by its name (or its code), and picked. Nothing is stored by adding one:
 * the email opens in it, and it's the email's once a text is written in it.
 */
export function AddLanguageDialog({
  open,
  has,
  onClose,
  onAdd,
}: {
  open: boolean;
  /** The languages the email has already: not offered again. */
  has: readonly string[];
  onClose: () => void;
  onAdd: (locale: string) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);
  const found = open ? findLanguages(query, has) : [];
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add a language"
      description="Write this email in another language, beside the English. A text you haven't written in it yet stays in English, for its readers too."
      className="w-[26rem]"
    >
      <DialogBody>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const [first] = found;
            if (query.trim() && first) onAdd(first);
          }}
        >
          <label htmlFor={id} className="sr-only">
            Find a language
          </label>
          <Input
            id={id}
            data-autofocus
            value={query}
            autoComplete="off"
            placeholder="Find a language, such as German"
            onChange={(event) => setQuery(event.target.value)}
          />
          <div
            role="listbox"
            aria-label="Languages"
            className="flex max-h-64 flex-col overflow-y-auto rounded-md border p-1"
          >
            {found.map((locale) => (
              <button
                key={locale}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => onAdd(locale)}
                className="cursor-pointer rounded-md px-2.5 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:py-3"
              >
                {languageName(locale)}
              </button>
            ))}
            {found.length === 0 && (
              <p role="status" className="px-2.5 py-1.5 text-sm text-muted-foreground">
                No language by that name.
              </p>
            )}
          </div>
        </form>
      </DialogBody>
    </Dialog>
  );
}

/**
 * "Remove French from this email?": asked before a language's text is taken out of an email
 * (docs/adr/0119). It's a draft like any edit: live once published, and back with Discard changes.
 * A common email's (docs/adr/0122) names the Workspaces whose own version keeps its text
 * (`ownVersions`).
 */
export function RemoveLanguageDialog({
  open,
  locale,
  keeps,
  ownVersions,
  pending,
  error,
  onClose,
  onRemove,
}: {
  open: boolean;
  locale: string;
  /** Synced sections of this email that have the language too: they keep it. */
  keeps?: readonly string[];
  /**
   * The Workspaces that made this common email their own version, named in one phrase ("Maple
   * Court and Harbor Lodge"), and how many they are: the Account's removal leaves them the
   * unlocked text they have in the language.
   */
  ownVersions?: { names: string; count: number };
  pending: boolean;
  error?: string;
  onClose: () => void;
  onRemove: () => void;
}) {
  const name = languageName(locale);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      closable={!pending}
      title={`Remove ${name} from this email?`}
      className="w-[26rem]"
    >
      <DialogBody>
        <div className="flex flex-col gap-2 text-sm">
          <p>
            This email&apos;s {name} text is removed when you publish. Recipients in {name} get the
            English.
          </p>
          {keeps && keeps.length > 0 && (
            <p className="text-muted-foreground">
              {keeps.length === 1
                ? `Its section “${keeps[0] ?? ""}” stays in ${name}.`
                : `Its sections ${keeps.map((section) => `“${section}”`).join(", ")} stay in ${name}.`}
            </p>
          )}
          {ownVersions && ownVersions.count > 0 && (
            <p className="text-muted-foreground">
              {ownVersions.names} made {ownVersions.count === 1 ? "its" : "their"} own version,
              which keeps the {name} text it{" "}
              <span className="whitespace-nowrap">
                has.{" "}
                <InfoTip about="own versions">
                  An own version keeps its {name} text, except in blocks you locked, and its
                  recipients in {name} still get it. The workspace can remove it there, from the
                  email&apos;s Language menu.
                </InfoTip>
              </span>
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="destructive" disabled={pending} onClick={onRemove}>
          Remove {name}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
