/**
 * Words and pictures in an `<svg>` on the desktop, whose Lynx shows neither as they are (`elements/svg/desktop-words.ts`, `pictures.ts`).
 * Every letter here is a box, half as wide as it is high, and every picture is 200 by 100 pixels.
 */
import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { stubGlobal } from '../../../../test-support/helpers';
import { drawn, endPage, html, nativeText, shape, startPage, styled, type FakeElement, type Node } from './drawn-page';
import { connectHostCalls, type HostAnswer, type HostCall } from '../../lynx/host/host-calls';
import '../../elements/svg/desktop-words';
import '../../elements/svg/pictures';

let calls: HostCall[] = [];
let receive: (answer: HostAnswer) => void = () => {};

connectHostCalls({
  send(call) {
    calls.push(call);
    void Promise.resolve().then(() => {
      const { address, text } = call.value as { readonly address?: string; readonly text?: string };
      if (address?.includes('missing') === true) {
        receive({ id: call.id, error: { name: 'Error', message: 'the server answered 404.' } });
      } else if (call.api === 'pictures') {
        receive({ id: call.id, value: { width: 200, height: 100, address: 'file:///1.png' } });
      } else {
        const letters = Object.fromEntries([...`ABC ${text}`].map((letter) => [letter, [50, letter === ' ' ? '' : 'M 0 0 L 50 80 Z']]));
        receive({ id: call.id, value: { units: 100, ascent: 90, descent: 20, bold: false, slanted: false, letters } });
      }
    });
  },
  onAnswer(to) { receive = to; },
  onEvent() {},
});

const TEMPLATE = '["svg", ["text", ["x", "1"]]]';

beforeEach(() => {
  calls = [];
  startPage();
});
afterEach(endPage);

function words(text: string, attributes: Readonly<Record<string, string>>, parent: Node, tag = 'text'): Node {
  const node = shape(tag, attributes, parent);
  node.appendChild(nativeText(text));
  return node;
}

/** What Lynx is to draw once the host has answered, and where each word is: `A 10 20` of letters of 10 pixels. */
async function answered(svg: Node): Promise<string> {
  drawn(svg);
  await Bun.sleep(5);
  return drawn(svg);
}

const places = (text: string) => [...text.matchAll(/matrix\(1 0 0 1 (\S+) (\S+)\)/g)].map(([, x, y]) => [Number(x), Number(y)]);

