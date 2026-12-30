/**
 * The web's APIs made of calls to the host (`lynx/apis/`), against a host this plays: what each
 * asks for, and what the app gets back.
 */
import { beforeEach, expect, it } from 'bun:test';
import { installClipboard } from '../../apis/clipboard/page';
import { installBattery } from '../../apis/battery/page';
import { installContacts } from '../../apis/contacts/page';
import { installFiles } from '../../apis/files/page';
import { callHost, connectHostCalls, onHostEvent } from '../../lynx/host/host-calls';
import { installGeolocation } from '../../apis/location/page';
import { installHiddenLocation } from '../../apis/location-hidden/page';
import { installNotification } from '../../apis/notification/page';
import { installPermissions } from '../../apis/permissions/page';
import { installPush } from '../../apis/push/page';
import { installShare } from '../../apis/share/page';
import { installVibrate } from '../../apis/vibrate/page';
import { installWakeLock } from '../../apis/wakelock/page';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { pageDocument } from '../../lynx/window/document';
import { setLocationHandlers } from '../../lynx/window/location';
import { Event as PageEvent } from '../../lynx/web-platform/events';
import { File as PageFile } from '../../lynx/web-platform/blob';
import { createFetch } from '../../lynx/web-platform/fetch';
import { FormData as PageFormData } from '../../lynx/web-platform/form-data';
import type { NetworkRequest } from '../../lynx/network/messages';
import { canOpenSettings, openSettings, setSettingsBackend } from '../../apis/permissions/app';
import { pickFiles, setFilesBackend, takePhoto } from '../../apis/files/app';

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
installHiddenLocation(native as unknown as Record<string, unknown>);
installWakeLock(native as unknown as Record<string, unknown>);
installContacts(native as unknown as Record<string, unknown>);
installBattery(native as unknown as Record<string, unknown>);
installNotification({}, 'default');
installPush();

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
  expect(calls).toEqual([
    { api: 'location', method: 'allow', value: { precise: true } },
    { api: 'location', method: 'now', value: { precise: true, maximumAge: 0 } },
  ]);
  expect([coords.latitude, coords.longitude, coords.altitude, coords.speed, timestamp]).toEqual([5.6, -0.19, null, null, ACCRA.timestamp]);
});

it("fails with the web's numbers: not allowed, not known, too late", async () => {
  answerTo = () => ({ error: { name: 'NotAllowedError', message: 'no' } });
  expect(await place().catch((error: GeolocationPositionError) => [error.code, error.PERMISSION_DENIED])).toEqual([1, 1]);
  answerTo = () => ({ error: { name: 'NotReadableError', message: 'off' } });
  expect(await place().catch((error: GeolocationPositionError) => error.code)).toBe(2);

  // An answer that comes after the time is up changes nothing.
  let slow = () => {};
  answerTo = ({ method }) => {
    if (method === 'allow') {
      queueMicrotask(() => { slow = connectSlowly(); });
    }
    return { value: ACCRA };
  };
  expect(await place({ timeout: 5 }).catch((error: GeolocationPositionError) => error.code)).toBe(3);
  slow();
});

