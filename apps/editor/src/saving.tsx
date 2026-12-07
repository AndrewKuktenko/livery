import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Drafts save themselves a moment after the operator stops typing. Every field reports here,
 * so the page shows one status ("Saving…", "Saved", or the error), Publish waits until every
 * edit is stored, and signing out stores what's left first.
 *
 * A save that fails is never dropped. One that may land later (no connection, a server error,
 * a rate limit) is retried every few seconds (at once when the browser comes back online), also
 * after its field has left the page. One the API refused for good (any other 4xx: the value is
 * invalid, Locked, or changed elsewhere) isn't retried: it's shown as an error to fix, and the
 * next edit tries again. Either way the unsaved value is kept, so a field shown again starts
 * from it rather than from what's stored. Closing the tab with an edit not stored asks first.
 */
interface Saving {
  /** Fields with an edit that isn't stored yet (waiting for the pause in typing, or saving). */
  pending: ReadonlySet<string>;
  /** Fields whose last save failed, or whose value can't be saved, with why. */
  failed: ReadonlyMap<string, Failure>;
  /** The first failure's message, if any. */
  error: string | undefined;
  /** An edit waits for the person to answer a question (`useSaveGate`) before it's sent. */
  asking: boolean;
  /** Saves every unsaved edit now, and settles once all are stored; rejects if one fails. */
  flushAll: () => Promise<void>;
  /**
   * Saves `field`'s unsaved edit now, after any save of it under way, and settles once it's
   * stored; rejects if it can't be. For a save that must land after another field's: a Lock
   * after the design holding its block.
   */
  flush: (field: string) => Promise<void>;
  /** The edit of `field` that isn't stored yet, if any: where a field shown again starts. */
  unsaved: (field: string) => string | undefined;
  /**
   * Drops the unsaved edits of the fields `matching` picks, and stops their retries: for an email
   * that was deleted, whose edits have nowhere to go. A field shown again starts from what's stored.
   */
  discard: (matching: (field: string) => boolean) => void;
}

interface Failure {
  message: string;
  /**
   * Livery tries again by itself (a failed request); false when the value itself is wrong, or
   * the API refused it for good.
   */
  retrying: boolean;
}

/**
 * Whether the API refused a save for good: a 4xx other than 401 (signed out: signing in again
 * fixes it), 408 and 429 (try later). Sending the same value again would be refused again.
 */
export function refusedForGood(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return (
    typeof status === "number" && status >= 400 && status < 500 && ![401, 408, 429].includes(status)
  );
}

/** What `useAutosave` needs from the provider. */
interface SavingInternals extends Saving {
  mark: (field: string, state: "pending" | "saved" | Failure) => void;
  /** Runs `task` after every earlier save of `field`, so saves of one field land in order. */
  enqueue: (field: string, task: () => Promise<void>) => Promise<void>;
  /** Lets `flushAll` reach a field; returns the unregister function. */
  register: (field: string, flush: () => Promise<void>) => () => void;
  /** The flush in charge of `field`: its instance on the page, or the last one if it left. */
  current: (field: string) => (() => Promise<void>) | undefined;
  keepUnsaved: (field: string, value: string | undefined) => void;
  /** Whether `field`'s edits were discarded (or everyone's, at sign-out): nothing is sent. */
  dropped: (field: string) => boolean;
  /** Whether `field`'s edit may be sent: every gate (`useSaveGate`) is asked first. */
  allowed: (field: string) => Promise<boolean>;
  /** Adds a gate; returns the function that takes it away. */
  addGate: (gate: SaveGate) => () => void;
}

/**
 * Asked before an edit of `field` is sent: true lets it go, false holds it back (the page has
 * discarded it, or starts its field again). It may wait, for a person to answer.
 */
export type SaveGate = (field: string) => boolean | Promise<boolean>;

const SavingContext = createContext<SavingInternals | undefined>(undefined);

export function SavingProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<ReadonlyMap<string, Failure>>(new Map());
  // Created once, so fields can keep them in effects: they only touch refs and state setters.
  const [asking, setAsking] = useState(false);
  const [actions] = useState(() => createActions(setPending, setFailed, setAsking));
  const unstored = pending.size > 0 || failed.size > 0;

  useEffect(() => {
    if (!unstored) return undefined;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unstored]);

  useEffect(() => {
    live.add(actions);
    return () => {
      live.delete(actions);
    };
  }, [actions]);

  useEffect(() => {
    // Back online: retry now rather than at the next step of the backoff.
    const retry = () => void actions.flushAll().catch(() => undefined);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [actions]);

  return (
    <SavingContext.Provider
      value={{
        pending,
        failed,
        error: failed.values().next().value?.message,
        asking,
        ...actions,
      }}
    >
      {children}
    </SavingContext.Provider>
  );
}

