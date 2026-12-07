import { useMutation, useQuery } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label } from "@/components/ui/input";
import { api, call } from "../api.ts";
import { accountsQuery, accountWorkspacesQuery } from "../data.ts";
import { queries } from "../queries.tsx";
import { PageTitle, useAccountName } from "./account-area.tsx";

const route = getRouteApi("/_signedIn/a/$accountId/settings");

/**
 * The Account's Settings, for its Owners: its name, and deleting the Account, behind its name
 * typed as a confirmation (docs/adr/0075).
 */
export function AccountSettingsPage() {
  const { accountId } = route.useParams();
  const name = useAccountName(accountId);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageTitle
        className="mb-0"
        title="Settings"
        intro={`Settings for ${name}, which only its owners see.`}
      />
      {name && <RenameAccount accountId={accountId} name={name} />}
      <DeleteAccount accountId={accountId} name={name} />
    </div>
  );
}

/** The Account's name, as its area, its people's invitations and Livery's emails show it. */
function RenameAccount({ accountId, name }: { accountId: string; name: string }) {
  const id = useId();
  const [value, setValue] = useState(name);
  const [saved, setSaved] = useState(false);
  const rename = useMutation({
    mutationFn: () =>
      call(api().v1.accounts[":accountId"].$patch({ param: { accountId }, json: { name: value } })),
    onSuccess: async () => {
      setSaved(true);
      await queries.invalidateQueries(accountsQuery);
    },
  });
  const changed = value.trim() !== "" && value.trim() !== name;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (changed) rename.mutate();
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-lg border bg-background p-4 shadow-xs sm:p-5"
    >
      <div className="flex items-center gap-1.5">
        <h2 id={`${id}-title`} className="font-semibold">
          Account name
        </h2>
        <InfoTip about="Account name">
          What everyone in the account sees, and what invitations from it say.
        </InfoTip>
      </div>
      <form onSubmit={submit} aria-label="Rename the account" className="mt-3 flex flex-col gap-2">
        <Label htmlFor={`${id}-name`} className="sr-only">
          Account name
        </Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id={`${id}-name`}
            value={value}
            maxLength={100}
            onChange={(event) => {
              setValue(event.target.value);
              setSaved(false);
            }}
            className="sm:max-w-sm"
          />
          <Button type="submit" disabled={!changed || rename.isPending}>
            {rename.isPending ? "Saving…" : "Rename"}
          </Button>
        </div>
        {saved && !changed && (
          <p role="status" className="text-sm text-success">
            Renamed.
          </p>
        )}
        {rename.error && (
          <p role="alert" className="text-sm text-destructive">
            {rename.error.message}
          </p>
        )}
      </form>
    </section>
  );
}

function DeleteAccount({ accountId, name }: { accountId: string; name: string }) {
  const id = useId();
  const navigate = useNavigate();
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  const count = workspaces.data?.workspaces.length;
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const matches = typed.trim() === name.trim() && name.trim() !== "";
  const remove = useMutation({
    mutationFn: () =>
      call(
        api().v1.accounts[":accountId"].$delete({ param: { accountId }, json: { name: typed } }),
      ),
    onSuccess: async () => {
      // Nothing of the Account is left to show: everything is read again from the start page.
      queries.clear();
      await navigate({ to: "/", replace: true });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (matches) remove.mutate();
  }

  const what =
    count === undefined
      ? "every workspace in it"
      : count === 0
        ? "it"
        : count === 1
          ? "its workspace"
          : `all ${String(count)} of its workspaces`;

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-lg border border-destructive/30 bg-background"
    >
      <div className="flex flex-wrap items-start gap-4 p-4 sm:p-5">
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-title`} className="font-semibold">
            Delete this account
          </h2>
          <p className="mt-1 max-w-[60ch] text-sm text-muted-foreground">
            Deletes {name} and {what}: every email, Brand, key and record of what was sent. Everyone
            who works in them loses their place there, but keeps their Livery sign-in. This can't be
            undone.
          </p>
        </div>
        {!confirming && (
          <Button variant="destructive" onClick={() => setConfirming(true)}>
            Delete account…
          </Button>
        )}
      </div>
      {confirming && (
        <form
          onSubmit={submit}
          aria-label="Delete this account"
          className="flex flex-col gap-3 border-t border-destructive/20 bg-destructive/[0.03] p-4 sm:p-5"
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-name`}>
              Type <span className="font-semibold">{name}</span> to confirm
            </Label>
            <Input
              id={`${id}-name`}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
          {remove.error && (
            <p role="alert" className="text-sm text-destructive">
              {remove.error.message}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" disabled={!matches || remove.isPending}>
              {remove.isPending ? "Deleting…" : `Delete ${name}`}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setConfirming(false);
                setTyped("");
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