it('counts no time while the person is being asked', async () => {
  answerTo = () => ({ value: ACCRA });
  const answered = connectSlowly();
  const found = place({ timeout: 5 }).then(({ coords }) => coords.latitude, (error: GeolocationPositionError) => error.message);
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  answered();
  expect(await found).toBe(ACCRA.latitude);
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

it('says that location is turned off, and goes on once it is on again', async () => {
  const heard: unknown[] = [];
  const watch = native.geolocation.watchPosition(({ coords }) => heard.push(coords.latitude), ({ code, message }) => heard.push([code, message]));
  const quiet = native.geolocation.watchPosition(({ coords }) => heard.push(coords.latitude));
  await settle();
  tell({ api: 'location', value: { watch, problem: 'location is turned off on this phone.' } });
  tell({ api: 'location', value: { watch: quiet, problem: 'location is turned off on this phone.' } });
  tell({ api: 'location', value: { watch, position: ACCRA } });
  expect(heard).toEqual([[2, 'location is turned off on this phone.'], 5.6]);
  native.geolocation.clearWatch(watch);
  native.geolocation.clearWatch(quiet);
});

it('goes on while the app is hidden for a watch that says why, from the answer of the person to its end', async () => {
  const watch = native.geolocation.watchPosition(() => {}, null, { whileHidden: 'Ama can see where you are.', enableHighAccuracy: true });
  await settle();
  expect(calls).toEqual([
    { api: 'location', method: 'watch', value: { watch, precise: true } },
    // Answered with the first, so the person is asked once.
    { api: 'location', method: 'allow', value: { precise: true } },
    { api: 'location-hidden', method: 'keep', value: { watch, text: 'Ama can see where you are.' } },
  ]);
  native.geolocation.clearWatch(watch);
  native.geolocation.clearWatch(watch);
  expect(calls.slice(3)).toEqual([
    { api: 'location', method: 'stop', value: { watch } },
    { api: 'location-hidden', method: 'end', value: { watch } },
  ]);
});

it('keeps nothing going for a watch the person refused, or one that was stopped while they were asked', async () => {
  answerTo = () => ({ error: { name: 'NotAllowedError', message: 'no' } });
  const codes: number[] = [];
  native.geolocation.watchPosition(() => {}, ({ code }) => codes.push(code), { whileHidden: 'Ama can see where you are.' });
  await settle();
  expect([codes, calls.map(({ api }) => api)]).toEqual([[1], ['location', 'location']]);

  calls = [];
  answerTo = () => ({ value: null });
  const answered = connectSlowly();
  native.geolocation.clearWatch(native.geolocation.watchPosition(() => {}, null, { whileHidden: 'Ama can see where you are.' }));
  answered();
  await settle();
  expect(calls.some(({ api, method }) => api === 'location-hidden' && method === 'keep')).toBe(false);
});

it('warns when the phone does not let a watch go on, and the watch itself stays', async () => {
  answerTo = ({ api }) => (api === 'location-hidden' ? { error: { name: 'NotAllowedError', message: 'the app is in the background' } } : { value: null });
  const warned: string[] = [];
  const { warn } = console;
  console.warn = (text: string) => { warned.push(text); };
  const seen: number[] = [];
  const watch = native.geolocation.watchPosition(({ coords }) => seen.push(coords.latitude), null, { whileHidden: 'Ama can see where you are.' });
  await settle();
  console.warn = warn;
  tell({ api: 'location', value: { watch, position: ACCRA } });
  native.geolocation.clearWatch(watch);
  expect(warned).toEqual([expect.stringMatching(/whileHidden[^]*in the background[^]*Fix: /)]);
  expect(seen).toEqual([5.6]);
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
  expect(calls.at(-1)).toEqual({ api: 'notification', method: 'show', value: { key: 'room-7', title: 'Ama', body: 'At six', silent: false, renotify: false, path: '' } });

  tell({ api: 'notification', value: { key: 'room-7' } });
  // Pressed, it is gone: another press of the same name is none of its business.
  tell({ api: 'notification', value: { key: 'room-7' } });
  expect(heard).toEqual(['error', 'show', 'click 7']);
});

it('opens the page of a notification that is pressed, unless a handler prevents it', async () => {
  const opened: string[] = [];
  setLocationHandlers({ navigate() {}, reload() {}, open: (path) => opened.push(path) });

  const note = new Notified('Alert', { tag: 'alert-7', navigate: '/alert/7?from=note#map' });
  await settle();
  expect((calls.at(-1)!.value as { path: string }).path).toBe('/alert/7?from=note#map');
  tell({ api: 'notification', value: { key: 'alert-7', path: '/alert/7?from=note#map' } });

  const kept = new Notified('Alert', { tag: 'alert-8', navigate: '/alert/8' });
  kept.onclick = (event) => event.preventDefault();
  await settle();
  tell({ api: 'notification', value: { key: 'alert-8', path: '/alert/8' } });

  // Made before the app was closed: the page has nothing of it, and the host kept where it leads.
  tell({ api: 'notification', value: { key: 'from-yesterday', path: '/alert/9' } });
  tell({ api: 'notification', value: { key: 'without-a-page', path: null } });
  expect(opened).toEqual(['/alert/7?from=note#map', '/alert/9']);

  // Another site is no page of the app.
  void new Notified('Out', { tag: 'out', navigate: 'https://example.com/a' });
  await settle();
  expect((calls.at(-1)!.value as { path: string }).path).toBe('');
  expect(note.navigate).toEndWith('/alert/7?from=note#map');
  setLocationHandlers(null);
});

// ---- News from the app's server ------------------------------------------------------------------

const { pushManager } = globalThis as unknown as Window;
/** Bytes counting up from `first`, as a message's address writes them. A public key has 65, and begins with a 4. */
const bytes = (count: number, first: number) => Buffer.from(Array.from({ length: count }, (_, at) => first + at)).toString('base64url');
const SERVER_KEY = bytes(65, 4);
/** What the phone keeps of a subscription. */
const KEPT = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc:def',
  applicationServerKey: SERVER_KEY,
  p256dh: bytes(65, 4),
  auth: bytes(16, 100),
};

it('subscribes to messages from the server, and gives what the server needs to send them', async () => {
  answerTo = () => ({ value: KEPT });
  const subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: SERVER_KEY });
  expect(calls).toEqual([{ api: 'push', method: 'subscribe', value: { key: SERVER_KEY, origin: expect.any(String) } }]);
  // As a browser writes one, and as `sendPush` of `@auwla/server/push` takes it.
  expect(JSON.parse(JSON.stringify(subscription))).toEqual({ endpoint: KEPT.endpoint, expirationTime: null, keys: { p256dh: KEPT.p256dh, auth: KEPT.auth } });
  expect([subscription.endpoint, subscription.getKey('auth')!.byteLength, subscription.getKey('p256dh')!.byteLength]).toEqual([KEPT.endpoint, 16, 65]);

  // The key as bytes, as many examples for the web have it.
  await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: subscription.options.applicationServerKey! });
  await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(subscription.options.applicationServerKey!) });
  expect(calls.slice(1).map(({ value }) => (value as { key: string }).key)).toEqual([SERVER_KEY, SERVER_KEY]);

  answerTo = () => ({ value: true });
  expect(await subscription.unsubscribe()).toBe(true);
  expect(calls.at(-1)).toEqual({ api: 'push', method: 'unsubscribe', value: KEPT.endpoint });
  answerTo = () => ({ value: null });
  expect(await pushManager.getSubscription()).toBeNull();
  answerTo = () => ({ value: 'prompt' });
  expect(await pushManager.permissionState()).toBe('prompt');
});

