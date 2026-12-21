/**
 * The web's APIs made of calls to the host (`lynx/apis/`), against a host this plays: what each
 * asks for, and what the app gets back.
 */
import { beforeEach, expect, it } from 'bun:test';
import { installClipboard } from '../../lynx/apis/clipboard';
import { connectHostCalls } from '../../lynx/apis/host-calls';
import { installShare } from '../../lynx/apis/share';
import { installVibrate } from '../../lynx/apis/vibrate';

interface Call {
  readonly id: number;
  readonly api: string;
  readonly method: string;
  readonly value: unknown;
}

/** What the page asked for, and the host's answer to each. */
let calls: Omit<Call, 'id'>[] = [];
let answerTo: (call: Call) => object = () => ({});
let receive: (answer: object) => void = () => {};

connectHostCalls({
  send({ id, api, method, value }) {
    calls.push({ api, method, value });
    queueMicrotask(() => receive({ id, ...answerTo({ id, api, method, value }) }));
  },
  onAnswer(listener) {
    receive = listener as (answer: object) => void;
  },
});

const native = {} as Navigator;
installClipboard(native as unknown as Record<string, unknown>);
installShare(native as unknown as Record<string, unknown>);
installVibrate(native as unknown as Record<string, unknown>);

beforeEach(() => {
  calls = [];
  answerTo = () => ({});
});

it('copies and pastes text', async () => {
  await native.clipboard.writeText('amber-otter-4821');
  expect(calls).toEqual([{ api: 'clipboard', method: 'write', value: 'amber-otter-4821' }]);

  answerTo = () => ({ value: 'pasted' });
  expect(await native.clipboard.readText()).toBe('pasted');
  answerTo = () => ({ value: null });
  expect(await native.clipboard.readText()).toBe('');
});

it("rejects with the host's error, named as the web names it", async () => {
  answerTo = () => ({ error: { name: 'NotAllowedError', message: 'not now' } });
  const error = await native.clipboard.readText().catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(DOMException);
  expect(error).toMatchObject({ name: 'NotAllowedError', message: 'not now' });
});

it('gives each of several calls its own answer, in whatever order they come', async () => {
  answerTo = ({ method }) => ({ value: method === 'read' ? 'text' : null });
  const answers = await Promise.all([native.clipboard.readText(), native.clipboard.writeText('x'), native.clipboard.readText()]);
  expect(answers).toEqual(['text', undefined, 'text']);
});

it('shares a title, a text and a link', async () => {
  await native.share({ title: 'Banter', text: 'Join me', url: 'https://banter.dev/r/x' });
  expect(calls[0]!.value).toEqual({ title: 'Banter', text: 'Join me', url: 'https://banter.dev/r/x' });

  expect(native.canShare({ text: 'x' })).toBe(true);
  expect(native.canShare({})).toBe(false);
  expect(native.canShare({ files: [new File([], 'a.png')] })).toBe(false);
  await expect(native.share({})).rejects.toThrow(TypeError);
});

it('buzzes for a time or a pattern, and refuses what is neither', () => {
  expect(native.vibrate(12.4)).toBe(true);
  expect(native.vibrate([100, 50, 100])).toBe(true);
  expect(native.vibrate(0)).toBe(true);
  expect(native.vibrate([10, -1])).toBe(false);
  expect(calls.map(({ value }) => value)).toEqual([[12], [100, 50, 100], [0]]);
});
