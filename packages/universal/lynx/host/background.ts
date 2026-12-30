/**
 * The background thread's part of the page's calls to the host (`host-calls.ts`): only this thread
 * reaches the host's bridge, so it passes each call on, and each answer back.
 */
import type { BTSPageRuntime } from '@lynx-js/lynx-runtime';
import { hostBridgeSend } from './bridge';
import type { HostAnswer, HostCall } from './host-calls';

/** The channel a call goes to the host on. */
export const HOST_CALL = 'host-call';

/** The channel its answer comes back on. */
export const HOST_ANSWER = 'host-answer';

/** The channel the host tells of something by itself on. */
export const HOST_EVENT = 'host-event';

/** What this thread answers itself, and no host is asked for, by the name of the API: the pictures Lynx makes of a canvas. */
export type OwnApis = Readonly<Record<string, (value: never) => Promise<unknown>>>;

/** Pass the page's calls to the host, and the answers and the host's own news back. */
export function serveHostCalls(page: BTSPageRuntime, own: OwnApis = {}): void {
  const send = hostBridgeSend();
  const answer = (it: HostAnswer) => {
    if (!page.isDestroyed()) {
      page.sendMessage(HOST_ANSWER, it);
    }
  };
  page.onMessage<HostCall>(HOST_CALL, (call) => {
    const { id, api, value } = call;
    if (own[api] === undefined) {
      send?.(HOST_CALL, call);
      return;
    }
    own[api](value as never).then(
      (value) => answer({ id, value }),
      ({ name, message }: Error) => answer({ id, error: { name, message } }),
    );
  });
  page.onGlobalEvent(HOST_ANSWER, (answer: unknown) => {
    page.sendMessage(HOST_ANSWER, answer);
  });
  page.onGlobalEvent(HOST_EVENT, (event: unknown) => {
    page.sendMessage(HOST_EVENT, event);
  });
}