it('says what a subscription lacks', async () => {
  for (const applicationServerKey of [undefined, '', 'no key', KEPT.auth, new Uint8Array(65)]) {
    const refused = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }).catch((error: unknown) => error);
    expect(refused).toMatchObject({ name: 'InvalidAccessError', message: expect.stringContaining('auwla push-keys') });
  }
  await expect(pushManager.subscribe({ applicationServerKey: SERVER_KEY })).rejects.toMatchObject({ name: 'NotAllowedError' });
  expect(calls).toEqual([]);
});

// ---- The screen, contacts and the battery ----------------------------------------------------------

/** The app is left, or come back to. */
function show(state: 'visible' | 'hidden'): void {
  Object.defineProperty(pageDocument, 'visibilityState', { configurable: true, value: state });
  pageDocument.dispatchEvent(new PageEvent('visibilitychange'));
}

it('keeps the screen on while anything holds it, and no longer than the app is in front', async () => {
  // Coming back, the page asks again whether notifications are allowed.
  answerTo = ({ method }) => ({ value: method === 'permission' ? 'granted' : null });
  const released: string[] = [];
  const [one, two] = [await native.wakeLock.request('screen'), await native.wakeLock.request()];
  one.onrelease = () => released.push('one');
  two.addEventListener('release', () => released.push('two'));
  await one.release();
  await one.release();
  expect([one.released, two.released, calls.map(({ value }) => value)]).toEqual([true, false, [true, true]]);

  show('hidden');
  expect([two.released, released, calls.at(-1)!.value]).toEqual([true, ['one', 'two'], false]);
  await expect(native.wakeLock.request('screen')).rejects.toMatchObject({ name: 'NotAllowedError' });
  show('visible');
  const again = await native.wakeLock.request('screen');
  expect(again.released).toBe(false);
  await again.release();
});

