# Livery

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE) [![GitHub stars](https://img.shields.io/github/stars/AndrewKuktenko/livery?style=social)](https://github.com/AndrewKuktenko/livery/stargazers)

**Free and open-source editor for white-label transactional emails.**

[Website](https://liverymail.com) · [Start free](https://app.liverymail.com/sign-up) · [Run it yourself](#run-it-locally) · [Developer docs](docs/developers.md) · [Compared with Unlayer, Beefree and others](https://liverymail.com/compare/)

![The Livery editor: a booking confirmation for Bramblecove Lodge, with the blocks on the left and the selected text's properties on the right](apps/site/public/shots/email-template-editor-1600.webp)

Livery is where a business designs its transactional emails, and where a platform lets each business it serves design theirs, while developers keep their code and, if they want, their email provider. The emails carry only that business's name, logo and colours. Its people edit them in Livery's own dashboard, in a Workspace of their own; an editor you embed in your own product is planned.

Use it free at [liverymail.com](https://liverymail.com) (5 Workspaces, 10 emails in each; write to support@liverymail.com if you need more), or run it yourself with no limits. **If Livery is useful to you, please [star it on GitHub](https://github.com/AndrewKuktenko/livery)**: it's how other people find it. You can also [sponsor the project](https://github.com/sponsors/AndrewKuktenko).

- **Accounts own Workspaces.** An Account has one Workspace per business, or one for each business a platform serves (a building, a location). Each Workspace has its own emails, Theme, people and keys, and its people see only the Workspaces they're invited to.
- **Each email is one design.** The logo, body and footer are all Elements a person edits, moves or deletes in the editor. An Account can design a common email once for all of its Workspaces, each of which shows it with its own Theme and details.
- **Templates can also live in code.** A developer defines a kind of email (`booking.confirmed`) with a schema for its variables and a sample payload, and `livery push` sends it to Livery.
- **Livery sends, or your app does.** `POST /v1/send` sends a published email through Livery's own sending or a provider you connect. Or the SDK renders in your process, so recipient data never reaches Livery, and hands the email to your own provider over SMTP or an API such as Mailgun or Amazon SES.
- **Agents can build and draft.** A coding agent can build, draft and preview emails through a local MCP server, and a hosted assistant such as Claude or ChatGPT through Livery's remote one; a person publishes.

The words above have exact meanings, used the same way in the code, the API and the editor: see [GLOSSARY.md](GLOSSARY.md).

## How an email gets from code to an inbox

1. **Make the email.** In the editor, New email starts one from a blank design or a Starter. Or a developer writes `livery.templates.ts` with `defineTemplate()` from `liverymail`, and `livery push` sends the Templates' schemas and samples to Livery.
2. **Design it.** In the editor, people design each email and set the Theme (its logo, colours, font and sender). English is the base; "Add a language…" in an email's ⋯ menu adds another, written in the editor on the same canvas (or through the API), and a text not written in it falls back to the English (ADR 0119). An Account writes a common email's languages the same way, once, and every Workspace's copy gets them (ADR 0122). These are Drafts: no recipient sees them yet.
3. **A person publishes.** A Manager publishes each email on its own as a new Version, after the publish checks render it with its sample. An Editor or an agent asks a Manager to publish.
4. **It's sent.** Your app calls `POST /v1/send` with a send key and `{ email, to, data }`. Or, in your app, `liverymail` holds the published Bundle, renders `livery.send({ template, data, to })` locally and delivers it through your provider.

## Packages

| Package | What it is |
| --- | --- |
| [`liverymail`](packages/sdk/README.md) | The SDK: define Templates, render and send. Node 20.19 or later. |
| [`@liverymail/cli`](packages/cli/README.md) | The `livery` command: login, push, status, request-publish, preview, snapshot, and the MCP server. |
| [`@liverymail/send-smtp`](packages/send-smtp/README.md) | A send adapter for any SMTP server, with Nodemailer. |
| [`@liverymail/send-mailgun`](packages/send-mailgun/README.md) | A send adapter for Mailgun's HTTP API. |
| [`@liverymail/send-ses`](packages/send-ses/README.md) | A send adapter for Amazon SES (the v2 `SendEmail` API). |
| [`@liverymail/send-resend`](packages/send-resend/README.md) | A send adapter for Resend's HTTP API. |
| [`@liverymail/send-sendgrid`](packages/send-sendgrid/README.md) | A send adapter for SendGrid's v3 Mail Send API. |
| [Render server](docs/render-api.md) | `POST /v1/render` for platforms that don't run Node, hosted by Livery or self-hosted from the Docker image `ghcr.io/andrewkuktenko/livery-render-server`, with examples in curl, Python, Ruby, PHP and Go. |

These seven packages and the Render server, with the code they bundle (`packages/contract`, `packages/render`, `packages/mcp`), are MIT-licensed, so they can go into any app. Everything else in this repository is Livery itself, under the [GNU AGPL v3](LICENSE): the API (`apps/api`), the editor (`apps/editor`), and Stayline (`apps/reference-app`), a demo app: one Account with three Workspaces, one per property, that uses the SDK with an Account send key, the CLI and the SMTP adapter.

A platform's businesses edit their emails in Livery's own dashboard: each business's people are invited to its Workspace and sign in to Livery.

## Docs

- [GLOSSARY.md](GLOSSARY.md): the terms.
- [docs/developers.md](docs/developers.md): everything for developers in one place: the SDK, the CLI, MCP, the Render server, snapshots, custom Layouts and Shared Slots.
- [docs/adr/](docs/adr/): one record per technical decision, with the reasons.
- [docs/runbook.md](docs/runbook.md): deploying, rolling back, rotating keys and releasing the packages.
- [AGENTS.md](AGENTS.md): the commands and layout of this repository, for contributors and their agents.

## Run it locally

You need Node 24.12 or later and pnpm.

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts the API on http://localhost:8787 and the editor on http://localhost:5173. The API keeps its database in memory and seeds it on every start: a person `dev@livery.local` with the password `livery-dev`, who owns an Account and its Workspaces, plus a developer key and a send key (both live) for its first Workspace. It prints them, with the public key it signs Bundles with, as one JSON line. Emails it would send (sign-in links, test sends) are printed and listed at http://localhost:8787/dev/outbox.

Sign in to the editor as the dev person. Then, in your app, log the CLI in with the printed `dev.cliKey`, and point the SDK at the dev API as the [liverymail README](packages/sdk/README.md#local-development) shows:

```sh
npx @liverymail/cli login --api-url http://localhost:8787
npx @liverymail/cli push
```

## Connect a hosted assistant

Livery serves its MCP tools at `https://<livery>/mcp`, where `<livery>` is the address you open the Livery editor at: `https://app.liverymail.com/mcp` for Livery's hosted service (not the `api.` address the SDK uses). They are the same tools as `livery mcp` (see the [CLI README](packages/cli/README.md#livery-mcp)): read the Workspace, build an email (create it, set its details, design and pictures), draft Theme fields and Slots, preview, run the publish checks, ask for a publish and send yourself a test. There's no key to copy. The assistant signs you in with OAuth: you sign in to Livery, pick the Workspace on the consent screen, and approve.

The assistant then works as you, as an agent. It has your Role in that one Workspace. It drafts and asks for publishes, and publishes only when an Admin has let agents publish, and never a change to a critical Template. Its writes appear in the Audit log under your name and the assistant's. Disconnect it under **Connected assistants** in the dashboard, and its tokens stop working at once.

- **Claude** (claude.ai and Claude Desktop): **Customize > Connectors > Add custom connector**, and enter `https://<livery>/mcp`. Where it asks how Claude identifies itself, choose **Register automatically**: Livery doesn't read Claude's published identity yet. On a Team or Enterprise plan an Owner adds it under **Organization settings > Connectors**, then each Member clicks **Connect**.
- **Claude Code**: add it, then run `/mcp` in Claude Code and sign in in your browser.

  ```sh
  # Replace the URL with your Livery's.
  claude mcp add --transport http livery https://app.livery.example/mcp
  ```

- **ChatGPT**: in **Plugins** (chatgpt.com/plugins), select the plus button, then **Add custom MCP server**, enter `https://<livery>/mcp` and choose OAuth. OpenAI offers custom MCP servers on some plans only.
- **Other assistants**: give them `https://<livery>/mcp`. They need Streamable HTTP, and OAuth 2.1 with PKCE and dynamic registration (RFC 7591). A request without a token gets a 401 whose `WWW-Authenticate` header points to the protected resource metadata (RFC 9728), and that leads the assistant to Livery's authorization server.

Each connection makes at most 120 requests a minute. Over that, it gets 429 with `Retry-After`.

## Make a Workspace for each business you serve

A platform gives each business it serves (a building, a location) a Workspace of its Account, which that business's own people are invited into. Make one from your app with `POST /v1/workspaces`, authorized with an Account developer key as a Bearer token. An Owner or Admin makes that key on the Account's Keys page.

The body is `{ "name": "…", "slug": "…", "invite": { "email": "…", "role": "manager" } }`. `slug` is optional (Livery makes one from the name) and must be unique within the Account (409 `slug_taken`); it's how an Account key names the Workspace afterwards. The new Workspace starts with the Account's Theme and its common emails, and `invite` emails the person an invitation, as Manager, Editor or Viewer. Past the plan's number of Workspaces, it's 409 `workspace_limit_reached`; inviting a Manager or Editor past the plan's number of editors is 409 `editor_limit_reached`, and nothing is made.

```ts
const LIVERY_API_URL = process.env.LIVERY_API_URL ?? "https://api.liverymail.com";

/** Makes a Workspace for a business you serve, and invites its manager to it. */
export async function createWorkspaceFor(business: {
  name: string;
  slug: string;
  managerEmail: string;
}) {
  const response = await fetch(`${LIVERY_API_URL}/v1/workspaces`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.LIVERY_ACCOUNT_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      name: business.name,
      slug: business.slug,
      invite: { email: business.managerEmail, role: "manager" },
    }),
  });
  if (!response.ok) throw new Error(`Livery answered ${response.status}: ${await response.text()}`);
  return (await response.json()) as { workspaceId: string; slug: string };
}
```

To send for it afterwards, name it with the same Account's send key: `workspace` in `POST /v1/send`, or `createLivery({ apiKey, workspace: "maple-court" })` in the SDK.

The whole API is described at `/openapi.json` (OpenAPI 3.1, http://localhost:8787/openapi.json locally), including how keys authenticate.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Found a security problem? See [SECURITY.md](SECURITY.md) and please don't open a public issue.

## License

Livery is free software under the [GNU Affero General Public License v3.0](LICENSE): you can use, change and host it, and if you run a changed copy as a service, you share your changes under the same license. The packages listed under [Packages](#packages), and the code they bundle, are under the MIT license (each has its own `LICENSE`).