/** The providers on the page: signing out from anywhere stores what they hold first. */
const live = new Set<Pick<SavingInternals, "flushAll">>();

/**
 * Bumped at sign-out: every edit made before it, kept or retrying in any provider (one that left
 * the page included), is dropped rather than sent later under whoever signs in next.
 */
let signedIn = 0;

/** Stores every unsaved edit on the page, in every provider; rejects if one can't be. */
export async function flushEveryEdit(): Promise<void> {
  const results = await Promise.allSettled([...live].map((provider) => provider.flushAll()));
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
}

/** At sign-out: no edit made until now is ever sent, nor retried. */
export function dropEveryEdit(): void {
  signedIn += 1;
}

type Actions = Pick<
  SavingInternals,
  | "mark"
  | "enqueue"
  | "register"
  | "current"
  | "flushAll"
  | "flush"
  | "unsaved"
  | "keepUnsaved"
  | "discard"
  | "dropped"
  | "allowed"
  | "addGate"
>;

function createActions(
  setPending: (update: (current: ReadonlySet<string>) => ReadonlySet<string>) => void,
  setFailed: (
    update: (current: ReadonlyMap<string, Failure>) => ReadonlyMap<string, Failure>,
  ) => void,
  setAsking: (asking: boolean) => void,
): Actions {
  // The last save queued per field: each save waits for the one before.
  const queues = new Map<string, Promise<void>>();
  const flushes = new Map<string, () => Promise<void>>();
  // Fields that left the page with an edit not stored: their last flush, which keeps retrying.
  const orphans = new Map<string, () => Promise<void>>();
  const unsavedValues = new Map<string, string>();
  // Fields whose edits were discarded, until the field is shown again.
  const discarded = new Set<string>();
  const gates = new Set<SaveGate>();
  const born = signedIn;
  // Gates still waiting for a person's answer.
  let unanswered = 0;
  return {
    async allowed(field) {
      for (const gate of gates) {
        const answer = gate(field);
        if (typeof answer === "boolean") {
          if (!answer) return false;
          continue;
        }
        unanswered += 1;
        setAsking(true);
        try {
          if (!(await answer)) return false;
        } finally {
          unanswered -= 1;
          if (unanswered === 0) setAsking(false);
        }
      }
      return true;
    },
    addGate(gate) {
      gates.add(gate);
      return () => {
        gates.delete(gate);
      };
    },
    mark(field, state) {
      setPending((current) => {
        const next = new Set(current);
        if (state === "pending") next.add(field);
        else next.delete(field);
        return next;
      });
      setFailed((current) => {
        const next = new Map(current);
        if (typeof state === "object") next.set(field, state);
        else next.delete(field);
        return next;
      });
    },
    enqueue(field, task) {
      const previous = queues.get(field) ?? Promise.resolve();
      const next = previous.catch(() => undefined).then(task);
      queues.set(field, next);
      return next;
    },
    register(field, flush) {
      flushes.set(field, flush);
      orphans.delete(field);
      discarded.delete(field);
      return () => {
        if (flushes.get(field) !== flush) return;
        flushes.delete(field);
        if (unsavedValues.has(field)) orphans.set(field, flush);
      };
    },
    current: (field) => flushes.get(field) ?? orphans.get(field),
    unsaved: (field) => unsavedValues.get(field),
    keepUnsaved(field, value) {
      if (value !== undefined) {
        unsavedValues.set(field, value);
        return;
      }
      unsavedValues.delete(field);
      orphans.delete(field);
    },
    discard(matching) {
      const fields = new Set([...flushes.keys(), ...orphans.keys(), ...unsavedValues.keys()]);
      for (const field of fields) {
        if (!matching(field)) continue;
        discarded.add(field);
        unsavedValues.delete(field);
        orphans.delete(field);
      }
      const keep = (field: string) => !matching(field);
      setPending((current) => new Set([...current].filter(keep)));
      setFailed((current) => new Map([...current].filter(([field]) => keep(field))));
    },
    dropped: (field) => born !== signedIn || discarded.has(field),
    async flush(field) {
      await (flushes.get(field) ?? orphans.get(field))?.();
    },
    async flushAll() {
      // Every field queues its latest edit, those that left the page included.
      const failures: unknown[] = [];
      for (const flush of [...flushes.values(), ...orphans.values()]) {
        flush().catch((error: unknown) => failures.push(error));
      }
      const results = await Promise.allSettled(queues.values());
      const failure = results.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
      if (failures.length > 0) throw failures[0];
    },
  };
}

