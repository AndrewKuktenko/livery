/**
 * The rich editor (rich-text.tsx, ADR 0043) loads with the first page that shows one, not with
 * every page. Every field that uses it gets it from here, so one load serves them all: once it
 * has arrived, a field renders at once. A `lazy()` component of its own waits on its first
 * render even for code that is already here, and React then shows the `Suspense` fallback for
 * about 300 ms: the first text selected on the canvas took that long to become editable.
 */
import { lazy, useState, type ComponentProps, type ComponentType } from "react";
import type * as richText from "./rich-text.tsx";

type RichText = typeof richText;

let loaded: RichText | undefined;
let loading: Promise<RichText> | undefined;

/** Loads the rich editor, once. Call it ahead of the first field (the canvas does, as it opens). */
export function loadRichText(): Promise<RichText> {
  loading ??= import("./rich-text.tsx").then(
    (module) => (loaded = module),
    (error: unknown) => {
      // A failed load is tried again by the next field.
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

const LazyRichTextField = lazy(async () => ({ default: (await loadRichText()).RichTextField }));
const LazyChipLineField = lazy(async () => ({ default: (await loadRichText()).ChipLineField }));

/**
 * The loaded component if it's here as the field mounts, the lazy one otherwise. Chosen once for
 * each mounted field: another component in a later render would make the field anew.
 */
function useLoaded<Props>(
  pick: (module: RichText) => ComponentType<Props>,
  lazyOne: ComponentType<Props>,
): ComponentType<Props> {
  const [chosen] = useState(() => (loaded ? pick(loaded) : lazyOne));
  return chosen;
}

/** The rich editor's field. Render it inside a `Suspense`: it waits there until loaded. */
export function RichTextField(props: ComponentProps<RichText["RichTextField"]>) {
  const Field = useLoaded((module) => module.RichTextField, LazyRichTextField);
  return <Field {...props} />;
}

/** A one-line field whose details show as chips, as the subject's do. */
export function ChipLineField(props: ComponentProps<RichText["ChipLineField"]>) {
  const Field = useLoaded((module) => module.ChipLineField, LazyChipLineField);
  return <Field {...props} />;
}
