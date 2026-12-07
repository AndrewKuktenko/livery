import { useQuery } from "@tanstack/react-query";
import { currentMemberQuery, keysQuery, membersQuery } from "../data.ts";

/** When this browser tab's session began (kept across reloads in the tab). */
const SESSION_START = "livery.sessionStart";
const loaded = Date.now();
const sessionStart = (() => {
  try {
    const kept = Number(sessionStorage.getItem(SESSION_START));
    if (kept > 0) return kept;
    sessionStorage.setItem(SESSION_START, String(loaded));
  } catch {
    // Storage blocked: this page load is the session.
  }
  return loaded;
})();

/**
 * Who did something: the Member's email, and how they acted: signed in, through which API key,
 * or through which connected assistant (both agents; the assistant by the name it registered
 * with). Used for Version authors, publish requesters, draft writers and audit log rows.
 */
export function ActorName({
  workspaceId,
  memberId = null,
  keyId = null,
  assistantName,
  detailed = false,
  draftAt,
}: {
  workspaceId: string;
  memberId?: string | null;
  keyId?: string | null;
  assistantName?: string | null;
  detailed?: boolean;
  /**
   * A draft's writer, saved at this time: "(you)" only for what this browser session wrote (a
   * seed script signed in as you isn't you here), and a developer key's as "your developers' tools".
   */
  draftAt?: string;
}) {
  const members = useQuery(membersQuery(workspaceId));
  const me = useQuery(currentMemberQuery(workspaceId));
  const keys = useQuery({ ...keysQuery(workspaceId), enabled: keyId !== null && !assistantName });
  const member = members.data?.members.find((m) => m.memberId === memberId);
  // A person by the name they gave, else their email; the audit log keeps the email.
  const email =
    memberId === null
      ? "No member"
      : ((detailed ? undefined : member?.name) ??
        member?.email ??
        (members.data ? "A former member" : "Someone"));
  // Signed in: the audit log says so; elsewhere it's just who, "(you)" for the person reading.
  if (keyId === null) {
    if (detailed) return <>{email}, signed in</>;
    const thisSession = draftAt === undefined || Date.parse(draftAt) >= sessionStart;
    return me.data?.memberId === memberId && thisSession ? <>{email} (you)</> : <>{email}</>;
  }
  if (assistantName) {
    return (
      <>
        {email}, using the assistant “{assistantName}”
      </>
    );
  }
  const key = keys.data?.keys.find((k) => k.keyId === keyId);
  if (draftAt !== undefined && !detailed) {
    // A draft written with a developer key: a script or assistant your developers run, whoever's
    // key it is.
    return (
      <span title={`${email}, using ${key ? `key ${key.name}` : "a key"}`}>
        your developers' tools
      </span>
    );
  }
  return (
    <>
      {email}, using {key ? `key ${key.name}` : "a key"}
    </>
  );
}