function useSavingInternals(): SavingInternals {
  const saving = useContext(SavingContext);
  if (!saving) throw new Error("useSaving() needs a <SavingProvider>");
  return saving;
}

export function useSaving(): Saving {
  return useSavingInternals();
}

/** The autosave fields of one email (`slot/{key}/…`, `design/{key}`): its text and its design. */
export function emailFields(key: string): (field: string) => boolean {
  return (field) => field === `design/${key}` || field.startsWith(`slot/${key}/`);
}

/**
 * Asks `gate` before each edit on the page is sent (`SaveGate`), while the calling component is
 * on the page.
 */
export function useSaveGate(gate: SaveGate): void {
  const { addGate } = useSavingInternals();
  const latest = useRef(gate);
  latest.current = gate;
  useEffect(() => addGate((field) => latest.current(field)), [addGate]);
}

/**
 * Asks the page's gates (`useSaveGate`) whether a write to `field` may be sent, for a write that
 * isn't an autosaved field's own: "Add a detail…" changes the email as an edit does, so on an
 * email still the Account's it waits for the same answer. False: nothing is to be sent.
 */
export function useSaveAllowed(): (field: string) => Promise<boolean> {
  return useSavingInternals().allowed;
}

/** Nothing pending and nothing failed: what Publish waits for. */
export function useAllSaved(): boolean {
  const { pending, failed } = useSaving();
  return pending.size === 0 && failed.size === 0;
}

/**
 * A short status beside Publish, at every width: "Saving…", "Saved" or "Not saved", and "Waiting
 * for your answer" while an edit is held until the person answers a question about it.
 */
export function SaveStatus({
  className,
  labels = { saving: "Saving…", saved: "Saved", failed: "Not saved" },
}: {
  className?: string;
  /** The words for each state, for an editor in another language. */
  labels?: { saving: string; saved: string; failed: string; waiting?: string };
}) {
  const { pending, error, asking } = useSaving();
  const state = error
    ? labels.failed
    : asking
      ? (labels.waiting ?? "Waiting for your answer")
      : pending.size > 0
        ? labels.saving
        : labels.saved;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-sm whitespace-nowrap",
        error ? "font-medium text-destructive" : "text-muted-foreground",
        className,
      )}
      aria-live="polite"
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          error ? "bg-destructive" : pending.size > 0 ? "bg-warning" : "bg-success",
        )}
      />
      {state}
    </span>
  );
}

/** Under the header while an edit can't be stored: what's wrong, and what Livery does about it. */
export function SaveProblem() {
  const { failed, flushAll } = useSaving();
  const [first] = failed.values();
  if (!first) return null;
  const others = failed.size - 1;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-destructive/30 bg-destructive/5 px-4 py-2.5 text-sm lg:px-6"
    >
      <p className="min-w-0 flex-1">
        {/* A save that's retried failed on the way (the network, the server): its raw message
            ("Failed to fetch") says nothing to a manager. One refused for good says what to fix. */}
        <span className="font-medium">
          {/* The API's message may end its own sentence: one period, never two. */}
          {first.retrying ? "Couldn't save." : `Not saved: ${first.message.replace(/\.+$/, "")}.`}
        </span>{" "}
        {first.retrying
          ? "Check your connection. Livery keeps trying, so keep this tab open. Publish waits until it's saved."
          : "Livery won't retry this on its own, but your next change will. Publish waits until it's saved."}
        {others > 0 &&
          ` ${String(others)} more ${others === 1 ? "field isn't" : "fields aren't"} saved either.`}
      </p>
      {first.retrying && (
        <Button variant="outline" size="xs" onClick={() => void flushAll().catch(() => undefined)}>
          Retry now
        </Button>
      )}
    </div>
  );
}

const SAVE_DELAY_MS = 400;
/** A failed save is tried again after 2, 4, 8, then every 10 seconds. */
const RETRY_MS = [2000, 4000, 8000, 10_000];

