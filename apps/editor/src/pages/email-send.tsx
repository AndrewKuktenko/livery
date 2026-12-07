import {
  DEFAULT_LOCALE,
  MAX_RECIPIENTS,
  type RecipientResult,
  type Template,
} from "@livery/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useDeferredValue, useId, useMemo, useRef, useState, type ChangeEvent } from "react";
import { CheckIcon, DownloadIcon, UploadIcon, UsersIcon } from "@/components/icons";
import { LoadFailed } from "@/components/load-failed";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { Label, Select, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { api, ApiError, call } from "../api.ts";
import { ownAndAccountFields } from "../account-fields.ts";
import {
  accountFieldsQuery,
  draftsQuery,
  isManager,
  queryKeys,
  sendsFromQuery,
  useRole,
} from "../data.ts";
import { detailsOf, type Detail } from "../details.ts";
import { languageName, liveLanguages } from "../languages.ts";
import { queries } from "../queries.tsx";
import {
  MAX_RECIPIENTS_FILE_BYTES,
  readRecipients,
  recipientsTemplate,
  type Recipients,
} from "../recipients.ts";
import { changedPaths, countChanges } from "./version-diff.tsx";
import { sentReason } from "./sent-page.tsx";
import { ConfirmYourEmail } from "./confirm-email.tsx";

/**
 * Send (spec #50): a published email to up to 50 people, each with their own personal details,
 * typed or pasted from a spreadsheet. A table shows who gets what before anything is sent, and
 * each person's result after. Managers and Editors; Viewers don't see it.
 */
export function SendButton({
  workspaceId,
  template,
  name,
  languages = [DEFAULT_LOCALE],
  language = DEFAULT_LOCALE,
}: {
  workspaceId: string;
  template: Template;
  name: string;
  /** The email's languages (docs/adr/0119): with more than one, Send asks which. */
  languages?: readonly string[];
  /** The language the email is open in: what Send starts on. */
  language?: string;
}) {
  const role = useRole(workspaceId);
  const [open, setOpen] = useState(false);
  // A fresh dialog each time it opens: nothing left over from the last send.
  const [round, setRound] = useState(0);
  const appSends = useQuery(sendsFromQuery(workspaceId)).data?.method === "app";
  if (role === undefined || role === "viewer") return null;
  if (appSends) {
    // Livery would refuse (`sending_off`): the button says so before anyone fills it in.
    return (
      <span className="inline-flex items-center gap-1">
        <Button size="sm" variant="outline" disabled>
          <UsersIcon className="size-3.5" />
          Send
        </Button>
        <InfoTip about="Send">
          Send is off: your developers&apos; code sends this workspace&apos;s emails, not Livery.{" "}
          {isManager(role)
            ? "To send from here, choose “Livery sends it” in Settings › Sending."
            : "A Manager can change that in Settings › Sending."}
        </InfoTip>
      </span>
    );
  }
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setRound((n) => n + 1);
          setOpen(true);
        }}
      >
        <UsersIcon className="size-3.5" />
        Send
      </Button>
      <SendDialog
        key={round}
        workspaceId={workspaceId}
        template={template}
        name={name}
        languages={languages}
        language={language}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

/** Whether the email is live, how many of its changes aren't, and the languages the live one has. */
function useLiveState(workspaceId: string, key: string) {
  const drafts = useQuery(draftsQuery(workspaceId));
  if (!drafts.data) return undefined;
  const path = `templates/${key}`;
  const live = Object.hasOwn(drafts.data.values, path) && !drafts.data.changes.added.includes(path);
  const waiting = countChanges(
    drafts.data.changes,
    changedPaths(drafts.data.changes).filter((changed) => changed.startsWith(`${path}/`)),
  );
  return { live, waiting, languages: liveLanguages(drafts.data, key) };
}

