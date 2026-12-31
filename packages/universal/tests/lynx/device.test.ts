/**
 * What a native page can ask about its device (`lynx/window/`): the answers follow
 * what the host says, and each change sends the event a browser would.
 */
import { afterAll, beforeEach, expect, it } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { waitToReconnect } from '../../../data/src/live-reconnect';
import { addPageScroller } from '../../lynx/layout/page-scroll';
import { pageDocument as pageEvents } from '../../lynx/window/document';
import { setPageSize, startDevice, updateDevice } from '../../lynx/window/host-news';
import { hearOutside } from '../../lynx/window/outside-events';
import { installWindow } from '../../lynx/window/window';

const NAMES = ['navigator', 'matchMedia', 'window', 'document', 'addEventListener', 'removeEventListener', 'dispatchEvent', 'innerWidth', 'innerHeight'];

// Lynx's main thread has none of these, and Bun has some: they step aside for this file.
const scope = globalThis as unknown as Record<string, unknown>;
const own = NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(scope, name)] as const);
for (const name of NAMES) {
  if (name.startsWith('inner')) delete scope[name];
  else Object.defineProperty(scope, name, { value: undefined, writable: true, configurable: true });
}
installWindow();
const pageDocument = scope.document as Document;

afterAll(() => {
  for (const [name, descriptor] of own) {
    delete scope[name];
    if (descriptor !== undefined) Object.defineProperty(scope, name, descriptor);
  }
});

const USUAL = { online: true, visible: true, dark: false, reducedMotion: false, languages: ['en-GH', 'ak'] };
beforeEach(() => {
  startDevice(USUAL);
});

it('answers with what the host said at the start', () => {
  expect(navigator.onLine).toBe(true);
  expect(navigator.language).toBe('en-GH');
  expect(navigator.languages).toEqual(['en-GH', 'ak']);
  expect(pageDocument.visibilityState).toBe('visible');
  expect(pageDocument.hidden).toBe(false);
});

it('sends an event for what changed, and none for what did not', () => {
  const seen: string[] = [];
  const listen = (target: Pick<EventTarget, 'addEventListener'>, type: string) => {
    target.addEventListener(type, () => seen.push(type));
  };
  listen(globalThis, 'online');
  listen(globalThis, 'offline');
  listen(globalThis, 'languagechange');
  listen(pageDocument, 'visibilitychange');

  updateDevice(USUAL);
  expect(seen).toEqual([]);
  updateDevice({ ...USUAL, online: false });
  updateDevice({ ...USUAL, online: false });
  expect(navigator.onLine).toBe(false);
  updateDevice(USUAL);
  updateDevice({ ...USUAL, visible: false });
  expect(pageDocument.visibilityState).toBe('hidden');
  updateDevice({ ...USUAL, languages: ['fr'] });
  expect(seen).toEqual(['offline', 'online', 'visibilitychange', 'languagechange', 'visibilitychange']);
});

it('answers whether the person prefers a dark look, and says when that turns', () => {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const light = matchMedia('( prefers-color-scheme:LIGHT )');
  expect([dark.matches, light.matches, light.media]).toEqual([false, true, '(prefers-color-scheme: light)']);
  expect(matchMedia('(prefers-color-scheme: dark)')).toBe(dark);

  const turns: boolean[] = [];
  const onChange = (event: MediaQueryListEvent) => turns.push(event.matches);
  dark.addEventListener('change', onChange);
  light.addListener(onChange);
  updateDevice({ ...USUAL, dark: true });
  dark.removeEventListener('change', onChange);
  light.removeListener(onChange);
  updateDevice(USUAL);
  expect(turns).toEqual([true, false]);
});

it('answers whether the person turned animations off, and says when that turns', () => {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const turns: boolean[] = [];
  still.addEventListener('change', (event) => turns.push(event.matches));
  updateDevice({ ...USUAL, reducedMotion: true });
  expect([still.matches, matchMedia('(prefers-reduced-motion)').matches]).toEqual([true, true]);
  updateDevice(USUAL);
  expect(turns).toEqual([true, false]);
});

it("answers how the app's window is on a computer, for a title bar of its own, and says when that turns", () => {
  expect([matchMedia('(display-mode: standalone)').matches, matchMedia('(display-mode: borderless)').matches]).toEqual([true, false]);
  const large = matchMedia('(display-state: maximized)');
  const turns: boolean[] = [];
  large.addEventListener('change', (event) => turns.push(event.matches));
  updateDevice({ displayMode: 'borderless', displayState: 'maximized' });
  expect([matchMedia('(display-mode: borderless)').matches, large.matches]).toEqual([true, true]);
  // A host says all but this again as the network goes.
  updateDevice({ ...USUAL, online: false });
  expect(large.matches).toBe(true);
  updateDevice({ ...USUAL, displayMode: 'standalone', displayState: 'normal' });
  expect(turns).toEqual([true, false]);
});

