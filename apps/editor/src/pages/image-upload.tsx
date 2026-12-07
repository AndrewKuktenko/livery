import { useQuery } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { UploadIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import { accountImageUploadsQuery, imageUploadsQuery } from "../data.ts";

/** Where an upload goes: a Workspace's images, or its Account's. */
export type ImagePlace = { workspaceId: string } | { accountId: string };

/** Uploads `file` to `place` and answers its permanent URL. */
export async function uploadImage(place: ImagePlace, file: File): Promise<string> {
  const uploaded =
    "accountId" in place
      ? await call(
          api().v1.accounts[":accountId"].images.$post({
            param: { accountId: place.accountId },
            form: { file },
          }),
        )
      : await call(api(place.workspaceId).v1.images.$post({ form: { file } }));
  return uploaded.url;
}

/**
 * Upload, thumbnail and hosting notice under an image URL field (logo, header image). An upload
 * puts the image's permanent URL in the field, and the field's autosave stores it as usual.
 * A URL hosted anywhere else gets a warning: Livery can't keep someone else's image online.
 */
export function ImageUpload({
  place,
  name,
  value,
  warningId,
  onUploaded,
  readOnly = false,
  children,
}: {
  /** Whose image it is: a Workspace's, or an Account's (its Brand on Account › Brand). */
  place: ImagePlace;
  /** What the image is, such as "logo": names the button, the file input and the thumbnail. */
  name: string;
  value: string;
  /** The id of the external-URL warning, for the URL field's `aria-describedby`. */
  warningId: string;
  onUploaded: (url: string) => void;
  /** Shown, not changed (a Viewer's): the image alone, with nothing to upload. */
  readOnly?: boolean;
  /** The URL field, under the upload: the other way to set the image. */
  children?: ReactNode;
}) {
  const uploads = useQuery(
    "accountId" in place
      ? accountImageUploadsQuery(place.accountId)
      : imageUploadsQuery(place.workspaceId),
  );
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string>();
  /** The file just uploaded, by its name: what the field shows instead of Livery's URL. */
  const [uploadedName, setUploadedName] = useState<string>();
  /** A URL whose thumbnail failed to load (still typing, or the image is gone). */
  const [unloadable, setUnloadable] = useState<string>();
  const label = name.charAt(0).toUpperCase() + name.slice(1);
  // An uploaded image's address is Livery's own: it stays out of sight unless asked for.
  const hosted =
    uploads.data !== undefined && value !== "" && !isExternal(value, uploads.data.hostedAt);
  const [askedForAddress, setAskedForAddress] = useState(false);
  const addressShown = !hosted || askedForAddress;

  async function upload(file: File) {
    setUploading(true);
    setError(undefined);
    try {
      onUploaded(await uploadImage(place, file));
      setUploadedName(file.name);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <div className="flex h-14 w-28 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-[repeating-conic-gradient(var(--muted)_0_25%,var(--background)_0_50%)] bg-[length:12px_12px]">
          {URL.canParse(value) && value !== unloadable ? (
            <img
              src={value}
              alt={label}
              onError={() => setUnloadable(value)}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span className="text-xs text-muted-foreground">No image</span>
          )}
        </div>
        <div className={cn("flex min-w-0 flex-col items-start gap-1", readOnly && "hidden")}>
          <Button
            variant="outline"
            size="sm"
            disabled={uploading}
            onClick={() => fileInput.current?.click()}
          >
            <UploadIcon className="size-3.5" />
            {uploading ? "Uploading…" : value ? `Replace ${name}` : `Upload ${name}`}
          </Button>
          <input
            ref={fileInput}
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-label={`Upload ${name}`}
            accept={uploads.data?.contentTypes.join(",")}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
            }}
          />
          {hosted && (
            <span className="max-w-56 truncate text-xs" title={uploadedName}>
              {uploadedName ? `Uploaded: ${uploadedName}` : "Uploaded to Livery"}
            </span>
          )}
          {uploads.data && (
            <span className="text-xs text-muted-foreground">
              {imageTypes(uploads.data.contentTypes)}, up to {uploads.data.maxBytes / 1_000_000} MB
            </span>
          )}
        </div>
      </div>
      <div className={addressShown ? undefined : "hidden"}>{children}</div>
      {!addressShown && !readOnly && (
        <Button
          variant="link"
          size="xs"
          className="h-auto w-fit px-0"
          onClick={() => setAskedForAddress(true)}
        >
          Use an image address instead
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {uploads.data && isExternal(value, uploads.data.hostedAt) && (
        <p id={warningId} className="rounded-md bg-warning/10 px-3 py-2 text-sm text-warning">
          This image is hosted outside Livery. If it moves or its site goes down, it breaks in every
          email already sent. Upload it to get an address that doesn't change.
        </p>
      )}
    </div>
  );
}

/** The accepted types as people name them: `image/png`, `image/gif` → "PNG or GIF". */
function imageTypes(contentTypes: readonly string[]): string {
  const names = contentTypes.map((type) => type.replace(/^image\//, "").toUpperCase());
  return new Intl.ListFormat("en-GB", { type: "disjunction" }).format(names);
}

/** A URL in the field that isn't one Livery handed out for an upload. */
export function isExternal(value: string, hostedAt: string): boolean {
  return value.trim() !== "" && !value.startsWith(`${hostedAt}/`);
}
