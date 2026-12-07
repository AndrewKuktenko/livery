import {
  ACCOUNT_FIELD_KEY_MAX,
  accountFieldExampleProblem,
  DETAIL_TYPES,
  EMAIL_DETAIL_TYPE_NAMES,
  EMAIL_DETAIL_TYPES,
  emailDetailExampleProblem,
  type AccountField,
  type DetailField,
  type DetailType,
  type EmailDetailType,
} from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { MoreIcon, PlusIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label, Select } from "@/components/ui/input";
import { Menu, MenuItem } from "@/components/ui/popover";
import { api, call } from "../api.ts";
import { accountWorkspacesQuery, queryKeys } from "../data.ts";
import { useDeveloperDetails } from "../developer-mode.ts";
import { queries } from "../queries.tsx";
import { PageTitle, useAccountName } from "./account-area.tsx";

const route = getRouteApi("/_signedIn/a/$accountId/fields");

/** What each of a Workspace's field types is called: an email's field types' names, and its own. */
const FILLED_TYPE_NAMES: Record<DetailType, string> = {
  ...EMAIL_DETAIL_TYPE_NAMES,
  phone: "Phone number",
  email: "Email address",
};

/** How an example is typed, by type. */
const EXAMPLE_INPUTS: Record<EmailDetailType, ComponentProps<"input">> = {
  text: {},
  number: { inputMode: "decimal", placeholder: "For example: 42" },
  date: { type: "date" },
  link: { inputMode: "url", placeholder: "For example: https://example.com" },
};

const EXAMPLE_PLACEHOLDERS: Record<EmailDetailType, string> = {
  text: "For example: Ada",
  number: "For example: 42",
  date: "",
  link: "For example: https://example.com",
};

/** An example kept across a change of type only while it still fits the new one. */
function exampleFor(type: EmailDetailType, example: string): string {
  return emailDetailExampleProblem({ key: "", name: "", type, example }) ? "" : example;
}

/**
 * Account › Fields: the two kinds of field an Account defines. What its app sends with each
 * email, which every email of every workspace can use, and what each workspace fills in, such as
 * App name, which every workspace answers for itself. For the Account's Owners and Admins, like
 * the rest of the Account area.
 */
export function AccountFieldsPage() {
  const { accountId } = route.useParams();
  const accountName = useAccountName(accountId);
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageTitle
        className="-mb-2"
        title="Fields"
        intro={`What ${accountName}'s emails can show beyond their own text.`}
        tip={
          <>
            To put a field in an email, use <span className="font-medium">Insert a field</span> in
            its text. A value your app sends comes with each email; a value each workspace fills in
            is written once on that workspace's Settings › Fields.
          </>
        }
      />
      <SentSection accountId={accountId} />
      <FilledSection accountId={accountId} />
    </div>
  );
}

