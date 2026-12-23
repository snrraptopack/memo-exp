/**
 * The web's APIs made of calls to the host (`lynx/apis/`), against a host this plays: what each
 * asks for, and what the app gets back.
 */
import { beforeEach, expect, it } from 'bun:test';
import { installClipboard } from '../../lynx/apis/clipboard';
import { installFiles } from '../../lynx/apis/files';
import { connectHostCalls } from '../../lynx/apis/host-calls';
import { installGeolocation } from '../../lynx/apis/location';
import { installNotification } from '../../lynx/apis/notification';
import { installShare } from '../../lynx/apis/share';
import { installVibrate } from '../../lynx/apis/vibrate';
import { File as PageFile } from '../../lynx/web-platform/blob';
import { createFetch } from '../../lynx/web-platform/fetch';
import { FormData as PageFormData } from '../../lynx/web-platform/form-data';
import type { NetworkRequest } from '../../lynx/network/messages';
import { pickFiles, setFilesBackend, takePhoto } from '../../src/files';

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
/** The host tells of something by itself. */
let tell: (event: { api: string; value: unknown }) => void = () => {};

connectHostCalls({
  send({ id, api, method, value }) {
    calls.push({ api, method, value });
    queueMicrotask(() => receive({ id, ...answerTo({ id, api, method, value }) }));
  },
  onAnswer(listener) {
    receive = listener as (answer: object) => void;
  },
  onEvent(listener) {
    tell = listener;
  },
});

const native = {} as Navigator;
installClipboard(native as unknown as Record<string, unknown>);
installShare(native as unknown as Record<string, unknown>);
installVibrate(native as unknown as Record<string, unknown>);
installGeolocation(native as unknown as Record<string, unknown>);
installNotification({}, 'default');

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

// ---- Where the phone is ------------------------------------------------------------------------

const ACCRA = { latitude: 5.6, longitude: -0.19, accuracy: 20, timestamp: 1_797_000_000_000 };

/** `getCurrentPosition` as a promise. */
const place = (options?: PositionOptions) => new Promise<GeolocationPosition>((resolve, reject) => {
  native.geolocation.getCurrentPosition(resolve, reject, options);
});

it('gives the place, with null for what the phone does not know', async () => {
  answerTo = () => ({ value: ACCRA });
  const { coords, timestamp } = await place({ enableHighAccuracy: true });
  expect(calls).toEqual([{ api: 'location', method: 'now', value: { precise: true, maximumAge: 0 } }]);
  expect([coords.latitude, coords.longitude, coords.altitude, coords.speed, timestamp]).toEqual([5.6, -0.19, null, null, ACCRA.timestamp]);
});

it("fails with the web's numbers: not allowed, not known, too late", async () => {
  answerTo = () => ({ error: { name: 'NotAllowedError', message: 'no' } });
  expect(await place().catch((error: GeolocationPositionError) => [error.code, error.PERMISSION_DENIED])).toEqual([1, 1]);
  answerTo = () => ({ error: { name: 'NotReadableError', message: 'off' } });
  expect(await place().catch((error: GeolocationPositionError) => error.code)).toBe(2);

  // An answer that comes after the time is up changes nothing.
  const slow = connectSlowly();
  expect(await place({ timeout: 5 }).catch((error: GeolocationPositionError) => error.code)).toBe(3);
  slow();
});

/** Hold the host's answers back until the function this gives is called. */
function connectSlowly(): () => void {
  const answer = receive;
  const held: object[] = [];
  receive = (late) => held.push(late);
  return () => {
    receive = answer;
    held.forEach(answer);
  };
}

it('follows the phone until it is told to stop', async () => {
  const seen: number[] = [];
  const watch = native.geolocation.watchPosition(({ coords }) => seen.push(coords.latitude));
  await settle();
  tell({ api: 'location', value: { watch, position: ACCRA } });
  tell({ api: 'location', value: { watch: watch + 1, position: ACCRA } });
  native.geolocation.clearWatch(watch);
  tell({ api: 'location', value: { watch, position: ACCRA } });

  expect(seen).toEqual([5.6]);
  expect(calls.map(({ method }) => method)).toEqual(['watch', 'stop']);
});

const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

// ---- Notifications ------------------------------------------------------------------------------

/** The page's own, as Bun has none. */
const Notified = (globalThis as unknown as { Notification: typeof Notification }).Notification;

it('shows a notification once the person allows it, and hears of its press', async () => {
  const heard: string[] = [];
  const early = new Notified('Too early');
  early.onerror = () => heard.push('error');
  await settle();
  expect([heard, calls, Notified.permission]).toEqual([['error'], [], 'default']);

  answerTo = ({ method }) => ({ value: method === 'ask' ? 'granted' : null });
  expect(await Notified.requestPermission()).toBe('granted');
  expect(Notified.permission).toBe('granted');

  const note = new Notified('Ama', { body: 'At six', tag: 'room-7', data: { room: 7 } });
  note.onshow = () => heard.push('show');
  note.addEventListener('click', () => heard.push(`click ${(note.data as { room: number }).room}`));
  await settle();
  expect(calls.at(-1)).toEqual({ api: 'notification', method: 'show', value: { key: 'room-7', title: 'Ama', body: 'At six', silent: false } });

  tell({ api: 'notification', value: { key: 'room-7' } });
  // Pressed, it is gone: another press of the same name is none of its business.
  tell({ api: 'notification', value: { key: 'room-7' } });
  expect(heard).toEqual(['error', 'show', 'click 7']);
});

