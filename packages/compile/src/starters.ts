/**
 * The built-in Starters (spec #50): what "New email" offers before a Workspace saves its own.
 * Each is a whole email as a design (ADR 0049): the Brand's logo, a clear heading, the message,
 * a button in the Brand's primary colour and a footer. Colours a Workspace should own are Brand
 * bindings (`theme.primaryColor`), so every Starter looks like the Workspace that opens it. Each
 * brings the detail a new email starts with (a First name, `FIRST_NAME`), and one that shows a
 * booking's details reads them as fields, so it never sends its example to everyone; a person
 * adds the rest in the editor. Golden files of each are in
 * apps/api/test/golden/starter-*.
 */
import type { Element, StarterContent } from "@livery/contract";
import { STARTER_INSTRUCTIONS } from "./ready.ts";

/** A built-in Starter: its ID (`welcome`), its name and one line on what it's for. */
export interface BuiltInStarter extends StarterContent {
  id: string;
  name: string;
  description: string;
}

/** The side padding every Starter's Elements share, so their edges line up. */
const SIDE = 32;
const MUTED = "#6b7280";
const HAIRLINE = "#e5e7eb";
const TINT = "#f6f7f9";
/** Where every Starter's buttons go until a person sets their own link. */
const LINK = "https://example.com";

const pad = (top: number, bottom: number, side = SIDE) =>
  `${String(top)}px ${String(side)}px ${String(bottom)}px`;

/** Each Starter's logo: the Brand's, centred above the email. */
function logo(id = "el_logo"): Element {
  return { id, type: "logo", width: 140, style: { align: "center", padding: pad(32, 12) } };
}

/** A large, bold heading. */
function heading(id: string, align: "left" | "center" = "left"): Element {
  return {
    id,
    type: "text",
    style: { align, fontSize: 28, lineHeight: 36, fontWeight: 700, padding: pad(16, 4) },
  };
}

/** A paragraph of the message. */
function body(id: string, align: "left" | "center" = "left"): Element {
  return { id, type: "text", style: { align, fontSize: 16, lineHeight: 26, padding: pad(0, 0) } };
}

/** Small grey text: a note under a button. */
function note(id: string, align: "left" | "center" = "left"): Element {
  return {
    id,
    type: "text",
    style: { align, color: MUTED, fontSize: 13, lineHeight: 20, padding: pad(0, 0) },
  };
}

/** The Starter's main button, in the Brand's primary colour. */
function button(
  id: string,
  align: "left" | "center" = "left",
  fullWidth = false,
  url = LINK,
): Element {
  return {
    id,
    type: "button",
    url,
    style: {
      align,
      buttonColor: "theme.primaryColor",
      textColor: "#ffffff",
      borderRadius: 8,
      fontSize: 16,
      fontWeight: 600,
      innerPadding: "14px 28px",
      padding: pad(20, 20),
      ...(fullWidth ? { fullWidth } : {}),
    },
  };
}

/** A hairline across the email, above the footer. */
function rule(id = "el_rule", top = 24): Element {
  return {
    id,
    type: "divider",
    style: { color: HAIRLINE, thickness: 1, padding: pad(top, 0) },
  };
}

/** The footer: small, grey, centred lines. */
function footer(id = "el_footer"): Element {
  return {
    id,
    type: "text",
    style: { align: "center", color: MUTED, fontSize: 12, lineHeight: 18, padding: pad(8, 24) },
  };
}

/** A label above a heading: small capitals in the Brand's colour. */
function eyebrow(id: string, top = 16): Element {
  return {
    id,
    type: "text",
    style: {
      color: "theme.primaryColor",
      fontSize: 12,
      fontWeight: 700,
      letterSpacing: 1.5,
      lineHeight: 16,
      padding: pad(top, 0),
    },
  };
}

