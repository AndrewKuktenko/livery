/**
 * The Mailpit reader the CI smoke test uses, against a fake of Mailpit's HTTP API (the shapes in
 * its swagger: https://github.com/axllent/mailpit/blob/develop/server/ui/api/v1/swagger.json).
 * CI checks it against the real Mailpit.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { mailpit } from "../src/mailpit.ts";

function fakeMailpit(messages: object[]) {
  const requests: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    requests.push(`${request.method} ${url.pathname}${url.search}`);
    if (request.method === "DELETE" && url.pathname === "/api/v1/messages") {
      messages.splice(0);
      return new Response("ok");
    }
    if (request.method === "GET" && url.pathname === "/api/v1/messages") {
      const limit = Number(url.searchParams.get("limit") ?? 50);
      const page = messages.slice(0, limit);
      return Response.json({
        total: messages.length,
        unread: messages.length,
        messages_count: messages.length,
        messages_unread: messages.length,
        start: 0,
        tags: [],
        messages: page,
      });
    }
    return new Response("not found", { status: 404 });
  };
  return { fetch: fetchImpl, requests };
}

const summary = {
  ID: "a1",
  MessageID: "m1@stayline",
  Read: false,
  From: { Name: "Seaside Inn", Address: "stay@seaside-inn.example" },
  To: [{ Name: "", Address: "ada+guest.welcome@seaside-inn.example" }],
  Cc: [],
  Bcc: [],
  ReplyTo: [{ Name: "", Address: "support@stayline.example" }],
  Subject: "Welcome to Stayline, Ada",
  Created: "2026-11-05T10:00:00Z",
  Tags: [],
  Size: 2048,
  Attachments: 0,
  Snippet: "Hi Ada",
};

afterEach(() => {
  vi.useRealTimers();
});

describe("mailpit()", () => {
  test("lists received emails with their recipients, From address and subject", async () => {
    const server = fakeMailpit([summary]);
    const inbox = mailpit("http://mailpit.test:8025", server.fetch);

    expect(await inbox.received()).toEqual([
      {
        to: ["ada+guest.welcome@seaside-inn.example"],
        from: "stay@seaside-inn.example",
        subject: "Welcome to Stayline, Ada",
      },
    ]);
  });

  test("clear() deletes every message", async () => {
    const server = fakeMailpit([summary]);
    const inbox = mailpit("http://mailpit.test:8025", server.fetch);

    await inbox.clear();

    expect(server.requests).toEqual(["DELETE /api/v1/messages"]);
    expect(await inbox.received()).toEqual([]);
  });

  test("waitFor() polls until the expected number of emails has arrived", async () => {
    vi.useFakeTimers();
    const messages: object[] = [];
    const server = fakeMailpit(messages);
    const inbox = mailpit("http://mailpit.test:8025", server.fetch, { pollMs: 250 });

    const waiting = inbox.waitFor(2, 10_000);
    await vi.advanceTimersByTimeAsync(1_000);
    messages.push(summary, { ...summary, ID: "a2" });
    await vi.advanceTimersByTimeAsync(250);

    expect(await waiting).toHaveLength(2);
    // Polled at 0, 250, 500, 750 and 1,000 ms with nothing there, then found both at 1,250.
    expect(server.requests).toHaveLength(6);
  });

  test("waitFor() gives back what arrived when the time runs out", async () => {
    vi.useFakeTimers();
    const server = fakeMailpit([summary]);
    const inbox = mailpit("http://mailpit.test:8025", server.fetch, { pollMs: 250 });

    const waiting = inbox.waitFor(2, 1_000);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(await waiting).toHaveLength(1);
  });
});
