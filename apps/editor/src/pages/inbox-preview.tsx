import { EmailFrame } from "@/components/email-frame";
import { PhoneFrame } from "@/components/phone-frame";
import type { InboxPreview, VersionCheck } from "@livery/contract";
import type { ReactNode } from "react";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/lib/utils";
import { CheckList } from "./check-list.tsx";

/**
 * The publish checks about what dark mode does to an email, shown under the opened email in dark
 * mode: an image with see-through parts and no background colour behind it, such as a logo that
 * disappears on a dark background (#66, docs/adr/0050).
 */
export const DARK_MODE_CHECKS: readonly VersionCheck["check"][] = ["transparent_image"];

/** The checks among `checks` that dark mode shows: see `DARK_MODE_CHECKS`. */
export function darkModeProblems(checks: VersionCheck[]): VersionCheck[] {
  return checks.filter((check) => DARK_MODE_CHECKS.includes(check.check));
}

/**
 * The email as phones that turn light colours dark show it: the whole email's colours inverted
 * (and their hues turned back, so a blue stays blue), its images as they are. A transparent logo
 * with dark lettering then disappears into the dark background, as it does in those inboxes.
 */
export function darkModeEmail(html: string): string {
  const flip = "filter: invert(1) hue-rotate(180deg) !important;";
  const style = `<style>html { ${flip} background: #ffffff !important; } img, video, [style*="background-image"] { ${flip} }</style>`;
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${style}</head>`) : style + html;
}

/**
 * The preview's Inbox view (spec #50): the email as a row in a phone's inbox list (who it's from,
 * its subject and preview line, cut where phones cut them), the opened email in dark mode, and
 * in plain words what phones cut. A generic phone, not any one mail app's look.
 */
export function InboxView({
  inbox,
  html,
  checks,
  template,
  sender,
  senderFix,
  color,
}: {
  inbox: InboxPreview;
  html: string;
  checks: VersionCheck[];
  /** The one email shown, when it's a Workspace's: its checks go without naming it. */
  template?: string;
  /** Who the email is from, as inboxes show it: the sender name, else the address. */
  sender: string | undefined;
  /** What's missing from who it's from, and the link that fixes it. */
  senderFix?: ReactNode;
  /** The Brand's main colour, for the sender's initial. */
  color: string | undefined;
}) {
  const dark = darkModeProblems(checks);
  return (
    <div className="flex flex-col gap-4">
      <ul aria-label="What inboxes show" className="flex flex-col gap-1.5 text-sm">
        {senderFix && (
          <li className="flex items-start gap-2">
            <Tag tone="warning">Sender</Tag>
            <span className="min-w-0 break-words">{senderFix}</span>
          </li>
        )}
        {inbox.warnings.length === 0 ? (
          <li className="flex items-start gap-2">
            <Tag tone="success">Fits</Tag>
            <span>Phones show the whole subject and preview text.</span>
          </li>
        ) : (
          inbox.warnings.map(({ warning, message }) => (
            <li key={warning} className="flex items-start gap-2">
              <Tag tone="warning">{warning === "preview_text_empty" ? "Tip" : "Cut"}</Tag>
              <span className="min-w-0 break-words">{message}</span>
            </li>
          ))
        )}
      </ul>
      <div className="flex flex-wrap items-start justify-center gap-x-6 gap-y-5 rounded-lg border bg-canvas px-3 py-5">
        <Phone caption="In the inbox">
          <InboxList inbox={inbox} sender={sender} color={color} />
        </Phone>
        <Phone
          caption="Opened, in dark mode"
          tip="Many phones turn an email's light colours dark like this, and leave its images as they are. Check that your logo and images still show."
          dark
        >
          <EmailFrame
            title="The opened email, in dark mode"
            html={darkModeEmail(html)}
            style={{ width: "375px" }}
            // Square and black, as the dark screen it fills: no light hairline at its corners.
            className="rounded-none bg-black"
          />
        </Phone>
      </div>
      {dark.length > 0 && <CheckList checks={dark} alone={template} />}
    </div>
  );
}

function Phone({
  caption,
  tip,
  dark = false,
  children,
}: {
  caption: string;
  /** Help about what this phone shows, in an "i" beside its caption. */
  tip?: string;
  dark?: boolean;
  children: ReactNode;
}) {
  return (
    <figure className="flex max-w-full min-w-0 flex-col items-center gap-2.5">
      {/* Above its phone: under one, it's off the screen until the whole phone is scrolled past. */}
      <figcaption className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {caption}
        {tip && <InfoTip about={caption}>{tip}</InfoTip>}
      </figcaption>
      <PhoneFrame dark={dark}>{children}</PhoneFrame>
    </figure>
  );
}

/** A phone's inbox list with this email on top, and two other emails' rows, blank, under it. */
function InboxList({
  inbox,
  sender,
  color,
}: {
  inbox: InboxPreview;
  sender: string | undefined;
  color: string | undefined;
}) {
  // A phone's own light screen, whatever the dashboard around it looks like: its colours are
  // fixed here rather than read from the dashboard's.
  return (
    <div className="w-[375px] max-w-full bg-white pb-4 text-left text-[#18181b]">
      <p className="px-4 pt-1 pb-3 text-[1.375rem] leading-tight font-semibold">Inbox</p>
      <article
        aria-label="This email in the inbox"
        className="flex gap-3 border-y border-[#e4e4e7] bg-[#f4f4f5] px-4 py-3"
      >
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white"
          style={{ backgroundColor: color ?? "#1f2937" }}
        >
          {(sender ?? "?").trim().charAt(0).toUpperCase() || "?"}
        </span>
        <div className="min-w-0 flex-1 text-[0.8125rem] leading-[1.35]">
          <div className="flex items-baseline gap-2">
            <p className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold">
              {sender ?? <span className="font-normal text-[#52525b]">No sender yet</span>}
            </p>
            <span className="shrink-0 text-xs text-[#52525b]">Now</span>
          </div>
          <p className="font-semibold break-words">{inbox.phoneSubject}</p>
          <p className="break-words text-[#52525b]">{inbox.phonePreviewLine}</p>
        </div>
      </article>
      {[0, 1].map((row) => (
        <div key={row} aria-hidden className="flex gap-3 border-b border-[#e4e4e7] px-4 py-3">
          <span className="size-9 shrink-0 rounded-full bg-[#e4e4e7]" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-1">
            <span className={cn("h-2.5 rounded-full bg-[#e4e4e7]", row ? "w-[35%]" : "w-[45%]")} />
            <span className={cn("h-2 rounded-full bg-[#eeeef0]", row ? "w-[60%]" : "w-[70%]")} />
            <span className="h-2 w-full rounded-full bg-[#eeeef0]" />
          </div>
        </div>
      ))}
    </div>
  );
}

function Tag({ tone, children }: { tone: "success" | "warning"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-sm px-1.5 text-xs leading-5 font-medium",
        tone === "success" ? "bg-success/10 text-success" : "bg-warning/10 text-warning",
      )}
    >
      {children}
    </span>
  );
}