/** One line of a summary: what on the left, its value on the right, side by side on phones too. */
function row(id: string, bold = false): Element {
  const text = (side: "left" | "right"): Element => ({
    id: `${id}${side === "left" ? "l" : "r"}`,
    type: "text",
    style: {
      align: side,
      fontSize: 15,
      lineHeight: 22,
      ...(bold ? { fontWeight: 700 as const } : side === "left" ? { color: MUTED } : {}),
      padding: side === "left" ? `9px 0 9px ${String(SIDE)}px` : `9px ${String(SIDE)}px 9px 0`,
    },
  });
  return {
    id,
    type: "columns",
    // The value gets the room: a date like "Saturday, 12 May" stays on one line on a phone.
    widths: [40, 60],
    keepSideBySide: true,
    children: [[text("left")], [text("right")]],
  };
}

/** The footer's words, the same in every Starter. */
const FOOTER_TEXT =
  "<p>You're getting this email because you have an account with us.<br>Questions? Just reply to this email.</p>";

/** Element Slot names, `el_x.text` and `el_x.label`. */
const t = (id: string) => `${id}.text`;
const l = (id: string) => `${id}.label`;

/**
 * What an email made from a built-in Starter starts with: the recipient's first name, so
 * "Insert personal info" has something to put in from the first text written.
 */
const FIRST_NAME = {
  schema: {
    type: "object",
    properties: { firstName: { type: "string", title: "First name" } },
  },
  sample: { firstName: "Ada" },
};

/**
 * A Starter with the personal detail every new email starts with (`FIRST_NAME`), and `fields`
 * of its own: what changes with every email it sends (a booking's date), so no two recipients
 * get the same one.
 */
function starter(
  id: string,
  name: string,
  description: string,
  content: Omit<StarterContent, "schema" | "sample">,
  fields: { properties: Record<string, unknown>; sample: Record<string, unknown> } = {
    properties: {},
    sample: {},
  },
): BuiltInStarter {
  return {
    id,
    name,
    description,
    ...content,
    schema: {
      type: "object",
      properties: { ...FIRST_NAME.schema.properties, ...fields.properties },
    },
    sample: { ...FIRST_NAME.sample, ...fields.sample },
  };
}

const blank = starter("blank", "Blank", "Your logo, a paragraph and a footer to build on.", {
  // Its instruction text holds a publish back until someone writes their own (`starter_text`).
  subject: STARTER_INSTRUCTIONS.subject,
  // Empty: the editor's field shows the instruction as its placeholder instead.
  preheader: "",
  design: { version: 1, elements: [logo(), body("el_text"), rule(), footer()] },
  texts: {
    // One paragraph's words, as a Text from Blocks starts: written over, it has no margin of its
    // own above and below (a `<p>` would), so its Space around is all the room around it.
    [t("el_text")]: STARTER_INSTRUCTIONS.text,
    [t("el_footer")]: FOOTER_TEXT,
  },
});

const welcome = starter(
  "welcome",
  "Welcome",
  "Greet new customers and point them to a first step.",
  {
    subject: "Welcome aboard!",
    preheader: "Your account is ready. Here's how to get started.",
    design: {
      version: 1,
      elements: [
        logo(),
        heading("el_title", "center"),
        body("el_intro", "center"),
        button("el_start", "center"),
        {
          id: "el_steps",
          type: "section",
          style: { backgroundColor: TINT, borderRadius: 12, padding: "20px 8px", margin: 24 },
          children: [
            {
              id: "el_stepshead",
              type: "text",
              style: { fontSize: 15, fontWeight: 700, lineHeight: 22, padding: "4px 16px" },
            },
            {
              id: "el_stepslist",
              type: "text",
              style: { fontSize: 15, lineHeight: 24, padding: "0px 16px" },
            },
          ],
        },
        rule(),
        footer(),
      ],
    },
    texts: {
      [t("el_title")]: "Welcome aboard!",
      [t("el_intro")]:
        "<p>We're glad you're here. Your account is ready, and everything you need is one click away.</p>",
      [l("el_start")]: "Get started",
      [t("el_stepshead")]: "Three things to try first",
      [t("el_stepslist")]:
        "<ol><li>Finish setting up your profile</li><li>Explore what's new this month</li><li>Tell us what you'd like to see next</li></ol>",
      [t("el_footer")]: FOOTER_TEXT,
    },
  },
);

