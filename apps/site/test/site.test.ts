/**
 * The site, read as the files a static host serves (`buildSite()`, the site's one seam). Each
 * test gathers what's wrong, by path, and expects nothing: a failure names the page.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { buildSite, type SiteFiles } from "../src/site.ts";

const ORIGIN = "https://liverymail.com";

let files: SiteFiles;
beforeAll(async () => {
  files = await buildSite();
});

const text = (path: string): string => {
  const file = files.get(path);
  if (file === undefined) throw new Error(`the site has no ${path}`);
  return typeof file === "string" ? file : Buffer.from(file).toString("utf8");
};
/**
 * The characters the site's font files hold, as ranges of code points: the serif and the sans
 * (text), and the mono (code). The same lists as `apps/site/fonts/README.md`.
 */
type Ranges = readonly (readonly [from: number, to: number])[];
const TEXT_RANGES: Ranges = [
  [0x20, 0x7e],
  [0xa0, 0xff],
  [0x2010, 0x2027],
  [0x2030, 0x203a],
  [0x20ac, 0x20ac],
  [0x2190, 0x2193],
  [0x2212, 0x2212],
  [0x2713, 0x2713],
];
const CODE_RANGES: Ranges = [
  [0x20, 0x7e],
  [0xe0, 0xe0],
  [0xe9, 0xe9],
  [0xf4, 0xf4],
  [0x2026, 0x2026],
];
/** Whether a character is white space or in one of the ranges. */
const inRanges = (character: string, ranges: Ranges) => {
  const point = character.codePointAt(0)!;
  return point < 0x20 || ranges.some(([from, to]) => point >= from && point <= to);
};
/** What a piece of HTML shows: its text, without tags or the escapes of plain ASCII marks. */
const shown = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/&(lt|gt|quot|amp|#39);/g, " ");
const htmlPaths = () => [...files.keys()].filter((path) => path.endsWith(".html"));
/** The pages people land on: every HTML file but the not-found page. */
const pagePaths = () => htmlPaths().filter((path) => path !== "/404.html");
const docsPaths = () => pagePaths().filter((path) => path.startsWith("/docs/"));
const all = (source: string, pattern: RegExp) => [...source.matchAll(pattern)].map((m) => m[1]!);
const one = (source: string, pattern: RegExp) => pattern.exec(source)?.[1];
/** `/features/index.html` is served at `/features/`. */
const urlOf = (path: string) => path.replace(/index\.html$/, "");
const twinOf = (path: string) =>
  path === "/index.html" ? "/index.md" : path.replace(/\/index\.html$/, ".md");
const fileOf = (target: string) => (target.endsWith("/") ? `${target}index.html` : target);
const mainOf = (path: string) => one(text(path), /<main[^>]*>([\s\S]*)<\/main>/) ?? "";
const structuredData = (path: string) =>
  all(text(path), /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g).flatMap(
    (block) =>
      (JSON.parse(block) as { "@graph": { "@type": string; offers?: Offer; license?: string }[] })[
        "@graph"
      ],
  );
interface Offer {
  name: string;
  price: string;
}
/**
 * A heading's words, whether it was HTML or Markdown: a page sets typographer's quotes where
 * its twin keeps the straight ones it was typed with.
 */
const words = (heading: string) =>
  heading
    .replace(/<[^>]+>/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim();

describe("the site's pages", () => {
  // A placeholder in inline code (`--key <key>`) is words, not a tag: unescaped, it vanished and
  // left an element with an empty id behind.
  it("shows code's angle brackets as text, and gives no element an empty id", () => {
    expect(htmlPaths().filter((path) => text(path).includes('id=""'))).toEqual([]);
    expect(text("/docs/cli/index.html")).toContain("<code>--key &lt;key&gt;</code>");
  });

  it("has the pages the navigation promises", () => {
    const promised = [
      "/",
      "/features/",
      "/how-it-works/",
      "/pricing/",
      "/use-cases/",
      "/docs/",
      "/compare/",
      "/alternatives/",
      "/support/",
    ];
    expect(promised.filter((path) => !files.has(`${path}index.html`))).toEqual([]);
  });

  it("gives every page one h1, a title and a description of its own", () => {
    const wrong: string[] = [];
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    for (const path of pagePaths()) {
      const html = text(path);
      const title = one(html, /<title>([^<]*)<\/title>/) ?? "";
      const description = one(html, /<meta name="description" content="([^"]*)"/) ?? "";
      if (all(html, /<h1[\s>]([\s\S]*?)<\/h1>/g).length !== 1) wrong.push(`${path}: not one h1`);
      if (title.length < 16 || title.length > 65) wrong.push(`${path}: title "${title}"`);
      if (description.length < 70 || description.length > 165)
        wrong.push(`${path}: description of ${description.length} characters`);
      if (titles.has(title)) wrong.push(`${path}: another page has its title`);
      if (descriptions.has(description)) wrong.push(`${path}: another page has its description`);
      titles.add(title);
      descriptions.add(description);
    }
    expect(wrong).toEqual([]);
  });

  it("names each page's own address as canonical, and for sharing", () => {
    const wrong = pagePaths().filter((path) => {
      const html = text(path);
      const url = ORIGIN + urlOf(path);
      return !(
        one(html, /<link rel="canonical" href="([^"]*)"/) === url &&
        one(html, /<meta property="og:url" content="([^"]*)"/) === url &&
        one(html, /<meta property="og:image" content="([^"]*)"/) === `${ORIGIN}/og.png` &&
        html.includes('<html lang="en">') &&
        html.includes(`<meta name="theme-color" content="#10181b">`)
      );
    });
    expect(wrong).toEqual([]);
    expect(files.has("/og.png")).toBe(true);
    expect(text("/404.html")).toContain('<meta name="robots" content="noindex">');
  });

  it("links only to files and headings it has", () => {
    const ids = new Map(
      htmlPaths().map((path) => [path, new Set(all(text(path), /\sid="([^"]+)"/g))]),
    );
    const broken = htmlPaths().flatMap((path) => {
      const html = text(path);
      return [...all(html, /\shref="([^"]+)"/g), ...all(html, /\ssrc="([^"]+)"/g)]
        .filter((link) => !/^(https?:|mailto:|data:)/.test(link))
        .filter((link) => {
          const [target, fragment] = link.split("#") as [string, string | undefined];
          if (target !== "" && !target.startsWith("/")) return true;
          const file = target === "" ? path : fileOf(target);
          return !files.has(file) || (fragment !== undefined && !ids.get(file)?.has(fragment));
        })
        .map((link) => `${path} links to ${link}`);
    });
    expect(broken).toEqual([]);
  });

  it("has every picture it shows, in each theme and size", () => {
    const missing = htmlPaths().flatMap((path) =>
      all(text(path), /(?:src|srcset)="([^"]+)"/g)
        .flatMap((value) => value.split(",").map((entry) => entry.trim().split(" ")[0]!))
        .filter((target) => /^\/(shots|backgrounds)\//.test(target) && !files.has(target))
        .map((target) => `${path}: ${target}`),
    );
    expect([...new Set(missing)]).toEqual([]);
  });

  // The painting is the first thing a page shows, so the browser must find it while reading the
  // HTML: a real picture, AVIF first, fetched early, never made by a script or left to load late.
  it("has the painted bay in the page itself, as a picture fetched first", () => {
    const painted = [
      "/index.html",
      "/features/index.html",
      "/ai/index.html",
      "/how-it-works/index.html",
      "/use-cases/index.html",
      "/white-label-transactional-emails/index.html",
      "/pricing/index.html",
      "/docs/index.html",
    ];
    const wrong = painted.filter((path) => {
      const first = one(mainOf(path), /(<picture>[\s\S]*?<\/picture>)/) ?? "";
      return !(
        /^<picture><source type="image\/avif" srcset="[^"]*\/backgrounds\/bay-1920\.avif 1920w[^"]*" sizes="[^"]+"><source type="image\/webp"/.test(
          first,
        ) &&
        /<img src="\/backgrounds\/bay-1440\.webp" width="2560" height="1440" alt="" fetchpriority="high" decoding="async">/.test(
          first,
        ) &&
        !first.includes("loading=")
      );
    });
    expect(wrong).toEqual([]);
    // No page preloads it (the picture is found without one), and none asks for it by script.
    expect(htmlPaths().filter((path) => /rel="preload"[^>]*as="image"/.test(text(path)))).toEqual(
      [],
    );
    // The footer's band of the same painting is below every page: it waits until it is near.
    expect(
      htmlPaths().filter(
        (path) => !/<footer[\s\S]*<img src="\/backgrounds\/[^>]* loading="lazy"/.test(text(path)),
      ),
    ).toEqual([]);
    expect(text("/_headers")).toContain("/backgrounds/*\n  Cache-Control: public, max-age=604800");
  });

  // "customers'" in a headline is a typewriter's mark. Pages set real apostrophes and quotes in
  // what people read, and leave code, attributes and the twins as they were typed.
  it("sets typographer's apostrophes and quotes in its words, and leaves code as typed", () => {
    const straight = htmlPaths().flatMap((path) => {
      const read = mainOf(path)
        .replace(/<(pre|code|script|style)\b[\s\S]*?<\/\1>/g, "")
        .replace(/<[^>]+>/g, " ");
      const found = /[^\s]*(?:['"]|&#39;|&quot;)[^\s]*/.exec(read);
      return found ? [`${path}: ${found[0]}`] : [];
    });
    expect(straight).toEqual([]);
    const home = text("/index.html");
    expect(home).toContain("<h1>Your customers’ emails, in <em>their</em> brand.");
    expect(home).toContain("“can you change our email?”");
    // An attribute, code in a sentence and a code sample keep the marks they were typed with.
    expect(home).toContain("&quot;slug&quot;:&quot;quillmoor-hotel&quot;");
    expect(home).toContain('"workspace": "<mark data-w="slug">quillmoor-hotel</mark>"');
    expect(text("/index.md")).toContain("# Your customers' emails, in their brand.");
    expect(structuredData("/index.html").some((thing) => JSON.stringify(thing).includes("’"))).toBe(
      false,
    );
  });

  // Every visitor sees the site's faces from the first frame: they are one small stylesheet with
  // the font files inside it, linked from the head before the page's own styles, where it holds
  // the first paint until it is in. No page fetches a font file or preloads one.
  it("links one small stylesheet that holds all four faces", () => {
    const sheets = [...files.keys()].filter((path) =>
      /^\/assets\/fonts\.[0-9a-f]{10}\.css$/.test(path),
    );
    expect(sheets).toHaveLength(1);
    const sheet = text(sheets[0]!);
    const faces = all(sheet, /(@font-face\{[^}]*\})/g);
    expect(
      faces.map((face) => [
        one(face, /font-family:"([^"]+)"/),
        one(face, /font-style:(\w+)/) ?? "normal",
        one(face, /font-weight:([\d ]+);/),
      ]),
    ).toEqual([
      ["Source Serif 4", "normal", "420"],
      ["Source Serif 4", "italic", "420"],
      ["Hanken Grotesk", "normal", "400 600"],
      ["Commit Mono", "normal", "400"],
    ]);
    expect(
      faces.filter(
        (face) =>
          !/font-display:block;src:url\(data:font\/woff2;base64,[A-Za-z0-9+/=]+\) format\("woff2"\)\}$/.test(
            face,
          ),
      ),
    ).toEqual([]);
    // The four files are 50 KB; as base64 in one stylesheet, under 75 KB.
    expect(sheet.length).toBeLessThan(75_000);
    const wrong = htmlPaths().filter((path) => {
      const html = text(path);
      // The link tells the page when the faces are in: until then its body is kept unseen, by
      // a script that has run before it (so the first frame shown is already in its faces).
      const link = html.indexOf(
        `<link rel="stylesheet" href="${sheets[0]}" onload="liveryFaces(1)" onerror="liveryFaces(0)">`,
      );
      const waits = html.indexOf('classList.add("fonts-wait");window.liveryFaces=');
      return !(
        link !== -1 &&
        link < html.indexOf("<style>") &&
        waits !== -1 &&
        waits < link &&
        html.includes(".fonts-wait body{visibility:hidden}") &&
        !/rel="preload"[^>]*as="font"/.test(html) &&
        !html.includes('@font-face{font-family:"Source Serif 4"') &&
        !/\.woff2/.test(html)
      );
    });
    expect(wrong).toEqual([]);
    expect([...files.keys()].filter((path) => path.endsWith(".woff2"))).toEqual([]);
    expect(text("/_headers")).toContain(
      "/assets/*\n  Cache-Control: public, max-age=31536000, immutable",
    );
  });

  // The font files hold only the characters the site sets (apps/site/fonts/README.md). A page
  // that sets one they lack would show it in a fallback face: this names the character.
  it("sets no character its font files lack", () => {
    const lacking = new Set<string>();
    for (const path of htmlPaths()) {
      const body = (one(text(path), /<body>([\s\S]*)<\/body>/) ?? "").replace(
        /<script[\s\S]*?<\/script>/g,
        "",
      );
      const code = all(body, /<(?:pre|code)\b[^>]*>([\s\S]*?)<\/(?:pre|code)>/g).join(" ");
      const prose = body.replace(/<(pre|code)\b[\s\S]*?<\/\1>/g, " ");
      for (const [source, ranges] of [
        [prose, TEXT_RANGES],
        [code, CODE_RANGES],
      ] as const)
        for (const character of shown(source))
          if (!inRanges(character, ranges)) lacking.add(`${path}: ${character}`);
    }
    expect([...lacking]).toEqual([]);
  });

  // A first screen painted while half of it is still on its way is set again as the rest
  // arrives, and its words move. Each page asks not to be painted before its first screen is in.
  it("holds each page's first paint until its first screen has arrived", () => {
    const MARK = '<span id="first-screen-end" hidden></span>';
    const wrong = htmlPaths().filter((path) => {
      const html = text(path);
      const hint = html.indexOf('<link rel="expect" href="#first-screen-end" blocking="render">');
      const main = mainOf(path);
      // The mark ends the page's first block, or stands before a documentation page's first
      // heading under its title: no heading of a later section comes before it.
      const before = main.slice(0, main.indexOf(MARK));
      return !(
        hint !== -1 &&
        hint < html.indexOf("</head>") &&
        main.split(MARK).length === 2 &&
        !/<h[23]/.test(before.replace(/^[\s\S]*<\/h1>/, "").replace(/<figure[\s\S]*$/, ""))
      );
    });
    expect(wrong).toEqual([]);
    // On the home page it follows the hero, demo and all.
    expect(text("/index.html")).toMatch(
      /stage-note">[^<]*<\/p><\/div><\/section><span id="first-screen-end" hidden><\/span>/,
    );
  });

  // A whole-page cross-fade would fade the header, which never moves.
  it("switches theme at once, and fetches only the shown theme's screenshots", () => {
    expect(htmlPaths().filter((path) => text(path).includes("startViewTransition"))).toEqual([]);
    // A themed picture is lazy in both themes: the one not displayed is then never fetched.
    const eager = htmlPaths().flatMap((path) =>
      all(text(path), /<picture class="in-(?:dark|light)">[\s\S]*?(<img[^>]*>)/g)
        .filter((image) => !image.includes('loading="lazy"'))
        .map((image) => `${path}: ${image.slice(0, 80)}`),
    );
    expect(eager).toEqual([]);
  });

  // Connecting an assistant: a tab for each, the first chosen, each naming a panel that exists,
  // and every panel in the twin, where there are no tabs to press.
  it("gives each assistant a tab and its own panel", () => {
    const html = text("/ai/index.html");
    const names = all(html, /<button type="button" role="tab"[^>]*>([^<]+)<\/button>/g);
    expect(names).toEqual(["Claude Code", "Claude", "ChatGPT", "Cursor", "Any client"]);
    expect(all(html, /role="tab"[^>]*aria-selected="(true)"/g)).toHaveLength(1);
    const panels = all(html, /role="tab" id="[^"]+" aria-controls="([^"]+)"/g);
    expect(panels.filter((id) => !html.includes(`role="tabpanel" id="${id}"`))).toEqual([]);
    expect(all(html, /class="tab-panel( is-on)"/g)).toHaveLength(1);
    const twin = text("/ai.md");
    expect(names.filter((name) => !twin.includes(`**${name}**`))).toEqual([]);
    // No line of the command is longer than a phone shows.
    const command = one(twin, /```sh\n(claude mcp add[\s\S]*?)\n```/) ?? "";
    expect(command.split("\n").filter((line) => line.length > 33)).toEqual([]);
    expect(command.replace(/\s*\\\n\s*/g, " ")).toBe(
      "claude mcp add --transport http livery https://app.liverymail.com/mcp",
    );
  });

  // In the dark theme the lighthouse's lamp is lit: a decoration drawn over the painting where
  // the lighthouse is (the hero, a page's band), never in the footer's band of water, and only
  // ever shown by the dark theme's rule, moved by transform and opacity alone.
  it("carries the lighthouse's light with the painting, for the dark theme only", () => {
    const LIGHT =
      '<div class="light"><i class="beam"></i><i class="glow"></i><i class="lamp"></i></div>';
    const wrong = pagePaths().filter((path) => {
      const html = text(path);
      const top = one(
        mainOf(path),
        /(<div class="paint paint-(?:hero|band)"[\s\S]*?<\/picture>[\s\S]*?<\/div><\/div>)/,
      );
      const foot = one(html, /(<div class="paint paint-foot"[\s\S]*?<\/div>)/) ?? "";
      return (
        (top !== undefined && !top.endsWith(`</picture>${LIGHT}</div>`)) || foot.includes("light")
      );
    });
    expect(wrong).toEqual([]);
    const css = one(text("/index.html"), /<style>([\s\S]*?)<\/style>/) ?? "";
    expect(css).toContain(".light{position:absolute;z-index:2;display:none;");
    expect(
      all(css, /([^{}]*\.light\{display:block\})/g).filter(
        (rule) => !rule.includes(':root:not([data-mode="light"])'),
      ),
    ).toEqual([]);
    const frames = all(
      css,
      /@keyframes (?:beam-sweep|lamp-swell)\{((?:[^{}]*\{[^{}]*\})*)\}/g,
    ).join("");
    expect(frames).not.toBe("");
    expect(
      all(frames, /([a-z-]+):/g).filter((property) => !["opacity", "transform"].includes(property)),
    ).toEqual([]);
  });

  // What the owner turned down stays out: no light that follows the pointer, no glass, no
  // capsules, nothing that moves with the scroll (styles.css, site.js).
  it("has no pointer-following light, frost, capsules or scroll-driven motion", () => {
    const gone = [
      "sheen",
      "data-tilt",
      "data-lit",
      "backdrop-filter",
      "--frost",
      "--pull-",
      "data-parallax",
      "data-progress",
      "999px",
      "data-rail",
    ];
    const script = text([...files.keys()].find((path) => /^\/assets\/site\..*\.js$/.test(path))!);
    const found = gone.filter(
      (word) => script.includes(word) || htmlPaths().some((path) => text(path).includes(word)),
    );
    expect(found).toEqual([]);
  });

  it("gives each id to one element, and leaves no Markdown unrendered", () => {
    const wrong = htmlPaths().flatMap((path) => {
      const ids = all(text(path), /\sid="([^"]*)"/g);
      const twice = ids.filter((id, index) => id === "" || ids.indexOf(id) !== index);
      const prose = mainOf(path).replace(/<pre[\s\S]*?<\/pre>/g, "");
      return [
        ...twice.map((id) => `${path} has two #${id}`),
        ...(/\]\((https?:|\/)/.test(prose) ? [`${path} shows a link as Markdown`] : []),
      ];
    });
    expect(wrong).toEqual([]);
  });

  it("carries structured data that parses, with Livery as software on the home page", () => {
    for (const path of pagePaths())
      expect(structuredData(path).map((thing) => thing["@type"])).toContain("WebPage");
    expect(structuredData("/index.html").map((thing) => thing["@type"])).toEqual(
      expect.arrayContaining(["Organization", "WebSite", "SoftwareApplication", "FAQPage"]),
    );
  });
});

