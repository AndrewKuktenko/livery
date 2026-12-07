// The site's script, on every page: the header's two states, the phone's menu, copy buttons on
// code, the home page's demo and what little motion there is. Everything here adds to a page
// that reads whole without it. Motion follows one rule: nothing moves when a page opens, what is
// below the window arrives once as it scrolls into view, and none of it for people who ask for
// less, including someone who asks while the page is open (every running motion registers a way
// to stop at once). Nothing follows the pointer.
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
let calm = reduce.matches;
const EASE = "cubic-bezier(0.16, 1, 0.3, 1)";

/** What stops each running motion, called when someone asks for less motion. */
const stops = [];
const onCalm = (stop) => stops.push(stop);
reduce.addEventListener("change", () => {
  calm = reduce.matches;
  if (calm) for (const stop of stops.splice(0)) stop();
});

// The header stays at the top of the window. At the top of a page it is clear, over the
// painting; once the page has scrolled a few pixels it is paper with a hairline (styles.css,
// data-scrolled). The change is one attribute, set at once: nothing fades or moves.
// Its real reach (its height, at every width and text size) is kept in --header-h, for what
// scrolls to sit clear of it. A header that doesn't stay (no sticky) reaches nothing.
const siteHeader = document.querySelector(".site-header");
if (siteHeader) {
  const markScrolled = () => siteHeader.toggleAttribute("data-scrolled", scrollY > 4);
  markScrolled();
  addEventListener("scroll", markScrolled, { passive: true });

  const measureHeader = () => {
    const style = getComputedStyle(siteHeader);
    const reach =
      style.position === "sticky" || style.position === "fixed"
        ? (parseFloat(style.top) || 0) + siteHeader.offsetHeight
        : 0;
    document.documentElement.style.setProperty("--header-h", `${Math.ceil(reach)}px`);
  };
  measureHeader();
  new ResizeObserver(measureHeader).observe(siteHeader);
  addEventListener("resize", measureHeader);

  // Keyboard focus that lands under the header (Shift+Tab back up the page, where the browser
  // sees it as on screen) is brought down clear of it. Focus in the header itself, the skip
  // link and the menu never scroll the page.
  document.addEventListener("focusin", (event) => {
    const target = event.target;
    if (!(target instanceof Element) || siteHeader.contains(target) || target.matches(".skip"))
      return;
    requestAnimationFrame(() => {
      if (!target.matches(":focus-visible")) return;
      const reach = siteHeader.getBoundingClientRect().bottom;
      const box = target.getBoundingClientRect();
      if (box.bottom > 0 && box.top < reach + 8)
        scrollBy({ top: box.top - reach - 24, behavior: "instant" });
    });
  });
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** An arrival played: its rule goes, so nothing (a resize, a screenshot) plays it again. */
const settle = (element) => {
  element.classList.remove("in");
  delete element.dataset.motion;
  element.style.removeProperty("--i");
};

/** Runs `then` once, when `element` has come a little way into the window. */
function whenSeen(element, then) {
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      then();
    },
    { rootMargin: "0px 0px -8% 0px" },
  );
  observer.observe(element);
}

/**
 * Whether an element starts below the window, with a little to spare: only those are set to
 * arrive as they scroll in. Nothing in the window, or at its edge, is ever hidden.
 */
const below = (element) => element.getBoundingClientRect().top >= innerHeight + 24;