const receipt = starter(
  "receipt",
  "Receipt",
  "Confirm a payment with what was bought and the total.",
  {
    subject: "Your receipt",
    preheader: "Thanks for your order. Here's what you paid.",
    design: {
      version: 1,
      elements: [
        logo(),
        eyebrow("el_label"),
        heading("el_title"),
        body("el_intro"),
        rule("el_top", 12),
        row("el_item1"),
        row("el_item2"),
        row("el_ship"),
        rule("el_sum", 6),
        row("el_total", true),
        button("el_view"),
        note("el_help"),
        rule(),
        footer(),
      ],
    },
    texts: {
      [t("el_label")]: "RECEIPT · ORDER #1042",
      [t("el_title")]: "Thanks for your order",
      [t("el_intro")]:
        "<p>We've received your payment and we're getting your order ready. Here's what you paid.</p>",
      [t("el_item1l")]: "Classic tee × 2",
      [t("el_item1r")]: "$40.00",
      [t("el_item2l")]: "Canvas tote",
      [t("el_item2r")]: "$18.00",
      [t("el_shipl")]: "Shipping",
      [t("el_shipr")]: "$5.00",
      [t("el_totall")]: "Total paid",
      [t("el_totalr")]: "$63.00",
      [l("el_view")]: "View your order",
      [t("el_help")]: "<p>Keep this email for your records. Something not right? Just reply.</p>",
      [t("el_footer")]: FOOTER_TEXT,
    },
  },
);

const newsletter = starter(
  "newsletter",
  "Newsletter",
  "Share news and stories, with a highlight up top.",
  {
    subject: "What's new this month",
    preheader: "Our latest news, a story worth reading and what's coming up.",
    design: {
      version: 1,
      elements: [
        logo(),
        {
          id: "el_hero",
          type: "section",
          style: {
            backgroundColor: "theme.primaryColor",
            borderRadius: 12,
            padding: "28px 12px 12px",
            margin: 24,
          },
          children: [
            {
              id: "el_issue",
              type: "text",
              style: {
                color: "#ffffff",
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: 1.5,
                lineHeight: 16,
                padding: "0px 16px",
              },
            },
            {
              id: "el_herotitle",
              type: "text",
              style: {
                color: "#ffffff",
                fontSize: 30,
                fontWeight: 700,
                lineHeight: 38,
                padding: "8px 16px",
              },
            },
            {
              id: "el_herotext",
              type: "text",
              style: { color: "#ffffff", fontSize: 16, lineHeight: 24, padding: "0px 16px" },
            },
          ],
        },
        body("el_intro"),
        {
          id: "el_stories",
          type: "columns",
          style: { padding: "8px 16px" },
          children: [
            [
              {
                id: "el_s1title",
                type: "text",
                style: { fontSize: 17, fontWeight: 700, lineHeight: 24, padding: "8px 16px 4px" },
              },
              {
                id: "el_s1text",
                type: "text",
                style: { color: MUTED, fontSize: 15, lineHeight: 22, padding: "0px 16px 8px" },
              },
            ],
            [
              {
                id: "el_s2title",
                type: "text",
                style: { fontSize: 17, fontWeight: 700, lineHeight: 24, padding: "8px 16px 4px" },
              },
              {
                id: "el_s2text",
                type: "text",
                style: { color: MUTED, fontSize: 15, lineHeight: 22, padding: "0px 16px 8px" },
              },
            ],
          ],
        },
        button("el_more", "center"),
        rule(),
        footer(),
      ],
    },
    texts: {
      [t("el_issue")]: "THIS MONTH",
      [t("el_herotitle")]: "Big news: we're open on Sundays",
      [t("el_herotext")]:
        "<p>Starting this weekend, you can visit us seven days a week, 10 am to 6 pm.</p>",
      [t("el_intro")]:
        "<p>Here's a quick look at what we've been up to, and a couple of things we think you'll enjoy.</p>",
      [t("el_s1title")]: "Meet the team",
      [t("el_s1text")]:
        '<p>Five faces, one goal: making every visit a good one. <a href="https://example.com">Read more</a></p>',
      [t("el_s2title")]: "Coming up",
      [t("el_s2text")]:
        '<p>Our autumn workshop series starts on the 14th. Seats are limited. <a href="https://example.com">Save a seat</a></p>',
      [l("el_more")]: "Read all the news",
      [t("el_footer")]:
        "<p>You're getting this email because you signed up for our news.<br>Not for you any more? Reply and we'll take you off the list.</p>",
    },
  },
);

