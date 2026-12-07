import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A phone's outline around an email at a phone's width: the preview's Mobile view and the
 * designer's canvas on Mobile use the same one, so both look like the same phone. `dark` gives
 * its screen a dark top, for an email shown in dark mode. On a screen narrower than the phone,
 * the email scrolls sideways inside it rather than being cut off.
 *
 * `open` is for the designer's canvas, which fits its email to the phone: nothing is cut off at
 * the screen's edge, so a block's drag handle and toolbar can stand outside the phone. The
 * screen's round corners are then kept clear by the room above and below the email.
 */
export function PhoneFrame({
  children,
  dark = false,
  open = false,
}: {
  children: ReactNode;
  dark?: boolean;
  open?: boolean;
}) {
  return (
    <div
      data-testid="phone-frame"
      // A dark phone, lifted off the page by the mode's own depth: on the dark page a hairline of
      // light around it, on light paper a soft fall below.
      className="mx-auto w-fit max-w-full rounded-[2.5rem] bg-[#1c1c1f] p-2.5 shadow-lg"
    >
      <div
        className={cn(
          // A phone's shape, however short the email: a 375px-wide phone's screen is 812px tall
          // (an iPhone 13 mini's). A longer email makes it taller, where the phone would scroll.
          "relative flex min-h-[812px] flex-col rounded-[2rem]",
          !open && "overflow-hidden",
          dark ? "bg-black" : "bg-white",
        )}
      >
        <div
          aria-hidden
          className="absolute top-2 left-1/2 z-[1] h-5 w-24 -translate-x-1/2 rounded-full bg-[#1c1c1f]"
        />
        <div
          data-testid="phone-screen"
          // Open at the sides only: the canvas's text bar still finds the screen to stay inside.
          className={cn(
            "flex-1",
            open ? "overflow-y-clip" : "overflow-x-auto overscroll-x-contain",
          )}
        >
          <div className={cn("h-9", !open && (dark ? "bg-black" : "bg-white"))} aria-hidden />
          {children}
          {open && <div className="h-8" aria-hidden />}
        </div>
      </div>
    </div>
  );
}