it('gives whom the person chose, with a list for each that was asked for', async () => {
  answerTo = ({ value }) => ({ value: value === 'email' ? { name: 'Ama', email: 'ama@example.com' } : { name: 'Kofi', tel: '+233 20 123' } });
  expect(await native.contacts.select(['name', 'tel'])).toEqual([{ name: ['Kofi'], tel: ['+233 20 123'] }]);
  expect(await native.contacts.select(['email'])).toEqual([{ email: ['ama@example.com'] }]);
  expect(await native.contacts.select(['name', 'email', 'tel'])).toEqual([{ name: ['Kofi'], email: [], tel: ['+233 20 123'] }]);
  expect(calls.map(({ value }) => value)).toEqual(['tel', 'email', 'tel']);

  answerTo = () => ({ value: null });
  expect(await native.contacts.select(['name'])).toEqual([]);
  await expect(native.contacts.select([])).rejects.toThrow(TypeError);
  await expect(native.contacts.select(['address'])).rejects.toThrow('not "address"');

  // One list at a time, and another once it is closed, also after a failure.
  answerTo = () => ({ error: { name: 'NotSupportedError', message: 'no list' } });
  const [first, second] = await Promise.allSettled([native.contacts.select(['tel']), native.contacts.select(['tel'])]);
  expect([(first as PromiseRejectedResult).reason.name, (second as PromiseRejectedResult).reason.name]).toEqual(['NotSupportedError', 'InvalidStateError']);
  await expect(native.contacts.select(['tel'])).rejects.toMatchObject({ name: 'NotSupportedError' });
});

