import { createRoute, z } from "@hono/zod-openapi";

/**
 * The providers someone can sign in or sign up with besides an email (docs/adr/0115): each is on
 * only where the API has its app's ID and secret, so the editor asks which before showing their
 * buttons.
 */
export const SIGN_IN_PROVIDERS = ["google", "github"] as const;
export type SignInProvider = (typeof SIGN_IN_PROVIDERS)[number];

export const SignInOptions = z
  .object({
    /** The providers that are on here, in the order the editor shows them. */
    providers: z.array(z.enum(SIGN_IN_PROVIDERS)),
  })
  .openapi("SignInOptions");

export const getSignInOptions = createRoute({
  method: "get",
  path: "/v1/sign-in-options",
  summary: "The ways to sign in besides an email: Google, GitHub, either or neither (signed out)",
  security: [],
  responses: {
    200: {
      description: "The sign-in providers that are on.",
      content: { "application/json": { schema: SignInOptions } },
    },
  },
});

export type SignInOptions = z.infer<typeof SignInOptions>;
