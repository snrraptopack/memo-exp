/** Pictures in an `<svg>` on a phone, whose Lynx loads and places them itself (`elements/svg/phone-pictures.ts`). */
import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { stubGlobal } from '../../../../test-support/helpers';
import { drawn, endPage, html, shape, startPage, styled } from './drawn-page';
import '../../elements/svg/phone-pictures';

const data = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

beforeEach(() => {
  startPage();
  stubGlobal('SystemInfo', { platform: 'iOS' });
  stubGlobal('location', { origin: 'https://shop.dev', href: 'https://shop.dev/stores/1' });
});
afterEach(endPage);

it('asks the app\'s own server for a picture that is there, and leaves its place to Lynx', () => {
  const svg = html('svg', { viewBox: '0 0 400 400' }, styled(''));
  shape('image', { href: '/map.png?a=1&b=2', x: '10%', y: '20', width: '100', height: '50', preserveAspectRatio: 'none' }, svg);
  shape('image', { href: 'data:image/png;base64,AAAA', width: '10', height: '10', opacity: '.5' }, svg);
  shape('image', { href: 'https://other.dev/a.png', width: '10', height: '10' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black" viewBox="0 0 400 400">'
    + '<image x="10%" y="20" width="100" height="50" preserveAspectRatio="none" href="https://shop.dev/map.png?a=1&amp;b=2"/>'
    + '<g opacity=".5"><image width="10" height="10" href="data:image/png;base64,AAAA"/></g>'
    + '<image width="10" height="10" href="https://other.dev/a.png"/></svg>');
});

it('shows no more of a picture than its box, where that is filled', () => {
  const svg = html('svg', { viewBox: '0 0 200 100' }, styled(''));
  shape('image', { href: '/a.png', x: '5', width: '50%', height: '40', preserveAspectRatio: 'xMidYMid slice' }, svg);
  expect(drawn(svg)).toContain('<clipPath id="aw-picture-1"><path d="M5 0h100v40h-100Z"/></clipPath><g clip-path="url(#aw-picture-1)"><g clip-path="none"><image x="5"');
});

it('puts the shapes of a drawing where one is the picture', async () => {
  const svg = html('svg', { viewBox: '0 0 400 400', stroke: 'red' }, styled(''));
  shape('image', { href: data('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>'), x: '10', y: '20', width: '80', height: '80' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black" viewBox="0 0 400 400" stroke="#ff0000"></svg>');
  await Bun.sleep(5);
  // What is around it does not color it.
  expect(drawn(svg)).toContain('<g transform="matrix(2 0 0 2 10 40)"><g fill="#000000" stroke="none" stroke-width="1" stroke-dasharray="none"><rect width="40" height="20"/></g></g>');
});

it('keeps the names in two such drawings apart, and fits each by its viewBox', async () => {
  const picture = data('<svg viewBox="10 0 20 20" width="40" height="80" fill="none" stroke="currentColor"><!-- made by hand --><defs><path id="a" d="M0 0"/></defs><use href="#a"/><g fill="url(#a)"/></svg>');
  const svg = html('svg', { viewBox: '0 0 400 400' }, styled(''));
  shape('image', { href: picture, width: '40', height: '80' }, svg);
  shape('image', { href: picture, width: '40', height: '80' }, svg);
  drawn(svg);
  await Bun.sleep(5);
  const text = drawn(svg);
  expect(text).toContain('<g fill="none" stroke="#000000" stroke-width="1" stroke-dasharray="none" transform="matrix(2 0 0 2 -20 20)"><defs><path id="aw-picture-1-a" d="M0 0"/></defs><use href="#aw-picture-1-a"/><g fill="url(#aw-picture-1-a)"/></g>');
  expect(text).toContain('<use href="#aw-picture-2-a"/>');
});

it('gives the shapes of such a drawing what its own `<style>` says', async () => {
  const svg = html('svg', { viewBox: '0 0 400 400' }, styled(''));
  shape('image', { href: data('<svg width="40" height="20"><style>.a{fill:teal}</style><rect class="a" width="40" height="20"/></svg>'), width: '40', height: '20' }, svg);
  drawn(svg);
  await Bun.sleep(5);
  expect(drawn(svg)).toContain('<rect width="40" height="20" fill="#008080"/>');
});

it('goes on without a drawing that cannot be had, and asks for it once', async () => {
  const error = spyOn(console, 'error').mockImplementation(() => {});
  const asked: string[] = [];
  stubGlobal('fetch', async (address: string) => { asked.push(address); return new Response('', { status: 404 }); });
  const svg = html('svg', {}, styled(''));
  shape('image', { href: '/missing.svg', width: '10', height: '10' }, svg);
  shape('path', { d: 'a' }, svg);
  drawn(svg);
  await Bun.sleep(5);
  expect(drawn(svg)).toBe('<svg fill="black"><path d="a"/></svg>');
  expect(asked).toEqual(['https://shop.dev/missing.svg']);
  expect(error).toHaveBeenCalledTimes(1);
  error.mockRestore();
});

it('leaves a desktop\'s to the file for that', () => {
  stubGlobal('SystemInfo', { platform: 'Windows' });
  const svg = html('svg', {}, styled(''));
  shape('image', { href: '/a.png' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black"><image href="/a.png"/></svg>');
});
