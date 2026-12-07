import { useId, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { FrameItem } from "./frame.ts";
import { canvasHtml, LOADABLE_URL } from "./liquid-html.ts";

/**
 * A piece of the email's frame on the canvas (the header with the logo, the footer): drawn as the
 * email shows it, dimmed, and not editable here. A click on it says where it's edited, with a
 * link there (`edit`).
 */
export function FrameView({
  items,
  name,
  edit,
  fontFamily,
  chipLabel,
  className,
  style,
}: {
  items: readonly FrameItem[];
  /** What it is, for its label and note: "header", "footer". */
  name: "header" | "footer";
  /** The link to where it's edited: "Edit in Brand". */
  edit: ReactNode;
  fontFamily?: string;
  chipLabel?: (source: string) => string | undefined;
  className?: string;
  style?: CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const note = useId();
  if (items.length === 0) return null;
  return (
    <div
      data-testid={`email-${name}`}
      className={cn("relative", className)}
      style={style}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <div
        role="button"
        tabIndex={0}
        aria-label={`The email's ${name}, from Brand`}
        aria-expanded={open}
        aria-controls={open ? note : undefined}
        title={`The email's ${name}: change it in Brand`}
        onClick={() => setOpen((was) => !was)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setOpen((was) => !was);
          }
        }}
        className={cn(
          // Indented as the blocks' content is, past their drag handles.
          "cursor-pointer rounded-md pl-6 opacity-55 outline-none select-none transition-opacity hover:opacity-80 hover:outline-1 hover:outline-dashed hover:outline-select/60 focus-visible:opacity-80 focus-visible:ring-3 focus-visible:ring-select/70",
          open && "opacity-80 outline-1 outline-dashed outline-select/50",
        )}
      >
        {items.map((item, index) => (
          <FrameItemView key={index} item={item} fontFamily={fontFamily} chipLabel={chipLabel} />
        ))}
      </div>
      {open && (
        <div
          id={note}
          role="note"
          className={cn(
            "absolute left-6 z-30 flex w-max max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-background px-3 py-2 text-xs shadow-lg",
            name === "header" ? "top-full mt-1" : "bottom-full mb-1",
          )}
        >
          <span className="text-muted-foreground">
            The same {name} is in every email. It isn't changed here.
          </span>
          {edit}
        </div>
      )}
    </div>
  );
}

function FrameItemView({
  item,
  fontFamily,
  chipLabel,
}: {
  item: FrameItem;
  fontFamily?: string;
  chipLabel?: (source: string) => string | undefined;
}) {
  const html = useMemo(
    () => (item.kind === "text" ? canvasHtml(item.html, chipLabel) : ""),
    [item, chipLabel],
  );
  const box: CSSProperties = { padding: "10px 25px", textAlign: item.align, fontFamily };
  if (item.kind === "image") {
    const src = item.src.trim();
    // An uploaded image is served over http in development: drawn all the same.
    const loadable = LOADABLE_URL.test(src) || /^http:\/\/[^\s"'()\\{}<>]+$/.test(src);
    if (!loadable) return null;
    return (
      <div style={box}>
        <img
          src={src}
          alt={item.alt}
          referrerPolicy="no-referrer"
          draggable={false}
          className="inline-block h-auto max-w-full align-top"
          style={{ width: item.width }}
        />
      </div>
    );
  }
  return (
    <div
      className="email-html"
      style={{
        ...box,
        fontSize: item.fontSize ?? 13,
        lineHeight: 1.5,
        color: item.color ?? "#6b7280",
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
