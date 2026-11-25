/** What a generated client function registers so a form can submit to it. Small: every such function has it. */
import { registerNativeFormAction, type NativeFormAction } from '@memoized-dom/runtime';
import { getActiveDataRuntime } from './active-runtime';

type Send = (path: string, options: { method: 'POST'; body: FormData; headers: Record<string, string> }) => unknown;

/** Makes `call`, the client function of the endpoint `path`, a form action. Without side effects when unused. */
export function serverFormAction<T extends object>(call: T, path: string, send: Send): T & NativeFormAction {
  return registerNativeFormAction(call, {
    path,
    owner: getActiveDataRuntime,
    // Named, so the server answers a redirect with data: the document follows it, not the request.
    send: (fields) => send(path, { method: 'POST', body: fields, headers: { 'x-mmd-form-action': '1' } }),
  });
}
