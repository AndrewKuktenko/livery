import type { ThemeField } from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { themeQuery } from "../data.ts";
import { FRAME_NAME, FrameHeading } from "../designer/frame-settings.tsx";
import { THEME_SECTIONS } from "./theme-form.tsx";
import { ThemeFieldInput } from "./theme-page.tsx";

/**
 * The email's background and card in the designer's Properties (designer/frame-settings.tsx),
 * where the Brand is this person's to change: the Brand's own fields for them, each as the Brand
 * page has it and saved the same way, as drafts of the Brand. So a change shows in every email,
 * and goes live with the Brand: when this email publishes (docs/adr/0074) or the Brand does.
 */

/** The page's colour, then the card: its colour, the email's width, and the card's frame. */
const FIELDS: readonly ThemeField[] = [
  "backgroundColor",
  "cardColor",
  "emailWidth",
  "cardRadius",
  "cardBorderWidth",
  "cardBorderColor",
  "cardPadding",
  "cardMargin",
];

/** What Brand says each is for, in its "i". */
const HINTS = new Map(
  THEME_SECTIONS.flatMap((section) => section.fields).map(({ field, hint }) => [field, hint]),
);

export function ThemeFrameSettings({ workspaceId }: { workspaceId: string }) {
  const theme = useQuery(themeQuery(workspaceId));
  // The card's border as it's being picked: its colour shows only while there is one.
  const [border, setBorder] = useState<string>();
  if (!theme.data) return null;
  const bordered = (border ?? theme.data.fields.cardBorderWidth.value) !== "0";
  return (
    <section aria-label={FRAME_NAME} className="flex flex-col gap-4">
      <FrameHeading>
        The page around your email and the card it sits on. Changes are saved to your Brand as you
        make them, and go live when you publish this email or your Brand.
      </FrameHeading>
      {/* What a change reaches is read before making one: on the page, not in the "i". */}
      <p
        role="note"
        className="rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs leading-relaxed"
      >
        <span className="font-medium">Part of your Brand.</span> A change here shows in every email,
        not only this one.{" "}
        <Link
          to="/w/$workspaceId/theme"
          params={{ workspaceId }}
          className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
        >
          Open Brand
        </Link>
      </p>
      {FIELDS.filter((field) => field !== "cardBorderColor" || bordered).map((field) => (
        <ThemeFieldInput
          key={field}
          workspaceId={workspaceId}
          field={field}
          hint={HINTS.get(field)}
          resolved={theme.data.fields[field]}
          onEffective={field === "cardBorderWidth" ? setBorder : undefined}
        />
      ))}
    </section>
  );
}
