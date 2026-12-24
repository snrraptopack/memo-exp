/**
 * `document.cookie` on a native page (`lynx/saved/document-cookie.ts`), together with the jar of the desktop host that it
 * reads from and writes to (`desktop/cookies.js`).
 */
import { afterAll, beforeEach, expect, it } from 'bun:test';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-expect-error The hosts are plain JavaScript, as Lynxtron runs them.
import { cookiesForPage, openCookies, serveCookies } from '../../desktop/cookies.js';
import { COOKIES, startCookies, type CookiesNow, type CookieWrite } from '../../lynx/saved/document-cookie';
import { installDevice } from '../../lynx/web-platform/device';
import { Location } from '../../lynx/web-platform/location';

interface Jar {
  headerFor(url: string): string | undefined;
  keep(url: string, cookies: readonly string[]): void;
}

const SHOP = 'https://shop.example.com';
const folder = mkdtempSync(join(tmpdir(), 'auwla-document-cookie-'));
const file = join(folder, 'app.cookies.json');

const scope = globalThis as unknown as Record<string, unknown>;
const ownLocation = Object.getOwnPropertyDescriptor(scope, 'location');
installDevice();
const page = scope.__auwlaDocument as Document;

let jar: Jar;
/** The bridge between the page and the host, which holds the messages until `deliver`. */
let toHost: CookieWrite[];
let toPage: CookiesNow[];
let window: EventEmitter;
let receive: (now: CookiesNow) => void;

function start(): void {
  jar = openCookies(file) as Jar;
  toHost = [];
  toPage = [];
  window = Object.assign(new EventEmitter(), {
    sendGlobalEvent(channel: string, now: CookiesNow) {
      expect(channel).toBe(COOKIES);
      toPage.push(now);
    },
  });
  serveCookies(window, jar);
  startCookies(cookiesForPage(jar) as string, {
    send: (write) => toHost.push(write),
    onChange: (call) => {
      receive = call;
    },
  });
}

/** What the page wrote reaches the host. */
const hostHears = (count = toHost.length) => toHost.splice(0, count).forEach((write) => window.emit('-lynx-message', 'cookie-write', write));
/** What the host said reaches the page. */
const pageHears = () => toPage.splice(0).forEach((now) => receive(now));

beforeEach(() => {
  rmSync(file, { force: true });
  Object.defineProperty(scope, 'location', { value: new Location(`${SHOP}/`), configurable: true, writable: true });
  start();
});
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
  delete scope.location;
  delete scope.__auwlaDocument;
  if (ownLocation !== undefined) Object.defineProperty(scope, 'location', ownLocation);
});

it('is empty at first, and has at once what the page writes', () => {
  expect(page.cookie).toBe('');
  page.cookie = 'tz=Africa%2FAccra; path=/; max-age=31536000; samesite=lax';
  page.cookie = 'theme=dark';
  expect(page.cookie).toBe('tz=Africa%2FAccra; theme=dark');

  page.cookie = 'theme=light';
  page.cookie = 'tz=; max-age=0; path=/';
  expect(page.cookie).toBe('theme=light');
});

it('sends what the page wrote to the server, and keeps it for the next start', () => {
  page.cookie = 'tz=Africa%2FAccra; path=/; max-age=31536000';
  hostHears();
  expect(jar.headerFor(`${SHOP}/any`)).toBe('tz=Africa%2FAccra');
  expect(jar.headerFor('https://other.example.com/')).toBeUndefined();

  start();
  expect(page.cookie).toBe('tz=Africa%2FAccra');
});

it('shows what a server sets and removes, but never what is marked HttpOnly', () => {
  jar.keep(`${SHOP}/login`, ['session=secret; Path=/; HttpOnly', 'seen=1; Path=/']);
  expect(JSON.stringify(toPage)).not.toContain('secret');
  pageHears();
  expect(page.cookie).toBe('seen=1');

  jar.keep(`${SHOP}/logout`, ['seen=; Path=/; Max-Age=0']);
  pageHears();
  expect(page.cookie).toBe('');

  // A change to those alone is none of the page's business.
  jar.keep(`${SHOP}/login`, ['session=another; Path=/; HttpOnly']);
  expect(toPage).toEqual([]);
});

it('lets the page neither make nor replace one that is marked HttpOnly', () => {
  jar.keep(`${SHOP}/login`, ['session=secret; Path=/; HttpOnly']);
  page.cookie = 'mine=1; HttpOnly';
  expect(page.cookie).toBe('');

  page.cookie = 'session=forged; path=/';
  hostHears();
  pageHears();
  expect(jar.headerFor(SHOP)).toBe('session=secret');
  expect(page.cookie).toBe('');
});

it('keeps showing its own later writes when the host answers an earlier one', () => {
  page.cookie = 'step=1; path=/';
  page.cookie = 'step=2; path=/';
  hostHears(1);
  pageHears();
  expect(page.cookie).toBe('step=2');

  hostHears();
  pageHears();
  expect(page.cookie).toBe('step=2');
  expect(jar.headerFor(SHOP)).toBe('step=2');
});

it('works in an app that has no server', () => {
  Object.defineProperty(scope, 'location', { value: undefined, configurable: true, writable: true });
  page.cookie = 'theme=dark; max-age=60';
  hostHears();
  pageHears();
  expect(page.cookie).toBe('theme=dark');
});
