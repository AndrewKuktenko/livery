#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { runCli } from "./index.ts";

/** Opens a file with the platform's default app (`livery preview --open`). */
function openFile(file: string): Promise<void> {
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [file]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", file]]
        : ["xdg-open", [file]];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

/**
 * Asks at the terminal without echoing what's typed (`livery login` without --key). The question
 * goes to stderr, so stdout stays the command's own.
 */
function promptSecret(question: string): Promise<string> {
  process.stderr.write(question);
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const prompt = createInterface({ input: process.stdin, output: silent, terminal: true });
  return new Promise((resolve) => {
    prompt.on("SIGINT", () => {
      prompt.close();
      process.stderr.write("\n");
      process.exit(130);
    });
    // Closed without an answer (Ctrl-D): an empty key, which login refuses with a hint.
    prompt.on("close", () => resolve(""));
    prompt.question("", (answer) => {
      resolve(answer);
      prompt.close();
      process.stderr.write("\n");
    });
  });
}

const terminal = process.stdin.isTTY;
process.exitCode = await runCli(process.argv.slice(2), {
  env: process.env,
  fetch: globalThis.fetch,
  stdout: process.stdout,
  stderr: process.stderr,
  // `livery login` reads a piped key, or asks for one at a terminal.
  stdin: terminal ? undefined : process.stdin,
  promptSecret: terminal ? promptSecret : undefined,
  open: openFile,
});
