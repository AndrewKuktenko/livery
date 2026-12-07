import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import type { Preview } from "@livery/contract";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));
const SLOTS = "/v1/templates/booking.confirmed/slots";

/** A Workspace with `booking.confirmed` pushed, its body "Hi Ada", and `slots` drafted. */
async function workspaceWith(
  api: TestApi,
  slots: { subject: string; preheader?: string },
): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace("Acme");
  const quiet = { write: () => true };
  const exitCode = await runCli(["push", "--file", templatesFile], {
    env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
    fetch: api.fetch,
    stdout: quiet,
    stderr: quiet,
  });
  expect(exitCode).toBe(0);
  const values = { body: "<p>Hi {{ firstName }}, we look forward to your stay.</p>", ...slots };
  for (const [slot, value] of Object.entries(values)) {
    const response = await workspace.put(`${SLOTS}/${slot}/en-US`, { value });
    expect({ slot, status: response.status }).toEqual({ slot, status: 200 });
  }
  return workspace;
}

async function inboxOf(workspace: WorkspaceSession): Promise<Preview["inbox"]> {
  const response = await workspace.post("/v1/preview", { template: "booking.confirmed" });
  expect(response.status).toBe(200);
  return ((await response.json()) as Preview).inbox;
}

describe("the preview's inbox view", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("shows the subject, then the preview text and the email's first words, as inboxes do", async () => {
    const workspace = await workspaceWith(api, {
      subject: "Booking {{ reference }} is confirmed",
      preheader: "See you on {{ date }}",
    });

    expect(await inboxOf(workspace)).toEqual({
      previewText: "See you on 12 May",
      phoneSubject: "Booking B-1042 is confirmed",
      phonePreviewLine:
        "See you on 12 May Hi Ada, we look forward to your stay. Questions? Just reply to this emai…",
      warnings: [],
    });
  });

  test("cuts a subject longer than phones show, and says where", async () => {
    const workspace = await workspaceWith(api, {
      subject: "Your booking {{ reference }} at the Seaside Inn is confirmed",
      preheader: "See you on {{ date }}",
    });

    const inbox = await inboxOf(workspace);

    expect(inbox.phoneSubject).toBe("Your booking B-1042 at the Seaside Inn i…");
    expect(inbox.warnings).toEqual([
      {
        warning: "subject_cut",
        message:
          'Phones show about 40 characters of a subject, so this one reads "Your booking B-1042 at the Seaside Inn i…". Put the words that matter first, or make it shorter.',
      },
    ]);
  });

  test("warns when phones cut the preview text itself, not when they cut the words after it", async () => {
    const workspace = await workspaceWith(api, {
      subject: "Booking {{ reference }} is confirmed",
      preheader:
        "Everything you need for your stay on {{ date }}: check-in times, parking, breakfast and how to reach us",
    });

    const inbox = await inboxOf(workspace);

    expect(inbox.phonePreviewLine).toBe(
      "Everything you need for your stay on 12 May: check-in times, parking, breakfast and how to…",
    );
    expect(inbox.warnings).toEqual([
      {
        warning: "preview_text_cut",
        message:
          "Phones show about 90 characters of preview text, and this email's has 99, so its end is cut. Make it shorter.",
      },
    ]);
  });

  test("with no preview text, inboxes show the email's first words, and it says so", async () => {
    const workspace = await workspaceWith(api, { subject: "Booking {{ reference }} is confirmed" });

    const inbox = await inboxOf(workspace);

    expect(inbox.previewText).toBe("");
    expect(inbox.phonePreviewLine).toBe(
      "Hi Ada, we look forward to your stay. Questions? Just reply to this email.",
    );
    expect(inbox.warnings).toEqual([
      {
        warning: "preview_text_empty",
        message:
          "This email has no preview text, so inboxes show its first words instead. Add preview text to choose what they show.",
      },
    ]);
  });
});
