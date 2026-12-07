/**
 * Claude Code's PreToolUse hook for Bash, set in `.claude/settings.json`: reads the tool call on
 * stdin and prints a permission decision when `bash-rules.ts` has one. Prints nothing otherwise,
 * and on any error of its own, so a broken hook never blocks a command.
 *
 * Usage (as Claude Code runs it): node scripts/agent-hooks/bash-guard.ts < tool-call.json
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { bashDecision, type MergeTarget, type PrCheck } from "./bash-rules.ts";

function checksFor(target: MergeTarget): PrCheck[] | undefined {
  const args = [
    "pr",
    "checks",
    ...(target.pr ? [target.pr] : []),
    "--json",
    "name,bucket,startedAt,completedAt",
  ];
  if (target.repo) args.push("--repo", target.repo);
  // `gh pr checks` exits non-zero while checks are pending or failing, with the JSON on stdout.
  const result = spawnSync("gh", args, { encoding: "utf8", timeout: 20_000 });
  try {
    const checks: unknown = JSON.parse(result.stdout);
    return Array.isArray(checks) ? (checks as PrCheck[]) : undefined;
  } catch {
    return undefined;
  }
}

try {
  const call = JSON.parse(readFileSync(0, "utf8")) as { tool_input?: { command?: unknown } };
  const command = call.tool_input?.command;
  const decision = typeof command === "string" ? bashDecision(command, checksFor) : undefined;
  if (decision) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: decision.decision,
          permissionDecisionReason: decision.reason,
        },
      }),
    );
  }
} catch {
  // Unreadable input: no decision.
}
