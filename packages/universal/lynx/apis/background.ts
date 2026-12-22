/**
 * The background thread's part of the page's calls to the host (`host-calls.ts`): only this thread
 * reaches the host's bridge, so it passes each call on, and each answer back.
 */
import type { BTSPageRuntime } from '@lynx-js/lynx-runtime';
import { hostBridgeSend } from '../bridge';

/** The channel a call goes to the host on. */
export const HOST_CALL = 'host-call';

/** The channel its answer comes back on. */
export const HOST_ANSWER = 'host-answer';

/** The channel the host tells of something by itself on. */
export const HOST_EVENT = 'host-event';

/** Pass the page's calls to the host, and the answers and the host's own news back. */
export function serveHostCalls(page: BTSPageRuntime): void {
  const send = hostBridgeSend();
  page.onMessage(HOST_CALL, (call) => {
    send?.(HOST_CALL, call);
  });
  page.onGlobalEvent(HOST_ANSWER, (answer: unknown) => {
    page.sendMessage(HOST_ANSWER, answer);
  });
  page.onGlobalEvent(HOST_EVENT, (event: unknown) => {
    page.sendMessage(HOST_EVENT, event);
  });
}
