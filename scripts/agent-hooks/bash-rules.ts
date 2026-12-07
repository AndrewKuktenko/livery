/**
 * What `bash-guard.ts` decides about an agent's Bash command, kept apart from stdin and `gh` so
 * `scripts/test/bash-rules.test.ts` can drive it (docs/adr/0030).
 *
 * Two rules:
 * - An in-place edit through the shell (`sed -i`, `perl -i`, a Python heredoc that writes) is
 *   refused, pointing at the Edit tool. A worktree-isolated agent's guard refuses these anyway,
 *   but its message ("split it into plain commands") sent agents round six to twelve more shell
 *   edits each before they switched.
 * - `gh pr merge` while the PR's checks are pending or failing is put to the person. The repo's
 *   plan has no branch protection, and `main` went red twice after a merge ahead of CI.
 */

export type BashDecision = { decision: "deny" | "ask"; reason: string };

/** One row of `gh pr checks --json name,bucket,startedAt,completedAt`. */
export type PrCheck = { name: string; bucket: string; startedAt?: string; completedAt?: string };

/** A job that ended this soon after starting never ran a step: GitHub stopped it. */
const NEVER_RAN_MS = 5000;

function neverRan(check: PrCheck): boolean {
  if (!check.startedAt || !check.completedAt) return false;
  return Date.parse(check.completedAt) - Date.parse(check.startedAt) <= NEVER_RAN_MS;
}

/** Where `gh pr merge` points: the PR (number, URL or branch; current branch when absent) and repo. */
export type MergeTarget = { pr?: string; repo?: string };

/**
 * Where a command starts: the line's start, after `;`, `&&`, `|`, `(`, or a loop's `do`/`then`.
 * Matching only there keeps a commit message or an echo that mentions `sed -i` runnable.
 */
const COMMAND_START = String.raw`(?:^|[;&|(\n]|\bdo\s|\bthen\s)\s*`;

const SHELL_EDITS: readonly RegExp[] = [
  // sed -i, sed -i '', sed -E -i, sed -i.bak
  new RegExp(String.raw`${COMMAND_START}sed\b[^|;&\n]*\s-[a-zA-Z]*i`),
  // perl -i, perl -pi -e
  new RegExp(String.raw`${COMMAND_START}perl\b[^|;&\n]*\s-[a-zA-Z]*i`),
];

const PYTHON_HEREDOC = new RegExp(String.raw`${COMMAND_START}python3?\b[^\n]*<<`);
const PYTHON_WRITES = /\.write(_text|_bytes)?\(|open\([^)]*['"][wa]['"]/;

export const EDIT_TOOL_REASON =
  "Edit files with the Edit tool (one call per change; Write for a new file), not sed -i, perl -i or a Python heredoc. A worktree-isolated agent's shell edits are refused, so another shell form fails the same way.";

/**
 * `command` with each one-line quoted string emptied, so a `|` in a grep pattern
 * (`grep "a\|sed -i"`) isn't taken for a pipe starting a command.
 */
function unquoted(command: string): string {
  return command.replaceAll(/'[^'\n]*'|"(?:[^"\\\n]|\\.)*"/g, (quoted) => quoted[0]!.repeat(2));
}

export function shellEdit(command: string): boolean {
  const bare = unquoted(command);
  if (SHELL_EDITS.some((pattern) => pattern.test(bare))) return true;
  return PYTHON_HEREDOC.test(command) && PYTHON_WRITES.test(command);
}

/** The `gh pr merge` in a command, if any, with its PR and `--repo`. */
export function mergeTarget(command: string): MergeTarget | undefined {
  const match = /\bgh\s+pr\s+merge\b([^|;&\n]*)/.exec(command);
  if (!match) return undefined;
  const words = (match[1] ?? "").trim().split(/\s+/).filter(Boolean);
  const target: MergeTarget = {};
  // Flags of `gh pr merge` that take a value; their value isn't the PR.
  const valued = new Set([
    "--repo",
    "-R",
    "--subject",
    "-t",
    "--body",
    "-b",
    "--body-file",
    "-F",
    "--author-email",
    "-A",
    "--match-head-commit",
  ]);
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? "";
    if (word === "--repo" || word === "-R") {
      target.repo = words[i + 1];
      i++;
    } else if (word.startsWith("--repo=")) {
      target.repo = word.slice("--repo=".length);
    } else if (valued.has(word)) {
      // A quoted subject may span words; it never starts the PR, so skipping one is enough
      // for the common forms, and a missed PR only falls back to the current branch.
      i++;
    } else if (!word.startsWith("-") && target.pr === undefined && !/^["']/.test(word)) {
      target.pr = word;
    }
  }
  return target;
}

/** Ask the person when any check hasn't passed; `undefined` lets the merge go ahead. */
export function unfinishedChecks(checks: readonly PrCheck[]): BashDecision | undefined {
  const pending = checks.filter((check) => check.bucket === "pending").map((check) => check.name);
  const failing = checks
    .filter((check) => check.bucket === "fail" || check.bucket === "cancel")
    .map((check) => check.name);
  if (pending.length === 0 && failing.length === 0) return undefined;
  const failed = checks.filter((check) => check.bucket === "fail");
  if (pending.length === 0 && failed.length === checks.length && failed.every(neverRan)) {
    return {
      decision: "ask",
      reason: `CI never ran on this PR: all ${String(checks.length)} jobs stopped within seconds of starting, as when GitHub Actions stops jobs over billing or a spending limit (Settings › Billing). Run \`pnpm check\` here instead. Merge anyway?`,
    };
  }
  const parts = [
    failing.length > 0 ? `failing: ${failing.join(", ")}` : "",
    pending.length > 0 ? `still running: ${pending.join(", ")}` : "",
  ].filter(Boolean);
  return {
    decision: "ask",
    reason: `CI hasn't passed on this PR (${parts.join("; ")}). Merge anyway?`,
  };
}

/** The decision for one Bash command; `checksFor` looks up a PR's checks (`gh pr checks`). */
export function bashDecision(
  command: string,
  checksFor: (target: MergeTarget) => readonly PrCheck[] | undefined,
): BashDecision | undefined {
  if (shellEdit(command)) return { decision: "deny", reason: EDIT_TOOL_REASON };
  const target = mergeTarget(command);
  if (!target || /\s--auto\b/.test(command)) return undefined;
  const checks = checksFor(target);
  return checks ? unfinishedChecks(checks) : undefined;
}
