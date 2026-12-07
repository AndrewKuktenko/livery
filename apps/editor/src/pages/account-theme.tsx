import { ACCOUNT_THEME_FIELDS, type AccountThemeField, type ThemeField } from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { api, call } from "../api.ts";
import { accountSendingQuery, accountThemeQuery, queryKeys } from "../data.ts";
import { queries } from "../queries.tsx";
import { SaveProblem, SaveStatus, SavingProvider, useAutosave, useSaving } from "../saving.tsx";
import { COLOURS, FRAME_DEFAULTS } from "../theme-values.ts";
import { PageTitle, useAccountName } from "./account-area.tsx";
import {
  themeLabel,
  ThemeSample,
  ThemeSection,
  themeSections,
  ColourControl,
  FontPicker,
  FrameControl,
  isFrameField,
  STANDARD,
  themeProblem,
  useSavedFlash,
} from "./theme-form.tsx";
import { DEFAULT_FONT } from "../fonts.ts";
import { track } from "../telemetry.ts";
import { ImageUpload } from "./image-upload.tsx";
import { IMAGE_NAMES, THEME_LABELS as LABELS } from "./theme-labels.ts";

const route = getRouteApi("/_signedIn/a/$accountId/brand");

/** Which sections were folded, for this page's life. */
const openSections = new Map<string, boolean>();

/**
 * Account › Brand (docs/adr/0063): the logo, colours, font and sender every new workspace of the
 * Account starts with, in the same form as a workspace's Brand. Each field saves as it's typed;
 * workspaces that exist keep their own.
 */
export function AccountThemePage() {
  const { accountId } = route.useParams();
  return (
    <SavingProvider key={accountId}>
      <AccountThemeForm accountId={accountId} />
    </SavingProvider>
  );
}

function AccountThemeForm({ accountId }: { accountId: string }) {
  const accountName = useAccountName(accountId);
  const theme = useQuery(accountThemeQuery(accountId));
  const sending = useQuery(accountSendingQuery(accountId));
  // What a new workspace shows: the Account's value, else Livery's default, as its own Brand does.
  const value = (field: ThemeField) =>
    theme.data?.fields[field as AccountThemeField] ||
    theme.data?.defaults[field as AccountThemeField] ||
    undefined;
  // The card's border as it's being picked: its colour shows only while there is one.
  const [border, setBorder] = useState<string>();
  const bordered = (border ?? (theme.data?.fields.cardBorderWidth || "0")) !== "0";
  return (
    <div className="grid max-w-5xl gap-8 min-[1080px]:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
      <div className="min-w-0">
        <PageTitle
          title="Brand"
          intro={`The logo, colours, font and sender every new workspace in ${accountName || "this account"} starts with. Workspaces you already have keep their own Brand.`}
          tip="Each new workspace gets a copy, which it can change."
          action={<SaveStatus />}
        />
        <SaveProblem />
        {theme.error && (
          <p role="alert" className="mb-4 text-sm text-destructive">
            {theme.error.message}
          </p>
        )}
        {theme.data && theme.isFetchedAfterMount && (
          <div className="flex flex-col gap-3">
            {themeSections(ACCOUNT_THEME_FIELDS).map((section) => {
              const key = `${accountId}/${section.title}`;
              return (
                <ThemeSection
                  key={section.title}
                  title={section.title}
                  open={openSections.get(key) ?? true}
                  onToggle={(open) => openSections.set(key, open)}
                >
                  {section.fields
                    .filter(({ field }) => field !== "cardBorderColor" || bordered)
                    .map(({ field, hint }) => (
                      <AccountThemeFieldInput
                        key={field}
                        accountId={accountId}
                        field={field as AccountThemeField}
                        hint={hint}
                        stored={theme.data.fields[field as AccountThemeField] ?? ""}
                        standard={theme.data.defaults[field as AccountThemeField] ?? ""}
                        onEffective={field === "cardBorderWidth" ? setBorder : undefined}
                      />
                    ))}
                  {section.note && <p className="text-xs text-muted-foreground">{section.note}</p>}
                </ThemeSection>
              );
            })}
          </div>
        )}
      </div>
      {/* Beside the form it stays in view, so a change far down the form shows as it's made. */}
      <div className="grid min-w-0 content-start gap-3 self-start min-[1080px]:sticky min-[1080px]:top-[calc(var(--sticky-top,4rem)+1rem)]">
        <ThemeSample value={value} sendsFromLivery={sending.data?.method === "builtin"} />
        <p className="text-xs text-muted-foreground">
          How a new workspace's emails look until someone there changes its Brand.
        </p>
      </div>
    </div>
  );
}