// The phone's menu: a sheet under the bar with every link, Sign in and the theme switch. Focus
// stays in it while it's open; Escape, a tap outside or a wider window closes it.
const menuButton = document.querySelector(".menu-toggle");
const sheet = document.getElementById("site-menu");
if (menuButton && sheet) {
  const focusable = () => [menuButton, ...sheet.querySelectorAll("a, button")];
  const close = (refocus) => {
    if (sheet.hidden) return;
    sheet.hidden = true;
    menuButton.setAttribute("aria-expanded", "false");
    document.documentElement.classList.remove("menu-open");
    if (refocus) menuButton.focus({ preventScroll: true });
  };
  const open = () => {
    sheet.hidden = false;
    menuButton.setAttribute("aria-expanded", "true");
    // The page holds still behind the sheet (styles.css, `.menu-open`).
    document.documentElement.classList.add("menu-open");
    // Focus moves without scrolling the page under the sheet.
    sheet.querySelector("a")?.focus({ preventScroll: true });
  };
  menuButton.addEventListener("click", () => (sheet.hidden ? open() : close(true)));
  document.addEventListener("keydown", (event) => {
    if (sheet.hidden) return;
    if (event.key === "Escape") close(true);
    if (event.key !== "Tab") return;
    // Every Tab inside the menu is moved here, both ways and round the ends, and never scrolls.
    const items = focusable();
    const at = items.indexOf(document.activeElement);
    const step = event.shiftKey ? -1 : 1;
    const next = at === -1 ? 0 : (at + step + items.length) % items.length;
    event.preventDefault();
    items[next].focus({ preventScroll: true });
  });
  // A tap outside the open sheet only closes it: it doesn't also follow the link underneath.
  document.addEventListener(
    "click",
    (event) => {
      if (sheet.hidden || sheet.contains(event.target) || menuButton.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      close(false);
    },
    true,
  );
  // A header control the window's new width hides (the full header's links, theme switch and
  // Sign in when it narrows; the menu button when it widens) loses focus before the change
  // event fires, so the last one to lose it is remembered here, for a moment.
  let blurred;
  const bar = document.querySelector(".site-header .bar");
  bar?.addEventListener("focusout", (event) => {
    blurred = event.relatedTarget ? undefined : { at: performance.now() };
  });
  // Crossing the menu's width: the sheet goes, and focus that was in it, or on a header control
  // the new width hides, moves to its counterpart (the first link of the full header when
  // widening, the menu button when narrowing) rather than dropping to the page.
  // The browser may tell of the change before or after it moves focus off the hidden control,
  // so this looks at both: focus there now, or lost a moment ago; and settles a frame later.
  matchMedia("(min-width: 981px)").addEventListener("change", (event) => {
    const active = document.activeElement;
    const lost = !active || active === document.body;
    const fromSheet = !sheet.hidden && (sheet.contains(active) || active === menuButton || lost);
    const fromBar =
      (bar?.contains(active) ?? false) ||
      (lost && blurred !== undefined && performance.now() - blurred.at < 600);
    close(false);
    blurred = undefined;
    if (!fromSheet && !fromBar) return;
    const to = event.matches ? document.querySelector(".bar > nav a") : menuButton;
    requestAnimationFrame(() => {
      const now = document.activeElement;
      const gone = !now || now === document.body || !now.checkVisibility();
      if (gone) to?.focus({ preventScroll: true });
    });
  });
}

// Focus moving inside the docs' list of pages, which scrolls on its own, brings the focused
// link into its view.
document.addEventListener("focusin", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const list = target.closest(".docs-nav");
  if (list && list.scrollHeight > list.clientHeight) {
    const listBox = list.getBoundingClientRect();
    const box = target.getBoundingClientRect();
    if (box.top < listBox.top) list.scrollTop -= listBox.top - box.top + 8;
    else if (box.bottom > listBox.bottom) list.scrollTop += box.bottom - listBox.bottom + 8;
  }
});

