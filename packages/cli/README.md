# @liverymail/cli

The `livery` command. It pushes your Template definitions to Livery, previews drafts, asks a person to publish, writes snapshots for CI, and runs a local MCP server so your coding agent can draft emails.

It needs Node 22.18 or later in the 22 line, or 23.6 or later, because it loads your TypeScript Templates file with Node's own type stripping. The SDK it pairs with, [`liverymail`](https://github.com/AndrewKuktenko/livery/blob/main/packages/sdk/README.md), runs on Node 20.19.

```sh
npm install --save-dev @liverymail/cli
npx @liverymail/cli --help
```

Run it as `npx @liverymail/cli`, never `npx livery`: `livery` on npm is an unrelated package, and if the CLI isn't installed, `npx livery` downloads and runs that one. `npx @liverymail/cli` runs the installed CLI, or fetches it if it isn't installed. In `package.json` scripts, plain `livery` works once the CLI is installed.

The CLI brings its own Zod 4 for its own use and leaves your app's `zod` alone. Your Templates file needs a Zod of its own, 4.2 or later: see [An app on Zod 3](#an-app-on-zod-3) if your app can't move to it.

## livery login

The CLI uses a developer key (`lv_live_developer_…`; keys made before v3 read `lv_cli_…`). Everyone who edits creates their own under Settings → Keys, "For developer tools". A developer key can do what its person's Role allows, no more. A send key (`lv_live_send_…` or `lv_sdk_…`) is refused: it only reads published Bundles.

```sh
# Asks for the key without showing it.
npx @liverymail/cli login
# Or read it from a file, which keeps it out of your shell history.
npx @liverymail/cli login < key.txt
# The dev API from `pnpm dev` in the Livery repository (it prints `dev.cliKey` on start).
npx @liverymail/cli login --api-url http://localhost:8787
```

`livery login` checks the key with Livery, then stores it and the API URL in `$XDG_CONFIG_HOME/livery/credentials.json` (or `~/.config/livery/credentials.json`), readable only by you. `--key <key>` works too, but the key then stays in your shell history.

In CI, skip `login` and set the environment instead:

- `LIVERY_CLI_KEY`: the developer key. `LIVERY_API_KEY` also works.
- `LIVERY_API_URL`: the Livery API, if it isn't Livery's hosted one.

Both override what `login` stored.

### An Account developer key

An Owner or Admin can make an Account developer key (Account → Keys), which works in every Workspace of the Account. Each command then needs the Workspace it works in, by its ID or slug: `--workspace fernwick-house` on the command line, or `LIVERY_WORKSPACE=fernwick-house` in the environment. The CLI sends it as the `livery-workspace` header. A Workspace's own key needs neither.

```sh
npx @liverymail/cli push --workspace fernwick-house
```

## The Templates file

