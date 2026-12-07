import type { SignInProvider } from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { LiveryMark } from "@/components/livery-mark";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ApiError } from "../api.ts";
import { queries } from "../queries.tsx";
import {
  continueWith,
  sendMagicLink,
  sessionQuery,
  SIGN_IN_PROVIDER_NAMES,
  signIn,
  signInOptionsQuery,
  signUp,
} from "../session.ts";

const signInRoute = getRouteApi("/sign-in");
const signUpRoute = getRouteApi("/sign-up");

/**
 * `?redirect=` (where to go after signing in), `?error=` (from a failed magic link, or a sign-in
 * provider's refusal) and `?via=` (the provider that refused).
 */
export interface SignInSearch {
  redirect?: string;
  error?: string;
  via?: SignInProvider;
}

/**
 * A button busy with what it started: drawn as a disabled one, but `aria-disabled` rather than
 * `disabled`, which would drop the focus from it (to the page) and leave it there when the
 * attempt fails. Its handler ignores presses meanwhile.
 */
const PENDING = "aria-disabled:pointer-events-none aria-disabled:opacity-60";

/** Starts a fresh session's cache, then opens `redirect` (or the start page). */
function useOpenSession(redirect: string | undefined) {
  const router = useRouter();
  return async () => {
    queries.clear();
    await queries.fetchQuery({ ...sessionQuery, staleTime: 0 });
    router.history.push(redirect ?? "/");
  };
}

/** Email and password, or a one-time link by email. */
export function SignIn() {
  const { redirect, error, via } = signInRoute.useSearch();
  const id = useId();
  const emailInput = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const open = useOpenSession(redirect);
  const submit = useMutation({ mutationFn: () => signIn(email, password), onSuccess: open });
  const link = useMutation({ mutationFn: (to: string) => sendMagicLink(to, redirect) });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    // Pressed again while it's signing in: once is enough (see PENDING).
    if (submit.isPending) return;
    submit.mutate();
  }

  function emailLink() {
    if (link.isPending) return;
    if (emailInput.current?.reportValidity()) link.mutate(email);
  }

  const failure = submit.error ?? link.error;
  return (
    <AuthPage title="Sign in to Livery">
      {via && error && <ProviderRefusal provider={via} error={error} />}
      <ProviderButtons redirect={redirect} />
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-email`}>Email</Label>
          <Input
            ref={emailInput}
            id={`${id}-email`}
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-password`}>Password</Label>
          <Input
            id={`${id}-password`}
            type="password"
            autoComplete="current-password"
            required
            value={password}
            // The refusal under it is read with the field it's about.
            aria-invalid={failure ? true : undefined}
            aria-describedby={failure ? `${id}-failure` : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        {error && !via && !failure && !link.isSuccess && (
          <p role="alert" className="text-sm text-destructive">
            That sign-in link expired or was already used. Ask for a new one.
          </p>
        )}
        {failure && (
          <p id={`${id}-failure`} role="alert" className="text-sm text-destructive">
            {failure instanceof ApiError && failure.code === "SIGNS_IN_WITH_LINKS"
              ? "This email address signs in with emailed links, so it has no password. Use “Email me a sign-in link” below."
              : failure.message}
          </p>
        )}
        <Button type="submit" aria-disabled={submit.isPending || undefined} className={PENDING}>
          {submit.isPending ? "Signing in…" : "Sign in"}
        </Button>
      </form>
      <div className="mt-6 border-t pt-6">
        <p className="mb-3 text-sm text-muted-foreground">
          No password, or forgot it? We'll email you a link that signs you in.
        </p>
        <Button
          variant="outline"
          className={cn("w-full", PENDING)}
          onClick={emailLink}
          aria-disabled={link.isPending || undefined}
        >
          Email me a sign-in link
        </Button>
        {link.isSuccess && (
          <p role="status" className="mt-3 text-sm">
            We emailed a sign-in link to {link.variables}. It works once, within 5 minutes.
          </p>
        )}
      </div>
      <p className="mt-6 text-sm text-muted-foreground">
        New to Livery?{" "}
        <Link
          to="/sign-up"
          search={{ redirect }}
          className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
        >
          Sign up
        </Link>
      </p>
      <Agreement by="signing in" />
    </AuthPage>
  );
}

