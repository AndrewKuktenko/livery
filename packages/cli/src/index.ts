/**
 * The `livery` CLI. `runCli` is the whole program with its I/O injected, so tests drive it
 * in-process against the API app; bin.ts wires it to the real process.
 *
 * Output contract: by default a command prints readable text for the person at the terminal.
 * With `--json` (for agents, CI and scripts), success prints one JSON document to stdout and
 * exits 0, and failure prints `{"error":{"code","message",...details}}` to stderr and exits
 * non-zero. `livery mcp` is the exception: stdout is its protocol channel, so it prints only
 * failures. `--help` and `--version` print plain text either way.
 * To add a command: add a module like push.ts and an entry in COMMANDS.
 */
import { parseArgs, type ParseArgsConfig } from "node:util";
import { HOSTED_API_URL } from "@livery/contract";
import { apiConnection } from "./api.ts";
import { CliError } from "./errors.ts";
import { login } from "./login.ts";
import { serveMcp } from "./mcp.ts";
import { errorText, type Output } from "./output.ts";
import { preview } from "./preview.ts";
import { push } from "./push.ts";
import { requestPublish } from "./request-publish.ts";
import { snapshot } from "./snapshot.ts";
import { status } from "./status.ts";
import { cliVersion } from "./version.ts";

export { createMcpServer } from "./mcp.ts";
export type { ApiConnection } from "./api.ts";

export interface CliIo {
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  stdout: { write(chunk: string): unknown };
  stderr: { write(chunk: string): unknown };
  /** Piped input, such as a key for `livery login`. Absent when stdin is a terminal. */
  stdin?: AsyncIterable<string | Uint8Array>;
  /** Asks the person at the terminal for a secret without echoing it. Absent without one. */
  promptSecret?: (question: string) => Promise<string>;
  cwd?: string;
  /** Opens a file for the person at the terminal (`livery preview --open`). */
  open?: (file: string) => Promise<void>;
}

type Values = Record<string, string | boolean | undefined>;

interface Command {
  usage: string;
  options: NonNullable<ParseArgsConfig["options"]>;
  positionals?: boolean;
  run(parsed: { values: Values; positionals: string[] }, io: CliIo): Promise<Output | NoOutput>;
}

/** What a command returns when stdout is not its to write (the MCP server's protocol channel). */
const NO_OUTPUT = Symbol("no output");
type NoOutput = typeof NO_OUTPUT;

const string = (value: string | boolean | undefined) =>
  typeof value === "string" ? value : undefined;

const COMMANDS: Record<string, Command> = {
  login: {
    usage: "livery login [--key <CLI key>] [--api-url <url>]   (or pipe the key in, or type it)",
    options: { key: { type: "string" }, "api-url": { type: "string" } },
    async run({ values }, io) {
      const key =
        string(values.key) ??
        (io.stdin
          ? await readAll(io.stdin)
          : await io.promptSecret?.(
              "Developer key (lv_live_developer_..., from the editor's Keys page): ",
            ));
      return login({
        key,
        apiUrl: string(values["api-url"]) ?? io.env.LIVERY_API_URL ?? HOSTED_API_URL,
        env: io.env,
        fetch: io.fetch,
      });
    },
  },
  push: {
    usage:
      "livery push [--file livery.templates.ts]   (also finds livery.templates.mts, .js, .mjs)",
    options: { file: { type: "string" } },
    async run({ values }, io) {
      return push({
        file: string(values.file),
        cwd: io.cwd ?? process.cwd(),
        api: await apiConnection(io.env, io.fetch),
      });
    },
  },
  status: {
    usage: "livery status   (the Workspace, what's published and what's waiting)",
    options: {},
    async run(_parsed, io) {
      return status(await apiConnection(io.env, io.fetch));
    },
  },
  "request-publish": {
    usage: "livery request-publish [--note <what changed and why>]",
    options: { note: { type: "string" } },
    async run({ values }, io) {
      return requestPublish({
        note: string(values.note),
        api: await apiConnection(io.env, io.fetch),
      });
    },
  },
  snapshot: {
    usage: "livery snapshot [--out livery.snapshot.json]",
    options: { out: { type: "string", default: "livery.snapshot.json" } },
    async run({ values }, io) {
      return snapshot({
        out: string(values.out)!,
        cwd: io.cwd ?? process.cwd(),
        api: await apiConnection(io.env, io.fetch),
      });
    },
  },
  preview: {
    usage: [
      "livery preview <template> [--locale <locale>] [--data <file.json>] [--out <file.html>]",
      "               [--open]",
    ].join("\n"),
    positionals: true,
    options: {
      locale: { type: "string" },
      data: { type: "string" },
      out: { type: "string" },
      open: { type: "boolean", default: false },
    },
    async run({ values, positionals }, io) {
      const [template] = positionals;
      if (!template || positionals.length > 1) {
        throw usageError("Name one Template to preview.", "preview");
      }
      return preview({
        request: { template, locale: string(values.locale) },
        dataFile: string(values.data),
        out: string(values.out),
        cwd: io.cwd ?? process.cwd(),
        api: await apiConnection(io.env, io.fetch),
        open: values.open ? (io.open ?? noOpener) : undefined,
      });
    },
  },
  mcp: {
    usage: "livery mcp   (an MCP server on stdin and stdout, for your agent)",
    options: {},
    async run(_parsed, io) {
      await serveMcp(await apiConnection(io.env, io.fetch));
      return NO_OUTPUT;
    },
  },
};