`livery push` reads your Template definitions from `livery.templates.ts` in the current directory (it also looks for `livery.templates.mts`, `.js` and `.mjs`, in that order), or from the file you pass with `--file`. Every exported `defineTemplate(...)` is a Template. The [liverymail README](https://github.com/AndrewKuktenko/livery/blob/main/packages/sdk/README.md#define-your-templates) explains what goes in one.

Node loads the file as it is, only stripping the types. So:

- Relative imports need their file extension: `./schemas.ts`, not `./schemas`. tsconfig path aliases don't work.
- No `enum`, `namespace` or constructor parameter properties. Use a union of strings `as const` instead of an `enum`.
- In a CommonJS project (no `"type": "module"` in `package.json`), name the file `livery.templates.mts`. `livery push` finds it without `--file`.
- Or compile the file yourself and pass `--file livery.templates.js`.

For example, a Templates file that keeps its schemas in another file:

```ts
import { z } from "zod";

// A union of strings `as const`, not a TypeScript `enum`: Node can't strip an enum's types.
export const ROOM_TYPES = ["single", "double", "suite"] as const;

export const upgrade = z.object({
  firstName: z.string(),
  reference: z.string(),
  room: z.enum(ROOM_TYPES),
});
```

```ts
import { defineTemplate } from "liverymail";
import { upgrade } from "./schemas.ts"; // with the .ts extension

export const bookingUpgraded = defineTemplate({
  key: "booking.upgraded",
  schema: upgrade,
  sample: { firstName: "Ada", reference: "B-1042", room: "suite" },
});
```

### An app on Zod 3

`livery push` turns each schema into JSON Schema with the schema's Standard JSON Schema converter (`~standard.jsonSchema`). Zod has one from 4.2. Zod 3 has none, and neither has the `zod/v4` that Zod 3.25 ships, so push refuses their schemas with `unsupported_schema`.

Some apps can't move to Zod 4: a dependency such as `openai@4` declares `zod@^3` as a peer, and with Zod 4 installed as `zod`, npm refuses a fresh install with `ERESOLVE`. Install Zod 4 under another name instead, beside the CLI:

```sh
npm install --save-dev @liverymail/cli zod-v4@npm:zod@^4.2
```

Then import it in the Templates file, and in the files it imports schemas from, as `import { z } from "zod-v4";` instead of from `"zod"`. Nothing else changes: your app's `zod` stays at 3, the SDK doesn't need Zod at runtime, and `createLivery<typeof templates>` still types each Template's data, because that import is type-only.

## livery push

```sh
npx @liverymail/cli push
npx @liverymail/cli push --file src/livery.templates.mts
```

- It checks every key and every sample against its schema before it sends anything, so one mistake pushes nothing.
- It sends only the Templates that are new or changed, and says which.
- A Template that's in Livery but not in your file stays in Livery; push names it. Templates can't be deleted yet.
- Push never changes whether a Template is a Critical Template. A Manager sets that in the editor.

After the first push, the Template has no copy yet. Write its Slots (the default Layout places `subject` and `body`) in the Livery editor, or have your agent draft them with `livery mcp`. Look at the result with `livery preview`, then run `livery request-publish` so a person can publish.

### A breaking schema change

Livery refuses a push that removes or renames a variable that a Slot still reads, in the drafts or in the published Version, with the error `variables_in_use`. The message lists each Slot and locale that uses it, and nothing is pushed. So a rename takes three steps. Say a Template has this schema:

```ts
import { defineTemplate } from "liverymail";
import { z } from "zod";

export const guestWelcome = defineTemplate({
  key: "guest.welcome",
  schema: z.object({ firstName: z.string() }),
  sample: { firstName: "Ada" },
});
```

1. Add the new variable beside the old one, and `livery push`. Your app sends both while the Slots move.

```ts
schema: z.object({ firstName: z.string(), givenName: z.string() }),
sample: { firstName: "Ada", givenName: "Ada" },
```

2. Change every Slot that reads `{{ firstName }}` to `{{ givenName }}`, and publish.
3. Remove the old variable, and `livery push` again.

```ts
schema: z.object({ givenName: z.string() }),
sample: { givenName: "Ada" },
```

To remove a variable, take it out of the Slots and publish first, then push.

## livery status

```sh
npx @liverymail/cli status
```

Shows the Workspace and your Role, its Templates, the published Version, whether the drafts hold changes nobody has published, and the publish requests waiting for a person.

## livery request-publish

```sh
npx @liverymail/cli request-publish --note "New welcome copy for the spring launch"
```

Asks a Manager to publish the current drafts. The drafts must pass the publish checks first; if they don't, nothing is asked and the checks are printed. The person approves or rejects the request on the editor's Publish requests page. Approving publishes the drafts as they were when you asked, and is refused if they changed since, so leave them alone until it's decided.

A CLI key is an Agent's, so it can't publish by itself. Only when the Workspace setting lets Agents publish, and no Critical Template's email would change, does the request publish at once.

## livery preview

```sh
npx @liverymail/cli preview booking.confirmed
npx @liverymail/cli preview booking.confirmed --locale fr --data booking.json --open
```

Renders one Template from the current drafts, the way a publish would, and writes the HTML to a file in your OS temp directory (or to `--out <file>`). `--open` opens it.

- `--locale` picks the locale. It prints which locale rendered.
- `--data <file.json>` renders your own payload instead of the Template's sample.
- A draft that a publish would refuse doesn't preview: you get the failing checks instead.

## livery snapshot

```sh
npx @liverymail/cli snapshot
npx @liverymail/cli snapshot --out test/livery.snapshot.json
```

Writes the published Bundle and its signature to `livery.snapshot.json`. The SDK loads it with `createLivery({ snapshot })` and renders without the network, for tests in CI. See [Snapshots for CI](https://github.com/AndrewKuktenko/livery/blob/main/packages/sdk/README.md#snapshots-for-ci).

## livery mcp

`livery mcp` is an MCP server on stdin and stdout. It gives your agent tools to read the Workspace (Templates, the Theme, Slots, Versions), build an email (create it, set its details, its blocks and their words, upload its pictures, set the Theme), draft Slots, preview (with a screenshot), run the publish checks, ask for a publish, and send a test to your own sign-in email, once you've confirmed it, or a test address you confirmed. There is no tool that publishes, rolls back or sends to anyone else: the agent drafts and asks, and a person decides. The agent has the rights of your CLI key, and its writes appear in the Audit log under that key.

It uses the key `livery login` stored, or `LIVERY_CLI_KEY` and `LIVERY_API_URL`.

Claude Code, from your project's directory (add `--scope project` to share it through `.mcp.json`):

```sh
claude mcp add livery -- npx -y @liverymail/cli mcp
```

Claude Desktop: add this to `claude_desktop_config.json` (on macOS in `~/Library/Application Support/Claude/`, on Windows in `%APPDATA%\Claude\`), then restart it. Cursor: the same in `.cursor/mcp.json` in your project, or `~/.cursor/mcp.json` for every project.

```json
{
  "mcpServers": {
    "livery": {
      "command": "npx",
      "args": ["-y", "@liverymail/cli", "mcp"]
    }
  }
}
```

To use another key than the one `livery login` stored, add `"env": { "LIVERY_CLI_KEY": "lv_live_developer_…" }` beside `args`.

### Build an email with your agent

Ask in your own words, such as "Create a Spring sale email like this screenshot, with the discount code as a detail". The agent works through the tools in this order; each tool's description tells it the format.

1. `create_email`: a new email, blank or from a starter (`list_starters`). It returns the email's key.
2. `set_details`: the values each send fills in, such as `discountCode` (text, example `WANDER15`). The email's words print one as `{{ discountCode }}`.
3. `upload_image`: each picture, from a file on your machine, an address or as bytes. It returns the address to use.
4. `set_design`: the blocks (text, button, image, columns, box and the rest), their words, the subject and the preview text, in one call. A wrong design is refused with each block and setting to fix; words the editor couldn't show as rich text come back as warnings.
5. `set_theme_field`: the Theme, one field at a time: colours, the card, the email's width, the font, the logo.
6. `preview` with `screenshot: "desktop"` to look at it, and with `data` to see it with other values.
7. `request_publish`. A person opens the email in the editor, where every block can be changed, and publishes it.

Your app then sends it with its values: `livery.send({ template: "spring_sale", to, data: { discountCode: "SUMMER20" } })` (see the [liverymail README](https://github.com/AndrewKuktenko/livery/blob/main/packages/sdk/README.md)).

A hosted assistant (Claude on the web or in Claude Desktop, ChatGPT, and others that connect over the internet) can't start a local command. It connects to the same tools at `https://<livery>/mcp` instead, where `<livery>` is the address you open the Livery editor at. It signs you in with OAuth rather than a CLI key. The [repository README](https://github.com/AndrewKuktenko/livery/blob/main/README.md#connect-a-hosted-assistant) shows how to connect each one.

## Output and errors

By default every command prints text for a person. Add `--json` for agents, CI and scripts: success prints one JSON document to stdout and exits 0, and failure prints `{"error":{"code","message",…}}` to stderr and exits 1. `livery mcp` prints only failures, since stdout is its protocol channel.

```sh
npx @liverymail/cli push --json
npx @liverymail/cli preview --help
npx @liverymail/cli --version
```

Error codes you may see:

- `missing_api_key`: run `livery login` or set `LIVERY_CLI_KEY`.
- `forbidden`: a send key where a developer key belongs, or your Role can't do this.
- `unreachable` or `invalid_api_url`: Livery isn't at the URL from `--api-url`, `LIVERY_API_URL` or `login`.
- `no_templates_file`, `load_failed`, `typescript_unsupported`: Node couldn't load the Templates file. The message says how to fix it.
- `invalid_template_key`, `invalid_sample`, `unsupported_schema`: a definition is wrong; nothing was pushed.
- `variables_in_use`: see [A breaking schema change](#a-breaking-schema-change).
- `checks_failed` and the Liquid codes: the drafts don't pass the publish checks, which are listed under the message.

## License

MIT