it('draws words as the outlines of their letters, once those are here', async () => {
  const svg = html('svg', { viewBox: '0 0 100 50' }, styled('', TEMPLATE));
  shape('path', { d: 'M0 0h4' }, svg);
  words('AB', { x: '10', y: '20', 'font-size': '10', fill: 'red', opacity: '.5', id: 'day' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black" viewBox="0 0 100 50"><path d="M0 0h4"/></svg>');
  await Bun.sleep(5);
  expect(drawn(svg)).toBe('<svg fill="black" viewBox="0 0 100 50"><path d="M0 0h4"/><g opacity=".5" id="day">'
    + '<path d="M 0 0 L 5 -8 Z M 5 0 L 10 -8 Z" fill="#ff0000" transform="matrix(1 0 0 1 10 20)"/></g></svg>');
});

it('puts them where x, y, dx, dy and the anchor say, in the units of CSS', async () => {
  const svg = html('svg', { viewBox: '0 0 200 100', 'font-size': '10' }, styled('', TEMPLATE));
  words('AAAA', { x: '50%', y: '50%', 'text-anchor': 'middle' }, svg);
  words('AAAA', { x: '100', y: '10', dx: '1em', dy: '.5em', 'text-anchor': 'end' }, svg);
  words('A', { x: '0', y: '0', 'dominant-baseline': 'central' }, svg);
  words('A', { x: '0', y: '0', 'dominant-baseline': 'hanging' }, svg);
  expect(places(await answered(svg))).toEqual([[90, 50], [80, 15], [0, 3.5], [0, 7.2]]);
});

it('lays out the parts of a line one after the other, and begins another where a part says so', async () => {
  const svg = html('svg', { 'font-size': '10' }, styled('', TEMPLATE));
  const line = words('A ', { x: '10', y: '10', fill: 'red' }, svg);
  words('B', { 'font-size': '20', fill: 'blue', dy: '3' }, line, 'tspan');
  line.appendChild(nativeText(' C'));
  words('A', { x: '10', dy: '1.2em' }, line, 'tspan');
  const text = await answered(svg);
  expect(places(text)).toEqual([[10, 10], [20, 13], [30, 13], [10, 25]]);
  expect([...text.matchAll(/ fill="(#\w+)"/g)].map(([, fill]) => fill)).toEqual(['#ff0000', '#0000ff', '#ff0000', '#ff0000']);
});

it('counts several spaces as one, and none at the ends', async () => {
  const svg = html('svg', { 'font-size': '10', 'text-anchor': 'end' }, styled('', TEMPLATE));
  words('\n    A \n  B\n  ', { x: '100' }, svg);
  expect(places(await answered(svg))).toEqual([[85, 0]]);
});

it('takes the font from the rules for them, for what is around them, and for the page', async () => {
  const page = styled('body { font: 700 20px "Own", serif } .card { font-size: 1.5em } .small { font-size: 50% } svg text.bold { font-style: italic }', TEMPLATE);
  const card = html('div', { class: 'card' }, page);
  words('A', {}, html('svg', {}, card));
  const small = html('svg', { class: 'small' }, card);
  words('A', { class: 'bold' }, small);
  const own = html('svg', { 'font-size': '8' }, card);
  words('A', { style: 'font-family: Other' }, own);
  await answered(own);
  const sizes = card.childNodes.map((svg) => /L (\S+) /.exec(drawn(svg))?.[1]);
  expect(sizes).toEqual(['15', '7.5', '4']);
  expect(calls.map(({ value }) => value)).toMatchObject([
    { families: 'Own,serif', weight: 700, italic: false },
    { families: 'Own,serif', weight: 700, italic: true },
    { families: 'Other', weight: 700, italic: false },
  ]);
});

it('leaves the font of the page out of a drawing without words', () => {
  const svg = html('svg', {}, styled('body { font-family: Own }', TEMPLATE));
  shape('path', { d: 'a' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black"><path d="a"/></svg>');
});

it('draws the words of a drawing that is given as a text, and leaves out what only describes', async () => {
  const box = html('div', {}, styled('', TEMPLATE));
  box.innerHTML = '<svg viewBox="0 0 10 10"><g style="font-size: 10px"><text x="1" y="2"><title>Not seen</title>A &amp; B</text></g></svg>';
  const text = await answered(box.childNodes[0]!);
  expect(places(text)).toEqual([[1, 2]]);
  expect(text.match(/L /g)).toHaveLength(3);
});

it('leaves a gradient where it is', async () => {
  const svg = html('svg', { 'font-size': '10' }, styled('', TEMPLATE));
  words('A', { x: '10', y: '20', fill: 'url(#sky)' }, svg);
  expect(await answered(svg)).toContain('<path d="M 10 20 L 15 12 Z" fill="url(#sky)"/>');
});

it('gives Lynx a picture in its own size, and a transform that puts it in its place', async () => {
  const svg = html('svg', { viewBox: '0 0 400 400' }, styled(''));
  shape('image', { href: '/a.png', x: '10', y: '20', width: '100', height: '100', opacity: '.5' }, svg);
  shape('image', { href: '/a.png', width: '50%' }, svg);
  shape('image', { href: '/a.png', width: '100', height: '100', preserveAspectRatio: 'none' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black" viewBox="0 0 400 400"></svg>');
  await Bun.sleep(5);
  const picture = (matrix: string) => `<g transform="matrix(${matrix})"><image href="file:///1.png" width="200" height="100"/></g>`;
  expect(drawn(svg)).toBe(`<svg fill="black" viewBox="0 0 400 400"><g opacity=".5">${picture('0.5 0 0 0.5 10 45')}</g>${picture('1 0 0 1 0 0')}${picture('0.5 0 0 1 0 0')}</svg>`);
});

it('shows no more of a picture than its box, where that is filled', async () => {
  const svg = html('svg', {}, styled(''));
  shape('image', { href: '/b.png', width: '100', height: '100', preserveAspectRatio: 'xMaxYMid slice' }, svg);
  expect(await answered(svg)).toContain('<path d="M0 0h100v100h-100Z"/></clipPath><g clip-path="url(#aw-picture-1)"><g clip-path="none"><g transform="matrix(1 0 0 1 -100 0)">');
});

it('goes on without a picture that cannot be had, and asks for it once', async () => {
  const error = spyOn(console, 'error').mockImplementation(() => {});
  const svg = html('svg', {}, styled(''));
  shape('image', { href: '/missing.png', width: '10' }, svg);
  shape('path', { d: 'a' }, svg);
  expect(await answered(svg)).toBe('<svg fill="black"><path d="a"/></svg>');
  await answered(svg);
  expect(calls).toHaveLength(1);
  error.mockRestore();
});

it('leaves both to a phone, whose Lynx draws them', () => {
  stubGlobal('SystemInfo', { platform: 'Android' });
  const svg = html('svg', { 'font-size': '10' }, styled('', TEMPLATE));
  words('A', {}, svg);
  shape('image', { href: '/a.png' }, svg);
  expect((svg.element as unknown as FakeElement).content ?? drawn(svg)).toContain('<text>A</text><image href="/a.png"/>');
  expect(calls).toEqual([]);
});
