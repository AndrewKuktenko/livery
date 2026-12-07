import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** An image Livery stores (an upload), by its address: `…/images/<id>.png`. */
export const UPLOADED_IMAGE = /\/images\/[^?#]+\.(png|jpe?g|gif)$/i;

/**
 * An image Element's picture: the image itself, an Upload button, and a file dropped on it, all
 * putting the uploaded image's permanent URL in the Element.
 */
export function ImageDrop({
  src,
  upload,
  onUploaded,
  label = "Upload image",
}: {
  src: string;
  upload: (file: File) => Promise<string>;
  onUploaded: (url: string) => void;
  /** The upload button's words while there's no image yet. */
  label?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string>();
  const [name, setName] = useState<string>();
  const shown = /^https?:\/\/\S+$/.test(src.trim()) ? src.trim() : undefined;

  async function send(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(undefined);
    try {
      onUploaded(await upload(file));
      setName(file.name);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          void send(event.dataTransfer.files[0]);
        }}
        className={cn(
          "flex flex-col items-center gap-2 rounded-md border border-dashed border-field px-3 py-3 text-center text-xs text-muted-foreground",
          over && "border-select bg-select/10 text-select",
        )}
      >
        {shown ? (
          <>
            <img src={shown} alt="" className="max-h-24 max-w-full rounded-sm object-contain" />
            {UPLOADED_IMAGE.test(src) && (
              <span className="max-w-full truncate text-foreground" title={name}>
                {name ? `Uploaded: ${name}` : "Uploaded image"}
              </span>
            )}
          </>
        ) : (
          <span>Drop an image here</span>
        )}
        <Button variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? "Uploading…" : shown ? "Replace image" : label}
        </Button>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/gif"
          aria-label="Image file"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => void send(event.target.files?.[0])}
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