it('tells how full the phone is, and of what changes', async () => {
  answerTo = () => ({ error: { name: 'NotAllowedError', message: 'not yet' } });
  await expect(native.getBattery()).rejects.toThrow('not yet');

  answerTo = () => ({ value: { level: 0.4, charging: false, untilFull: -1 } });
  const battery = await native.getBattery();
  expect(await native.getBattery()).toBe(battery);
  expect([battery.level, battery.charging, battery.chargingTime, battery.dischargingTime]).toEqual([0.4, false, Infinity, Infinity]);

  const heard: string[] = [];
  battery.onlevelchange = () => heard.push(`level ${battery.level}`);
  battery.addEventListener('chargingchange', () => heard.push(`charging ${battery.charging}`));
  battery.onchargingtimechange = () => heard.push(`full in ${battery.chargingTime}`);
  tell({ api: 'battery', value: { level: 0.39, charging: false, untilFull: -1 } });
  tell({ api: 'battery', value: { level: 0.39, charging: false, untilFull: -1 } });
  tell({ api: 'battery', value: { level: 0.39, charging: true, untilFull: 1800 } });
  expect(heard).toEqual(['level 0.39', 'charging true', 'full in 1800']);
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

// ---- What the person allows ---------------------------------------------------------------------

it('says what the person allows, and tells when they change it', async () => {
  stubGlobal('SystemInfo', { platform: 'windows' });
  let state = 'prompt';
  answerTo = () => ({ value: state });
  installPermissions(native as unknown as Record<string, unknown>);
  const status = await native.permissions.query({ name: 'geolocation' });
  expect(calls).toEqual([{ api: 'permissions', method: 'state', value: 'geolocation' }]);
  expect([status.name, status.state]).toEqual(['geolocation', 'prompt']);

  const heard: string[] = [];
  status.onchange = (event) => heard.push(`handler ${(event.target as PermissionStatus).state}`);
  status.addEventListener('change', () => heard.push('listener'));
  // They answered a question: once with what it was, and then with another.
  tell({ api: 'permissions', value: null });
  await settle();
  state = 'denied';
  tell({ api: 'permissions', value: null });
  await settle();
  expect(heard).toEqual(['handler denied', 'listener']);

  // Back from the phone's settings.
  state = 'granted';
  pageDocument.dispatchEvent(new PageEvent('visibilitychange'));
  await settle();
  expect(heard.slice(2)).toEqual(['handler granted', 'listener']);

  await expect(native.permissions.query({ name: 'midi' as PermissionName })).rejects.toThrow(TypeError);
  unstubAllGlobals();
});

it("opens the app's page in the phone's settings, where there is one", async () => {
  setSettingsBackend(null);
  expect(canOpenSettings()).toBe(false);
  await expect(openSettings()).rejects.toThrow('canOpenSettings()');

  stubGlobal('SystemInfo', { platform: 'Android' });
  installPermissions({});
  expect(canOpenSettings()).toBe(true);
  await openSettings();
  expect(calls.at(-1)).toMatchObject({ api: 'permissions', method: 'settings' });
  unstubAllGlobals();
  setSettingsBackend(null);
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

  // Nothing taken, and the photo as the camera makes it unless the app says otherwise.
  answerTo = () => ({ value: [] });
  expect(await takePhoto()).toBeNull();
  expect(calls.at(-1)!.value).toEqual({ maxSize: 0 });
  setFilesBackend(null);
});

it('has the host send a picked photo, and never takes its bytes', async () => {
  installFiles();
  answerTo = ({ method }) => ({
    pick: { value: [{ file: 7, name: 'photo.png', type: 'image/png', size: 5_000_000, address: 'file:///picked/7' }] },
  })[method]!;
  const [photo] = await pickFiles({ accept: 'image/*' });

  // In a form, only its number goes to the network, between the form's own text.
  const sent: NetworkRequest[] = [];
  const fetchOnPage = createFetch({ send: (request) => { sent.push(request); }, abort: () => {}, onResponse: () => () => {} });
  const form = new PageFormData();
  form.append('text', 'hello');
  form.append('photo', new PageFile([photo as never], 'photo.jpg', { type: 'image/jpeg' }));
  void fetchOnPage('https://kasa.test/upload', { method: 'POST', body: form });
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  const { parts } = sent[0]!.body as { parts: ({ text: string } | object)[] };
  expect(parts[1]).toEqual({ file: 7, from: 0, to: 5_000_000 });
  expect((parts[0] as { text: string }).text).toContain('filename="photo.jpg"');
  expect((parts[2] as { text: string }).text).toEndWith('--\r\n');
  expect(calls.some(({ method }) => method === 'read')).toBe(false);
  setFilesBackend(null);
});

it("gives an app ordinary objects and lists, where the phone's bridge gives tables of its own", async () => {
  // As on Android: they read like an object and a list, and refuse most else.
  const table = (fields: object) => Object.freeze(Object.assign(Object.create(null) as object, fields));
  const lights = Object.freeze([table({ name: 'red', on: true }), table({ name: 'blue', on: false })]);

  answerTo = () => ({ value: table({ lights, at: null }) });
  const answer = await callHost('plugins', 'call') as { lights: { name: string; on: boolean }[]; at: null };
  expect(answer).toStrictEqual({ lights: [{ name: 'red', on: true }, { name: 'blue', on: false }], at: null });
  answer.lights.sort((one, other) => one.name.localeCompare(other.name));
  answer.lights[0]!.on = true;
  expect(answer.lights).toStrictEqual([{ name: 'blue', on: true }, { name: 'red', on: true }]);

  const heard: unknown[] = [];
  onHostEvent('lights', (value) => heard.push(value));
  tell({ api: 'lights', value: lights });
  tell({ api: 'lights', value: 'off' });
  expect(heard).toStrictEqual([[{ name: 'red', on: true }, { name: 'blue', on: false }], 'off']);
});

it('gives an app a field called __proto__ as a field, whatever a plugin was sent', async () => {
  answerTo = () => ({ value: JSON.parse('{ "__proto__": { "isAdmin": true } }') as object });
  const answer = await callHost('plugins', 'call') as { isAdmin?: boolean };
  expect(answer.isAdmin).toBeUndefined();
  expect(Object.keys(answer)).toEqual(['__proto__']);
});
