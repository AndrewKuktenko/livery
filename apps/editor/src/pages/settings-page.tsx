import { getRouteApi } from "@tanstack/react-router";
import { TimeZoneSetting } from "./theme-page.tsx";

const route = getRouteApi("/_signedIn/w/$workspaceId/settings");

/** Settings › Developer › Advanced: the time zone dates in emails show in. */
export function SettingsPage() {
  const { workspaceId } = route.useParams();
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <div>
        <h1 className="mb-1.5 text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]">
          Advanced
        </h1>
        <p className="text-sm text-muted-foreground">Settings most workspaces leave as they are.</p>
      </div>
      <section
        aria-labelledby={`${workspaceId}-dates`}
        className="flex flex-col gap-3 border-t pt-6"
      >
        <h2 id={`${workspaceId}-dates`} className="font-semibold">
          Dates
        </h2>
        <TimeZoneSetting workspaceId={workspaceId} />
      </section>
    </div>
  );
}
