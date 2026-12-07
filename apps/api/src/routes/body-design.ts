import {
  clearBodyDesign,
  getBodyDesign,
  setBodyDesign,
  designShapeProblem,
  MAX_DESIGN_BYTES,
  type ErrorBody,
} from "@livery/contract";
import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { designConflict, readDesign, removeDesign, storeDesign } from "../body-designs.ts";
import { errorBody, gate, type App, type AppDeps, type AppEnv } from "../context.ts";
import { withWorkspace } from "../db/client.ts";
import { lockedDesignRefusal, lockedElementsIn } from "../locked-elements.ts";
import { missingTemplate } from "./slots.ts";

type Refusal = { status: 404 | 409; body: ErrorBody };

/** A Template's Body design, the Workspace's own draft. */
export function registerBodyDesignRoutes(app: App, { db }: AppDeps): void {
  gate(app, setBodyDesign, ...designWriteLimits());

  app.openapi(getBodyDesign, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    const result = await withWorkspace(db, workspaceId, async (tx) => {
      const missing = await missingTemplate(tx, workspaceId, key);
      if (missing) return missing;
      return { design: await readDesign(tx, workspaceId, key) };
    });
    if (typeof result === "string") return c.json(errorBody("not_found", result), 404);
    if (!result.design) return c.json({ design: null, source: "default" as const }, 200);
    return c.json({ design: result.design, source: "workspace" as const }, 200);
  });

  app.openapi(setBodyDesign, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    const { design, replaces } = c.req.valid("json");
    const result = await withWorkspace(
      db,
      workspaceId,
      async (tx): Promise<Refusal | { removedSlots: string[] }> => {
        const missing = await missingTemplate(tx, workspaceId, key);
        if (missing) return { status: 404, body: errorBody("not_found", missing) };
        const previous = await readDesign(tx, workspaceId, key);
        const conflict = designConflict(previous, replaces);
        if (conflict) return conflict;
        const lockedElement = lockedDesignRefusal(
          await lockedElementsIn(tx, workspaceId, key),
          previous ?? null,
          design,
        );
        if (lockedElement) return locked(lockedElement);
        return { removedSlots: await storeDesign(c, tx, { workspaceId, key, previous, design }) };
      },
    );
    if ("status" in result) return c.json(result.body, result.status);
    const { removedSlots } = result;
    return c.json({ template: key, design, state: "draft" as const, removedSlots }, 200);
  });

  app.openapi(clearBodyDesign, async (c) => {
    const workspaceId = c.get("workspaceId");
    const { key } = c.req.valid("param");
    const refused = await withWorkspace(
      db,
      workspaceId,
      async (tx): Promise<Refusal | undefined> => {
        const missing = await missingTemplate(tx, workspaceId, key);
        if (missing) return { status: 404, body: errorBody("not_found", missing) };
        const lockedElement = lockedDesignRefusal(
          await lockedElementsIn(tx, workspaceId, key),
          (await readDesign(tx, workspaceId, key)) ?? null,
          null,
        );
        if (lockedElement) return locked(lockedElement);
        await removeDesign(c, tx, { workspaceId, key });
        return undefined;
      },
    );
    if (refused) return c.json(refused.body, refused.status);
    return c.body(null, 204);
  });
}

/** A design write's request holds a design and what it replaces, each at most 64 KB. */
const MAX_DESIGN_REQUEST_BYTES = 4 * MAX_DESIGN_BYTES;

/**
 * What a design write's request must pass before its body is validated: a size limit (413), and
 * no design nested too deep or holding too many Elements (400), checked without recursion, so a
 * design built to overflow the stack never reaches the recursive schema.
 */
export function designWriteLimits(): MiddlewareHandler<AppEnv>[] {
  return [
    bodyLimit({
      maxSize: MAX_DESIGN_REQUEST_BYTES,
      onError: (c) =>
        c.json(
          errorBody(
            "payload_too_large",
            `A Body design write is at most ${MAX_DESIGN_REQUEST_BYTES / 1024} KB`,
          ),
          413,
        ),
    }),
    async (c, next) => {
      const body: unknown = await c.req.json().catch(() => undefined);
      if (typeof body === "object" && body !== null) {
        const { design, replaces } = body as { design?: unknown; replaces?: unknown };
        const problem = designShapeProblem(design) ?? designShapeProblem(replaces);
        if (problem) return c.json(errorBody("invalid_request", problem), 400);
      }
      await next();
      return undefined;
    },
  ];
}

function locked(message: string): Refusal {
  return { status: 409, body: errorBody("locked", message) };
}