const USAGE = [
  "Usage:",
  ...Object.values(COMMANDS).map(({ usage }) => indent(usage)),
  "",
  "Options:",
  "  --json        print JSON instead of text (for agents, CI and scripts)",
  "  --workspace   the Workspace to work in, by ID or slug (needed with an Account developer key)",
  "  -h, --help    show this help, or one command's (livery push --help)",
  "  --version     print the CLI's version",
  "",
  "Environment:",
  "  LIVERY_CLI_KEY   a developer key (lv_live_developer_...), instead of the one `livery login` stored",
  "                   (LIVERY_API_KEY still works too)",
  `  LIVERY_API_URL   the Livery API, instead of the stored one or ${HOSTED_API_URL}`,
  "  LIVERY_WORKSPACE the Workspace to work in, as --workspace does",
].join("\n");

function indent(text: string): string {
  return text.replace(/^/gm, "  ");
}

function commandUsage(name: string): string {
  return `Usage:\n${indent(COMMANDS[name]!.usage)}`;
}

function usageError(reason: string, command?: string): CliError {
  return new CliError("usage", `${reason}\n\n${command ? commandUsage(command) : USAGE}`);
}

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const json = argv.includes("--json");
  try {
    const { args, workspace } = takeWorkspace(argv.filter((arg) => arg !== "--json"));
    const result = await runCommand(
      args,
      workspace === undefined ? io : { ...io, env: { ...io.env, LIVERY_WORKSPACE: workspace } },
    );
    if (typeof result === "string") io.stdout.write(`${result}\n`);
    else if (result !== NO_OUTPUT) {
      io.stdout.write(`${json ? JSON.stringify(result.json) : result.text}\n`);
    }
    return 0;
  } catch (error) {
    const body =
      error instanceof CliError
        ? { error: { ...error.details, code: error.code, message: error.message } }
        : { error: { code: "unexpected", message: String(error) } };
    io.stderr.write(`${json ? JSON.stringify(body) : errorText(body.error)}\n`);
    return 1;
  }
}

/**
 * `--workspace <id|slug>` (or `--workspace=<id|slug>`), anywhere on the line: every command takes
 * it, as LIVERY_WORKSPACE, so it's taken out before the command's own options are parsed.
 */
function takeWorkspace(argv: string[]): { args: string[]; workspace: string | undefined } {
  const args: string[] = [];
  let workspace: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--workspace") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("-")) {
        throw usageError("Name the Workspace after --workspace: its ID or slug.");
      }
      workspace = value;
    } else if (arg.startsWith("--workspace=")) {
      workspace = arg.slice("--workspace=".length);
    } else {
      args.push(arg);
    }
  }
  return { args, workspace };
}

/** Runs one command. A string is help or version text, printed as it is. */
async function runCommand(argv: string[], io: CliIo): Promise<Output | NoOutput | string> {
  const [name, ...args] = argv;
  if (name === undefined) throw usageError("Name a command.");
  if (name === "--help" || name === "-h" || name === "help") {
    const [topic] = args;
    return topic !== undefined && Object.hasOwn(COMMANDS, topic) ? commandUsage(topic) : USAGE;
  }
  if (name === "--version") return cliVersion();
  if (!Object.hasOwn(COMMANDS, name)) throw usageError(`Unknown command "${name}".`);
  const command = COMMANDS[name]!;
  let parsed: { values: Values; positionals: string[] };
  try {
    parsed = parseArgs({
      args,
      allowPositionals: command.positionals ?? false,
      options: { ...command.options, help: { type: "boolean", short: "h" } },
    });
  } catch (error) {
    // parseArgs throws for an unknown option or a missing value: the person's typo.
    throw usageError((error as Error).message, name);
  }
  if (parsed.values.help) return commandUsage(name);
  return command.run(parsed, io);
}

async function noOpener(): Promise<void> {
  throw new CliError("cannot_open", "This environment can't open files; drop --open.");
}

async function readAll(stream: AsyncIterable<string | Uint8Array>): Promise<string> {
  let text = "";
  const decoder = new TextDecoder();
  for await (const chunk of stream) {
    text += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}
