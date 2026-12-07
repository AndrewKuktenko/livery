import { SUPPORT_EMAIL, type AccountPlan } from "@livery/contract";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Navigate } from "@tanstack/react-router";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/lib/utils";
import { accountPlanQuery, accountsQuery } from "../data.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import { DAY } from "./plan-notice.tsx";

const shellRoute = getRouteApi("/_signedIn/a/$accountId");

/** Livery's source, where it can be self-hosted and starred. */
const GITHUB = "https://github.com/AndrewKuktenko/livery";

const amount = (n: number) => n.toLocaleString("en-US");

/** `free` → "Free": a plan's name as the page shows it. */
export function planName(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1).replaceAll("-", " ");
}

/**
 * `/plan`, where the site's links lead: the Plan page of the Account this person owns, else the
 * first they help run. Someone who runs no Account starts at the start page.
 */
export function PlanRedirect() {
  const accounts = useQuery(accountsQuery);
  if (accounts.isPending) return null;
  const list = accounts.data?.accounts ?? [];
  const account = list.find((a) => a.role === "owner") ?? list[0];
  if (!account) return <Navigate to="/" replace />;
  return <Navigate to="/a/$accountId/plan" params={{ accountId: account.accountId }} replace />;
}

/**
 * The Account's plan (docs/adr/0054): this month's emails against its allowance, as a bar, and
 * what else the plan includes. Livery is free (docs/adr/0124): nothing here is paid for.
 */
export function AccountPlanPage() {
  const { accountId } = shellRoute.useParams();
  const accounts = useQuery(accountsQuery);
  const accountName = accounts.data?.accounts.find((a) => a.accountId === accountId)?.name ?? "";
  const plan = useQuery(accountPlanQuery(accountId));

  return (
    <div className="flex max-w-3xl flex-col">
      <div className="mb-6">
        <h1 className="mb-1.5 text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
          Plan
        </h1>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The emails Livery sends for {accountName || "this account"} each month, and what its plan
          includes.
        </p>
      </div>
      {plan.error && (
        <p role="alert" className="text-sm text-destructive">
          {plan.error.message}
        </p>
      )}
      {plan.data && <PlanDetails plan={plan.data} />}
    </div>
  );
}

function PlanDetails({ plan }: { plan: AccountPlan }) {
  const { monthlyAllowance, dailyCap, workspaces } = plan.plan;
  const developer = useDeveloperDetails();
  const sent = plan.thisMonth.sent;
  const share = Math.min(1, sent / monthlyAllowance);
  const resets = DAY.format(new Date(plan.thisMonth.resetsAt));
  const tone =
    plan.notice === "allowance_reached"
      ? "bg-destructive"
      : plan.notice === "near_allowance"
        ? "bg-warning"
        : "bg-primary";

  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby="plan-usage"
        className="rounded-lg border bg-background p-5 shadow-xs"
      >
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="plan-usage" className="text-sm font-medium">
            {planName(plan.plan.name)} plan
          </h2>
          <p className="text-xs text-muted-foreground">Starts over on {resets}</p>
        </div>
        <p className="mb-3 text-sm">
          <span className="text-2xl font-semibold tracking-tight tabular-nums">{amount(sent)}</span>
          <span className="text-muted-foreground">
            {" "}
            of {amount(monthlyAllowance)} emails sent this month
          </span>{" "}
          <InfoTip about="Emails sent this month">
            {developer
              ? "Only emails Livery sends for you count. Emails through your own email provider, emails your app sends itself, and test emails don't."
              : "Only emails Livery sends for you count. Emails through your own email provider and test emails don't."}
          </InfoTip>
        </p>
        <div
          role="meter"
          aria-label="Emails sent this month"
          aria-valuemin={0}
          aria-valuemax={monthlyAllowance}
          aria-valuenow={Math.min(sent, monthlyAllowance)}
          aria-valuetext={`${amount(sent)} of ${amount(monthlyAllowance)}`}
          className="h-2 overflow-hidden rounded-full bg-muted"
        >
          <div
            className={cn("h-full rounded-full transition-[width] duration-500", tone)}
            style={{ width: `${String(share * 100)}%` }}
          />
        </div>
        {plan.notice && (
          <p
            role="status"
            className={cn(
              "mt-4 text-sm",
              plan.notice === "allowance_reached" ? "text-destructive" : "text-warning",
            )}
          >
            {plan.notice === "allowance_reached"
              ? `This month's ${amount(monthlyAllowance)} emails are used up. Emails Livery sends for you are refused until ${resets}.`
              : `You've used ${String(Math.floor(share * 100))}% of this month's emails. Once you reach ${amount(monthlyAllowance)}, emails Livery sends for you stop until ${resets}.`}
          </p>
        )}
      </section>

      <dl className="grid gap-px overflow-hidden rounded-lg border bg-border shadow-xs sm:grid-cols-2">
        <Fact
          term="Each day"
          value={`Up to ${amount(dailyCap)} emails`}
          detail={`${amount(plan.today.sent)} sent today`}
        />
        <Fact
          term="Workspaces"
          value={`${amount(plan.workspaces)} of ${amount(workspaces)}`}
          detail={
            plan.workspaces >= workspaces
              ? "You can't add another on this plan"
              : `${amount(workspaces - plan.workspaces)} more you can add`
          }
        />
        <Fact
          term="Emails"
          value={amount(plan.templates)}
          detail={
            plan.plan.templates === null
              ? "No limit on this plan"
              : `Up to ${amount(plan.plan.templates)} in each workspace`
          }
          tip="Each workspace's own emails count in that workspace, and common emails among themselves. A workspace's copy of a common email doesn't count."
        />
        <Fact
          term="Editors"
          value={amount(plan.editors)}
          detail={
            plan.plan.editors === null
              ? "No limit on this plan"
              : `Up to ${amount(plan.plan.editors)}`
          }
          tip="Account owners and admins, Managers and Editors count once each, however many workspaces they're in, and so do invitations to be one. Viewers don't."
        />
      </dl>

      <section aria-labelledby="plan-free" className="flex flex-col gap-2">
        <h2 id="plan-free" className="text-sm font-medium">
          Livery is free and open source
        </h2>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Nothing here is paid for. Need more workspaces, emails or sends?{" "}
          <a
            href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("More room on Livery")}`}
            className={LINK}
          >
            Write to us
          </a>
          , or{" "}
          <a href={GITHUB} className={LINK}>
            run Livery yourself
          </a>{" "}
          with no limits. If it helps you, a star on GitHub helps us.
        </p>
      </section>
    </div>
  );
}

const LINK =
  "font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current";

function Fact({
  term,
  value,
  detail,
  tip,
}: {
  term: string;
  value: string;
  detail: string;
  /** What counts, behind an ⓘ beside the term. */
  tip?: string;
}) {
  return (
    <div className="flex flex-col gap-0.5 bg-background px-5 py-4">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {term}
        {tip && <InfoTip about={term}>{tip}</InfoTip>}
      </dt>
      <dd className="text-sm font-medium tabular-nums">{value}</dd>
      <dd className="text-xs text-muted-foreground">{detail}</dd>
    </div>
  );
}
