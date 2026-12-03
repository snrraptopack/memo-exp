/**
 * A warning the running server prints when the app's setup or code needs a change, in the shape of
 * every compiler message (`compiler/src/core/diagnostics.ts`): what is wrong, why, how to fix it,
 * and the code of its entry in the errors reference. The server has no source to quote, so the
 * message names the request, key or binding instead. Failures of the app's own code are logged with
 * their error and stack as they are; these are for what the developer has to change.
 */
export interface ServerAdvice {
  /** What is wrong, naming the app's request, key or binding. No final period. */
  readonly what: string;
  /** Why it matters, in one sentence. */
  readonly why: string;
  /** How to fix it. */
  readonly fix: string;
  /** Code like the app's, and the same code written so it works, when the fix is code. */
  readonly example?: { readonly before: string; readonly after: string };
  /** The heading in the errors reference, such as `AW-W006`. */
  readonly code: string;
}

/** The warning as printed. */
export function formatAdvice(advice: ServerAdvice): string {
  const lines = [`auwla: warning: ${advice.what}`, '', `Why: ${advice.why}`, `Fix: ${advice.fix}`];
  if (advice.example !== undefined) {
    lines.push(`  Not like this: ${advice.example.before}`, `  Like this:     ${advice.example.after}`);
  }
  lines.push('', `[${advice.code}] docs-next/reference/errors.md#${advice.code.toLowerCase()}`);
  return lines.join('\n');
}

/** Prints the warning, with `detail` (the error that caused it) after it when there is one. */
export function warn(advice: ServerAdvice, ...detail: unknown[]): void {
  try {
    console.warn(formatAdvice(advice), ...detail);
  } catch {
    // A broken console must never affect the response.
  }
}
