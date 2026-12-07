import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { InfoTip } from "@/components/ui/info-tip";
import { Label, Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatAgo, formatMoment } from "../dates.ts";
import { alertsQuery, templatesQuery } from "../data.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import { rememberVisit } from "./alerts-visit.ts";
import { useEmailNames } from "./check-list.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/alerts");

/**
 * What each error an SDK reports means for whoever sends the emails, in plain words: the
 * developers' version (`ERRORS`) shows with developer details on.
 */
const PLAIN_ERRORS: Record<string, string> = {
  RenderLimitError:
    "Part of this email took too much work to make, so it wasn't sent. Ask your developers to look at it.",
  MissingEntryError:
    "Your app asked for an email that isn't published (or has no text yet). Ask your developers to check its name.",
  NoBundleError:
    "Your app couldn't load your published emails, so it sent nothing. Ask your developers to check its setup.",
  BundleRejectedError:
    "Your app didn't trust the published emails it received, so it sent nothing. Ask your developers to check its keys.",
};

/** What each error an SDK reports means, and what to do about it, for developers. */
const ERRORS: Record<string, string> = {
  RenderLimitError:
    "A Slot ran past a render limit (a loop or output too large), so the render failed. Simplify the Liquid.",
  MissingEntryError:
    "The bundle has no such Template, or no en-US email for it. Push the Template, or check its key in the app.",
  NoBundleError:
    "The SDK had no usable bundle loaded, so it sent nothing. Check its send key and that a Version is published.",
  BundleRejectedError:
    "The SDK refused a bundle whose signature or Workspace didn't match. Check the SDK's key and publicKeys.",
};

/**
 * What SDKs report when a render fails, per Template, Version and error class, with no recipient
 * data.
 */
export function AlertsPage() {
  const { workspaceId } = route.useParams();
  const [template, setTemplate] = useState("");
  const alerts = useQuery(alertsQuery(workspaceId, template));
  // Every alert, for the filter: an SDK may report a Template the Workspace lacks.
  const every = useQuery(alertsQuery(workspaceId, ""));
  const templates = useQuery(templatesQuery(workspaceId));
  const list = alerts.data?.alerts ?? [];
  const reported = every.data?.alerts ?? [];
  const templateOptions = [
    ...new Set([
      ...(templates.data?.templates.map(({ key }) => key) ?? []),
      ...reported.map((a) => a.template),
    ]),
  ].toSorted();
  // Opening the page counts as seeing what's here.
  useEffect(() => () => rememberVisit(workspaceId), [workspaceId]);
  useEffect(() => {
    if (alerts.isSuccess) rememberVisit(workspaceId);
  }, [alerts.isSuccess, alerts.dataUpdatedAt, workspaceId]);
  const developer = useDeveloperDetails();
  const errors = developer ? ERRORS : PLAIN_ERRORS;
  const nameOf = useEmailNames(workspaceId);

  return (
    <div className="max-w-5xl">
      <div className="mb-1.5 flex items-center gap-2.5">
        <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">Alerts</h1>
        <InfoTip about="Alerts">
          Nothing about the recipients is kept. Fix the email, then publish: the alert stops once
          the fix is live.
        </InfoTip>
      </div>
      <p className="mb-6 max-w-[68ch] text-sm text-muted-foreground">
        Problems with emails already going out: what your app reported while sending
        {developer ? " (from its SDKs)" : ""}.
      </p>
      <div className="mb-4 flex flex-wrap gap-4">
        <div className="flex w-56 flex-col gap-1">
          <Label htmlFor="alerts-template">Email</Label>
          <Select
            id="alerts-template"
            // Template keys are code, shown only to developers; the rest read their names.
            className={cn(template && developer && "font-mono text-[0.8125rem]")}
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
          >
            <option value="" className="font-sans">
              Every email
            </option>
            {templateOptions.map((key) => (
              <option key={key} value={key} className={cn(developer && "font-mono")}>
                {developer ? key : nameOf(key)}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {alerts.error && (
        <p role="alert" className="text-sm text-destructive">
          Couldn't load alerts: {alerts.error.message}
        </p>
      )}
      {alerts.isSuccess && list.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          No alerts{template ? " for this email" : ""}. If your app has trouble making an email, it
          shows here.
        </p>
      ) : (
        <ul aria-label="Alerts" className="flex flex-col divide-y rounded-md border">
          {list.map((alert) => {
            const known = templates.data?.templates.some((t) => t.key === alert.template);
            return (
              <li
                key={`${alert.template} ${String(alert.version)} ${alert.errorClass}`}
                className="flex flex-col gap-1 px-4 py-3 text-sm"
              >
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-medium">
                    {known ? (
                      <Link
                        to="/w/$workspaceId/templates/$key"
                        params={{ workspaceId, key: alert.template }}
                        className={cn(
                          "text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current",
                          developer && "font-mono text-[0.8125rem]",
                        )}
                      >
                        {developer ? alert.template : nameOf(alert.template)}
                      </Link>
                    ) : (
                      <span className={cn(developer && "font-mono text-[0.8125rem]")}>
                        {developer ? alert.template : nameOf(alert.template)}
                      </span>
                    )}
                  </span>
                  <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                    {alert.count} {alert.count === 1 ? "time" : "times"} · last{" "}
                    <time dateTime={alert.lastSeenAt} title={formatMoment(alert.lastSeenAt)}>
                      {formatAgo(alert.lastSeenAt)}
                    </time>
                  </span>
                </div>
                <p className="text-muted-foreground">
                  {errors[alert.errorClass] ??
                    (developer
                      ? "The render failed with an error the SDK reported."
                      : "The email couldn't be made as published. Ask your developers to look at it.")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {developer && (
                    <>
                      <code className="bg-transparent px-0">{alert.errorClass}</code> ·{" "}
                    </>
                  )}
                  {alert.version === null
                    ? "no Version loaded"
                    : `Version ${String(alert.version)}`}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
