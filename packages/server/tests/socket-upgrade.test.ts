import { afterEach, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../test-support/helpers';
import { socketHost } from '../src/websocket/host';
import { socketUpgrade } from '../src/websocket/upgrade';
import { attachBunSockets } from '../src/websocket/ws-bun';
import { cloudflareSocketHost } from '../src/websocket/ws-cloudflare';

afterEach(unstubAllGlobals);

function upgrade() {
  const path = '/_fn/room';
  const request = new Request('https://app.test' + path, { headers: { upgrade: 'websocket' } });
  const events: string[] = [];
  async function dispatch(incoming: Request) {
    socketUpgrade(incoming)!.prepared = {
      room: 'lobby',
      session: {
        initial() { events.push('initial'); },
        message() {},
        close() { events.push('close'); },
      },
    };
    return new Response(null);
  }
  return { path, request, dispatch, events };
}

it('discards an interrupted Node upgrade once even if a late peer arrives', async () => {
  const { request, dispatch, events } = upgrade();
  const host = socketHost(dispatch);
  const upgraded = await host.hooks.upgrade!(request as never) as { context: Record<string, unknown> };
  // Crossws copies the returned fields into the peer's own context.
  const peer = { context: { ...upgraded.context }, send() {}, close() {} };
  await host.cancelPending(request);
  host.hooks.open!(peer as never);
  await host.cancelPending(request);
  host.hooks.close!(peer as never, {} as never);
  await Bun.sleep(0);
  expect(events).toEqual(['close']);
});

it('discards a prepared Bun session when the native listener refuses the upgrade', async () => {
  const { request, dispatch, events, path } = upgrade();
  const app = attachBunSockets({ fetch: dispatch }, [path]);
  const result = await app.fetch(request, { platform: { upgrade: () => false } });
  expect(result?.status).toBe(500);
  expect(events).toEqual(['close']);
});

it('discards a prepared Cloudflare session when the socket cannot be accepted', async () => {
  const { request, dispatch, events, path } = upgrade();
  stubGlobal('WebSocketPair', class {
    1 = { accept() { throw new Response('Unavailable', { status: 503 }); } };
  });
  const Host = cloudflareSocketHost(dispatch, [path]);
  const result = await new Host({}, {}).fetch(request);
  expect(result.status).toBe(503);
  expect(events).toEqual(['close']);
});
