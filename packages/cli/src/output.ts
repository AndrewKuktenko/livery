/**
 * What a command prints: `json` with `--json` (for agents and scripts; keep its shape stable),
 * else `text` for the person at the terminal.
 */
export interface Output {
  json: unknown;
  text: string;
}

interface CheckLine {
  level: string;
  message: string;
}

/** A failure as the person at the terminal reads it: the message, then any check results. */
export function errorText(error: { message: string; checks?: unknown }): string {
  const lines = [`Error: ${error.message}`];
  if (Array.isArray(error.checks)) lines.push(...checkLines(error.checks as CheckLine[]));
  return lines.join("\n");
}

/** One line per publish check result, such as `  warning: Template "x" ...`. */
export function checkLines(checks: readonly CheckLine[]): string[] {
  return checks.map(({ level, message }) => `  ${level}: ${message}`);
}

/** `1 Template`, `2 Templates`. */
export function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}