// What a buyer asks before signing up, which a panel of simulated buyers found unanswered
// (docs/superpowers/specs/2026-11-17-site-panel-review-design.md).
describe("what a buyer asks before signing up", () => {
  // Only what exists: the page names no certification, held or missing.
  it("says where data lives and how it is kept apart, and claims no certification", () => {
    const page = shown(mainOf("/security/index.html"));
    for (const fact of [
      "Fly.io",
      "Virginia",
      "Neon",
      "Cloudflare R2",
      "Amazon SES",
      "Sentry",
      "PostHog",
      "row-level security",
      "30 days",
    ])
      expect(page).toContain(fact);
    expect(page).not.toMatch(/SOC ?2|HIPAA|ISO ?27001|certified|compliant/i);
    expect(text("/index.html")).toContain('href="/security/"');
  });

  it("says who builds Livery, and what a customer keeps if it stops", () => {
    const page = shown(mainOf("/about/index.html"));
    expect(page).toContain("Andriy Kuktenko");
    for (const kept of ["last Version", "Export HTML", "your own provider"])
      expect(page).toContain(kept);
    expect(text("/index.html")).toContain('href="/about/"');
    const organization = structuredData("/index.html").find(
      (thing) => thing["@type"] === "Organization",
    ) as { founder?: { name: string; sameAs?: string[] } } | undefined;
    expect(organization?.founder?.name).toBe("Andriy Kuktenko");
    // A named founder a buyer can't look up is still nobody: the page links his profile.
    const linkedIn = "https://www.linkedin.com/in/andrew-kuktenko/";
    expect(mainOf("/about/index.html")).toContain(`href="${linkedIn}"`);
    expect(text("/about.md")).toContain(linkedIn);
    expect(organization?.founder?.sameAs).toContain(linkedIn);
  });

  // ADR 0118: an editor to embed is planned, with no date. Until it exists the site says
  // "Not yet", and never counts its absence as something gained.
  it("says embedding is planned, not here, and doesn't sell its absence", () => {
    const home = shown(mainOf("/index.html"));
    expect(home).not.toMatch(/nothing for you to embed|no editor to build, embed/);
    expect(home).toMatch(/Not yet\. Today each business signs in to Livery/);
    expect(home).toMatch(/embed in your own product is planned/);
    expect(shown(mainOf("/white-label-transactional-emails/index.html"))).toMatch(
      /embed in your own product is planned/,
    );
  });

  // Each of these was once said more strongly than the product does it (the branch's review).
  it("promises no more than the product does", () => {
    const about = shown(mainOf("/about/index.html"));
    // The SDK's cache is in the OS temp directory unless `cacheDir` says otherwise.
    expect(about).toContain("cacheDir");
    expect(about).not.toContain("restarts included");
    // Export HTML is the dashboard's, so it is a way out before Livery stops, not after.
    expect(about).toContain("while Livery is running");
    expect(about).toMatch(/What would stop[\s\S]*dashboard[\s\S]*POST \/v1\/send/);
    const security = shown(mainOf("/security/index.html"));
    // The Audit log is read by a Workspace's Managers (`readAudit`), not by Account roles.
    expect(security).toContain("Managers can read it");
    expect(security).not.toContain("Owners and Admins can read it");
    // A test key's sends are kept whole, in the Test inbox.
    expect(security).toContain("Test inbox");
    // Recipient data does pass through a Render server Livery hosts, and an Account's Owners
    // and Admins see every Workspace of it.
    expect(security).toContain("Render server Livery hosts");
    expect(security).toContain("Owners and Admins act as Managers in every Workspace");
  });

  it("answers the smaller questions buyers asked", () => {
    const home = shown(mainOf("/index.html"));
    expect(home).toContain("Postmark");
    expect(home).toContain("carry no attachments");
    expect(home).toContain("one business, not a platform");
    expect(home).toContain("What if Livery shuts down?");
    expect(text("/index.html")).toContain('href="/about/#if-livery-stopped"');
  });

  // What buyers asked for and the product already had, so the site only had to say it.
  it("says what the product already does where buyers thought it didn't", () => {
    const home = shown(mainOf("/index.html"));
    const features = shown(mainOf("/features/index.html"));
    // Other languages have tested examples (apps/render-server/examples).
    expect(home).toContain("Python, Ruby, PHP and Go");
    expect(shown(mainOf("/how-it-works/index.html"))).toContain("Python, Ruby, PHP or Go");
    // The designer has an HTML block, a Mobile view and an Inbox view with dark mode.
    expect(features).toContain("HTML block");
    expect(features).toMatch(/Mobile view/);
    expect(features).toMatch(/dark mode/);
    // One person can be in several Workspaces: the home page said they join one.
    expect(home).not.toContain("People join one Workspace and see nothing else");
    expect(home).toMatch(/only the Workspaces they.re invited to, with one sign-in/);
    // Livery adds no tracking; the provider's stays the provider's.
    expect(home).toMatch(/no open or click tracking/);
    const pricing = shown(mainOf("/pricing/index.html"));
    expect(pricing).toContain("What counts as an email?");
    expect(pricing).toMatch(/counts once/);
    expect(shown(mainOf("/security/index.html"))).toMatch(/link sent to their email/);
    // An email's other languages are written in the editor, not only through the API (ADR 0119).
    expect(features).toMatch(/Add a language to an email and write it in the editor/);
    expect(features).not.toContain("Write copy per locale through the API");
    // A common email's too, by its Account, once for every Workspace (ADR 0122). An Account's
    // Saved sections aren't written in other languages yet, so nothing says they are.
    expect(features).toMatch(
      /An Account writes a common email.s languages once, and every Workspace gets them\./,
    );
    expect(features).not.toMatch(/sections?\b[^.]*\blanguages?\b/i);
  });
});