function SendDialog({
  workspaceId,
  template,
  name,
  languages,
  language,
  open,
  onClose,
}: {
  workspaceId: string;
  template: Template;
  name: string;
  languages: readonly string[];
  language: string;
  open: boolean;
  onClose: () => void;
}) {
  // The email's own fields and its Account's: each person can be given a value for any of them
  // (a "Move-out date" column fills the Account's field), the email's own first.
  const account = useQuery(accountFieldsQuery(workspaceId));
  const details = useMemo(
    (): Detail[] => ownAndAccountFields(detailsOf(template.schema, template.sample), account.data),
    [template.schema, template.sample, account.data],
  );
  const state = useLiveState(workspaceId, template.key);
  // An Editor sends the live email; only a Manager can publish what's newer (spec line 209).
  const canPublish = isManager(useRole(workspaceId));
  const [text, setText] = useState("");
  // A long paste is read after the typing it came with, so the box keeps up.
  const reading = useDeferredValue(text);
  const recipients = useMemo(() => readRecipients(reading, details), [reading, details]);
  // People get the live email, so a language goes out once its text is published: one written
  // since would reach them in English, and can't be chosen (docs/adr/0119).
  const published = (each: string) =>
    each === DEFAULT_LOCALE || state?.languages.includes(each) === true;
  const [chosen, setChosen] = useState<string>();
  // The language everyone gets it in: the one the email is open in, unless another is chosen.
  const opened = languages.includes(language) && published(language) ? language : DEFAULT_LOCALE;
  const locale = chosen !== undefined && published(chosen) ? chosen : opened;
  const languageId = useId();
  const send = useMutation({
    mutationFn: () =>
      call(
        api(workspaceId).v1.templates[":key"].send.$post({
          param: { key: template.key },
          json: {
            recipients: recipients.ready,
            ...(locale !== DEFAULT_LOCALE && { locale }),
          },
        }),
      ),
    onSettled: () => queries.invalidateQueries({ queryKey: queryKeys.sent(workspaceId) }),
  });
  const results = send.data?.results;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      // Under way, it stays: closed and opened again, it would offer to send it all again.
      closable={!send.isPending}
      title={`Send “${name}”`}
      description={
        results
          ? undefined
          : `To up to ${String(MAX_RECIPIENTS)} people, each with their own fields. They get the live email.`
      }
      className="w-[min(52rem,calc(100vw-2rem))]"
    >
      <DialogBody>
        {state && !state.live ? (
          <NotPublished canPublish={canPublish} />
        ) : results ? (
          <Results results={results} />
        ) : (
          <div className="flex flex-col gap-4">
            {state && state.waiting > 0 && (
              <p className="rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-sm">
                {canPublish
                  ? `${
                      state.waiting === 1
                        ? "1 change to this email isn't published yet, so it's not in what they get."
                        : `${String(state.waiting)} changes to this email aren't published yet, so they're not in what they get.`
                    } Publish first to include them.`
                  : "They get the live email. Your newest changes go out once a Manager publishes them."}
              </p>
            )}
            {account.error && !account.data && (
              <LoadFailed
                what="your account's fields"
                error={account.error}
                onRetry={() => void account.refetch()}
              />
            )}
            {languages.length > 1 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="flex items-center gap-1.5">
                  <Label htmlFor={languageId}>Language</Label>
                  <InfoTip about="Language">
                    Everyone here gets the email in this language. A text it doesn&apos;t have yet
                    goes out in English.
                    {languages.some((each) => !published(each)) &&
                      " A language can be chosen once its text is published."}
                  </InfoTip>
                </span>
                <Select
                  id={languageId}
                  className="w-64"
                  value={locale}
                  disabled={send.isPending}
                  onChange={(event) => setChosen(event.target.value)}
                >
                  {languages.map((each) => (
                    <option key={each} value={each} disabled={!published(each)}>
                      {languageName(each)}
                      {!published(each) && " (not published yet)"}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <RecipientsField
              text={text}
              sending={send.isPending}
              onText={(next) => {
                // What's being sent stays as it is until it's sent.
                if (send.isPending) return;
                setText(next);
                // A refusal was about what was typed before; with none there's nothing to reset.
                if (send.isError) send.reset();
              }}
              details={details}
              name={name}
            />
            <Preview recipients={recipients} details={details} />
            {send.error && (
              <SendRefused
                error={send.error}
                workspaceId={workspaceId}
                onConfirmed={() => send.reset()}
              />
            )}
          </div>
        )}
      </DialogBody>
      <DialogFooter
        why={
          !results && state?.live !== false && text.trim() === ""
            ? "Add at least one email address to send."
            : undefined
        }
      >
        {results ? (
          <>
            <Link
              to="/w/$workspaceId/sent"
              params={{ workspaceId }}
              className="mr-auto text-sm text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
            >
              See them in Sent
            </Link>
            <Button data-autofocus onClick={onClose}>
              Done
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" disabled={send.isPending} onClick={onClose}>
              Cancel
            </Button>
            {state?.live !== false && (
              <Button
                disabled={
                  recipients.ready.length === 0 ||
                  recipients.problem !== undefined ||
                  reading !== text ||
                  send.isPending
                }
                onClick={() => send.mutate()}
              >
                {send.isPending
                  ? "Sending…"
                  : recipients.ready.length === 0
                    ? "Send"
                    : `Send to ${people(recipients.ready.length)}`}
              </Button>
            )}
          </>
        )}
      </DialogFooter>
    </Dialog>
  );
}

function people(count: number): string {
  return count === 1 ? "1 person" : `${String(count)} people`;
}

function NotPublished({ canPublish }: { canPublish: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-8 text-center">
      <p className="font-medium">
        {canPublish ? "Publish this email first" : "This email isn't live yet"}
      </p>
      <p className="max-w-md text-sm text-muted-foreground">
        {canPublish
          ? "People get the live email, and this one isn't live yet. Publish it, then send it from here."
          : "People get the live email, and this one isn't live yet. Ask a Manager to publish it, then send it from here."}
      </p>
    </div>
  );
}

/** Where the people go: typed, pasted, or read from a CSV file. */
function RecipientsField({
  text,
  sending,
  onText,
  details,
  name,
}: {
  text: string;
  /** A send is under way: what it sends can't change. */
  sending: boolean;
  onText: (text: string) => void;
  details: readonly Detail[];
  name: string;
}) {
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const [tooBig, setTooBig] = useState(false);
  const order = ["their email", ...details.map((detail) => detail.name)].join(", ");
  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    if (!chosen) return;
    // A file this big holds far more than one send's people: it isn't read.
    setTooBig(chosen.size > MAX_RECIPIENTS_FILE_BYTES);
    if (chosen.size <= MAX_RECIPIENTS_FILE_BYTES) onText(await chosen.text());
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([recipientsTemplate(details)], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name} recipients.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Label htmlFor={id}>Who to send to</Label>
          <InfoTip about="Who to send to" id={`${id}-hint`}>
            {details.length > 0
              ? `Email addresses, separated by commas, spaces or new lines. To give each person their own fields, put one person per line: ${order}, separated by commas. Or paste rows from a spreadsheet, with a first row naming the columns (Email, ${details.map((detail) => detail.name).join(", ")}).`
              : "Email addresses, separated by commas, spaces or new lines. You can paste them from a spreadsheet too."}
          </InfoTip>
        </div>
        <div className="flex gap-1">
          <Button
            size="xs"
            variant="ghost"
            disabled={sending}
            onClick={() => file.current?.click()}
          >
            <UploadIcon className="size-3.5" />
            Choose a spreadsheet
          </Button>
          {details.length > 0 && (
            <Button size="xs" variant="ghost" onClick={download}>
              <DownloadIcon className="size-3.5" />
              Spreadsheet to fill in
            </Button>
          )}
        </div>
      </div>
      <input
        ref={file}
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/plain"
        className="hidden"
        aria-label="Spreadsheet of people to send to"
        onChange={(event) => void choose(event)}
      />
      <Textarea
        id={id}
        data-autofocus
        value={text}
        readOnly={sending}
        onChange={(event) => {
          setTooBig(false);
          onText(event.target.value);
        }}
        rows={6}
        spellCheck={false}
        className="font-sans text-sm"
        placeholder={
          details.length > 0
            ? `ada@example.com, ${details.map((detail) => detail.example || detail.name).join(", ")}`
            : "ada@example.com"
        }
        aria-describedby={`${id}-hint`}
      />
      {tooBig && (
        <p role="alert" className="text-sm text-destructive">
          That file is too big to read here. Send to up to {String(MAX_RECIPIENTS)} people at a
          time: choose a file with fewer rows.
        </p>
      )}
    </div>
  );
}

/** How many of the lines the table shows: a send takes far fewer people than that. */
const SHOWN_ROWS = MAX_RECIPIENTS * 2;

/** Who gets what: a row per person, a column per detail, and what won't be sent. */
function Preview({ recipients, details }: { recipients: Recipients; details: readonly Detail[] }) {
  const { rows, ready, ignored, problem } = recipients;
  if (rows.length === 0 && !problem) return null;
  const left = rows.filter((row) => row.problem).length;
  return (
    <div className="flex flex-col gap-2">
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : (
        <p className="text-sm" aria-live="polite">
          <span className="font-medium">{people(ready.length)}</span>
          {left > 0 && (
            <span className="text-muted-foreground">
              {" "}
              · {left === 1 ? "1 is" : `${String(left)} are`} left out
            </span>
          )}
        </p>
      )}
      {ignored.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Not fields of this email, so left out: {ignored.join(", ")}.
        </p>
      )}
      {rows.length > 0 && (
        <div className="max-h-72 overflow-auto rounded-lg border">
          <table aria-label="Who gets what" className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-canvas text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Email
                </th>
                {details.map((detail) => (
                  <th key={detail.key} scope="col" className="px-3 py-2 font-medium">
                    {detail.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.slice(0, SHOWN_ROWS).map((row, index) => (
                <tr
                  key={`${String(row.line)}/${String(index)}`}
                  className={cn(row.problem && "bg-destructive/[0.03]")}
                >
                  <td className="px-3 py-2 align-top">
                    <span
                      className={cn(
                        "block break-all",
                        row.problem &&
                          "text-muted-foreground line-through decoration-muted-foreground/40",
                      )}
                    >
                      {row.to || "—"}
                    </span>
                    {row.name && !row.problem && (
                      <span className="block text-xs text-muted-foreground">{row.name}</span>
                    )}
                    {row.problem && (
                      <span className="block text-xs text-destructive">{row.problem}</span>
                    )}
                  </td>
                  {details.map((detail) => {
                    const value = row.values[detail.key] ?? "";
                    return (
                      <td key={detail.key} className="px-3 py-2 align-top">
                        {value === "" ? (
                          <span className="text-muted-foreground" title="Left blank in the email">
                            —
                          </span>
                        ) : (
                          value
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > SHOWN_ROWS && (
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">
              And {String(rows.length - SHOWN_ROWS)} more lines.
            </p>
          )}
        </div>
      )}
      {details.length > 0 &&
        rows.some(
          (row) => !row.problem && details.some((d) => (row.values[d.key] ?? "") === ""),
        ) && (
          <p className="text-xs text-muted-foreground">
            A field shown as — is left blank in that person's email.
          </p>
        )}
    </div>
  );
}

/** Each person's result. */
function Results({ results }: { results: RecipientResult[] }) {
  const sent = results.filter((result) => result.status === "sent").length;
  const all = sent === results.length;
  return (
    <div className="flex flex-col gap-4">
      <div
        role="status"
        className={cn(
          "flex items-start gap-3 rounded-lg border px-4 py-3",
          all ? "border-success/30 bg-success/5" : "border-warning/30 bg-warning/5",
        )}
      >
        <span
          aria-hidden
          className={cn(
            "mt-0.5 flex size-5 items-center justify-center rounded-full",
            all ? "bg-success text-primary-foreground" : "bg-warning text-primary-foreground",
          )}
        >
          {all ? <CheckIcon className="size-3.5" /> : "!"}
        </span>
        <div>
          <p className="font-medium">
            {all
              ? `Sent to ${people(sent)}.`
              : sent === 0
                ? "It didn't go out."
                : `Sent to ${String(sent)} of ${people(results.length)}.`}
          </p>
          <p className="text-sm text-muted-foreground">
            {all
              ? "Each one is in Sent, where you can check it later."
              : "Each one is in Sent, with why it didn't go out."}
          </p>
        </div>
      </div>
      <ul aria-label="Results" className="divide-y overflow-hidden rounded-lg border">
        {results.map((result, index) => (
          <li
            key={`${result.to}/${String(index)}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 px-4 py-2.5 text-sm"
          >
            <span className="truncate">{result.to}</span>
            <span
              className={cn(
                "self-start rounded-sm px-2 py-0.5 text-xs font-medium",
                result.status === "sent"
                  ? "bg-success/10 text-success"
                  : result.status === "failed"
                    ? "bg-destructive/10 text-destructive"
                    : "bg-warning/10 text-warning",
              )}
            >
              {result.status === "sent"
                ? "Sent"
                : result.status === "failed"
                  ? "Failed"
                  : "Not sent"}
            </span>
            {result.status !== "sent" && (
              <p className="col-span-2 text-xs text-muted-foreground">
                {sentReason(result.code ?? "")}
                {result.code === "delivery_failed" && result.reason && (
                  <span className="text-foreground/70"> It said: “{result.reason}”</span>
                )}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Why nobody was sent to: nothing published, this workspace sends from its own app, or your email
 * isn't confirmed yet (Livery sends for people who proved their address, docs/adr/0071).
 */
function SendRefused({
  error,
  workspaceId,
  onConfirmed,
}: {
  error: Error;
  workspaceId: string;
  /** Your email is confirmed now: Send can be pressed again. */
  onConfirmed: () => void;
}) {
  const role = useRole(workspaceId);
  const code = error instanceof ApiError ? error.code : undefined;
  if (code === "email_not_verified") {
    return (
      <div role="alert" className="flex flex-col gap-2">
        <p className="text-sm font-medium">Nothing was sent.</p>
        <ConfirmYourEmail
          why="Confirm your email first: Livery sends only for people who have confirmed theirs."
          onConfirmed={onConfirmed}
        />
      </div>
    );
  }
  return (
    <p
      role="alert"
      className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm"
    >
      {code === "sending_off" ? (
        <>
          This workspace sends its emails from your own app, so Livery doesn't send them.{" "}
          {role === "manager" ? (
            <Link
              to="/w/$workspaceId/sending"
              params={{ workspaceId }}
              className="font-medium text-primary underline decoration-current/45 underline-offset-4 hover:decoration-current"
            >
              Change it in Settings › Sending
            </Link>
          ) : (
            "A Manager can change that in Settings › Sending."
          )}
        </>
      ) : code === "not_published" || code === "unknown_email" ? (
        isManager(role) ? (
          "This email isn't live yet. Publish it, then send it."
        ) : (
          "This email isn't live yet. Ask a Manager to publish it, then send it."
        )
      ) : (
        `Nothing was sent: ${error.message}`
      )}
    </p>
  );
}
