import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, test } from "vitest";
import { isFree, previewPorts } from "../preview-ports.ts";

const held: Server[] = [];
afterEach(async () => {
  await Promise.all(held.splice(0).map((server) => new Promise((done) => server.close(done))));
});

function hold(port: number, host = "127.0.0.1"): Promise<void> {
  const server = createServer();
  held.push(server);
  return new Promise((done) => server.listen({ port, host }, () => done()));
}

describe("preview ports", () => {
  test("a checkout gets the same pair each time, and two checkouts usually differ", async () => {
    const first = await previewPorts("/work/livery/.claude/worktrees/agent-a");
    expect(await previewPorts("/work/livery/.claude/worktrees/agent-a")).toEqual(first);
    expect(await previewPorts("/work/livery/.claude/worktrees/agent-b")).not.toEqual(first);
    expect(first.api - 8800).toBe(first.editor - 5300);
  });

  test("a taken port moves the checkout on to the next free pair", async () => {
    const usual = await previewPorts("/work/livery");
    await hold(usual.api);
    expect(await isFree(usual.api)).toBe(false);
    const moved = await previewPorts("/work/livery");
    expect(moved.api).not.toBe(usual.api);
    expect(await isFree(moved.api)).toBe(true);
  });

  // Vite serves `localhost` on ::1 alone on macOS: a port held there is taken too.
  test("a port held on the IPv6 loopback is taken", async () => {
    const usual = await previewPorts("/work/livery/ipv6");
    await hold(usual.editor, "::1");
    expect(await isFree(usual.editor)).toBe(false);
    expect((await previewPorts("/work/livery/ipv6")).editor).not.toBe(usual.editor);
  });
});
