import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { CheckIcon, DetailIcon, PlusIcon, SearchIcon, TrashIcon } from "@/components/icons";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label } from "@/components/ui/input";
import { onMenuKeys, POPOVER_PANEL, usePopover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import {
  accountFieldAt,
  accountFieldNamed,
  accountFields,
  accountFieldsTitle,
} from "../account-fields.ts";
import { CHIP_SAMPLE, chipParts } from "../designer/liquid-html.ts";
import {
  DATE_STYLES,
  dateStyleOf,
  fieldOutput,
  filterWords,
  insertedOutput,
  outputSource,
  shownThrough,
  withDateStyle,
  type DateStyle,
  type FieldOutput,
} from "../field-output.ts";
import { detailLabel, isDateDetail } from "../workspace-details.ts";
import { track } from "../telemetry.ts";

/** The open email's fields by key, named as the person named them: its own and its Account's. */
let detailNames: ReadonlyMap<string, string> = new Map();

/** The open email's own date fields by key (`dateFields` in details.ts). */
let dateFieldKeys: ReadonlySet<string> = new Set();

/**
 * Names the open email's fields (`detailNames` in details.ts, and the Account's fields) wherever
 * a variable is shown: the picker and the chips. Set by the email's page as it renders, with its
 * own date fields (`dates`), which go in as dates people read (`fieldToken`).
 */
export function setVariableNames(
  names: ReadonlyMap<string, string>,
  dates: ReadonlySet<string> = new Set(),
): void {
  detailNames = names;
  dateFieldKeys = dates;
}

/** Whether `path` is a date field: the email's own, its Account's or its Workspace's. */
export function isDateField(path: string): boolean {
  return dateFieldKeys.has(path) || accountFieldAt(path)?.type === "date" || isDateDetail(path);
}

/**
 * The Liquid a field goes in as: `{{ firstName }}`, and a date field as a date people read,
 * `{{ pickedUpAt | format_date: "long" }}` (November 14, 2026, docs/adr/0111).
 */
export function fieldToken(path: string): string {
  return outputSource(insertedOutput(path, isDateField(path)));
}

/**
 * Adds a detail named `name` to the open email, with `example` for the preview, and
 * answers its variable (`bookingDate`). It refuses by throwing, in words a person can read.
 */
export type AddDetail = (name: string, example: string) => Promise<string>;

/** The open email's way of adding a detail, where its details are the editor's to add. */
const DetailAdder = createContext<AddDetail | undefined>(undefined);

/**
 * Lets the pickers under it add a detail without leaving what's being written ("Add a
 * detail…"). The email's page gives it `add` (`useDetailAdder`), or undefined where details
 * aren't added here (an email set up in code, a Viewer).
 */
export function DetailAdderProvider({
  add,
  children,
}: {
  add: AddDetail | undefined;
  children: ReactNode;
}) {
  return <DetailAdder.Provider value={add}>{children}</DetailAdder.Provider>;
}

/**
 * The examples of the details added here ("Add a detail…"), by variable: what their chips show
 * from the moment they're put in, before the page has the email's details again.
 */
const addedExamples = new Map<string, string>();

/** Forgets the examples of the details added here: the email they were added to is left. */
export function forgetAddedDetails(): void {
  addedExamples.clear();
}

/**
 * The variables that read as words in a sentence: the recipient's details and the Workspace's.
 * The Brand's (its colours, logo, font, time zone and the like) are how the email looks and is
 * sent, not something to say or to ask about.
 */
export function sentenceVariables(variables: readonly string[]): string[] {
  return variables.filter((path) => sourceOf(path) !== "theme");
}

/**
 * What a variable is called in words: a detail's own name ("First name"), else its
 * path in words, `booking.checkIn` → "Booking check in".
 */
export function variableName(path: string): string {
  const named = detailNames.get(path) ?? detailLabel(path) ?? THEME_NAMES[path];
  if (named) return named;
  const words = path
    .replace(/^(theme|workspace)\./, "")
    .split(".")
    .map((part) =>
      part
        .replace(/Url$/, " URL")
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/_/g, " ")
        .toLowerCase(),
    )
    .join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The Brand's colours and logo, by the names the Brand page gives them: what a chip for one says
 * where a text already has it. The picker offers none of the Brand's values (`sentenceVariables`).
 */
const THEME_NAMES: Readonly<Record<string, string>> = {
  "theme.logoUrl": "Logo",
  "theme.primaryColor": "Primary colour",
  "theme.backgroundColor": "Background colour",
  "theme.cardColor": "Card colour",
  "theme.textColor": "Text colour",
};

/** What "Insert a field" is, on hover. */
const DETAIL_TIP =
  "Insert a field: words filled in for each email, like a name, an order number, a date or a link";

/** How many variables the picker lists before it offers a search. */
const SEARCH_FROM = 9;

/** Where a variable's value comes from, as the picker sorts them. */
function sourceOf(path: string): "data" | "account" | "workspace" | "theme" {
  if (path.startsWith("workspace.")) return "workspace";
  if (path.startsWith("theme.")) return "theme";
  if (accountFieldAt(path)) return "account";
  return "data";
}

/**
 * The picker's groups, in order: the email's own fields first (they're what it's personal with),
 * then its Account's (sent by the Account's app with every email), then the Workspace's. A group
 * with nothing in it isn't shown.
 */
function sources(): { id: "data" | "account" | "workspace"; title: string }[] {
  return [
    { id: "data", title: "This email's fields" },
    { id: "account", title: accountFieldsTitle(accountFields().account) },
    { id: "workspace", title: "Your workspace's fields" },
  ];
}

/** A value as the picker shows it: text, numbers, a list's length; nothing for no value. */
function shown(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (Array.isArray(value)) return `${String(value.length)} items`;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "…";
}

/**
 * "Insert a field": the variables a text can use, in words, grouped by where they come
 * from (this email's fields first, then its Account's, then your workspace's: `sources`), each
 * with the value the preview gives it. A variable with no value there is marked, because it
 * prints nothing (and an empty link or image breaks). A long list has a search. Where the
 * email's fields are the editor's to add (`DetailAdderProvider`), "Add a field…" makes one here
 * and puts it in, or offers the Account's field by that name instead. In a text's
 * formatting bar (`control`) it's one of the bar's icons and one of its arrow-key stops.
 */
export function VariablePicker({
  variables,
  sampleOf,
  onInsert: insert,
  disabled,
  compact = false,
  className,
  control,
}: {
  /**
   * Its mark alone, its words read out and shown on hover: always (the email's subject strip),
   * or (`"phone"`) in a phone-sized window (the canvas text's strip).
   */
  compact?: boolean | "phone";
  variables: readonly string[];
  /** The value the preview gives a variable, if any. */
  sampleOf?: (path: string) => unknown;
  onInsert: (variable: string) => void;
  disabled?: boolean;
  className?: string;
  /** One of a formatting bar's controls: its icon alone, a stop in the bar's arrow-key order. */
  control?: { ref: (node: HTMLElement | null) => void; tabIndex: number; onFocus: () => void };
}) {
  const onInsert = (variable: string) => {
    insert(variable);
    track("field inserted");
  };
  const { open, close, triggerProps, panelProps } = usePopover({
    align: control ? "start" : "end",
    clearOfText: true,
  });
  const [filter, setFilter] = useState("");
  /** "Add a field…" chosen: the menu is the new field's form until it's added or left. */
  const [adding, setAdding] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) {
      setFilter("");
      setAdding(false);
    } else if (adding) return;
    else if (search.current) search.current.focus();
    else panelProps.ref.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open, adding, panelProps.ref]);
  const adder = useContext(DetailAdder);
  const add = disabled ? undefined : adder;
  const offered = sentenceVariables(variables);
  const searchable = offered.length >= SEARCH_FROM;
  const needle = filter.trim().toLowerCase();
  const matches = offered.filter(
    (path) => !needle || variableName(path).toLowerCase().includes(needle),
  );
  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        disabled={disabled || (offered.length === 0 && !add)}
        title={offered.length === 0 && !add ? "This email has no fields to put in" : DETAIL_TIP}
        // Keep the text's cursor where it is: don't take focus on mouse down.
        onMouseDown={(event) => event.preventDefault()}
        {...triggerProps}
        {...(control && {
          ref: (node: HTMLButtonElement | null) => {
            triggerProps.ref.current = node;
            control.ref(node);
          },
          tabIndex: control.tabIndex,
          onFocus: control.onFocus,
          "aria-label": "Insert a field",
        })}
        className={
          control
            ? className
            : cn(
                "relative inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border bg-background px-2 text-xs font-medium text-foreground/80 outline-none pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-2 hover:border-foreground/20 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-50",
                className,
              )
        }
      >
        <DetailIcon className={control ? undefined : "size-3.5"} />
        {!control && (
          <span
            className={cn(
              "whitespace-nowrap",
              compact === true && "sr-only",
              compact === "phone" && "max-sm:sr-only",
            )}
          >
            Insert a field
          </span>
        )}
      </button>
      <div
        {...panelProps}
        role={adding ? "dialog" : "menu"}
        aria-label={adding ? "New field" : "Fields"}
        onKeyDown={adding ? undefined : onMenuKeys}
        className={cn(POPOVER_PANEL, "w-72 p-0")}
      >
        {open && adding && add && (
          <NewDetail
            taken={offered.filter((path) => sourceOf(path) === "data").map(variableName)}
            add={add}
            onBack={() => setAdding(false)}
            onAdded={(key, name, example) => {
              // Named at once, before the email's fields are read again: its chip says so.
              detailNames = new Map(detailNames).set(key, name);
              if (example) addedExamples.set(key, example);
              onInsert(key);
              close();
            }}
            onUse={(key) => {
              // The Account's field by that name: put in, and nothing added to the email.
              onInsert(key);
              close();
            }}
          />
        )}
        {open && !adding && (
          <>
            {searchable && (
              <div className="relative border-b">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
                <input
                  ref={search}
                  aria-label="Search"
                  placeholder="Search"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      panelProps.ref.current
                        ?.querySelector<HTMLElement>('[role="menuitem"]')
                        ?.focus();
                    }
                    if (event.key === "Enter" && matches[0]) {
                      event.preventDefault();
                      onInsert(matches[0]);
                      close();
                    }
                  }}
                  className="h-10 w-full bg-transparent pr-3 pl-9 text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
            )}
            <FieldChoices
              offered={offered}
              matches={matches}
              sampleOf={sampleOf}
              verb="Insert"
              onChoose={(path) => {
                onInsert(path);
                close();
              }}
            />
            {add && (
              <div className="border-t p-1">
                <AddFieldItem onClick={() => setAdding(true)} />
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

/**
 * The fields a menu offers, grouped by where they come from (`sources`), each with the value the
 * preview gives it, and `current` marked: the list of "Insert a field" and of a chip's menu.
 */
function FieldChoices({
  offered,
  matches,
  sampleOf,
  current,
  verb,
  onChoose,
}: {
  offered: readonly string[];
  matches: readonly string[];
  sampleOf?: (path: string) => unknown;
  current?: string;
  /** What choosing one does, in the item's name for a screen reader: "Insert First name". */
  verb: string;
  onChoose: (path: string) => void;
}) {
  return (
    <div className="max-h-[min(22rem,55vh)] overflow-y-auto p-1">
      {sources().map((source) => {
        const paths = matches.filter((path) => sourceOf(path) === source.id);
        if (paths.length === 0) return null;
        return (
          <div key={source.id} role="group" aria-label={source.title} className="mb-1">
            <div className="px-2.5 pt-2 pb-1 text-xs font-medium text-muted-foreground">
              {source.title}
            </div>
            {paths.map((path) => {
              const value = sampleOf ? shown(sampleOf(path)) : undefined;
              const empty = sampleOf !== undefined && value === undefined;
              const chosen = path === current;
              return (
                <button
                  key={path}
                  type="button"
                  role={current === undefined ? "menuitem" : "menuitemradio"}
                  aria-checked={current === undefined ? undefined : chosen}
                  aria-label={chosen ? variableName(path) : `${verb} ${variableName(path)}`}
                  onClick={() => onChoose(path)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 text-left outline-none hover:bg-muted focus-visible:bg-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]",
                    chosen && "bg-primary/10 text-primary",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate text-sm">{variableName(path)}</span>
                  {chosen && <CheckIcon aria-hidden className="size-3.5 shrink-0" />}
                  {empty ? (
                    <span
                      className="shrink-0 text-xs text-warning"
                      title="Empty in the preview, so nothing shows"
                    >
                      Empty
                    </span>
                  ) : (
                    value !== undefined && <SampleValue value={value} />
                  )}
                </button>
              );
            })}
          </div>
        );
      })}
      {matches.length === 0 && (
        <p className="px-2.5 py-2 text-sm text-muted-foreground">
          {offered.length === 0 ? "No fields yet." : "Nothing matches."}
        </p>
      )}
    </div>
  );
}

/** "Add a field…", at the foot of a field menu. */
function AddFieldItem({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm font-medium text-primary outline-none hover:bg-muted focus-visible:bg-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
    >
      <PlusIcon className="size-3.5" />
      Add a field…
    </button>
  );
}

/** What each date style is called beside its example, and in place of one. */
const DATE_STYLE_NAMES: Record<DateStyle | "sent", string> = {
  long: "Long date",
  medium: "Short month",
  short: "Numbers",
  full: "With weekday",
  sent: "As your app sends it",
};

/**
 * "Shown as": the ways a date field can read, each as its example would ("November 14, 2026"),
 * the field's own checked.
 */
function DateStyles({
  output,
  current,
  exampleOf,
  onChoose,
}: {
  output: FieldOutput;
  current: DateStyle | "sent" | undefined;
  exampleOf?: (source: string) => string | undefined;
  onChoose: (style: DateStyle | "sent") => void;
}) {
  const styles = [...DATE_STYLES, "sent"] as const;
  return (
    <div role="group" aria-label="Shown as" className="border-b p-1">
      <div className="flex items-center gap-1.5 px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
        Shown as
        <InfoTip about="How a date reads">
          How this date reads in the email, in your workspace's time zone.
        </InfoTip>
      </div>
      {styles.map((style) => {
        const example = exampleOf?.(outputSource(withDateStyle(output, style)));
        const chosen = style === current;
        return (
          <button
            key={style}
            type="button"
            role="menuitemradio"
            aria-checked={chosen}
            aria-label={example ?? DATE_STYLE_NAMES[style]}
            onClick={() => onChoose(style)}
            className={cn(
              "flex w-full cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 text-left outline-none hover:bg-muted focus-visible:bg-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]",
              chosen && "bg-primary/10 text-primary",
            )}
          >
            <span className="min-w-0 flex-1 truncate text-sm">
              {example ?? DATE_STYLE_NAMES[style]}
            </span>
            {chosen && <CheckIcon aria-hidden className="size-3.5 shrink-0" />}
            {example !== undefined && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {DATE_STYLE_NAMES[style]}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The menu a click on a field's chip in a text opens, under the chip: which field it is, how it's
 * shown (a date field's styles, other filters in words), the other fields to put in its place
 * (the same list as "Insert a field"), a new one ("Add a field…", where the email's fields are
 * the editor's to add), and Remove. It leaves the focus in the text, with the cursor beside the
 * chip, so what's typed next still goes there (and the text closes the menu). Choosing one,
 * Escape or a click elsewhere closes it (`onClose`).
 */
export function ChipFieldMenu({
  chip,
  current,
  source,
  variables,
  sampleOf,
  exampleOf,
  onReplace,
  onRestyle,
  onRemove,
  onClose,
}: {
  /** The chip it opens under. */
  chip: HTMLElement;
  /** The chip's field (`firstName`, `workspace.appName`). */
  current: string;
  /** The chip's Liquid, its filters included: `{{ pickedUpAt | format_date: "long" }}`. */
  source: string;
  variables: readonly string[];
  sampleOf?: (path: string) => unknown;
  /** What a chip for `source` shows (its example, as printed), for the date styles. */
  exampleOf?: (source: string) => string | undefined;
  onReplace: (variable: string) => void;
  /** Puts `source` (the same field, shown another way) in the chip's place. */
  onRestyle: (source: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { open, close, panelProps } = usePopover({ anchor: chip, clearOfText: true });
  const [filter, setFilter] = useState("");
  const [adding, setAdding] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const opened = useRef(false);
  const closing = useRef(onClose);
  closing.current = onClose;
  // Opened as it's made, under its chip; closed (a choice, Escape, a click elsewhere): gone.
  useEffect(() => {
    panelProps.ref.current?.showPopover();
  }, [panelProps.ref]);
  useEffect(() => {
    if (open) opened.current = true;
    else if (opened.current) closing.current();
  }, [open]);
  const add = useContext(DetailAdder);
  const offered = sentenceVariables(variables);
  const searchable = offered.length >= SEARCH_FROM;
  const needle = filter.trim().toLowerCase();
  const matches = offered.filter(
    (path) => !needle || variableName(path).toLowerCase().includes(needle),
  );
  const choose = (path: string) => {
    if (path !== current) onReplace(path);
    close();
  };
  const output = fieldOutput(source);
  // A date field's styles are offered, the one it has checked ("sent" with none, undefined for a
  // date filter the styles don't cover); what any other filter does is said in words.
  const dateStyle = output && isDateField(current) ? dateStyleOf(output) : "none";
  const shownAs =
    output &&
    filterWords(
      dateStyle === "none" || dateStyle === undefined
        ? output.filters
        : withDateStyle(output, "sent").filters,
    );
  return (
    <div
      {...panelProps}
      role={adding ? "dialog" : "menu"}
      aria-label={adding ? "New field" : `Field: ${variableName(current)}`}
      onKeyDown={adding ? undefined : (event) => onMenuKeys(event)}
      className={cn(POPOVER_PANEL, "w-72 p-0")}
    >
      {open && adding && add && (
        <NewDetail
          taken={offered.filter((path) => sourceOf(path) === "data").map(variableName)}
          add={add}
          onBack={() => setAdding(false)}
          onAdded={(key, name, example) => {
            detailNames = new Map(detailNames).set(key, name);
            if (example) addedExamples.set(key, example);
            choose(key);
          }}
          onUse={choose}
        />
      )}
      {open && !adding && (
        <>
          <div className="flex items-center gap-1.5 border-b px-3 py-2 text-xs text-muted-foreground">
            Field
            <span className="min-w-0 truncate font-medium text-foreground">
              {variableName(current)}
            </span>
            <InfoTip about="Changing a field">
              Choose another field to put in its place. The words around it stay as they are.
            </InfoTip>
          </div>
          {shownAs && (
            <div className="border-b px-3 py-2 text-xs text-muted-foreground">Shown {shownAs}</div>
          )}
          {dateStyle !== "none" && output && (
            <DateStyles
              output={output}
              current={dateStyle}
              exampleOf={exampleOf}
              onChoose={(style) => {
                if (style !== dateStyle) onRestyle(outputSource(withDateStyle(output, style)));
                close();
              }}
            />
          )}
          {searchable && (
            <div className="relative border-b">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={search}
                aria-label="Search"
                placeholder="Search"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    panelProps.ref.current
                      ?.querySelector<HTMLElement>('[role^="menuitem"]')
                      ?.focus();
                  }
                  if (event.key === "Enter" && matches[0]) {
                    event.preventDefault();
                    choose(matches[0]);
                  }
                }}
                className="h-10 w-full bg-transparent pr-3 pl-9 text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
          )}
          <FieldChoices
            offered={offered}
            matches={matches}
            sampleOf={sampleOf}
            current={current}
            verb="Change to"
            onChoose={choose}
          />
          <div className="border-t p-1">
            {add && <AddFieldItem onClick={() => setAdding(true)} />}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onRemove();
                close();
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm font-medium text-destructive outline-none hover:bg-destructive/10 focus-visible:bg-destructive/10"
            >
              <TrashIcon className="size-3.5" />
              Remove field
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * "Add a field…": a new field's name and an example of it, made for the open email and put in
 * at once where the cursor was. Its other settings (a number, a date, a link) are in the email's
 * Fields. A name the Account's field has already (ignoring case, spaces and punctuation) offers
 * that field instead (`onUse`): the Account's app sends it, so a second one would stay empty.
 */
function NewDetail({
  taken,
  add,
  onBack,
  onAdded,
  onUse,
}: {
  /** The names the email's fields have already. */
  taken: readonly string[];
  add: AddDetail;
  onBack: () => void;
  onAdded: (key: string, name: string, example: string) => void;
  /** Puts in the Account's field read by `key`, adding nothing to the email. */
  onUse: (key: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [example, setExample] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const named = name.trim();
  const twice = taken.some((other) => other.trim().toLowerCase() === named.toLowerCase());
  const problem = twice ? "This email already has a field with this name." : failure;
  const theirs = twice ? undefined : accountFieldNamed(named);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (theirs) {
      onUse(theirs.key);
      return;
    }
    if (!named || twice || busy) return;
    setBusy(true);
    setFailure(undefined);
    try {
      onAdded(await add(named, example.trim()), named, example.trim());
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }

  return (
    <form
      aria-label="New field"
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-2.5 p-3"
    >
      <div className="flex items-center gap-1.5 text-sm font-medium">
        New field
        <InfoTip about="New field">
          Words that change in each email, like a booking date or an order number, filled in when
          it's sent. The example is what the preview and test emails show; you can leave it empty.
        </InfoTip>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-name`} className="text-xs">
          Name
        </Label>
        <Input
          ref={input}
          id={`${id}-name`}
          value={name}
          maxLength={60}
          placeholder="For example: Booking date"
          aria-invalid={Boolean(problem)}
          aria-describedby={problem ? `${id}-problem` : undefined}
          className="h-8 text-sm"
          onChange={(event) => {
            setName(event.target.value);
            setFailure(undefined);
          }}
        />
      </div>
      {/* The Account's field has its own example: nothing to give here. */}
      {!theirs && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-example`} className="text-xs">
            Example
          </Label>
          <Input
            id={`${id}-example`}
            value={example}
            maxLength={200}
            placeholder="For example: 12 May"
            className="h-8 text-sm"
            onChange={(event) => setExample(event.target.value)}
          />
        </div>
      )}
      {problem && (
        <p id={`${id}-problem`} role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onBack}
          className="h-7 cursor-pointer rounded-md px-2.5 text-xs font-medium text-foreground/80 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/70"
        >
          Back
        </button>
        {theirs ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <InfoTip about={`${accountFields().account}'s “${theirs.name}”`}>
              {accountFields().account} already has this field and its app sends it with every
              email: the email uses theirs, and its example is theirs too.
            </InfoTip>
            <button
              type="submit"
              className="min-h-7 min-w-0 cursor-pointer rounded-md bg-ink px-2.5 py-1 text-left text-xs font-medium text-ink-foreground outline-none hover:bg-ink/90 focus-visible:ring-3 focus-visible:ring-ring/70"
            >
              Use {accountFields().account}'s “{theirs.name}”
            </button>
          </span>
        ) : (
          <button
            type="submit"
            disabled={!named || twice || busy}
            className="h-7 cursor-pointer rounded-md bg-ink px-2.5 text-xs font-medium text-ink-foreground outline-none hover:bg-ink/90 focus-visible:ring-3 focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Adding…" : "Add and insert"}
          </button>
        )}
      </div>
    </form>
  );
}

/** A value as the picker shows it, in its words. */
function SampleValue({ value }: { value: string }) {
  return (
    <span className="max-w-28 shrink-0 truncate text-xs text-muted-foreground" title={value}>
      {value}
    </span>
  );
}

/**
 * A variable chip in words with its sample value, "First name · Ana", for Liquid that prints one
 * field; undefined (the Liquid as written) for anything else. Through filters, the words say them
 * ("Name, in capitals") and the sample is as the email prints it ("ACME", "November 14, 2026": a
 * date in the Brand's time zone). A chip shows the sample, the words in its tooltip (`chipParts`).
 */
export function chipText(source: string, sampleOf?: (path: string) => unknown): string | undefined {
  const output = fieldOutput(source);
  if (!output) return undefined;
  const { path, filters } = output;
  const filtered = filterWords(filters);
  const words = filtered ? `${variableName(path)}, ${filtered}` : variableName(path);
  const sample = (sampleOf ? shown(sampleOf(path)) : undefined) ?? addedExamples.get(path);
  if (!sample) return words;
  const timeZone = sampleOf?.("theme.timeZone");
  const printed = shownThrough(
    sample,
    filters,
    typeof timeZone === "string" && timeZone ? timeZone : undefined,
  );
  return `${words}${CHIP_SAMPLE}${printed}`;
}

/** A line of text with its variables as the chips show them ("Ada", "[First name]"), for a placeholder. */
export function lineInWords(value: string, sampleOf: (path: string) => unknown): string {
  return value.replace(/\{\{[^{}]*\}\}/g, (source) => {
    const text = chipText(source, sampleOf);
    return text === undefined ? source : chipParts(text, source).label;
  });
}

/** A path's value in an object: `booking.date` in `{ booking: { date } }`. */
export function valueAt(source: unknown, path: string): unknown {
  let current: unknown = source;
  for (const part of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}