/** The days a file says, each once: a documentation page says its day twice in its data. */
const days = (source: string, pattern: RegExp) => [...new Set(all(source, pattern))].join(",");

/** What the pricing page says of one way to have Livery. */
const plan = (name: string) => {
  const markdown = text("/pricing.md");
  return markdown.slice(markdown.indexOf(`### ${name}\n`)).split("\n### ")[0]!;
};

/** The first cell of each row of a page's tables: the companies a table names. */
const rowNames = (path: string) =>
  all(mainOf(path), /<th scope="row">([\s\S]*?)<\/th>/g).map(words);

describe("the legal pages", () => {
  const LEGAL = ["/privacy/", "/terms/", "/dpa/"];

  it("are the privacy policy, the terms and the DPA, linked from every page's foot", () => {
    expect(LEGAL.filter((path) => !files.has(`${path}index.html`))).toEqual([]);
    const without = pagePaths().flatMap((path) => {
      const foot = one(text(path), /<footer class="site-footer">([\s\S]*?)<\/footer>/) ?? "";
      return LEGAL.filter((legal) => !foot.includes(`href="${legal}"`)).map(
        (legal) => `${path} doesn't link to ${legal}`,
      );
    });
    expect(without).toEqual([]);
  });

  it("leave nothing to fill in, and aren't a draft", () => {
    const unfinished = LEGAL.flatMap((path) => {
      const page = shown(mainOf(`${path}index.html`));
      return [...all(page, /(\[[^\]\n]{1,60}\])/g), ...all(page, /\b(Draft)\b/gi)].map(
        (left) => `${path} still says ${left}`,
      );
    });
    expect(unfinished).toEqual([]);
  });

  it("say who Livery is, when they took effect and where to write", () => {
    const lacking = LEGAL.flatMap((path) => {
      const page = shown(mainOf(`${path}index.html`));
      return [
        // The person the About page names: no company exists yet (the owner's call, 2026-11-23).
        ...(page.includes("Andriy Kuktenko") ? [] : ["who runs Livery"]),
        ...(/Effective:\s+\w+ \d{1,2}, 20\d\d/.test(page) ? [] : ["its effective date"]),
        ...(page.includes("support@liverymail.com") ? [] : ["where to write"]),
      ].map((what) => `${path} doesn't say ${what}`);
    });
    expect(lacking).toEqual([]);
  });

  it("name the same companies as the Security and data page", () => {
    const security = rowNames("/security/index.html");
    expect(security.length).toBeGreaterThan(4);
    expect(rowNames("/privacy/index.html").filter((name) => security.includes(name))).toEqual(
      security,
    );
    expect(mainOf("/dpa/index.html")).toContain('href="/security/#who-else-handles-data"');
  });

  it("link to each other as pages of the site, never as files or by the site's full address", () => {
    const wrong = LEGAL.flatMap((path) =>
      all(mainOf(`${path}index.html`), /\shref="([^"]+)"/g)
        .filter((href) => /\.md(#|$)/.test(href) || href.startsWith(ORIGIN))
        .map((href) => `${path} links to ${href}`),
    );
    expect(wrong).toEqual([]);
    expect(mainOf("/terms/index.html")).toContain('href="/privacy/"');
    expect(mainOf("/terms/index.html")).toContain('href="/dpa/"');
    expect(mainOf("/dpa/index.html")).toContain('href="/terms/"');
    expect(mainOf("/privacy/index.html")).toContain('href="/dpa/"');
  });

  it("is where the Render API page sends a reader for the privacy policy", () => {
    expect(mainOf("/docs/render-api/index.html")).toContain('href="/privacy/"');
  });
});

