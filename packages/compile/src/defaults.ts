import type { ThemeField } from "@livery/contract";

/** Theme values used until a Workspace sets its own. */
export const DEFAULT_THEME: Readonly<Record<ThemeField, string>> = {
  logoUrl: "",
  headerImageUrl: "",
  primaryColor: "#1f2937",
  backgroundColor: "#f3f4f6",
  cardColor: "#ffffff",
  emailWidth: "600",
  cardRadius: "0",
  cardBorderWidth: "0",
  cardBorderColor: "#e5e7eb",
  cardPadding: "20",
  cardMargin: "0",
  textColor: "#111827",
  // A Text's links: the Primary colour until one is set, underlined (docs/adr/0095).
  linkColor: "",
  linkUnderline: "on",
  fontFamily: "Helvetica, Arial, sans-serif",
  footer: "",
  senderName: "",
  senderAddress: "",
  replyTo: "",
  timeZone: "UTC",
};

export { currentLayout, DEFAULT_LAYOUT, PAST_DEFAULT_LAYOUTS } from "@livery/contract";