/** Signs a new person up with email and password, and signs them in straight away. */
export function SignUp() {
  const { redirect } = signUpRoute.useSearch();
  const id = useId();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const open = useOpenSession(redirect);
  const submit = useMutation({
    mutationFn: () => signUp(email.trim(), password, name.trim()),
    onSuccess: open,
  });
  // Someone signing up to accept an invitation joins that workspace: no workspace of theirs to name.
  const invited = redirect?.startsWith("/invitations/") ?? false;
  // Said under each field once Sign up was pressed, in place of the browser's own bubbles.
  const [tried, setTried] = useState(false);
  const problems = {
    name: invited || name.trim() ? undefined : "Type your name or your business's name.",
    email: !email.trim()
      ? "Type your email address."
      : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
        ? undefined
        : "That doesn't look like an email address. Check it for typos.",
    password:
      password.length >= 8
        ? undefined
        : password
          ? "Use at least 8 characters."
          : "Choose a password of at least 8 characters.",
  };
  const shown = tried ? problems : { name: undefined, email: undefined, password: undefined };

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (submit.isPending) return;
    setTried(true);
    if (problems.name || problems.email || problems.password) return;
    submit.mutate();
  }

  return (
    <AuthPage title="Sign up for Livery">
      <ProviderButtons redirect={redirect} />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {!invited && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <Label htmlFor={`${id}-name`}>Your name or your business's name</Label>
              <InfoTip about="Your name or your business's name" id={`${id}-name-hint`}>
                Your workspace is called this. You can change it later.
              </InfoTip>
            </div>
            <Input
              id={`${id}-name`}
              autoComplete="name"
              autoFocus
              required
              maxLength={100}
              placeholder="For example: Maple Court Hotels"
              aria-invalid={shown.name ? true : undefined}
              aria-describedby={
                shown.name ? `${id}-name-problem ${id}-name-hint` : `${id}-name-hint`
              }
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <FieldProblem id={`${id}-name-problem`} problem={shown.name} />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-email`}>Email</Label>
          <Input
            id={`${id}-email`}
            type="email"
            autoComplete="email"
            required
            aria-invalid={shown.email ? true : undefined}
            aria-describedby={shown.email ? `${id}-email-problem` : undefined}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <FieldProblem id={`${id}-email-problem`} problem={shown.email} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-password`}>Password</Label>
          <Input
            id={`${id}-password`}
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            aria-invalid={shown.password ? true : undefined}
            aria-describedby={`${id}-password-hint`}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {shown.password ? (
            <FieldProblem id={`${id}-password-hint`} problem={shown.password} />
          ) : (
            <p id={`${id}-password-hint`} className="text-xs text-muted-foreground">
              At least 8 characters
            </p>
          )}
        </div>
        {submit.error && (
          <p role="alert" className="text-sm text-destructive">
            {submit.error.message}
          </p>
        )}
        <Button type="submit" aria-disabled={submit.isPending || undefined} className={PENDING}>
          {submit.isPending ? "Signing up…" : "Sign up"}
        </Button>
      </form>
      <Agreement by="signing up" />
      <p className="mt-6 text-sm text-muted-foreground">
        Already signed up?{" "}
        <Link
          to="/sign-in"
          search={{ redirect }}
          className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
        >
          Sign in
        </Link>
      </p>
    </AuthPage>
  );
}

/**
 * Continue with Google and Continue with GitHub (docs/adr/0115), for the providers the API has
 * on, above the email form and parted from it by "or". Nothing at all when none is on.
 */