it("answers for the page's size, and says when an answer turns", () => {
  setPageSize(400, 800);
  const wide = matchMedia('screen and (min-width: 600px) and (orientation: landscape)');
  const turns: boolean[] = [];
  wide.addEventListener('change', (event) => turns.push(event.matches));
  let resized = 0;
  addEventListener('resize', () => { resized += 1; });
  expect([wide.matches, matchMedia('(max-width: 30em)').matches, innerWidth, innerHeight]).toEqual([false, true, 400, 800]);

  setPageSize(800, 400);
  setPageSize(800, 400);
  expect([
    matchMedia('(width >= 760px)').matches,
    matchMedia('(width>=760px)').matches,
    matchMedia('(width < 760px)').matches,
    matchMedia('(600px <= width <= 900px)').matches,
  ]).toEqual([true, true, false, true]);
  setPageSize(900, 400);
  expect([wide.matches, innerWidth]).toEqual([true, 900]);
  expect(turns).toEqual([true]);
  expect(resized).toBe(2);
});

it('says of any other query that it does not know it', () => {
  const unknown = matchMedia('(min-width: 1px) and (environment-blending: opaque)');
  expect([unknown.matches, unknown.media]).toEqual([false, 'not all']);
});

it('answers a query as a browser on such a device does', () => {
  updateDevice({ ...USUAL, dark: false });
  const holds = (...queries: string[]) => queries.map((query) => matchMedia(query).matches);
  expect(holds('print', 'not print', 'only screen and (min-width: 1px)', 'print, screen')).toEqual([false, true, true, true]);
  expect(holds('(min-width: 9000px) or (min-width: 1px)', 'not (min-width: 1px)', '(not (min-width: 1px)) or (width > 0px)')).toEqual([true, false, true]);
  expect(holds('(prefers-reduced-motion: reduce)', '(prefers-reduced-motion: no-preference)', '(prefers-reduced-motion)')).toEqual([false, true, false]);
  // One that is not known says nothing of the others in a list.
  expect(holds('(environment-blending: opaque), (min-width: 1px)', '(aspect-ratio > 1/100)', '(min-resolution: 0.5dppx)')).toEqual([true, true, true]);
  stubGlobal('SystemInfo', { platform: 'Android' });
  expect(holds('(hover: hover)', '(pointer: coarse)', '(hover)')).toEqual([false, true, false]);
  stubGlobal('SystemInfo', { platform: 'Windows' });
  expect(holds('(hover: hover)', '(pointer: coarse)', '(hover)')).toEqual([true, false, true]);
});

it("ends the live data's wait to reconnect when the network or the person comes back", async () => {
  const wait = () => waitToReconnect(60_000, new AbortController().signal);

  updateDevice({ ...USUAL, online: false });
  const network = wait();
  updateDevice(USUAL);
  await network;

  updateDevice({ ...USUAL, visible: false });
  const person = wait();
  updateDevice(USUAL);
  await person;
});

it("sends the window's scroll event as the page scrolls, once for a frame and not while Lynx draws it", () => {
  let lynxScrolled: (event: { detail: { scrollTop: number } }) => void = () => {};
  let drawNext: () => void = () => {};
  stubGlobal('__CreateScrollView', () => ({}));
  for (const name of ['__GetElementUniqueID', '__SetAttribute', '__SetInlineStyles', '__SetClasses', '__AppendElement']) {
    stubGlobal(name, () => 0);
  }
  stubGlobal('__AddEventListener', (_element: unknown, _name: string, listener: typeof lynxScrolled) => { lynxScrolled = listener; });
  stubGlobal('requestAnimationFrame', (draw: () => void) => { drawNext = draw; });
  // The page's scroller adds these itself. They go again with the stubs.
  for (const name of ['scrollTo', 'scroll', 'scrollBy', 'scrollX', 'scrollY', 'pageYOffset']) {
    stubGlobal(name, undefined);
  }
  addPageScroller({} as never);

  const heard: string[] = [];
  const onWindow = () => heard.push(`window ${scrollY}`);
  addEventListener('scroll', onWindow);
  pageDocument.addEventListener('scroll', () => heard.push(`document ${scrollY}`));
  lynxScrolled({ detail: { scrollTop: 40 } });
  lynxScrolled({ detail: { scrollTop: 90 } });
  expect(heard).toEqual([]);
  drawNext();
  expect(heard.splice(0)).toEqual(['document 90', 'window 90']);

  // Lynx may say again where the page is. It has not moved.
  drawNext = () => {};
  lynxScrolled({ detail: { scrollTop: 90 } });
  drawNext();
  expect(heard).toEqual([]);

  removeEventListener('scroll', onWindow);
  lynxScrolled({ detail: { scrollTop: 10 } });
  drawNext();
  expect(heard).toEqual(['document 10']);
  unstubAllGlobals();
});

it('hears of an element\'s event last of all, document before window', () => {
  const heard: string[] = [];
  const event = { type: 'click', propagationStopped: false, immediatePropagationStopped: false, reach() {} };
  const types: string[] = [];
  hearOutside((type) => types.push(type));
  (scope as unknown as Window).addEventListener('click', () => heard.push('window'));
  pageDocument.addEventListener('click', () => heard.push('document'));
  expect(types.filter((type) => type === 'click')).toEqual(['click']);

  pageEvents.passDown(event);
  expect(heard).toEqual([]);
  pageEvents.passUp(event);
  expect(heard.splice(0)).toEqual(['document', 'window']);
  pageEvents.passUp({ ...event, propagationStopped: true });
  expect(heard).toEqual([]);
});
