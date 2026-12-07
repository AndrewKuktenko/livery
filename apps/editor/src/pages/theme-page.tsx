import { type ResolvedTheme, type ThemeField } from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, useRouterState } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { TimeZoneSelect } from "@/components/time-zone-select";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import { queryKeys, sendsFromQuery, themeQuery, useCanEdit } from "../data.ts";
import { queries } from "../queries.tsx";
import { useAutosave, useSaving } from "../saving.tsx";
import {
  themeLabel,
  ThemeSection,
  themeSections,
  BUILT_IN_SENDER_FIELDS,
  FontPicker,
  FrameControl,
  isFrameField,
  ColourControl,
  STANDARD,
  themeProblem,
  useSavedFlash,
} from "./theme-form.tsx";
import { ImageUpload } from "./image-upload.tsx";
import { IMAGE_NAMES, THEME_LABELS as LABELS } from "./theme-labels.ts";
import { COLOURS } from "../theme-values.ts";
import { DEFAULT_FONT } from "../fonts.ts";
import { track } from "../telemetry.ts";
import { SharedPartPublish } from "./email-publish.tsx";
import { ManagedField } from "./managed-field.tsx";
import { PageHeader } from "./page-header.tsx";
import { ThemePreview } from "./preview-pane.tsx";
import { LOOK_AND_FEEL } from "./workspace-shell.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/theme");

/**
 * The Brand (the Theme, in the editor's words): logo, colours, font and sender, in sections. Each
 * field saves as a draft; removing a value is in its menu. Emails use it wherever their blocks
 * are bound to it, from the next publish.
 */
export function ThemePage() {
  const { workspaceId } = route.useParams();
  // A Viewer sees the Brand and changes none of it (docs/adr/0048).
  const canEdit = useCanEdit(workspaceId);
  return (
    <div className="grid gap-8 min-[1080px]:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
      <div className="min-w-0">
        {/* The Brand publishes from here, on its own (docs/adr/0053). */}
        <SharedPartPublish workspaceId={workspaceId} kind="theme">
          {(requests, publish) => (
            <>
              <PageHeader
                className="max-sm:mb-10"
                title={LOOK_AND_FEEL}
                description="Your logo, colours, font and who your emails are from. Changes reach your emails when you publish."
                tip="Each change here is saved as a draft. Publishing changes every email that uses your logo, colours, font or sender."
                actions={publish}
              />
              {requests}
            </>
          )}
        </SharedPartPublish>
        <ThemeFields workspaceId={workspaceId} readOnly={!canEdit} />
      </div>
      <ThemePreview workspaceId={workspaceId} />
    </div>
  );
}

/**
 * The time zone dates in emails show in (the Theme's `timeZone`, ADR 0031): on Settings, since
 * it isn't the Brand's.
 */
export function TimeZoneSetting({ workspaceId }: { workspaceId: string }) {
  const theme = useQuery(themeQuery(workspaceId));
  const resolved = theme.data?.fields.timeZone;
  if (!resolved || !theme.isFetchedAfterMount) return null;
  return (
    <ThemeFieldInput
      workspaceId={workspaceId}
      field="timeZone"
      hint="Dates and times in your emails show in this time zone."
      resolved={resolved}
    />
  );
}

