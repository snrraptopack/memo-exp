import { expect, it } from 'bun:test';
import { fromAnotherOrigin } from '../src/request-origin';

const request = (headers: Record<string, string>, url = 'https://app.test/_fn/save') =>
  new Request(url, { method: 'POST', headers });

it("takes the browser's own answer first", () => {
  expect(fromAnotherOrigin(request({ 'sec-fetch-site': 'same-origin' }))).toBe(false);
  // Typed in the address bar, or a bookmark.
  expect(fromAnotherOrigin(request({ 'sec-fetch-site': 'none' }))).toBe(false);
  expect(fromAnotherOrigin(request({ 'sec-fetch-site': 'same-site' }))).toBe(true);
  expect(fromAnotherOrigin(request({ 'sec-fetch-site': 'cross-site' }))).toBe(true);
});

it('accepts the app behind a proxy that ends HTTPS and forwards to another host', () => {
  const url = 'http://10.0.0.4:3000/_fn/save';
  expect(fromAnotherOrigin(request({ 'sec-fetch-site': 'same-origin', origin: 'https://app.test', host: '10.0.0.4:3000' }, url))).toBe(false);
  // Without Sec-Fetch-Site, the host the browser asked for decides, not the scheme.
  expect(fromAnotherOrigin(request({ origin: 'https://app.test', host: 'app.test' }, url))).toBe(false);
  // A page that sends no referrer makes its own form's Origin `null`.
  expect(fromAnotherOrigin(request({ 'sec-fetch-site': 'same-origin', origin: 'null' }))).toBe(false);
});

it('compares the Origin of a browser that sends no Sec-Fetch-Site', () => {
  expect(fromAnotherOrigin(request({ origin: 'https://app.test' }))).toBe(false);
  expect(fromAnotherOrigin(request({ origin: 'https://elsewhere.example' }))).toBe(true);
  expect(fromAnotherOrigin(request({ origin: 'https://app.test:8443' }))).toBe(true);
  expect(fromAnotherOrigin(request({ origin: 'null' }))).toBe(true);
});

it('accepts a request that is not from a browser', () => {
  expect(fromAnotherOrigin(request({}))).toBe(false);
});
