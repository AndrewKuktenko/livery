import { createRoute, z } from "@hono/zod-openapi";
import { ErrorBody } from "./errors.ts";

/**
 * How the person who made an Account first heard of Livery: asked once on Emails, of its Owners,
 * and kept with the Account so the operator can tell which channels bring people in. Optional:
 * `skipped` is an answer too, so the question doesn't come back.
 */
export const HEARD_FROM_SOURCES = [
  "search",
  "ai_assistant",
  "hacker_news",
  "reddit",
  "mcp_directory",
  "social_media",
  "email_from_livery",
  "friend_or_colleague",
  "other",
  "skipped",
] as const;
export type HeardFromSource = (typeof HEARD_FROM_SOURCES)[number];

export const HeardFrom = z
  .object({
    /** Null until an Owner answers or skips. */
    source: z.enum(HEARD_FROM_SOURCES).nullable(),
    /** What they wrote beside it ("Which one?"), if anything. */
    detail: z.string().nullable(),
  })
  .openapi("HeardFrom");
export type HeardFrom = z.infer<typeof HeardFrom>;

const accountParam = z.object({ accountId: z.string() });

const errors = {
  400: { description: "Invalid input.", content: { "application/json": { schema: ErrorBody } } },
  401: { description: "Not signed in.", content: { "application/json": { schema: ErrorBody } } },
  403: {
    description: "An Admin of the Account (only its Owners answer), or not signed in.",
    content: { "application/json": { schema: ErrorBody } },
  },
  404: { description: "No such Account.", content: { "application/json": { schema: ErrorBody } } },
};

export const getHeardFrom = createRoute({
  method: "get",
  path: "/v1/accounts/{accountId}/heard-from",
  summary: "How the Account's Owners heard of Livery, if they said (its Owners, signed in)",
  request: { params: accountParam },
  responses: {
    200: {
      description: "Their answer, or nulls.",
      content: { "application/json": { schema: HeardFrom } },
    },
    ...errors,
  },
});

export const setHeardFrom = createRoute({
  method: "put",
  path: "/v1/accounts/{accountId}/heard-from",
  summary: "Say how you heard of Livery, or skip the question (the Account's Owners, signed in)",
  request: {
    params: accountParam,
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.strictObject({
            source: z.enum(HEARD_FROM_SOURCES),
            detail: z.string().trim().max(200).optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: { description: "Kept.", content: { "application/json": { schema: HeardFrom } } },
    ...errors,
  },
});