const passwordReset = starter(
  "password_reset",
  "Password reset",
  "Send a secure link to choose a new password.",
  {
    subject: "Reset your password",
    preheader: "Use the button inside to choose a new password.",
    design: {
      version: 1,
      elements: [
        logo(),
        heading("el_title"),
        body("el_intro"),
        button("el_reset"),
        note("el_expiry"),
        rule(),
        footer(),
      ],
    },
    texts: {
      [t("el_title")]: "Reset your password",
      [t("el_intro")]:
        "<p>We got a request to reset the password for your account. Choose a new one with the button below.</p>",
      [l("el_reset")]: "Choose a new password",
      [t("el_expiry")]:
        "<p>This link works for 60 minutes. If you didn't ask for it, you can ignore this email: your password stays the same.</p>",
      [t("el_footer")]: FOOTER_TEXT,
    },
  },
);

const bookingConfirmation = starter(
  "booking_confirmation",
  "Booking confirmation",
  "Confirm a booking with its date, time and reference.",
  {
    subject: "You're booked!",
    preheader: "Your booking is confirmed. Here are the details.",
    design: {
      version: 1,
      elements: [
        logo(),
        {
          id: "el_hero",
          type: "section",
          style: {
            backgroundColor: "theme.primaryColor",
            borderRadius: 12,
            padding: "28px 12px 12px",
            margin: 24,
          },
          children: [
            {
              id: "el_herotitle",
              type: "text",
              style: {
                align: "center",
                color: "#ffffff",
                fontSize: 28,
                fontWeight: 700,
                lineHeight: 36,
                padding: "0px 16px",
              },
            },
            {
              id: "el_herotext",
              type: "text",
              style: {
                align: "center",
                color: "#ffffff",
                fontSize: 16,
                lineHeight: 24,
                padding: "0px 16px",
              },
            },
          ],
        },
        eyebrow("el_label", 28),
        row("el_date"),
        row("el_time"),
        row("el_guests"),
        row("el_ref", true),
        button("el_manage", "left", false, "{{ bookingUrl }}"),
        note("el_change"),
        rule(),
        footer(),
      ],
    },
    texts: {
      [t("el_herotitle")]: "You're booked!",
      [t("el_herotext")]: "<p>Thanks for booking with us. We can't wait to see you.</p>",
      [t("el_label")]: "YOUR BOOKING",
      [t("el_datel")]: "Date",
      [t("el_dater")]: '{{ bookingDate | format_date: "long" }}',
      [t("el_timel")]: "Time",
      [t("el_timer")]: "{{ bookingTime }}",
      [t("el_guestsl")]: "Guests",
      [t("el_guestsr")]: "{{ guests }}",
      [t("el_refl")]: "Reference",
      [t("el_refr")]: "{{ reference }}",
      [l("el_manage")]: "Manage your booking",
      [t("el_change")]:
        "<p>Need to change something? Reply to this email and we'll sort it out.</p>",
      [t("el_footer")]: FOOTER_TEXT,
    },
  },
  // Each booking's own: as text, the same booking would go to every guest.
  {
    properties: {
      bookingDate: { type: "string", format: "date", title: "Booking date" },
      bookingTime: { type: "string", title: "Booking time" },
      guests: { type: "number", title: "Guests" },
      reference: { type: "string", title: "Reference" },
      bookingUrl: { type: "string", format: "uri", title: "Booking link" },
    },
    sample: {
      bookingDate: "2026-05-12",
      bookingTime: "7:30 pm",
      guests: 2,
      reference: "B-1042",
      bookingUrl: "https://example.com/bookings/B-1042",
    },
  },
);

/** Every built-in Starter, in the gallery's order: Blank first. */
export const BUILT_IN_STARTERS: readonly BuiltInStarter[] = [
  blank,
  welcome,
  receipt,
  newsletter,
  passwordReset,
  bookingConfirmation,
];

/** The built-in Starter with this ID, if there is one. */
export function builtInStarter(id: string): BuiltInStarter | undefined {
  return BUILT_IN_STARTERS.find((candidate) => candidate.id === id);
}