// A copy button on every code sample.
const COPY = `<svg class="copy-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 3.5v-.5a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg><svg class="copied-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
for (const figure of document.querySelectorAll("figure.code")) {
  const pre = figure.querySelector("pre");
  if (!pre || !navigator.clipboard) continue;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "code-copy";
  button.setAttribute("aria-label", "Copy");
  button.innerHTML = COPY;
  let timer;
  button.addEventListener("click", () => {
    navigator.clipboard.writeText(pre.textContent).then(
      () => {
        button.dataset.copied = "";
        button.setAttribute("aria-label", "Copied");
        clearTimeout(timer);
        timer = setTimeout(() => {
          delete button.dataset.copied;
          button.setAttribute("aria-label", "Copy");
        }, 1500);
      },
      () => {},
    );
  });
  figure.append(button);
}

// Code and tables that scroll sideways: marked while there's more to their right (styles.css
// fades the edge).
const scrollers = [...document.querySelectorAll("figure.code > pre, .request pre, .table-scroll")];
const markMore = (pre) =>
  pre.toggleAttribute("data-more", pre.scrollLeft < pre.scrollWidth - pre.clientWidth - 2);
for (const pre of scrollers) {
  markMore(pre);
  pre.addEventListener("scroll", () => markMore(pre), { passive: true });
}
if (scrollers.length) {
  const sizes = new ResizeObserver((entries) => {
    for (const entry of entries) markMore(entry.target);
  });
  for (const pre of scrollers) sizes.observe(pre);
}

// A link to a question (`#how-much-work-is-it-to-switch`) opens its row (parts.ts, questions).
const openTarget = () => {
  if (!location.hash) return;
  const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
  const row = target?.closest("details");
  if (row) row.open = true;
};
openTarget();
addEventListener("hashchange", openTarget);

// Tabs: one panel shown at a time. The arrow keys, Home and End move between tabs, and Tab
// goes on into the panel.
for (const group of document.querySelectorAll("[data-tabs]")) {
  const all = [...group.querySelectorAll('[role="tab"]')];
  const pick = (tab) => {
    for (const other of all) {
      const on = other === tab;
      other.setAttribute("aria-selected", String(on));
      other.tabIndex = on ? 0 : -1;
      document.getElementById(other.getAttribute("aria-controls"))?.classList.toggle("is-on", on);
    }
  };
  all.forEach((tab, index) => {
    tab.addEventListener("click", () => pick(tab));
    tab.addEventListener("keydown", (event) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      const next =
        event.key === "Home"
          ? all[0]
          : event.key === "End"
            ? all.at(-1)
            : step && all[(index + step + all.length) % all.length];
      if (!next) return;
      event.preventDefault();
      pick(next);
      next.focus();
    });
  });
}

// A printed page has every answer open; the rows close again after.
let openedForPrint = [];
addEventListener("beforeprint", () => {
  openedForPrint = [...document.querySelectorAll("details:not([open])")];
  for (const row of openedForPrint) row.open = true;
});
addEventListener("afterprint", () => {
  for (const row of openedForPrint) row.open = false;
});

// The lighthouse's light (dark theme, styles.css `.light`): its beam comes round and its lamp
// swells while the painting is on screen, and holds still while it isn't. It starts a frame
// after the page has loaded, never before the first paint; people who ask for less motion get
// the lamp lit and steady, and asking while the page is open stops it where it is.
const lights = [...document.querySelectorAll(".light")];
if (lights.length && !calm) {
  const shine = () => {
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries)
        entry.target.querySelector(".light").dataset.shine = entry.isIntersecting ? "on" : "off";
    });
    for (const light of lights) seen.observe(light.parentElement);
    onCalm(() => {
      seen.disconnect();
      for (const light of lights) delete light.dataset.shine;
    });
  };
  if (document.readyState === "complete") requestAnimationFrame(shine);
  else addEventListener("load", () => requestAnimationFrame(shine), { once: true });
}