describe("the price", () => {
  // Livery is free and open source: the hosted service with limits (the contract's FREE_PLAN,
  // scripts/test/prices.test.ts), self-hosting with none.
  it("is free, hosted within the free limits or self-hosted with none", () => {
    expect(plan("Free forever")).toMatch(/\$0, forever/);
    expect(plan("Free forever")).toMatch(/Up to 5 Workspaces\n/);
    expect(plan("Free forever")).toMatch(/Up to 10 emails in each Workspace/);
    expect(plan("Free forever")).toMatch(/Unlimited editors/);
    expect(plan("Free forever")).toMatch(/3,000 emails a month, 100 a day/);
    expect(plan("Self-host")).toMatch(/\$0, no limits/);
    expect(plan("Self-host")).toContain("https://github.com/AndrewKuktenko/livery");
    const pricing = shown(mainOf("/pricing/index.html"));
    expect(pricing).toContain("Need more? Contact us");
    expect(mainOf("/pricing/index.html")).toContain('href="mailto:support@liverymail.com');
    for (const question of [
      "Why is Livery free?",
      "Is it really free?",
      "What if I need more Workspaces or emails?",
      "Can I self-host Livery?",
      "What's the license?",
    ])
      expect(pricing).toContain(question.replace("'", "’"));
  });

  it("has no paid plan, checkout or per-Workspace price left anywhere", () => {
    const wrong = pagePaths()
      .filter(
        (path) => !["/privacy/index.html", "/terms/index.html", "/dpa/index.html"].includes(path),
      )
      .flatMap((path) => {
        const page = shown(mainOf(path));
        return [
          /Stripe|checkout|Plan page|(?<!no )paid plan|a month on|priced per Workspace|Platform plan|Team plan|Brand plan/i,
          /\$(29|59|249|549|4)\b/,
        ]
          .filter((pattern) => pattern.test(page))
          .map((pattern) => `${path} says ${pattern.exec(page)![0]}`);
      });
    expect(wrong).toEqual([]);
    expect(text("/llms.txt")).toMatch(/free and open source \(AGPL-3\.0\)/);
  });

  it("is offered as structured data at 0, with its license", () => {
    const software = structuredData("/pricing/index.html").find(
      (thing) => thing["@type"] === "SoftwareApplication",
    );
    expect([software?.offers?.name, software?.offers?.price]).toEqual(["Free", "0"]);
    expect(software?.license).toBe("https://www.gnu.org/licenses/agpl-3.0.html");
    expect(structuredData("/pricing/index.html").map((thing) => thing["@type"])).toContain(
      "FAQPage",
    );
  });
});

