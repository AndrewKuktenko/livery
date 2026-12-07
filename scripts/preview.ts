/**
 * `pnpm preview`: this checkout's API (in-memory, seeded like `pnpm dev`) and editor, on ports
 * no other checkout is using, so a git worktree can be tried beside `pnpm dev` and the other
 * worktrees. Prints the editor's address and the variables a seed script needs.
 *
 * Unlike `pnpm dev`, the API doesn't restart on a code change: its data lives in memory, and a
 * preview is for trying the work, not for losing it on the next edit. The editor still reloads.
 *
 * Usage: pnpm preview
 */
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { previewPorts } from "./preview-ports.ts";

const root = join(import.meta.dirname, "..");
const ports = await previewPorts(root);
const api = `http://localhost:${String(ports.api)}`;
const editor = `http://localhost:${String(ports.editor)}`;

const running: ChildProcess[] = [
  spawn("node", ["src/main.ts"], {
    cwd: join(root, "apps/api"),
    stdio: "inherit",
    env: {
      ...process.env,
      PORT: String(ports.api),
      LIVERY_EDITOR_ORIGINS: editor,
      LIVERY_EDITOR_URL: editor,
    },
  }),
  spawn("pnpm", ["exec", "vite", "--port", String(ports.editor), "--strictPort"], {
    cwd: join(root, "apps/editor"),
    stdio: "inherit",
    env: { ...process.env, LIVERY_API_URL: api },
  }),
];

let stopping = false;
function stop(): void {
  stopping = true;
  for (const child of running) child.kill("SIGTERM");
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const child of running) {
  child.on("exit", (code) => {
    // The first server to stop on its own decides: the others then stop because they're told to.
    if (!stopping) process.exitCode = code || 1;
    stop();
  });
}

/** Whether `url` answers, within a minute; false once the preview is stopping. */
async function answers(url: string): Promise<boolean> {
  for (let tries = 0; tries < 120; tries++) {
    // A server's exit handler sets this while the loop waits.
    if (stopping) return false;
    try {
      if ((await fetch(url)).ok) return true;
    } catch {
      // Not listening yet.
    }
    await new Promise((done) => setTimeout(done, 500));
  }
  return false;
}

// The addresses only once both answer, so a failed start never prints one to use.
if ((await answers(`${api}/healthz`)) && (await answers(editor))) {
  console.log(
    [
      "",
      `Livery preview of ${root}`,
      `  Editor: ${editor}  (dev@livery.local, password livery-dev or LIVERY_DEV_PASSWORD)`,
      `  API:    ${api}`,
      `  For a seed script: LIVERY_API=${api} LIVERY_EDITOR=${editor}`,
      "",
    ].join("\n"),
  );
} else if (!stopping) {
  console.error(`Livery preview: the API (${api}) or the editor (${editor}) didn't start.`);
  stop();
  process.exitCode = 1;
}
