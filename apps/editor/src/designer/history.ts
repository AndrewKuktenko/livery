import { useCallback, useRef, useState } from "react";

/** Edits of one field this close together are one step to undo, as typing a word is. */
const COALESCE_MS = 1000;

export interface History<T> {
  present: T;
  /** Makes `next` the present. Edits with the same `run` in a row merge into one step. */
  push: (next: T, run?: string) => void;
  /** Steps back; returns the new present, or undefined when there was nothing to undo. */
  undo: () => T | undefined;
  /** Steps forward again; returns the new present, or undefined when there was nothing to redo. */
  redo: () => T | undefined;
  /** Forgets every step, keeping the present: nothing before now can be undone. */
  clear: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Counts undos and redos, so fields that keep their own draft start again from `present`. */
  revision: number;
}

interface Stack<T> {
  past: T[];
  present: T;
  future: T[];
}

/**
 * Undo and redo as a stack of whole states (the designer's are small), for as long as the
 * component that holds it stays on the page: one Template's designer session. Each change
 * returns at once what it made the present, so a caller can report it in the same event.
 */
export function useHistory<T>(initial: T): History<T> {
  const [state, setState] = useState<Stack<T>>({ past: [], present: initial, future: [] });
  const [revision, setRevision] = useState(0);
  // The stack as of the last change, so a change made before the next render builds on it.
  const latest = useRef(state);
  const last = useRef<{ run: string; at: number } | undefined>(undefined);

  const set = useCallback((next: Stack<T>) => {
    latest.current = next;
    setState(next);
  }, []);

  const push = useCallback(
    (next: T, run?: string) => {
      const now = Date.now();
      const merge =
        run !== undefined && last.current?.run === run && now - last.current.at < COALESCE_MS;
      last.current = run === undefined ? undefined : { run, at: now };
      const current = latest.current;
      set({
        past: merge ? current.past : [...current.past, current.present],
        present: next,
        future: [],
      });
    },
    [set],
  );

  const undo = useCallback(() => {
    last.current = undefined;
    const current = latest.current;
    const previous = current.past.at(-1);
    if (previous === undefined) return undefined;
    set({
      past: current.past.slice(0, -1),
      present: previous,
      future: [current.present, ...current.future],
    });
    setRevision((count) => count + 1);
    return previous;
  }, [set]);

  const redo = useCallback(() => {
    last.current = undefined;
    const current = latest.current;
    const [next, ...future] = current.future;
    if (next === undefined) return undefined;
    set({ past: [...current.past, current.present], present: next, future });
    setRevision((count) => count + 1);
    return next;
  }, [set]);

  const clear = useCallback(() => {
    last.current = undefined;
    const current = latest.current;
    if (current.past.length === 0 && current.future.length === 0) return;
    set({ past: [], present: current.present, future: [] });
  }, [set]);

  return {
    present: state.present,
    push,
    undo,
    redo,
    clear,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    revision,
  };
}
