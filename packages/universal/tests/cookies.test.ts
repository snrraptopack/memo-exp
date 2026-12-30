/**
 * The desktop app's cookie jar (`desktop/cookies.js`): which cookies a server may set, where each goes
 * back to, and which outlast the app. The Android app's follows the same rules (`Cookies.java`).
 */
import { afterAll, beforeEach, expect, it, setSystemTime } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-expect-error The hosts are plain JavaScript, as Lynxtron runs them.
import { openCookies } from '../desktop/cookies.js';

interface Jar {
  headerFor(url: string): string | undefined;
  keep(url: string, cookies: readonly string[]): void;
}

const folder = mkdtempSync(join(tmpdir(), 'auwla-cookies-'));
const file = join(folder, 'app.cookies.json');
const open = () => openCookies(file) as Jar;
const SITE = 'https://app.example.com';

let jar: Jar;
beforeEach(() => {
  rmSync(file, { force: true });
  jar = open();
});
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
  setSystemTime();
});

it("sends a server's cookies back to it, and to no other", () => {
  jar.keep(`${SITE}/login`, ['session=a=b; HttpOnly', 'theme="dark"; Path=/']);
  expect(jar.headerFor(`${SITE}/me`)).toBe('session=a=b; theme="dark"');
  expect(jar.headerFor('https://example.com/')).toBeUndefined();
  expect(jar.headerFor('https://other.app.example.com/')).toBeUndefined();
});

it('sends a cookie for a domain to every server under it, and refuses one for another', () => {
  jar.keep(SITE, ['shared=1; Domain=.Example.com']);
  expect(jar.headerFor('https://api.example.com/')).toBe('shared=1');
  expect(jar.headerFor('https://example.com/')).toBe('shared=1');
  expect(jar.headerFor('https://notexample.com/')).toBeUndefined();

  jar.keep(SITE, ['stolen=1; Domain=other.com', 'wide=1; Domain=com', 'nameless', '=x']);
  expect(jar.headerFor('https://other.com/')).toBeUndefined();
  expect(jar.headerFor(SITE)).toBe('shared=1');
});

it('keeps to the path, the most specific first', () => {
  jar.keep(`${SITE}/shop/cart/add`, ['all=1; Path=/', 'cart=1', 'shop=1; Path=/shop']);
  expect(jar.headerFor(`${SITE}/shop/cart/pay`)).toBe('cart=1; shop=1; all=1');
  expect(jar.headerFor(`${SITE}/shop`)).toBe('shop=1; all=1');
  expect(jar.headerFor(`${SITE}/shopping`)).toBe('all=1');
});

it('sends a secure cookie over HTTPS, or to a server on this PC', () => {
  jar.keep(SITE, ['s=1; Secure']);
  expect(jar.headerFor('http://app.example.com/')).toBeUndefined();
  expect(jar.headerFor('wss://app.example.com/live')).toBe('s=1');

  jar.keep('http://localhost:3000', ['dev=1; Secure']);
  expect(jar.headerFor('http://localhost:3000/')).toBe('dev=1');
});

it('replaces a cookie, and removes one the server expires', () => {
  jar.keep(SITE, ['a=1; Max-Age=60', 'b=1']);
  jar.keep(SITE, ['a=2; Max-Age=60']);
  expect(jar.headerFor(SITE)).toBe('a=2; b=1');

  jar.keep(SITE, ['a=; Max-Age=0', 'b=; Expires=Thu, 01 Jan 1970 00:00:00 GMT']);
  expect(jar.headerFor(SITE)).toBeUndefined();
});

it('keeps the ones with a lifetime for the next start, until it is over', () => {
  setSystemTime(new Date('2026-01-01T00:00:00Z'));
  jar.keep(SITE, ['stay=1; Max-Age=3600; Expires=Thu, 01 Jan 1970 00:00:00 GMT', 'date=1; Expires=Fri, 02 Jan 2026 00:00:00 GMT', 'session=1']);
  expect(readFileSync(file, 'utf8')).not.toContain('session');

  const next = open();
  expect(next.headerFor(SITE)).toBe('stay=1; date=1');
  setSystemTime(new Date('2026-01-01T01:00:01Z'));
  expect(next.headerFor(SITE)).toBe('date=1');
  setSystemTime(new Date('2026-01-03T00:00:00Z'));
  expect(next.headerFor(SITE)).toBeUndefined();
  setSystemTime();
});

it('starts empty from a damaged file', () => {
  writeFileSync(file, '{ half');
  expect(open().headerFor(SITE)).toBeUndefined();
  expect(existsSync(file)).toBe(true);
});