function ThemeFields({ workspaceId, readOnly }: { workspaceId: string; readOnly: boolean }) {
  const theme = useQuery(themeQuery(workspaceId));
  // Sent through Livery from its own address, the sender address is where replies go.
  const from = useQuery(sendsFromQuery(workspaceId)).data;
  // Livery sends them: from its address (or the verified domain's), so the Brand gives only the
  // name and where replies go (M4: one pair, "Sender name" and "Replies go to").
  const builtIn = from?.method === "builtin";
  // "Add one in Brand" (sent-from.tsx) links to #sender, from here too: open it and show it.
  const location = useRouterState({ select: (state) => state.location });
  const ready = Boolean(theme.data && theme.isFetchedAfterMount);
  useEffect(() => {
    if (!ready || location.hash !== "sender") return undefined;
    const section = document.getElementById("sender");
    if (section instanceof HTMLDetailsElement) section.open = true;
    // After the router's own scrolling for the navigation.
    const frame = requestAnimationFrame(() => section?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [ready, location]);
  // The card's border as it's being picked: its colour shows only while there is one.
  const [border, setBorder] = useState<string>();
  if (!theme.data || !theme.isFetchedAfterMount) return null;
  const bordered = (border ?? theme.data.fields.cardBorderWidth.value) !== "0";
  return (
    <div className="flex flex-col gap-3">
      {themeSections().map((section) => (
        <ThemeSection
          key={section.title}
          id={section.title === "Sender" ? "sender" : undefined}
          title={section.title}
          open={openSections.get(section.title) ?? true}
          onToggle={(next) => openSections.set(section.title, next)}
          status=""
        >
          {section.fields
            .filter(
              ({ field }) =>
                (section.title !== "Sender" ||
                  !builtIn ||
                  BUILT_IN_SENDER_FIELDS.includes(field)) &&
                (field !== "cardBorderColor" || bordered),
            )
            .map(({ field, hint }) => (
              <ThemeFieldInput
                key={field}
                workspaceId={workspaceId}
                field={field}
                hint={hint}
                // Replies went to the older sender address until one is given here.
                fallback={
                  builtIn && field === "replyTo"
                    ? theme.data.fields.senderAddress.value || undefined
                    : // Links are the Primary colour until they have one of their own.
                      field === "linkColor"
                      ? theme.data.fields.primaryColor.value || undefined
                      : undefined
                }
                resolved={theme.data.fields[field]}
                readOnly={readOnly}
                onEffective={field === "cardBorderWidth" ? setBorder : undefined}
              />
            ))}
          {section.note && <p className="text-xs text-muted-foreground">{section.note}</p>}
        </ThemeSection>
      ))}
    </div>
  );
}

/** Which Brand sections the operator opened or closed, for this page's life. */
const openSections = new Map<string, boolean>();

export function ThemeFieldInput({
  workspaceId,
  field,
  hint,
  resolved,
  fallback,
  readOnly = false,
  onEffective,
}: {
  workspaceId: string;
  field: ThemeField;
  hint?: string;
  resolved: ResolvedTheme["fields"][ThemeField];
  /** What's in effect while the field is empty, when another field gives it. */
  fallback?: string;
  /** Shown, not changed: a Viewer's. */
  readOnly?: boolean;
  /** Hears the value in effect as it's being changed: the one set here, else the default. */
  onEffective?: (value: string) => void;
}) {
  const id = useId();
  const statusId = useId();
  // "Saved" beside the field for a moment after its own save lands (often on leaving it).
  const { saved, flash } = useSavedFlash();
  const own = resolved.source === "workspace";
  const stored = own ? resolved.value : "";
  const fieldKey = `theme/${field}`;
  const { unsaved } = useSaving();
  // An edit whose save hasn't landed yet comes back with its field (saving.tsx).
  const [value, setValue] = useState(() => unsaved(fieldKey) ?? stored);
  const endpoint = api(workspaceId).v1.theme[":field"];

  async function refresh() {
    await Promise.all([
      queries.invalidateQueries({ queryKey: queryKeys.theme(workspaceId) }),
      queries.invalidateQueries({ queryKey: queryKeys.preview(workspaceId) }),
      // Changed from an email's designer too, whose Publish takes the Brand along.
      queries.invalidateQueries({ queryKey: queryKeys.drafts(workspaceId) }),
    ]);
  }

  const problem = themeProblem(field, value);
  const effective = value || resolved.value;
  // How many times the menu removed or restored the value.
  const [putBack, setPutBack] = useState(0);
  useEffect(() => onEffective?.(effective), [onEffective, effective]);

  useAutosave(
    fieldKey,
    value,
    stored,
    async (next) => {
      if (next === "") await call(endpoint.$delete({ param: { field } }));
      else await call(endpoint.$put({ param: { field }, json: { value: next } }));
      track("theme changed", { scope: "workspace", field });
      flash();
      await refresh();
    },
    problem && `${LABELS[field]}: ${problem}`,
  );

  const Control = field === "footer" ? Textarea : Input;
  const isColour = COLOURS.has(field);
  // What the email shows for a colour field: the value being typed, else the one in effect.
  const colour = isColour ? value || resolved.value || fallback || "" : "";
  const image = IMAGE_NAMES[field];
  const label = themeLabel(field);
  const control = (autoFocus = false) => (
    <Control
      id={id}
      aria-label={image ? LABELS[field] : undefined}
      aria-describedby={[
        hint ? `${id}-hint` : "",
        problem ? `${id}-problem` : "",
        statusId,
        image ? `${id}-external` : "",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-invalid={problem ? true : undefined}
      // A colour's code, opened from its words: straight into it.
      autoFocus={autoFocus}
      readOnly={readOnly}
      value={value}
      placeholder={
        fallback && !own
          ? fallback
          : placeholderFor(field, resolved, own, image ? "Or paste its address" : undefined)
      }
      onChange={(event: { target: { value: string } }) => setValue(event.target.value)}
      className={cn(
        field === "footer" && "min-h-20 font-sans text-sm",
        isColour && "font-mono",
        image && "h-8 text-xs",
        problem && "border-destructive focus-visible:ring-destructive/30",
      )}
    />
  );
  // Opened from a link to one field ("#field-primaryColor"): this field in view.
  const anchor = useRef<HTMLDivElement>(null);
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    if (window.location.hash !== `#field-${field}`) return undefined;
    anchor.current?.scrollIntoView({ block: "center" });
    if (!image) {
      anchor.current?.querySelector<HTMLElement>("input, textarea")?.focus({ preventScroll: true });
      return undefined;
    }
    // From "Upload logo" (Getting started): the file picker, which a browser opens only while
    // the click that led here still counts; either way the field stands out for a moment.
    const file = anchor.current?.querySelector<HTMLInputElement>('input[type="file"]');
    // Its "Upload logo" button, just before it (not the field's i, which would open over it).
    (file?.previousElementSibling as HTMLElement | null)?.focus({ preventScroll: true });
    if (!readOnly) file?.click();
    setArrived(true);
    const timer = setTimeout(() => setArrived(false), 2500);
    return () => clearTimeout(timer);
  }, [field, image, readOnly]);
  return (
    <div
      ref={anchor}
      id={`field-${field}`}
      data-arrived={arrived || undefined}
      className={cn(
        "scroll-mt-32 rounded-lg transition-shadow duration-500",
        arrived && "ring-2 ring-primary/50 ring-offset-8 ring-offset-background",
      )}
    >
      <ManagedField
        id={statusId}
        label={
          <>
            <Label id={`${id}-label`} htmlFor={id}>
              {label}
            </Label>
            {hint && (
              <InfoTip about={label} id={`${id}-hint`}>
                {hint}
              </InfoTip>
            )}
            {saved && (
              <span role="status" className="text-xs text-success">
                Saved
              </span>
            )}
          </>
        }
        name={LABELS[field]}
        workspaceId={workspaceId}
        resolved={resolved}
        target={{ kind: "theme", field }}
        value={value}
        clearedMeans={STANDARD.has(field) ? "the default" : "none"}
        onClear={() => {
          setValue("");
          setPutBack((times) => times + 1);
        }}
        onRestore={(restored) => {
          setValue(restored);
          setPutBack((times) => times + 1);
        }}
        readOnly={readOnly}
      >
        {image ? (
          <ImageUpload
            place={{ workspaceId }}
            name={image}
            value={value || resolved.value}
            warningId={`${id}-external`}
            onUploaded={setValue}
            readOnly={readOnly}
          >
            {control()}
          </ImageUpload>
        ) : isColour ? (
          <ColourControl
            id={id}
            field={field}
            colour={colour}
            source={
              value !== "" || own ? "set here" : fallback ? "your Primary colour" : "the default"
            }
            readOnly={readOnly}
            problem={problem}
            describedBy={statusId}
            onStart={() => {}}
            onChange={setValue}
            code={control}
          />
        ) : isFrameField(field) ? (
          <FrameControl
            // Removed or restored from the menu: the control starts over ("Custom" folds away).
            key={putBack}
            id={id}
            field={field}
            value={effective}
            source={value !== "" || own ? "set here" : "the default"}
            readOnly={readOnly}
            describedBy={statusId}
            // Picking what's already in effect changes nothing.
            onChange={(next) => {
              if (next !== effective) setValue(next);
            }}
          />
        ) : field === "linkUnderline" ? (
          <UnderlineSwitch
            id={id}
            on={(value || resolved.value) !== "off"}
            describedBy={statusId}
            readOnly={readOnly}
            // On is the default: switching it back on clears the field.
            onChange={(on) => setValue(on ? "" : "off")}
          />
        ) : field === "timeZone" ? (
          <TimeZoneSelect
            id={id}
            value={value}
            effective={effective}
            readOnly={readOnly}
            describedBy={[hint ? `${id}-hint` : "", statusId].filter(Boolean).join(" ")}
            // Picking what's already in effect changes nothing.
            onChange={(next) => {
              if (next !== effective) setValue(next);
            }}
          />
        ) : field === "fontFamily" ? (
          <FontPicker
            id={id}
            value={value}
            standard={DEFAULT_FONT}
            describedBy={statusId}
            disabled={readOnly}
            onChange={setValue}
          />
        ) : (
          control()
        )}
        {problem && (
          <p id={`${id}-problem`} className="text-xs text-destructive">
            {problem} Not saved.
          </p>
        )}
      </ManagedField>
    </div>
  );
}

/** What an empty field shows: the default, marked as such, so it doesn't read as one set here. */
function placeholderFor(
  field: ThemeField,
  resolved: ResolvedTheme["fields"][ThemeField],
  own: boolean,
  empty = "Not set",
): string {
  // The Workspace's own value, emptied but not yet saved: it's going.
  if (own) return STANDARD.has(field) ? "Leave empty for the default" : "Leave empty for none";
  if (!resolved.value) return empty;
  if (field === "footer") return resolved.value;
  return `${resolved.value} (the default)`;
}

/** The Brand's "Underline links" (docs/adr/0095): a switch, on until it's turned off. */
function UnderlineSwitch({
  id,
  on,
  describedBy,
  readOnly,
  onChange,
}: {
  id: string;
  on: boolean;
  describedBy?: string;
  readOnly: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={on}
      aria-describedby={describedBy}
      disabled={readOnly}
      onClick={() => onChange(!on)}
      className="relative -my-1 inline-flex w-fit cursor-pointer items-center gap-2 rounded-sm py-1 text-left text-sm pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-60"
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative inline-block h-5 w-9 shrink-0 rounded-full border transition-colors",
          on ? "border-primary bg-primary" : "border-field bg-muted",
        )}
      >
        <span
          className={cn(
            "absolute top-px size-4 rounded-full shadow-sm transition-[left] forced-colors:bg-[ButtonText]",
            on ? "left-[calc(100%-1.0625rem)] bg-background" : "left-px bg-foreground/60",
          )}
        />
      </span>
      {on ? "On" : "Off"}
    </button>
  );
}
