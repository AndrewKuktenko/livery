import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { accountPlanQuery, workspacesQuery } from "../data.ts";

// The plan's notice, which every page's frame shows: apart from the Plan page, so that page
// loads only when it's opened.

/** A day as the plan says it: "March 1". */
export const DAY = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

/**
 * The in-app notice inside a Workspace, for its Account's Owner, who'd otherwise see it only in
 * the Account area (docs/adr/0054).
 */
export function WorkspacePlanNotice({ workspaceId }: { workspaceId: string }) {
  const here = useQuery(workspacesQuery).data?.workspaces.find(
    (workspace) => workspace.workspaceId === workspaceId,
  );
  if (here?.accountRole !== "owner") return null;
  return <PlanNoticeBar accountId={here.accountId} />;
}

/**
 * The in-app notice: on every Account page but Plan, and in its Workspaces for its Owner, once
 * this month's emails reach 80% of the plan's allowance.
 */
export function PlanNoticeBar({ accountId }: { accountId: string }) {
  const plan = useQuery(accountPlanQuery(accountId));
  const notice = plan.data?.notice;
  if (!plan.data || !notice) return null;
  const resets = DAY.format(new Date(plan.data.thisMonth.resetsAt));
  const used = Math.floor((plan.data.thisMonth.sent / plan.data.plan.monthlyAllowance) * 100);
  return (
    <div
      role="status"
      className={cn(
        "mb-6 flex max-w-3xl flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-4 py-2.5 text-sm",
        notice === "allowance_reached"
          ? "border-destructive/40 bg-destructive/5"
          : "border-warning/40 bg-warning/5",
      )}
    >
      <span className="min-w-0 flex-1">
        {notice === "allowance_reached"
          ? `This month's emails are used up. Livery sends again on ${resets}.`
          : `You've used ${String(used)}% of this month's emails.`}
      </span>
      <Link
        to="/a/$accountId/plan"
        params={{ accountId }}
        className="shrink-0 font-medium text-primary underline decoration-current/45 underline-offset-4 outline-none hover:decoration-current focus-visible:ring-3 focus-visible:ring-ring/70"
      >
        See your plan
      </Link>
    </div>
  );
}