describe("open source", () => {
  it("links to GitHub from every page's header and foot, and asks for a star", () => {
    const github = 'href="https://github.com/AndrewKuktenko/livery"';
    const missing = pagePaths().filter((path) => {
      const html = text(path);
      const head = one(html, /<header class="site-header">([\s\S]*?)<\/header>/) ?? "";
      const foot = one(html, /<footer class="site-footer">([\s\S]*?)<\/footer>/) ?? "";
      return (
        !head.includes(github) || !foot.includes(github) || !foot.includes("Star it on GitHub")
      );
    });
    expect(missing).toEqual([]);
    expect(mainOf("/index.html")).toContain("Star it on GitHub");
    expect(shown(mainOf("/index.html"))).toMatch(/free and open source/i);
  });

  it("compares each alternative, with an anchor on both pages", () => {
    for (const id of ["beefree-sdk", "unlayer", "stripo", "courier", "knock"]) {
      expect(mainOf("/compare/index.html")).toContain(`id="${id}"`);
      expect(mainOf("/alternatives/index.html")).toContain(`id="${id}"`);
    }
    expect(shown(mainOf("/alternatives/index.html"))).toContain("Beefree SDK alternative");
  });

  it("asks for support: a star, a sponsor, a share and a contribution", () => {
    const support = mainOf("/support/index.html");
    expect(support).toContain('href="https://github.com/sponsors/AndrewKuktenko"');
    expect(support).toContain('href="https://github.com/AndrewKuktenko/livery/issues"');
    expect(shown(support)).toMatch(/costs money to run/);
  });
});

