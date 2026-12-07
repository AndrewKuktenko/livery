import type { CommonTemplateWithDraft, Template } from "@livery/contract";
import { useEffect, useRef, useState } from "react";
import { forgetAddedDetails, type AddDetail } from "@/components/variable-picker";
import { accountFieldKeys } from "../account-fields.ts";
import { api, call } from "../api.ts";
import { queryKeys } from "../data.ts";
import { detailKey } from "../details.ts";
import { queries } from "../queries.tsx";
import { useSaveAllowed } from "../saving.tsx";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Definition = { schema: Record<string, unknown>; sample: Record<string, unknown> };

/**
 * An email's details with a text detail named `name` added, `example` its example, and the new
 * detail's key (`bookingDate`), as the Details dialog stores one.
 */
function withNewDetail(
  { schema, sample }: Definition,
  name: string,
  example: string,
): Definition & { detail: string } {
  const properties = isObject(schema.properties) ? schema.properties : {};
  // Never an Account field's key: the API refuses an email's own field by one (a field renamed
  // on Account › Fields keeps its key, so the name alone doesn't tell).
  const detail = detailKey(name, new Set([...Object.keys(properties), ...accountFieldKeys()]));
  return {
    detail,
    schema: {
      ...schema,
      type: "object",
      properties: { ...properties, [detail]: { type: "string", title: name } },
    },
    sample: { ...sample, [detail]: example },
  };
}

/**
 * How "Insert personal info" adds a personal detail to the open email ("Add a detail…"),
 * without leaving the designer: a text detail with its example, stored as the email's Personal
 * details dialog stores one, and in the picker once this answers. `template` is the email while
 * its details are the editor's to add (not one set up in code, not for a Viewer), else undefined,
 * and so is the adder. The page hands it to its pickers (`DetailAdderProvider`).
 *
 * Adding a detail changes the email, so it's asked about as an edit is (`useSaveAllowed`): on an
 * email that still uses the Account's, "Make this your own version?" comes first, and
 * discarding adds nothing.
 */
export function useDetailAdder(
  workspaceId: string,
  template: Template | undefined,
): AddDetail | undefined {
  const allowed = useSaveAllowed();
  const latest = useRef({ workspaceId, template, allowed });
  latest.current = { workspaceId, template, allowed };
  const key = template?.key;
  const [add] = useState((): AddDetail => async (name, example) => {
    const { workspaceId: workspace, template: email, allowed: mayChange } = latest.current;
    if (!email) throw new Error("This email's fields can't be changed here.");
    if (!(await mayChange(`design/${email.key}`))) {
      throw new Error("Nothing was added: the email is as it was.");
    }
    const { detail, schema, sample } = withNewDetail(email, name, example);
    await call(
      api(workspace).v1.templates[":key"].$put({
        param: { key: email.key },
        json: { schema, sample, source: "editor" },
      }),
    );
    // Read again before it's put in a text: the text is saved against the email's details.
    await Promise.all([
      queries.invalidateQueries({ queryKey: queryKeys.templates(workspace) }),
      queries.invalidateQueries({ queryKey: queryKeys.preview(workspace, email.key) }),
    ]);
    return detail;
  });
  // The examples of details added here are this email's: forgotten with it.
  useEffect(() => forgetAddedDetails, [key]);
  return key === undefined ? undefined : add;
}

/**
 * "Add a detail…" in a common email (docs/adr/0105): the detail is made in its draft, as in a
 * Workspace's email, and every Workspace's copy gets it with the next revision. Undefined until
 * the email is read.
 */
export function useCommonDetailAdder(
  accountId: string,
  email: CommonTemplateWithDraft | undefined,
): AddDetail | undefined {
  const latest = useRef(email);
  latest.current = email;
  const [add] = useState((): AddDetail => async (name, example) => {
    if (!latest.current) throw new Error("This email isn't open yet.");
    const { id, draft } = latest.current;
    const { detail, schema, sample } = withNewDetail(draft, name, example);
    await call(
      api().v1.accounts[":accountId"]["common-templates"][":id"].details.$put({
        param: { accountId, id },
        json: { schema, sample },
      }),
    );
    // Read again, so the pickers offer it and the preview shows its example.
    await queries.invalidateQueries({ queryKey: queryKeys.commonTemplates(accountId) });
    return detail;
  });
  useEffect(() => forgetAddedDetails, [email?.id]);
  return email === undefined ? undefined : add;
}
