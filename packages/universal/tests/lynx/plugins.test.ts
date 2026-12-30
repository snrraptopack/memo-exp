/** An app's plugins on a native page (`apis/plugins/page.ts`), against a host this plays. */
import { afterAll, beforeEach, expect, it } from 'bun:test';
import { hostPlugin, setPluginBackend } from '@auwla/universal/plugin';
import { installPlugins } from '../../apis/plugins/page';
import { connectHostCalls } from '../../lynx/host/host-calls';

interface Call {
  readonly id: number;
  readonly api: string;
  readonly method: string;
  readonly value: unknown;
}

let calls: Omit<Call, 'id'>[] = [];
let answer: object = {};
let receive: (answer: object) => void = () => {};
let tell: (event: { api: string; value: unknown }) => void = () => {};

connectHostCalls({
  send({ id, api, method, value }) {
    calls.push({ api, method, value });
    queueMicrotask(() => receive({ id, ...answer }));
  },
  onAnswer(listener) {
    receive = listener as (answer: object) => void;
  },
  onEvent(listener) {
    tell = listener;
  },
});
installPlugins({}, { torch: true, reader: false });

beforeEach(() => {
  calls = [];
  answer = {};
});
afterAll(() => setPluginBackend(null));

const torch = hostPlugin<{ set(on: boolean): void; draw(shape: unknown, more?: unknown): string }>('auwla-plugin:torch');

it('knows which plugins this device can do', () => {
  expect(torch.isHere).toBe(true);
  expect(hostPlugin('reader').isHere).toBe(false);
  expect(hostPlugin('toString').isHere).toBe(false);
});

it('calls a method with plain data, and gives what it answers', async () => {
  answer = { value: 'done' };
  expect(await torch.call('draw', { at: [1, 2.5, null], deep: { on: true } }, undefined)).toBe('done');
  expect(calls).toEqual([{
    api: 'plugins', method: 'call', value: { plugin: 'torch', method: 'draw', args: [{ at: [1, 2.5, null], deep: { on: true } }, null] },
  }]);
});

it('rejects with the error of the native side, by its name', async () => {
  answer = { error: { name: 'NotAllowedError', message: 'the camera is not allowed' } };
  const error = await torch.call('set', true).catch((failed: unknown) => failed as DOMException);
  expect((error as Error).name).toBe('NotAllowedError');
  expect((error as Error).message).toContain('the camera is not allowed');
});

it('says what cannot cross, and where it stands', async () => {
  class Shape {}
  const drawn = (value: unknown) => torch.call('draw', value).then(() => 'crossed', (error: Error) => error.message);
  expect(await drawn({ at: [new Shape()] })).toContain('torch.draw: value 1.at[0] can\'t cross to a plugin: it is Shape');
  expect(await drawn(() => 1)).toContain('it is function');
  expect(await drawn(new Date(0))).toContain('it is Date');
  expect(await drawn(Number.NaN)).toContain('it is NaN');
  expect(calls).toEqual([]);
});

it('listens at the host while anyone listens here', () => {
  const heard: unknown[] = [];
  const listener = (value: unknown) => heard.push(value);
  const emit = (plugin: string, event: string, value: unknown) => tell({ api: 'plugins', value: { plugin, event, value } });

  // The same function twice, as two listeners.
  const endFirst = torch.on('change', listener);
  const endSecond = torch.on('change', listener);
  expect(calls).toEqual([{ api: 'plugins', method: 'listen', value: { plugin: 'torch', event: 'change' } }]);
  emit('torch', 'change', true);
  emit('torch', 'other', 1);
  emit('echo', 'change', 2);
  expect(heard).toEqual([true, true]);

  endFirst();
  endFirst();
  expect(calls).toHaveLength(1);
  emit('torch', 'change', false);
  expect(heard).toEqual([true, true, false]);
  endSecond();
  expect(calls.at(-1)).toEqual({ api: 'plugins', method: 'unlisten', value: { plugin: 'torch', event: 'change' } });
  emit('torch', 'change', true);
  expect(heard).toHaveLength(3);

  torch.on('change', listener)();
  expect(calls.map(({ method }) => method)).toEqual(['listen', 'unlisten', 'listen', 'unlisten']);
});

it('has a listener that ends itself hear once, and the others go on', () => {
  const heard: string[] = [];
  const end = torch.on('change', () => {
    heard.push('once');
    end();
  });
  const endOther = torch.on('change', () => heard.push('always'));
  tell({ api: 'plugins', value: { plugin: 'torch', event: 'change', value: 1 } });
  tell({ api: 'plugins', value: { plugin: 'torch', event: 'change', value: 2 } });
  expect(heard).toEqual(['once', 'always', 'always']);
  endOther();
});

it('refuses a call to one that is not here, asks the host for nothing, and hears nothing', async () => {
  const reader = hostPlugin<{ read(): string }>('reader');
  const error = await reader.call('read').catch((failed: unknown) => failed as DOMException);
  expect((error as Error).name).toBe('NotSupportedError');
  expect((error as Error).message).toContain('the plugin "reader" is not on this device');
  reader.on('change', () => {})();
  expect(calls).toEqual([]);
});
