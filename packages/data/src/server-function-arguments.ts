import { jsonLoss } from './json-loss';

/**
 * A server function's arguments travel as JSON, which sends a file as `{}` and drops a function
 * without saying so (`jsonLoss`). In development this fails before the request goes, naming the
 * endpoint, the argument and what to send instead. The compiler calls it only from the facades of
 * a development build (`compiler/src/server/generate.ts`), so a production build has none of it.
 */
export function checkServerFunctionArguments(path: string, values: Record<string, unknown>): void {
  for (const name of Object.keys(values)) {
    const loss = jsonLoss(values[name], name);
    if (loss === undefined) continue;
    // A file reaches a server function in a form, which sends it as it is.
    const instead = loss.kind === 'a file'
      ? 'it in a form instead: `<form action={…}>`, or `$forms`'
      : loss.instead;
    throw new TypeError(
      `memo-dom: ${path} was called with ${loss.kind} at ${loss.path}, which JSON can't send whole. Send ${instead}.`,
    );
  }
}