// The home page's demo: choosing a Workspace repaints the email and the call that sends it.
// It turns once round by itself while on screen, unless someone has chosen; it holds while the
// pointer or focus is on it, and its pause button stops it.
const stage = document.querySelector(".stage");
if (stage) {
  const workspaces = JSON.parse(stage.dataset.workspaces);
  const buttons = [...stage.querySelectorAll("[data-pick]")];
  const body = stage.querySelector(".email-body");
  const mark = stage.querySelector(".request mark");
  const track = stage.querySelector(".switch");

  let fading;
  // The Workspace shown, or about to be once the email has faded out.
  let current = stage.dataset.workspace;
  const show = (slug) => {
    const workspace = workspaces.find((candidate) => candidate.slug === slug);
    if (!workspace || current === slug) return;
    current = slug;
    for (const button of buttons)
      button.setAttribute("aria-pressed", String(button.dataset.pick === slug));
    // The email changes coat: it fades out, takes the next Brand while unseen, and fades back
    // in. Nothing changes size or place but the call's slug.
    const swap = () => {
      stage.dataset.workspace = slug;
      for (const element of stage.querySelectorAll("[data-w]"))
        element.textContent = workspace[element.dataset.w];
      // The call's slug changes length, and the code after it moves with it: honestly, softly.
      if (!calm) mark.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: EASE });
    };
    fading?.cancel();
    if (calm) return swap();
    fading = body.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: "ease-in" });
    fading.onfinish = () => {
      swap();
      fading = body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: EASE });
    };
  };

  // A choice is said aloud for screen readers; the turning by itself is not.
  const said = document.createElement("p");
  said.className = "visually-hidden";
  said.setAttribute("aria-live", "polite");
  stage.append(said);

  let timer;
  let turnsLeft = calm ? 0 : workspaces.length;
  let onScreen = false;
  let chosen = false;
  let held = false;
  let paused = false;

  // Pause and play, at the end of the switch (home.ts), while it can still turn. Once the turn
  // is over it is hidden but keeps its room, so the switch doesn't move.
  const toggle = track.querySelector(".switch-pause");

  const pause = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const end = () => {
    turnsLeft = 0;
    pause();
    toggle.dataset.done = "";
  };
  const turn = () => {
    const at = workspaces.findIndex((workspace) => workspace.slug === current);
    show(workspaces[(at + 1) % workspaces.length].slug);
    turnsLeft -= 1;
    if (turnsLeft === 0) end();
  };
  const sync = () => {
    const wanted = onScreen && !chosen && !held && !paused && turnsLeft > 0 && !document.hidden;
    if (wanted && !timer) timer = setInterval(turn, 3200);
    if (!wanted && timer) pause();
  };

  toggle.addEventListener("click", () => {
    paused = !paused;
    toggle.setAttribute("aria-pressed", String(paused));
    toggle.setAttribute("aria-label", paused ? "Play the demo" : "Pause the demo");
    sync();
  });
  for (const button of buttons)
    button.addEventListener("click", () => {
      chosen = true;
      end();
      show(button.dataset.pick);
      said.textContent = `Showing ${button.textContent}'s email`;
    });

  if (calm) end();
  else {
    const hold = (value) => () => {
      held = value;
      sync();
    };
    // The turn is for someone looking at the email: it waits until most of the email window is
    // in view, not the stage's first pixel. Stacked on a phone that is 60% of it; side by side,
    // where a short laptop window never shows that much without scrolling, a third (its logo,
    // name and headline, which are what change).
    const email = stage.querySelector(".email");
    const stacked = matchMedia("(max-width: 760px)");
    new IntersectionObserver(
      ([entry]) => {
        onScreen = entry.intersectionRatio >= (stacked.matches ? 0.6 : 0.34);
        sync();
      },
      { threshold: [0.34, 0.6] },
    ).observe(email);
    document.addEventListener("visibilitychange", sync);
    stage.addEventListener("pointerenter", hold(true));
    stage.addEventListener("pointerleave", hold(false));
    stage.addEventListener("focusin", hold(true));
    stage.addEventListener("focusout", hold(false));
    onCalm(end);
  }
}

// A page that opens somewhere other than its top (at a heading named in its address, or where
// a reload or the back button left it) is taken there by the browser after this script has
// run: what is "below the window" now would be in it a moment later. Such a page has no
// arrivals at all, so nothing is ever hidden where someone is already looking.
const navigation = performance.getEntriesByType("navigation")[0];
const opensInPlace =
  location.hash !== "" || scrollY > 0 || (navigation && navigation.type !== "navigate");

