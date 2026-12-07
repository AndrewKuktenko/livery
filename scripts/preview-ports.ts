/**
 * The ports `pnpm preview` (scripts/preview.ts) runs a checkout on. Each checkout starts from its
 * own place, picked from a hash of its path, so the same worktree tends to keep its address
 * between runs; a port already taken moves it on to the next free pair.
 */
import { createHash } from "node:crypto";
import { createServer } from "node:net";

/** API ports 8800–8999, editor ports 5300–5499: clear of `pnpm dev` (8787, 5173). */
const API_BASE = 8800;
const EDITOR_BASE = 5300;
const SLOTS = 200;

/**
 * Whether `port` is free on both loopbacks: the API listens on every address, but Vite serves
 * `localhost` on ::1 alone on macOS, where 127.0.0.1 can still be bound beside it.
 */
export async function isFree(port: number): Promise<boolean> {
  return (await freeOn(port, "127.0.0.1")) && (await freeOn(port, "::1"));
}

function freeOn(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", (error: NodeJS.ErrnoException) =>
      // A machine without that address family has nothing listening on it.
      resolve(error.code === "EADDRNOTAVAIL" || error.code === "EAFNOSUPPORT"),
    );
    server.listen({ port, host }, () => server.close(() => resolve(true)));
  });
}

export async function previewPorts(checkout: string): Promise<{ api: number; editor: number }> {
  const start = createHash("sha256").update(checkout).digest().readUInt32BE(0) % SLOTS;
  for (let step = 0; step < SLOTS; step++) {
    const slot = (start + step) % SLOTS;
    const api = API_BASE + slot;
    const editor = EDITOR_BASE + slot;
    if ((await isFree(api)) && (await isFree(editor))) return { api, editor };
  }
  throw new Error(`No free pair of preview ports (${String(API_BASE)}+, ${String(EDITOR_BASE)}+)`);
}
