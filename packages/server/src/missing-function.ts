/**
 * The answer for a call to a server function this server doesn't have (FINALIZE I6). `/_fn/` is
 * reserved for server functions, so a call there that matches none comes from a page built for
 * another version of the server: one loaded before a deploy that renamed, moved or removed the
 * function. The header tells that page to reload once for the current code
 * (`@auwla/data`'s `deploy-skew.ts`); anything else that calls gets a 404 that says why.
 */
export const MISSING_FUNCTION_HEADERS = { 'x-aw-function': 'missing' } as const;

/** Whether `pathname` is in the server functions' reserved namespace. */
export function isServerFunctionPath(pathname: string): boolean {
  return pathname === '/_fn' || pathname.startsWith('/_fn/');
}

export function missingFunctionResponse(pathname: string): Response {
  return Response.json({
    message: `auwla: this server has no server function at ${pathname}. The page that called it was built for another version of the server.`,
  }, { status: 404, headers: { ...MISSING_FUNCTION_HEADERS, 'cache-control': 'no-store' } });
}