if (!calm && !opensInPlace) {
  // What shows everything at once: a jump within the page lands on things as they are.
  const finish = [];
  addEventListener("hashchange", () => {
    for (const show of finish) show();
  });

  // Arrivals: a section's heading and the things under it come in once as they scroll into
  // view, one after another. Only what starts below the window is set to arrive, and it is
  // given its starting place at once, so nothing shows and then jumps back. Nothing in the
  // first view is touched.
  const ARRIVING = [
    ".section-head",
    ".cells",
    ".numbered > li",
    ".steps > li",
    ".terms > div",
    ".tour > .tour-card",
    ".plans > .plan",
    ".liveries > .livery",
    ".code-pair > .code",
    ".questions",
    ".closing .inner > *",
  ].join(", ");
  const counts = new Map();
  for (const element of document.querySelectorAll(ARRIVING)) {
    if (!below(element)) continue;
    const siblings = counts.get(element.parentElement) ?? 0;
    counts.set(element.parentElement, siblings + 1);
    element.dataset.motion = "";
    element.style.setProperty("--i", String(Math.min(siblings, 4)));
    // Keyboard focus arriving first shows it at once: nothing focusable is ever half-faded.
    element.addEventListener("focusin", () => settle(element), { once: true });
    whenSeen(element, () => {
      element.classList.add("in");
      // As soon as it has arrived its transition goes.
      element.addEventListener(
        "transitionend",
        (event) => event.target === element && settle(element),
      );
      setTimeout(() => settle(element), 1000);
    });
  }
  const settleAll = () => {
    for (const element of document.querySelectorAll("[data-motion]")) settle(element);
  };
  onCalm(settleAll);
  finish.push(settleAll);

  // Typewriter: the requests to the assistant are typed out one after another, then the
  // publish request comes in and a Manager approves it. Each chip keeps its size from the
  // start (the whole text, invisible, under the typed text).
  const chat = document.querySelector(".chat");
  if (chat && below(chat)) {
    const chips = [...chat.querySelectorAll(".prompts li")];
    const approval = chat.querySelector(".approval");
    const typed = chips.map((chip) => {
      const text = chip.textContent;
      const said = document.createElement("span");
      said.className = "visually-hidden";
      said.textContent = text;
      const shown = document.createElement("span");
      shown.className = "type";
      shown.setAttribute("aria-hidden", "true");
      const ghost = document.createElement("span");
      ghost.className = "type-ghost";
      ghost.textContent = text;
      const out = document.createElement("span");
      out.className = "type-out";
      shown.append(ghost, out);
      chip.replaceChildren(said, shown);
      chip.dataset.typing = "waiting";
      return { chip, text, out };
    });
    if (approval) approval.dataset.state = "waiting";
    let stopped = false;
    const done = () => {
      stopped = true;
      for (const { chip, text, out } of typed) {
        out.textContent = text;
        delete chip.dataset.typing;
      }
      if (approval) approval.dataset.state = "published";
    };
    onCalm(done);
    finish.push(done);
    // A page printed mid-typing prints every request whole, and the approval done.
    addEventListener("beforeprint", done);
    whenSeen(chat, async () => {
      for (const { chip, text, out } of typed) {
        if (stopped) return;
        chip.dataset.typing = "now";
        for (let end = 2; end <= text.length; end += 2) {
          if (stopped) return;
          out.textContent = text.slice(0, end);
          await wait(16);
        }
        out.textContent = text;
        chip.dataset.typing = "done";
        await wait(240);
      }
      if (!approval || stopped) return;
      approval.dataset.state = "asking";
      await wait(1300);
      if (stopped) return;
      approval.dataset.state = "pressing";
      await wait(220);
      if (!stopped) approval.dataset.state = "published";
    });
  }
}