describe("the documentation", () => {
  it("has the SDK, the CLI, MCP, the API, the Render API and each send adapter", () => {
    const pages = [
      "sdk",
      "cli",
      "mcp",
      "api",
      "workspaces",
      "render-api",
      "send-smtp",
      "send-ses",
      "send-mailgun",
      "send-resend",
      "send-sendgrid",
    ];
    expect(pages.filter((page) => !files.has(`/docs/${page}/index.html`))).toEqual([]);
  });

  it("links to the site, never to files of the private repository", () => {
    const wrong = docsPaths().filter((path) => {
      const html = mainOf(path);
      return (
        /github\.com\/AndrewKuktenko/.test(html) ||
        /href="[^"]*\.md[#"]/.test(html) ||
        /\bADR \d/.test(html) ||
        html.includes("repository README") ||
        /\]\((?!https?:|#|mailto:)/.test(text(twinOf(path)))
      );
    });
    expect(wrong).toEqual([]);
  });

  it("shows the READMEs' own code, which the readme tests run", () => {
    expect(text("/docs/index.html")).toContain("defineTemplate({");
    expect(text("/docs/sdk/index.html")).toContain("createLivery&lt;typeof templates&gt;({");
    expect(text("/docs/mcp/index.html")).toContain("claude mcp add --transport http livery");
  });
});

describe("what search engines and assistants read", () => {
  it("lists every page, and only pages, in the sitemap", () => {
    const listed = all(text("/sitemap.xml"), /<loc>([^<]*)<\/loc>/g).toSorted();
    expect(listed).toEqual(
      pagePaths()
        .map((path) => ORIGIN + urlOf(path))
        .toSorted(),
    );
    expect(text("/robots.txt")).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  });

  it("gives every page a Markdown twin with the same headings, linked from the page", () => {
    const wrong = pagePaths().flatMap((path) => {
      const twin = twinOf(path);
      const linked = one(text(path), /<link rel="alternate" type="text\/markdown" href="([^"]*)"/);
      if (linked !== twin || !files.has(twin)) return [`${path} has no twin at ${twin}`];
      const markdown = text(twin);
      const twinHeadings = new Set(all(markdown, /^#{1,3} (.+)$/gm).map(words));
      return [
        ...all(mainOf(path), /<h[123][^>]*>([\s\S]*?)<\/h[123]>/g)
          .map(words)
          .filter((heading) => !twinHeadings.has(heading))
          .map((heading) => `${twin} lacks "${heading}"`),
        ...(/<(div|section|span|svg|figure)\b/.test(markdown) ? [`${twin} holds HTML`] : []),
      ];
    });
    expect(wrong).toEqual([]);
  });

  it("indexes every twin in llms.txt, and holds them all in llms-full.txt", () => {
    const index = text("/llms.txt");
    const full = text("/llms-full.txt");
    expect(index).toMatch(/^# Livery\n\n> /);
    expect(index).toContain("\n## Optional\n");
    // In the one file each page's title is a section: its `# ` heading reads `## `.
    expect(
      pagePaths().filter((path) => {
        const title = one(text(twinOf(path)), /^(# .+)$/m);
        return !(
          index.includes(`(${ORIGIN}${twinOf(path)})`) &&
          full.includes(`\n#${title}\n`) &&
          full.includes(`Page: ${ORIGIN}${urlOf(path)}`)
        );
      }),
    ).toEqual([]);
    expect(full.split("\n").filter((line) => line === "# Livery: the whole site")).toHaveLength(1);
  });

  // A build from a full clone dates every page; one from a shallow clone (CI's) dates none
  // (ADR 0117). Either way a page says one day everywhere it says a day.
  it("dates a page the same in the sitemap, the page and its twin, or nowhere", () => {
    const sitemap = text("/sitemap.xml");
    const dated = pagePaths().map((path) => {
      const inSitemap = days(
        sitemap,
        new RegExp(`<loc>${ORIGIN}${urlOf(path)}</loc><lastmod>([^<]*)</lastmod>`, "g"),
      );
      const elsewhere = [
        days(text(path), /Last updated <time datetime="([^"]*)">/g),
        days(text(path), /"dateModified":"([^"]*)"/g),
        days(text(twinOf(path)), /Last updated: (\S+)/g),
      ];
      return { path, inSitemap, agrees: elsewhere.every((day) => day === inSitemap) };
    });
    expect(dated.filter((page) => !page.agrees).map((page) => page.path)).toEqual([]);
    expect(dated.filter((page) => !/^(\d{4}-\d{2}-\d{2})?$/.test(page.inSitemap))).toEqual([]);
    expect(new Set(dated.map((page) => page.inSitemap === "")).size).toBe(1);
  });

  it("tells a search engine that a twin's page is the one to list", () => {
    const headers = text("/_headers");
    expect(
      pagePaths().filter(
        (path) =>
          !headers.includes(`${twinOf(path)}\n  Link: <${ORIGIN}${urlOf(path)}>; rel="canonical"`),
      ),
    ).toEqual([]);
  });

  it("says in plain text what people search for", () => {
    const home = mainOf("/index.html").replace(/<[^>]+>/g, " ");
    const phrases = ["multi-tenant", "white-label", "transactional email templates"];
    expect(phrases.filter((phrase) => !home.toLowerCase().includes(phrase))).toEqual([]);
    expect(mainOf("/white-label-transactional-emails/index.html")).toContain("per-tenant");
    expect(files.has("/white-label-transactional-emails/index.html")).toBe(true);
  });
});
