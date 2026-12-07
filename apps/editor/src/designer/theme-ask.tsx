import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Select } from "@/components/ui/input";
import { INBOX_FONTS } from "../fonts.ts";
import type { ThemeAsk } from "./context.ts";
import { ImageDrop } from "./image-drop.tsx";

/**
 * The Brand asked for where the design first needs it (spec #50, story 4), in the properties of
 * the block that needs it, instead of a link away to Brand. Saved to the Brand, so every email
 * that uses it changes, as on Brand itself.
 */

/** A Logo block with no Brand logo: upload one here. */
export function AskForLogo({
  ask,
  upload,
}: {
  ask: ThemeAsk;
  upload: (file: File) => Promise<string>;
}) {
  const [error, setError] = useState<string>();
  return (
    <section
      aria-label="Add your logo"
      className="flex flex-col gap-2.5 rounded-md border border-primary/25 bg-primary/5 p-3"
    >
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-medium">Add your logo</h3>
        <InfoTip about="your logo">
          It's saved to your Brand, so it shows here and in every email with a Logo block.
        </InfoTip>
      </div>
      <ImageDrop
        src=""
        upload={upload}
        label="Upload your logo"
        onUploaded={(url) => {
          setError(undefined);
          ask.setLogo(url).catch((failure: unknown) => {
            setError(failure instanceof Error ? failure.message : String(failure));
          });
        }}
      />
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}

/** Livery's own colour for buttons until one is chosen. */
const FIRST_COLOUR = "#0d645d";

/**
 * A button in the Brand's colour while the Brand has none of its own: choose one here, as the
 * Brand's colour, or (`onlyThis`) give this button a colour of its own instead.
 */
export function AskForColour({ ask, onlyThis }: { ask: ThemeAsk; onlyThis: () => void }) {
  const id = useId();
  const [colour, setColour] = useState(FIRST_COLOUR);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  async function save() {
    setSaving(true);
    setError(undefined);
    try {
      await ask.setPrimaryColor(colour);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section
      aria-label="Choose your Primary colour"
      className="flex flex-col gap-2.5 rounded-md border border-primary/25 bg-primary/5 p-3"
    >
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-medium">Choose your Primary colour</h3>
        <InfoTip about="your Primary colour">
          Buttons and links in all your emails use it. You can change it in Brand.
        </InfoTip>
      </div>
      <div className="flex items-center gap-2">
        <label
          className="relative size-9 shrink-0 cursor-pointer overflow-hidden rounded-md border border-foreground/15 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.4)] focus-within:ring-3 focus-within:ring-ring/70"
          style={{ background: colour }}
          title="Pick a colour"
        >
          <input
            id={id}
            type="color"
            aria-label="Primary colour"
            value={colour}
            onChange={(event) => setColour(event.target.value)}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </label>
        <span className="font-mono text-xs text-muted-foreground">{colour}</span>
        <Button size="sm" className="ml-auto" disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Use this colour"}
        </Button>
      </div>
      <Button variant="link" size="xs" className="h-auto w-fit px-0" onClick={onlyThis}>
        Pick a colour for this button only
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * A text in the Brand's font while the Brand has none of its own: pick one here, as the Brand's
 * font, from the fonts every inbox has. Keeping Livery's saves it too, so it's asked once.
 */
export function AskForFont({ ask, standard }: { ask: ThemeAsk; standard: string }) {
  const id = useId();
  const [font, setFont] = useState(standard);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  async function save() {
    setSaving(true);
    setError(undefined);
    try {
      await ask.setFont(font);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section
      aria-label="Choose your font"
      className="flex flex-col gap-2.5 rounded-md border border-primary/25 bg-primary/5 p-3"
    >
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-medium">Choose your font</h3>
        <InfoTip about="your font">
          All your emails' text uses it. You can change it in Brand.
        </InfoTip>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          id={id}
          aria-label="Your font"
          value={font}
          className="h-8 min-w-32 flex-1 text-sm"
          style={{ fontFamily: font }}
          onChange={(event) => setFont(event.target.value)}
        >
          {INBOX_FONTS.map(([name, stack]) => (
            <option key={name} value={stack} style={{ fontFamily: stack }}>
              {name}
            </option>
          ))}
        </Select>
        <Button size="sm" disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Use this font"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
