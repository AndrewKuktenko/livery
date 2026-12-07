import { describe, expect, test } from "vitest";
import {
  bashDecision,
  EDIT_TOOL_REASON,
  mergeTarget,
  shellEdit,
} from "../agent-hooks/bash-rules.ts";

const noChecks = () => undefined;
const passed = () => [
  { name: "pnpm check", bucket: "pass" },
  { name: "Render server image", bucket: "skipping" },
];
const unfinished = () => [
  { name: "pnpm check", bucket: "pending" },
  { name: "Editor smoke tests 4/4", bucket: "fail" },
  { name: "pack", bucket: "pass" },
];
/** A job GitHub stopped a second after starting it, as it does over billing. */
const stopped = (name: string) => ({
  name,
  bucket: "fail",
  startedAt: "2026-11-14T16:06:25Z",
  completedAt: "2026-11-14T16:06:26Z",
});

describe("shell edits", () => {
  test.each([
    "sed -i '' 's/a/b/' apps/editor/src/x.tsx",
    "sed -E -i 's/a/b/' file.ts",
    "sed -i.bak 's/a/b/' file.ts",
    "for f in a.ts b.ts; do sed -i '' 's/a/b/' $f; done",
    "cd apps/editor && perl -pi -e 's/a/b/' src/x.tsx",
    "python3 - <<'EOF'\np='a.ts'; s=open(p).read()\ns=s.replace('a','b')\nopen(p,'w').write(s)\nEOF",
    "python3 - <<'E'\nimport pathlib\np=pathlib.Path('a.ts'); p.write_text(p.read_text().replace('a','b'))\nE",
  ])("%s is refused, pointing at the Edit tool", (command) => {
    expect(shellEdit(command)).toBe(true);
    expect(bashDecision(command, noChecks)).toEqual({ decision: "deny", reason: EDIT_TOOL_REASON });
  });

  test.each([
    "sed -n 120,160p apps/editor/src/designer/rich-text.tsx",
    "grep -n 'immediatelyRender' src/designer/rich-text.tsx | sed 's/^/  /'",
    "python3 -I - <<'EOF'\nimport json,glob\nfor f in glob.glob('*.trace'): print(json.load(open(f)))\nEOF",
    "perl -e 'select(undef,undef,undef,1)'",
    "git commit -q -F - <<'EOF'\nThe hook refuses sed -i, perl -i and Python heredocs\nEOF",
    'echo "sed -i x"',
    'grep -n "heredoc\\|python\\|sed -i\\|perl" scripts/agent-hooks/bash-rules.ts',
    "grep -E 'write|perl -pi' notes.md",
  ])("%s runs", (command) => {
    expect(bashDecision(command, noChecks)).toBeUndefined();
  });
});

describe("merging a PR", () => {
  test("finds the PR and repo however the command spells them", () => {
    expect(
      mergeTarget("gh pr merge 86 --repo AndrewKuktenko/livery --merge 2>&1 | tail -2"),
    ).toEqual({
      pr: "86",
      repo: "AndrewKuktenko/livery",
    });
    expect(mergeTarget("gh pr merge --squash -R o/r 12")).toEqual({ pr: "12", repo: "o/r" });
    expect(mergeTarget("gh pr merge --merge")).toEqual({});
    expect(mergeTarget("gh pr view 86")).toBeUndefined();
  });

  test("goes ahead once every check has passed or was skipped", () => {
    expect(bashDecision("gh pr merge 86 --merge", passed)).toBeUndefined();
  });

  test("asks the person while checks are running or have failed, naming them", () => {
    expect(bashDecision("gh pr merge 85 --merge", unfinished)).toEqual({
      decision: "ask",
      reason:
        "CI hasn't passed on this PR (failing: Editor smoke tests 4/4; still running: pnpm check). Merge anyway?",
    });
  });

  test("says so when CI never ran: every job stopped within seconds, as a GitHub billing stop does", () => {
    expect(
      bashDecision("gh pr merge 100 --merge", () => [stopped("pnpm check"), stopped("pack")]),
    ).toEqual({
      decision: "ask",
      reason:
        "CI never ran on this PR: all 2 jobs stopped within seconds of starting, as when GitHub Actions stops jobs over billing or a spending limit (Settings › Billing). Run `pnpm check` here instead. Merge anyway?",
    });
    // One job that ran for real makes it an ordinary failure.
    expect(
      bashDecision("gh pr merge 100 --merge", () => [
        stopped("pack"),
        { ...stopped("pnpm check"), completedAt: "2026-11-14T16:09:40Z" },
      ])?.reason,
    ).toMatch(/^CI hasn't passed on this PR \(failing: pack, pnpm check\)/);
  });

  test("an auto-merge waits for CI itself, and an unknown state never blocks", () => {
    expect(bashDecision("gh pr merge 85 --auto --merge", unfinished)).toBeUndefined();
    expect(bashDecision("gh pr merge 85 --merge", noChecks)).toBeUndefined();
  });
});
