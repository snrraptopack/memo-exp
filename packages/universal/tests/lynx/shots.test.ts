/** The background thread's own answers to the page's calls (`serveHostCalls`), of which a canvas's pictures are one (`takeShot`). */
import { afterEach, expect, it } from 'bun:test';
import type { BTSPageRuntime } from '@lynx-js/lynx-runtime';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { takeShot } from '../../elements/canvas/shots';
import { HOST_ANSWER, HOST_CALL, serveHostCalls, type OwnApis } from '../../lynx/host/background';
import type { HostCall } from '../../lynx/host/host-calls';

afterEach(unstubAllGlobals);

/** The background thread with a host, what that was sent, and what came back to the page. */
function background(own: OwnApis) {
  const sent: unknown[] = [];
  const answers: unknown[] = [];
  let call: (call: HostCall) => void = () => {};
  let isDestroyed = false;
  stubGlobal('NativeModules', { AuwlaHost: { send: (_channel: string, value: unknown) => { sent.push(value); } } });
  serveHostCalls({
    onMessage(channel: string, listener: typeof call) {
      if (channel === HOST_CALL) {
        call = listener;
      }
    },
    onGlobalEvent() {},
    sendMessage(channel: string, value: unknown) {
      expect(channel).toBe(HOST_ANSWER);
      answers.push(value);
    },
    isDestroyed: () => isDestroyed,
  } as unknown as BTSPageRuntime, own);
  return { sent, answers, call: (it: HostCall) => call(it), leave() { isDestroyed = true; } };
}

/** Lynx's way to an element from this thread. `give` is its answer. */
function stubQuery(give: { readonly data?: string } | undefined): string[] {
  const asked: string[] = [];
  stubGlobal('lynx', {
    createSelectorQuery: () => ({
      select: (selector: string) => ({
        invoke: ({ method, success, fail }: { method: string; success(result: object): void; fail(): void }) => ({
          exec() {
            asked.push(`${method} ${selector}`);
            give === undefined ? fail() : success(give);
          },
        }),
      }),
    }),
  });
  return asked;
}

it('asks Lynx for the picture of an element, and has none where Lynx has none yet', async () => {
  const asked = stubQuery({ data: 'data:image/png;base64,AA==' });
  expect(await takeShot({ name: 'auwla-shot-1' })).toBe('data:image/png;base64,AA==');
  expect(asked).toEqual(['takeScreenshot #auwla-shot-1']);
  stubQuery(undefined);
  expect(await takeShot({ name: 'auwla-shot-1' })).toBeUndefined();
});

it('answers those of its own itself, and passes the others to the host', async () => {
  stubQuery({ data: 'a picture' });
  const { sent, answers, call, leave } = background({ shots: takeShot, broken: () => Promise.reject(new RangeError('too large')) });
  const other = { id: 1, api: 'clipboard', method: 'read', value: null };
  call(other);
  call({ id: 2, api: 'shots', method: 'take', value: { name: 'a' } });
  call({ id: 3, api: 'broken', method: 'take', value: null });
  await Bun.sleep(0);
  expect(sent).toEqual([other]);
  expect(answers).toEqual([{ id: 2, value: 'a picture' }, { id: 3, error: { name: 'RangeError', message: 'too large' } }]);
  // Nobody is there to hear it any more.
  call({ id: 4, api: 'shots', method: 'take', value: { name: 'a' } });
  leave();
  await Bun.sleep(0);
  expect(answers).toHaveLength(2);
});
