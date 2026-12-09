import { jsonLoss } from './json-loss';

/**
 * Check a server function's arguments in development before sending the request.
 *
 * Non-GET mutations (`allowFiles = true`) carry `File` and `Blob` values automatically via
 * multipart `FormData` (`server-function-body.ts`), while `GET` and `WEBSOCKET` arguments travel
 * in URL query strings and cannot carry files. Other JSON-lossy values (`Map`, `Set`, functions,
 * symbols, class getters) fail loudly with a clear fix. Production facades omit this check.
 */
export function checkServerFunctionArguments(
  path: string,
  values: Record<string, unknown>,
  allowFiles = false,
): void {
  for (const name of Object.keys(values)) {
    const loss = jsonLoss(values[name], name, { allowFiles });
    if (loss === undefined) continue;
    const instead = loss.kind === 'a file'
      ? 'it through a `post`, `put`, `patch`, or `delete` server function (or a `<form action={…}>`)'
      : loss.instead;
    throw new TypeError(
      `auwla: ${path} was called with ${loss.kind} at ${loss.path}, which JSON can't send whole. Send ${instead}.`,
    );
  }
}