function ProviderButtons({ redirect }: { redirect: string | undefined }) {
  const { data: providers = [] } = useQuery(signInOptionsQuery);
  const start = useMutation({
    mutationFn: (provider: SignInProvider) => continueWith(provider, redirect),
  });
  if (!providers.length) return null;
  return (
    <div className="mb-6 flex flex-col gap-2">
      {providers.map((provider) => (
        <Button
          key={provider}
          type="button"
          variant="outline"
          className="w-full gap-2"
          disabled={start.isPending}
          onClick={() => start.mutate(provider)}
        >
          <ProviderMark provider={provider} />
          Continue with {SIGN_IN_PROVIDER_NAMES[provider]}
        </Button>
      ))}
      {start.error && (
        <p role="alert" className="text-sm text-destructive">
          {start.error.message}
        </p>
      )}
      <div className="mt-4 flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}

/** Why a sign-in provider sent the person back without signing them in, and what to do. */
function ProviderRefusal({ provider, error }: { provider: SignInProvider; error: string }) {
  const name = SIGN_IN_PROVIDER_NAMES[provider];
  const verifyAt = provider === "google" ? "your Google account" : "GitHub's email settings";
  if (error === "account_not_linked") {
    return (
      <div role="alert" className="mb-4 flex items-start gap-1.5 text-sm text-destructive">
        <p>
          That email already has a Livery sign-in. Sign in with an emailed link below first; then
          Continue with {name} works too.
        </p>
        <InfoTip about={`Why ${name} needs a sign-in link first`}>
          Livery joins {name} to a sign-in only once both Livery and {name} have confirmed the
          email, so nobody can take over an account by signing up with someone else's address. The
          emailed link confirms it for Livery.
        </InfoTip>
      </div>
    );
  }
  const messages: Record<string, string> = {
    access_denied: `You cancelled continuing with ${name}. Try again, or sign in with your email below.`,
    email_not_verified: `${name} hasn't verified that email address, so Livery can't sign you in with it. Verify it in ${verifyAt}, or sign in with your email below.`,
    email_not_found: `${name} didn't share your email address with Livery. Try again and allow it, or sign in with your email below.`,
  };
  return (
    <p role="alert" className="mb-4 text-sm text-destructive">
      {messages[error] ??
        `Continuing with ${name} didn't work. Try again, or sign in with your email below.`}
    </p>
  );
}

/** The provider's own mark, beside its name on the button. */
function ProviderMark({ provider }: { provider: SignInProvider }) {
  if (provider === "google") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4">
        <path
          fill="#4285F4"
          d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8Z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9h-4v3.1A12 12 0 0 0 12 24Z"
        />
        <path fill="#FBBC05" d="M5.4 14.4a7.2 7.2 0 0 1 0-4.7V6.6h-4a12 12 0 0 0 0 10.9l4-3.1Z" />
        <path
          fill="#EA4335"
          d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.4 6.6l4 3.1C6.3 6.9 8.9 4.8 12 4.8Z"
        />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="currentColor">
      <path d="M12 .3a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 0-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-6 0-1.2.5-2.3 1.3-3.1-.2-.4-.6-1.6 0-3.2 0 0 1-.3 3.4 1.2a11.5 11.5 0 0 1 6 0C17.3 4.7 18.3 5 18.3 5c.7 1.6.2 2.9.1 3.2.8.8 1.3 1.9 1.3 3.2 0 4.6-2.8 5.6-5.5 5.9.5.4.9 1.1.9 2.2v3.3c0 .3.1.7.8.6A12 12 0 0 0 12 .3" />
    </svg>
  );
}

/** What's wrong with a field, under it, in the app's own words. */
function FieldProblem({ id, problem }: { id: string; problem: string | undefined }) {
  if (!problem) return null;
  return (
    <p id={id} role="alert" className="text-xs text-destructive">
      {problem}
    </p>
  );
}

/** Livery's terms and privacy policy, on its site (`docs/terms-of-service.md`, `docs/privacy-policy.md`). */
const TERMS = "https://liverymail.com/terms/";
const PRIVACY = "https://liverymail.com/privacy/";

/**
 * What signing up or signing in agrees to, under the form where it's done: the terms bind only
 * someone who was shown them there. Each link opens beside the form, so what was typed stays.
 */
export function Agreement({ by }: { by: "signing up" | "signing in" | "joining" }) {
  const link = "underline decoration-current/45 underline-offset-4 hover:decoration-current";
  return (
    <p className="mt-6 text-xs text-muted-foreground">
      By {by} you agree to Livery's{" "}
      <a href={TERMS} target="_blank" rel="noopener" className={link}>
        Terms of service
      </a>{" "}
      and have read the{" "}
      <a href={PRIVACY} target="_blank" rel="noopener" className={link}>
        Privacy policy
      </a>
      .
    </p>
  );
}

/** The frame of every page outside a Workspace: the mark, then one card. */
export function AuthPage({
  title,
  intro,
  children,
}: {
  title: string;
  /** A sentence under the title. */
  intro?: ReactNode;
  children: ReactNode;
}) {
  // The tab's title, as the shells name their pages (`usePageTitle`).
  useEffect(() => {
    document.title = `${title} · Livery`;
    return () => {
      document.title = "Livery";
    };
  }, [title]);
  return (
    <div className="min-h-screen bg-canvas px-4 pt-16 pb-12 sm:pt-24">
      <div className="mx-auto flex max-w-sm items-center gap-2 font-semibold tracking-tight">
        <LiveryMark />
        Livery
      </div>
      <main className="mx-auto mt-6 max-w-sm rounded-xl border bg-background p-6 shadow-xs sm:p-8">
        <h1 className={cn("text-xl font-semibold tracking-tight", intro ? "mb-2" : "mb-6")}>
          {title}
        </h1>
        {intro && <p className="mb-6 text-sm text-muted-foreground">{intro}</p>}
        {children}
      </main>
    </div>
  );
}