/**
 * Saves `value` with `save` once it has been still for a moment. `stored` is the value already
 * on the server, so loading a page doesn't save anything. Saves of one field run one at a time,
 * each sending the latest value, so the server never ends up with an older edit. A failed save
 * is retried until it lands, also after the field leaves the page. `invalid` says what's wrong
 * with a value that can't be saved: it waits, marked as not saved, until it's fixed.
 *
 * Start the field from `useSaving().unsaved(field) ?? stored`, so an edit that couldn't be
 * saved comes back with its field.
 *
 * Returns `touch`: call it in the event that makes an edit, when the new value only reaches
 * `value` a render or two later (the designer reports its state from an effect), so the page
 * never shows "Saved", nor lets Publish go, in between.
 */
export function useAutosave(
  field: string,
  value: string,
  stored: string,
  save: (value: string) => Promise<void>,
  invalid?: string,
): () => void {
  const saving = useSavingInternals();
  const lastSaved = useRef(stored);
  const latest = useRef({ value, invalid });
  latest.current = { value, invalid };
  const refs = useRef({ field, save, saving });
  refs.current = { field, save, saving };
  const retry = useRef<{ attempt: number; timer?: ReturnType<typeof setTimeout> }>({
    attempt: 0,
  });

  /** Stores the latest value, after any save of this field already under way. */
  const flush = useRef((): Promise<void> => {
    const { field: name, saving: provider } = refs.current;
    clearTimeout(retry.current.timer);
    return provider.enqueue(name, async () => {
      // Discarded (its email deleted), or made before a sign-out: it goes nowhere.
      if (provider.dropped(name)) return;
      if (latest.current.invalid) throw new Error(latest.current.invalid);
      if (latest.current.value === lastSaved.current) {
        provider.keepUnsaved(name, undefined);
        return;
      }
      // Held back, such as a common email's first edit that was cancelled: nothing to send.
      if (!(await provider.allowed(name))) {
        if (!provider.dropped(name)) {
          provider.keepUnsaved(name, undefined);
          provider.mark(name, "saved");
        }
        return;
      }
      if (provider.dropped(name)) return;
      // Read after the gates: what was typed while one asked goes too.
      const { value: draft, invalid: problem } = latest.current;
      if (problem) throw new Error(problem);
      if (draft === lastSaved.current) {
        provider.keepUnsaved(name, undefined);
        provider.mark(name, "saved");
        return;
      }
      try {
        await refs.current.save(draft);
      } catch (error) {
        // Discarded while it was on its way (its email was deleted meanwhile): nothing to keep.
        if (provider.dropped(name)) return;
        const message = error instanceof Error ? error.message : String(error);
        provider.keepUnsaved(name, latest.current.value);
        if (refusedForGood(error)) {
          // Refused for good: wait for the next edit rather than send it again.
          retry.current.attempt = 0;
          provider.mark(name, { message, retrying: false });
          throw error;
        }
        provider.mark(name, { message, retrying: true });
        const { attempt } = retry.current;
        retry.current.attempt = attempt + 1;
        retry.current.timer = setTimeout(
          () => {
            // Shown again, the field has a new instance that saves the kept value itself.
            if (provider.current(name) === flush.current) {
              void flush.current().catch(() => undefined);
            }
          },
          RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)],
        );
        throw error;
      }
      lastSaved.current = draft;
      retry.current.attempt = 0;
      if (latest.current.value === draft) {
        provider.keepUnsaved(name, undefined);
        provider.mark(name, "saved");
      } else {
        // Edited again while this save was on its way, perhaps back to what was there before it
        // (an edit taken back), which looked saved then: what's there now goes next.
        provider.keepUnsaved(name, latest.current.value);
        provider.mark(name, "pending");
        void flush.current().catch(() => undefined);
      }
    });
  });

  const { register } = saving;
  useEffect(() => register(field, flush.current), [register, field]);

  useEffect(() => {
    const { saving: provider } = refs.current;
    if (invalid) {
      clearTimeout(retry.current.timer);
      provider.keepUnsaved(field, value);
      provider.mark(field, { message: invalid, retrying: false });
      return undefined;
    }
    if (value === lastSaved.current) {
      provider.keepUnsaved(field, undefined);
      if (provider.pending.has(field) || provider.failed.has(field)) provider.mark(field, "saved");
      return undefined;
    }
    provider.keepUnsaved(field, value);
    provider.mark(field, "pending");
    const timer = setTimeout(() => void flush.current().catch(() => undefined), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [field, value, invalid]);

  // Leaving the page saves what's left rather than dropping it. A value that can't be saved stays
  // kept, and marked, until its field is back and fixed.
  useEffect(
    () => () => {
      if (!latest.current.invalid) void flush.current().catch(() => undefined);
    },
    [],
  );

  const touch = useRef(() => refs.current.saving.mark(refs.current.field, "pending"));
  return touch.current;
}
