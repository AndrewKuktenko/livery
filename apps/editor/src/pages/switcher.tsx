import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { BuildingIcon, CheckIcon, ChevronDownIcon, PlusIcon, SearchIcon } from "@/components/icons";
import { MenuItem, onMenuKeys, POPOVER_PANEL, usePopover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { accountsQuery, workspacesQuery } from "../data.ts";

/** With more workspaces than this, the switcher gets a search box. */
const SEARCH_FROM = 8;

/** Where the switcher is: one Workspace, or an Account's own area. */
export type SwitcherPlace = { workspaceId: string } | { accountId: string };

/**
 * The switcher at the top of every page: moves between the Account area and the Workspaces. Only
 * an Account's Owners and Admins see its Account, and "New workspace"; someone who works in one
 * Workspace only has nothing to switch to, and sees just its name.
 */
export function Switcher({ place, className }: { place: SwitcherPlace; className?: string }) {
  const navigate = useNavigate();
  const accounts = useQuery(accountsQuery);
  const workspaces = useQuery(workspacesQuery);
  const { open, close, triggerProps, panelProps } = usePopover({ align: "start" });
  const [search, setSearch] = useState("");
  const searchable = (workspaces.data?.workspaces.length ?? 0) > SEARCH_FROM;
  useEffect(() => {
    if (!open) {
      setSearch("");
      return;
    }
    const panel = panelProps.ref.current;
    (
      (searchable ? panel?.querySelector<HTMLElement>('input[type="search"]') : null) ??
      panel?.querySelector<HTMLElement>('[aria-current="true"]') ??
      panel?.querySelector<HTMLElement>('[role^="menuitem"]')
    )?.focus();
  }, [open]);

  const accountList = accounts.data?.accounts ?? [];
  const workspaceList = workspaces.data?.workspaces ?? [];
  const current =
    "accountId" in place
      ? accountList.find((a) => a.accountId === place.accountId)?.name
      : workspaceList.find((w) => w.workspaceId === place.workspaceId)?.name;
  const where = "accountId" in place ? "Account" : "Workspace";
  const name = current ?? "";
  const nothingElse = accountList.length === 0 && workspaceList.length <= 1;

  if (nothingElse) {
    return (
      <span className={cn("min-w-0 truncate px-2 text-sm font-semibold", className)}>{name}</span>
    );
  }

  const go = (to: () => Promise<void>) => {
    close();
    void to();
  };
  // A new Workspace goes in the Account the person is in, or their first.
  const newIn =
    ("accountId" in place && place.accountId) ||
    workspaceList.find((w) => "workspaceId" in place && w.workspaceId === place.workspaceId)
      ?.accountId;
  const target =
    accountList.find((a) => a.accountId === newIn)?.accountId ?? accountList[0]?.accountId;
  // Someone who signed up to join another's Workspace owns an Account with nothing in it yet:
  // it isn't listed (there's nothing to see there) until they make their own workspace.
  const hasWorkspaces = (accountId: string) => workspaceList.some((w) => w.accountId === accountId);
  const shownAccounts = accountList.filter(
    (a) => hasWorkspaces(a.accountId) || ("accountId" in place && place.accountId === a.accountId),
  );
  const ownWorkspace = target !== undefined && !hasWorkspaces(target);
  const wanted = search.trim().toLowerCase();
  const found = wanted
    ? workspaceList.filter((workspace) => workspace.name.toLowerCase().includes(wanted))
    : workspaceList;

  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        aria-label={`${where}: ${name}. Switch`}
        title={name}
        {...triggerProps}
        className={cn(
          "relative inline-flex h-8 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-sm font-semibold outline-none pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1.5 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/70 aria-expanded:bg-muted",
          className,
        )}
      >
        {"accountId" in place && <BuildingIcon aria-hidden className="text-muted-foreground" />}
        <span className="min-w-0 truncate">{name}</span>
        <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
      <div
        {...panelProps}
        role="menu"
        aria-label="Switch"
        onKeyDown={(event) => {
          // Home and End move within what's typed; the arrows still reach the list.
          const typing = event.target instanceof HTMLInputElement;
          if (typing && (event.key === "Home" || event.key === "End")) return;
          onMenuKeys(event);
        }}
        className={cn(POPOVER_PANEL, "w-72")}
      >
        {open && (
          // The list scrolls between the search box and "New workspace", which both stay put.
          <div className="flex max-h-[min(32rem,70vh)] flex-col">
            {searchable && (
              <label className="relative mb-1 block shrink-0">
                <span className="sr-only">Find a workspace</span>
                <SearchIcon
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  type="search"
                  value={search}
                  placeholder="Find a workspace"
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    // Enter opens the one that's left, or the first of several.
                    if (event.key !== "Enter" || !wanted || !found[0]) return;
                    const first = found[0];
                    go(() =>
                      navigate({
                        to: "/w/$workspaceId",
                        params: { workspaceId: first.workspaceId },
                      }),
                    );
                  }}
                  className="h-8 w-full rounded-md border border-field bg-background pr-2 pl-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/70 [&::-webkit-search-cancel-button]:hidden"
                />
              </label>
            )}
            <div className="flex min-h-0 flex-col overflow-y-auto">
              {shownAccounts.length > 0 && !wanted && (
                <>
                  <p className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
                    {shownAccounts.length === 1 ? "Account" : "Accounts"}
                  </p>
                  {shownAccounts.map((account) => (
                    <Choice
                      key={account.accountId}
                      current={"accountId" in place && place.accountId === account.accountId}
                      icon={<BuildingIcon />}
                      hint="Every workspace and person"
                      onSelect={() =>
                        go(() =>
                          navigate({
                            to: "/a/$accountId",
                            params: { accountId: account.accountId },
                          }),
                        )
                      }
                    >
                      {account.name}
                    </Choice>
                  ))}
                  <div role="separator" className="my-1 h-px bg-border" />
                </>
              )}
              <p className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
                Workspaces
              </p>
              {found.length === 0 && (
                <p role="status" className="px-2.5 py-2 text-sm text-muted-foreground">
                  No workspace called “{search.trim()}”.
                </p>
              )}
              {found.map((workspace) => (
                <Choice
                  key={workspace.workspaceId}
                  current={"workspaceId" in place && place.workspaceId === workspace.workspaceId}
                  onSelect={() =>
                    go(() =>
                      navigate({
                        to: "/w/$workspaceId",
                        params: { workspaceId: workspace.workspaceId },
                      }),
                    )
                  }
                >
                  {workspace.name}
                </Choice>
              ))}
            </div>
            {target && (
              <div className="shrink-0">
                <div role="separator" className="my-1 h-px bg-border" />
                <MenuItem
                  icon={<PlusIcon />}
                  onSelect={() =>
                    go(() =>
                      navigate({
                        to: "/a/$accountId",
                        params: { accountId: target },
                        search: { new: "1" },
                      }),
                    )
                  }
                >
                  {ownWorkspace ? "Make your own workspace" : "New workspace"}
                </MenuItem>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/** One place to switch to, ticked when it's where you are. */
function Choice({
  current,
  icon,
  hint,
  children,
  onSelect,
}: {
  current: boolean;
  icon?: React.ReactNode;
  hint?: string;
  children: React.ReactNode;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={current}
      aria-current={current}
      onClick={onSelect}
      className="flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-1.5 text-left outline-none hover:bg-muted pointer-coarse:py-3 focus-visible:bg-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
    >
      <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center text-muted-foreground">
        {current ? <CheckIcon /> : icon}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className={cn("truncate", current && "font-medium")}>{children}</span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </span>
    </button>
  );
}