/** One field of the Account's Brand, saved as it's typed; empty means Livery's default. */
function AccountThemeFieldInput({
  accountId,
  field,
  hint,
  stored,
  standard,
  onEffective,
}: {
  accountId: string;
  field: AccountThemeField;
  hint?: string;
  stored: string;
  /** Livery's default for it, which shows while it's empty; "" when it has none. */
  standard: string;
  /** Hears the value in effect as it's being changed: the one set here, else Livery's default. */
  onEffective?: (value: string) => void;
}) {
  const id = useId();
  const fieldKey = `account-theme/${accountId}/${field}`;
  const { unsaved } = useSaving();
  const [value, setValue] = useState(() => unsaved(fieldKey) ?? stored);
  const { saved, flash } = useSavedFlash();
  const problem = themeProblem(field, value);
  const frame = isFrameField(field) ? field : undefined;
  const effective = value || (frame ? FRAME_DEFAULTS[frame] : "");
  useEffect(() => onEffective?.(effective), [onEffective, effective]);
  const endpoint = api().v1.accounts[":accountId"].theme[":field"];
  const param = { accountId, field };

  useAutosave(
    fieldKey,
    value,
    stored,
    async (next) => {
      if (next === "") await call(endpoint.$delete({ param }));
      else await call(endpoint.$put({ param, json: { value: next } }));
      track("theme changed", { scope: "account", field });
      flash();
      await queries.invalidateQueries({ queryKey: queryKeys.accountTheme(accountId) });
    },
    problem && `${LABELS[field]}: ${problem}`,
  );

  const isColour = COLOURS.has(field);
  const image = IMAGE_NAMES[field];
  const describedBy = [hint ? `${id}-hint` : "", problem ? `${id}-problem` : ""]
    .filter(Boolean)
    .join(" ");
  const control = (autoFocus = false) => (
    <Input
      id={id}
      aria-label={image ? LABELS[field] : undefined}
      aria-describedby={describedBy || undefined}
      aria-invalid={problem ? true : undefined}
      autoFocus={autoFocus}
      value={value}
      placeholder={
        image ? "Or paste its address" : STANDARD.has(field) ? "Livery's default" : "Not set"
      }
      onChange={(event) => setValue(event.target.value)}
      className={cn(
        isColour && "font-mono",
        image && "h-8 text-xs",
        problem && "border-destructive focus-visible:ring-destructive/30",
      )}
    />
  );
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <Label id={`${id}-label`} htmlFor={id}>
          {themeLabel(field)}
        </Label>
        {hint && (
          <InfoTip about={themeLabel(field)} id={`${id}-hint`}>
            {hint}
          </InfoTip>
        )}
        {saved && (
          <span role="status" className="text-xs text-success">
            Saved
          </span>
        )}
      </div>
      {image ? (
        <ImageUpload
          place={{ accountId }}
          name={image}
          value={value}
          warningId={`${id}-external`}
          onUploaded={setValue}
        >
          {control()}
        </ImageUpload>
      ) : isColour ? (
        <ColourControl
          id={id}
          field={field}
          // Empty, it shows the default, named and ready for Darker and Lighter, as a workspace's does.
          colour={value || standard}
          source={value === "" ? "the default" : "set here"}
          readOnly={false}
          problem={problem}
          describedBy={describedBy}
          onStart={() => undefined}
          onChange={setValue}
          code={control}
        />
      ) : frame ? (
        <FrameControl
          id={id}
          field={frame}
          value={effective}
          source={value === "" ? "Livery's default" : ""}
          readOnly={false}
          describedBy={describedBy || undefined}
          // Livery's default, picked again, is no value of the Account's own.
          onChange={(next) => setValue(next === FRAME_DEFAULTS[frame] ? "" : next)}
        />
      ) : field === "fontFamily" ? (
        // The same font picker as a workspace's Brand and the designer's (#83).
        <FontPicker
          id={id}
          value={value}
          standard={DEFAULT_FONT}
          describedBy={describedBy || undefined}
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
    </div>
  );
}