/** A section's heading with its help, its "Add a field" button and what goes under them. */
function Section({
  title,
  tip,
  action,
  children,
}: {
  title: string;
  tip: ReactNode;
  action: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 id={`${id}-title`} className="text-base font-semibold">
            {title}
          </h2>
          <InfoTip about={title}>{tip}</InfoTip>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function AddButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick}>
      <PlusIcon className="size-3.5" />
      Add a field
    </Button>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** One field's row: what it is called, its type and example, a key for developers, and its ⋯ menu. */
function Row({
  name,
  type,
  example,
  code,
  menu,
}: {
  name: string;
  type: string;
  example?: string;
  code?: string;
  menu: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {type}
          {example ? ` · ${example}` : ""}
        </span>
      </div>
      {code && (
        <code className="shrink-0 font-mono text-[0.6875rem] text-muted-foreground">{code}</code>
      )}
      {menu}
    </li>
  );
}

// ------------------------------------------------------------------------------------------
// "Sent by your app with each email"
// ------------------------------------------------------------------------------------------

function SentSection({ accountId }: { accountId: string }) {
  const developer = useDeveloperDetails();
  const fields = useQuery({
    queryKey: queryKeys.accountSentFields(accountId),
    queryFn: () =>
      call(api().v1.accounts[":accountId"].fields.$get({ param: { accountId } })).then(
        (body) => body.fields,
      ),
  });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<AccountField>();
  const [removing, setRemoving] = useState<AccountField>();
  const list = fields.data ?? [];
  return (
    <Section
      title="Sent by your app with each email"
      tip="Values your app sends with each email, such as a resident's name or a move-out date. Every email in every workspace can use them from Insert a field, with the example shown until your app sends the real one."
      action={!adding && <AddButton onClick={() => setAdding(true)} />}
    >
      {adding && <AddSent accountId={accountId} onClose={() => setAdding(false)} />}
      {fields.error && (
        <p role="alert" className="text-sm text-destructive">
          Couldn't load the fields: {fields.error.message}
        </p>
      )}
      {fields.isSuccess && list.length === 0 && !adding && (
        <Empty>No fields yet. Add one for each value your app sends with an email.</Empty>
      )}
      {list.length > 0 && (
        <ul
          aria-label="Fields sent by your app"
          className="flex flex-col divide-y rounded-lg border bg-background shadow-xs"
        >
          {list.map((field) => (
            <Row
              key={field.key}
              name={field.name}
              type={EMAIL_DETAIL_TYPE_NAMES[field.type]}
              example={field.example}
              code={developer ? field.key : undefined}
              menu={
                <Menu label={`More for ${field.name}`} trigger={<MoreIcon />}>
                  {(close) => (
                    <>
                      <MenuItem
                        onSelect={() => {
                          close();
                          setEditing(field);
                        }}
                      >
                        Edit
                      </MenuItem>
                      <MenuItem
                        tone="destructive"
                        onSelect={() => {
                          close();
                          setRemoving(field);
                        }}
                      >
                        Remove this field
                      </MenuItem>
                    </>
                  )}
                </Menu>
              }
            />
          ))}
        </ul>
      )}
      <EditSent accountId={accountId} field={editing} onClose={() => setEditing(undefined)} />
      <RemoveSent accountId={accountId} field={removing} onClose={() => setRemoving(undefined)} />
    </Section>
  );
}

async function refreshSent(accountId: string): Promise<void> {
  await Promise.all([
    queries.invalidateQueries({ queryKey: queryKeys.accountSentFields(accountId) }),
    // Every Workspace's menu of fields reads them, and the previews show their examples.
    queries.invalidateQueries({ queryKey: queryKeys.everyAccountFields() }),
    queries.invalidateQueries({ queryKey: ["preview"] }),
  ]);
}

/** A field's example input, with why it can't be saved (`problem`) under it. */
function ExampleInput({
  id,
  type,
  value,
  problem,
  onChange,
}: {
  id: string;
  type: EmailDetailType;
  value: string;
  problem: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <>
      <Input
        id={id}
        {...EXAMPLE_INPUTS[type]}
        placeholder={EXAMPLE_INPUTS[type].placeholder ?? EXAMPLE_PLACEHOLDERS[type]}
        maxLength={500}
        required={type !== "text"}
        aria-invalid={problem !== undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {problem && (
        <p id={`${id}-problem`} className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </>
  );
}

function TypeSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: EmailDetailType;
  onChange: (value: EmailDetailType) => void;
}) {
  return (
    <Select
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value as EmailDetailType)}
    >
      {EMAIL_DETAIL_TYPES.map((option) => (
        <option key={option} value={option}>
          {EMAIL_DETAIL_TYPE_NAMES[option]}
        </option>
      ))}
    </Select>
  );
}