it('gives each notification without a tag a name of its own, and closes it by that', async () => {
  const [one, two] = [new Notified('One'), new Notified('Two')];
  await settle();
  const keys = calls.map(({ value }) => (value as { key: string }).key);
  expect(new Set(keys).size).toBe(2);
  one.close();
  one.close();
  expect(calls.slice(2)).toEqual([{ api: 'notification', method: 'close', value: keys[0] }]);
  two.close();
});

// ---- Files ----------------------------------------------------------------------------------------

it("leaves a picked file with the host, as the web's File, and reads it only when the app does", async () => {
  installFiles();
  const text = 'a longer text';
  answerTo = ({ method, value }) => {
    if (method === 'pick') {
      return { value: [
        { file: 1, name: 'note.txt', type: 'text/plain', size: text.length, address: 'file:///picked/1' },
        { file: 2, name: 'none', type: '', size: 0, address: 'file:///picked/2' },
      ] };
    }
    const { file, from, to } = value as { file: number; from: number; to: number };
    return { value: file === 1 ? btoa(text.slice(from, to)) : '' };
  };

  const files = await pickFiles({ accept: '.txt', multiple: true });
  expect(calls[0]!.value).toEqual({ accept: '.txt', multiple: true, maxSize: 0 });
  expect(files.map(({ name, type, size }) => [name, type.split(';')[0], size])).toEqual([['note.txt', 'text/plain', 13], ['none', '', 0]]);
  expect(calls).toHaveLength(1);
  expect(await files[0]!.text()).toBe(text);
  expect(await files[0]!.slice(2, 8).text()).toBe('longer');
  expect(await files[1]!.text()).toBe('');

  // Nothing taken, and a photo smaller than the camera's own unless the app says otherwise.
  answerTo = () => ({ value: [] });
  expect(await takePhoto()).toBeNull();
  expect(calls.at(-1)!.value).toEqual({ maxSize: 2048 });
  setFilesBackend(null);
});

it('has the host send, show and shrink a picked photo, and never takes its bytes', async () => {
  installFiles();
  answerTo = ({ method }) => ({
    pick: { value: [{ file: 7, name: 'photo.png', type: 'image/png', size: 5_000_000, address: 'file:///picked/7' }] },
    measure: { value: { width: 4000, height: 3000 } },
    draw: { value: { file: 8, name: 'blob', type: 'image/jpeg', size: 300_000, address: 'file:///picked/8' } },
  })[method]!;
  const [photo] = await pickFiles({ accept: 'image/*' });

  // As web apps make a photo smaller before they send it.
  const page = globalThis as unknown as {
    createImageBitmap(file: unknown): Promise<{ width: number; height: number }>;
    OffscreenCanvas: new (width: number, height: number) => {
      getContext(kind: '2d'): { drawImage(picture: unknown, ...places: number[]): void };
      convertToBlob(options: object): Promise<Blob>;
    };
  };
  const picture = await page.createImageBitmap(photo);
  expect([picture.width, picture.height]).toEqual([4000, 3000]);
  const canvas = new page.OffscreenCanvas(1600, 1200);
  canvas.getContext('2d').drawImage(picture, 0, 0, 1600, 1200);
  const smaller = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  expect(calls.at(-1)!.value).toEqual({
    width: 1600, height: 1200, type: 'image/jpeg', quality: 85,
    drawings: [{ file: 7, from: [0, 0, 4000, 3000], to: [0, 0, 1600, 1200] }],
  });

  // In a form, only its number goes to the network, between the form's own text.
  const sent: NetworkRequest[] = [];
  const fetchOnPage = createFetch({ send: (request) => { sent.push(request); }, abort: () => {}, onResponse: () => () => {} });
  const form = new PageFormData();
  form.append('text', 'hello');
  form.append('photo', new PageFile([smaller as never], 'photo.jpg', { type: 'image/jpeg' }));
  void fetchOnPage('https://kasa.test/upload', { method: 'POST', body: form });
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  const { parts } = sent[0]!.body as { parts: ({ text: string } | object)[] };
  expect(parts[1]).toEqual({ file: 8, from: 0, to: 300_000 });
  expect((parts[0] as { text: string }).text).toContain('filename="photo.jpg"');
  expect((parts[2] as { text: string }).text).toEndWith('--\r\n');
  expect(calls.some(({ method }) => method === 'read')).toBe(false);
  setFilesBackend(null);
});