function AddSent({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const id = useId();
  const developer = useDeveloperDetails();
  const [name, setName] = useState("");
  const [type, setType] = useState<EmailDetailType>("text");
  const [example, setExample] = useState("");
  const [key, setKey] = useState("");
  // A number, date or link needs an example; said once a name or an example is typed.
  const problem = accountFieldExampleProblem({ type, example });
  const add = useMutation({
    mutationFn: () =>
      call(
        api().v1.accounts[":accountId"].fields.$post({
          param: { accountId },
          json: {
            name: name.trim(),
            type,
            example,
            ...(developer && key.trim() ? { key: key.trim() } : {}),
          },
        }),
      ),
    onSuccess: async () => {
      await refreshSent(accountId);
      onClose();
    },
  });
  return (
    <form
      aria-label="Add a field"
      className="flex flex-col gap-3 rounded-lg border border-dashed p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() && !problem) add.mutate();
      }}
    >
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-48 flex-1 flex-col gap-1.5">
          <Label htmlFor={`${id}-name`}>Field name</Label>
          <Input
            id={`${id}-name`}
            autoFocus
            required
            maxLength={60}
            placeholder="For example: Move-out date"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="flex w-40 flex-col gap-1.5">
          <Label htmlFor={`${id}-type`}>Type</Label>
          <TypeSelect
            id={`${id}-type`}
            value={type}
            onChange={(next) => {
              setType(next);
              setExample(exampleFor(next, example));
            }}
          />
        </div>
        <div className="flex min-w-40 flex-1 flex-col gap-1.5">
          <Label htmlFor={`${id}-example`}>Example</Label>
          <ExampleInput
            id={`${id}-example`}
            type={type}
            value={example}
            problem={name.trim() || example ? problem : undefined}
            onChange={setExample}
          />
        </div>
      </div>
      {developer && (
        <div className="flex max-w-xs flex-col gap-1.5">
          <Label htmlFor={`${id}-key`}>Key for developers</Label>
          <Input
            id={`${id}-key`}
            maxLength={ACCOUNT_FIELD_KEY_MAX}
            className="font-mono"
            placeholder="move_out_date"
            value={key}
            onChange={(event) => setKey(event.target.value)}
          />
        </div>
      )}
      {add.error && (
        <p role="alert" className="text-sm text-destructive">
          {add.error.message}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={!name.trim() || problem !== undefined || add.isPending}>
          Add field
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** A field's name and example, and its type while no email uses it (the API says when one does). */
function EditSent({
  accountId,
  field,
  onClose,
}: {
  accountId: string;
  field: AccountField | undefined;
  onClose: () => void;
}) {
  // The form starts again from each field it opens on.
  return (
    <Dialog
      open={field !== undefined}
      onClose={onClose}
      title={field?.name ?? "Field"}
      description="Emails keep using it under its new name."
    >
      {field && (
        <EditSentForm key={field.key} accountId={accountId} field={field} onClose={onClose} />
      )}
    </Dialog>
  );
}

function EditSentForm({
  accountId,
  field,
  onClose,
}: {
  accountId: string;
  field: AccountField;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(field.name);
  const [type, setType] = useState(field.type);
  const [example, setExample] = useState(field.example);
  // As the API has it: a rename alone keeps the example it has.
  const changesExample = type !== field.type || example !== field.example;
  const problem = changesExample ? accountFieldExampleProblem({ type, example }) : undefined;
  const save = useMutation({
    mutationFn: () =>
      call(
        api().v1.accounts[":accountId"].fields[":key"].$patch({
          param: { accountId, key: field.key },
          json: {
            name: name.trim(),
            ...(example !== field.example ? { example } : {}),
            ...(type !== field.type ? { type } : {}),
          },
        }),
      ),
    onSuccess: async () => {
      await refreshSent(accountId);
      onClose();
    },
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() && !problem) save.mutate();
      }}
    >
      <DialogBody>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-name`}>Field name</Label>
            <Input
              id={`${id}-name`}
              required
              maxLength={60}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-type`}>Type</Label>
            <TypeSelect
              id={`${id}-type`}
              value={type}
              onChange={(next) => {
                setType(next);
                setExample(exampleFor(next, example));
              }}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-example`}>Example</Label>
            <ExampleInput
              id={`${id}-example`}
              type={type}
              value={example}
              problem={problem}
              onChange={setExample}
            />
          </div>
          {save.error && (
            <p role="alert" className="text-sm text-destructive">
              {save.error.message}
            </p>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!name.trim() || problem !== undefined || save.isPending}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Removing a field: refused, in the API's words naming the emails, while anything uses it. */
function RemoveSent({
  accountId,
  field,
  onClose,
}: {
  accountId: string;
  field: AccountField | undefined;
  onClose: () => void;
}) {
  const remove = useMutation({
    mutationFn: (key: string) =>
      call(api().v1.accounts[":accountId"].fields[":key"].$delete({ param: { accountId, key } })),
    onSuccess: async () => {
      await refreshSent(accountId);
      onClose();
    },
  });
  const close = () => {
    remove.reset();
    onClose();
  };
  return (
    <Dialog
      open={field !== undefined}
      onClose={close}
      title={`Remove “${field?.name ?? ""}”?`}
      description="You can't remove it while it's in use. If it is, you'll see where."
    >
      <DialogBody>
        <p className="text-sm">Your app can stop sending it once no email uses it.</p>
        {remove.error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {remove.error.message}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          disabled={remove.isPending}
          onClick={() => field && remove.mutate(field.key)}
        >
          Remove field
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

// ------------------------------------------------------------------------------------------
// "Filled in by each workspace"
// ------------------------------------------------------------------------------------------

/**
 * The fields the Account added to every Workspace's fields (App name, Office hours), which each
 * Workspace fills in on its own Settings › Fields.
 */
function FilledSection({ accountId }: { accountId: string }) {
  const workspaces = useQuery(accountWorkspacesQuery(accountId));
  const filled = useQuery({
    queryKey: queryKeys.accountFilledFields(accountId),
    queryFn: () =>
      call(api().v1.accounts[":accountId"]["detail-fields"].$get({ param: { accountId } })).then(
        (body) => body.fields,
      ),
  });
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<DetailField>();
  const list = filled.data ?? [];
  const several = (workspaces.data?.workspaces.length ?? 0) > 1;
  return (
    <Section
      title="Filled in by each workspace"
      tip="Fields every workspace answers for itself, such as an app name or office hours. Add one here and every workspace gets it, empty until someone fills it in on Settings › Fields."
      action={!adding && <AddButton onClick={() => setAdding(true)} />}
    >
      {adding && <AddFilled accountId={accountId} onClose={() => setAdding(false)} />}
      {filled.error && (
        <p role="alert" className="text-sm text-destructive">
          Couldn't load the fields: {filled.error.message}
        </p>
      )}
      {filled.isSuccess && list.length === 0 && !adding && (
        <Empty>No fields yet. Add one, such as App name or Office hours.</Empty>
      )}
      {list.length > 0 && (
        <ul
          aria-label="Fields each workspace fills in"
          className="flex flex-col divide-y rounded-lg border bg-background shadow-xs"
        >
          {list.map((field) => (
            <FilledRow key={field.key} field={field} onRemove={() => setRemoving(field)} />
          ))}
        </ul>
      )}
      <RemoveFilled
        accountId={accountId}
        field={removing}
        several={several}
        onClose={() => setRemoving(undefined)}
      />
    </Section>
  );
}

function FilledRow({ field, onRemove }: { field: DetailField; onRemove: () => void }) {
  const developer = useDeveloperDetails();
  return (
    <Row
      name={field.label}
      type={FILLED_TYPE_NAMES[field.type]}
      code={developer ? `workspace.${field.key}` : undefined}
      menu={
        <Menu label={`More for ${field.label}`} trigger={<MoreIcon />}>
          {(close) => (
            <MenuItem
              tone="destructive"
              onSelect={() => {
                close();
                onRemove();
              }}
            >
              Remove this field
            </MenuItem>
          )}
        </Menu>
      }
    />
  );
}

async function refreshFilled(accountId: string): Promise<void> {
  await Promise.all([
    // Every Workspace's fields, and the names the previews show.
    queries.invalidateQueries({ queryKey: queryKeys.accountFilledFields(accountId) }),
    queries.invalidateQueries({ queryKey: ["details"] }),
    queries.invalidateQueries({ queryKey: ["preview"] }),
    queries.invalidateQueries({ queryKey: queryKeys.accountWorkspaces(accountId) }),
  ]);
}

function AddFilled({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const id = useId();
  const [label, setLabel] = useState("");
  const [type, setType] = useState<DetailType>("text");
  const add = useMutation({
    mutationFn: () =>
      call(
        api().v1.accounts[":accountId"]["detail-fields"].$post({
          param: { accountId },
          json: { label: label.trim(), type },
        }),
      ),
    onSuccess: async () => {
      await refreshFilled(accountId);
      onClose();
    },
  });
  return (
    <form
      aria-label="Add a field"
      className="flex flex-col gap-3 rounded-lg border border-dashed p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (label.trim()) add.mutate();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-48 flex-1 flex-col gap-1.5">
          <Label htmlFor={`${id}-label`}>Field name</Label>
          <Input
            id={`${id}-label`}
            autoFocus
            required
            maxLength={60}
            placeholder="For example: App name"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
        <div className="flex w-44 flex-col gap-1.5">
          <Label htmlFor={`${id}-type`}>Type</Label>
          <Select
            id={`${id}-type`}
            value={type}
            onChange={(event) => setType(event.target.value as DetailType)}
          >
            {DETAIL_TYPES.map((option) => (
              <option key={option} value={option}>
                {FILLED_TYPE_NAMES[option]}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {add.error && (
        <p role="alert" className="text-sm text-destructive">
          {add.error.message}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={!label.trim() || add.isPending}>
          Add field
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function RemoveFilled({
  accountId,
  field,
  several,
  onClose,
}: {
  accountId: string;
  field: DetailField | undefined;
  several: boolean;
  onClose: () => void;
}) {
  const remove = useMutation({
    mutationFn: (key: string) =>
      call(
        api().v1.accounts[":accountId"]["detail-fields"][":key"].$delete({
          param: { accountId, key },
        }),
      ),
    onSuccess: async () => {
      await refreshFilled(accountId);
      onClose();
    },
  });
  const close = () => {
    remove.reset();
    onClose();
  };
  return (
    <Dialog
      open={field !== undefined}
      onClose={close}
      title={`Remove “${field?.label ?? ""}”?`}
      description={
        several
          ? "It's removed from every workspace in your account, with what each one filled in."
          : "It's removed from your workspace's fields, with what you filled in."
      }
    >
      <DialogBody>
        <p className="text-sm">
          Emails that use it show nothing in its place once{" "}
          {several ? "each workspace publishes" : "you publish"} again.
        </p>
        {remove.error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {remove.error.message}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          disabled={remove.isPending}
          onClick={() => field && remove.mutate(field.key)}
        >
          Remove field
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
