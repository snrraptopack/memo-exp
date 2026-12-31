/**
 * Words in an `<svg>` on a phone, whose Lynx knows one font (`elements/svg/phone-words.ts`). The phone here answers with a line
 * half as wide for each letter as it is high, and has no outline for what is not in `KNOWN`.
 */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { stubGlobal } from '../../../../test-support/helpers';
import { drawn, endPage, html, nativeText, shape, startPage, styled, type Node } from './drawn-page';
import '../../elements/svg/phone-words';

const TEMPLATE = '["svg", ["text", ["x", "1"]]]';
const KNOWN = /^[\w ,.&]*$/;

interface Question {
  readonly text: string;
  readonly size: number;
  readonly weight: number;
  readonly italic: boolean;
  readonly families: string;
}

let asked: Question[] = [];
/** What Lynx answers with: 0 for a phone that has the method. */
let code = 0;

beforeEach(() => {
  asked = [];
  code = 0;
  startPage();
  stubGlobal('SystemInfo', { platform: 'iOS' });
  stubGlobal('__InvokeUIMethod', (_element: unknown, method: string, question: Question, answer: (result: object) => void) => {
    if (method !== 'auwlaWords') {
      return;
    }
    asked.push(question);
    const { text, size } = question;
    answer({ code, data: { width: text.length * size / 2, ascent: size * 0.9, descent: size * 0.2, ...(KNOWN.test(text) ? { path: text.trim() === '' ? '' : `M 0 0 L ${text.length} ${-size}` } : {}) } });
  });
});
afterEach(endPage);

function words(text: string, attributes: Readonly<Record<string, string>>, parent: Node, tag = 'text'): Node {
  const node = shape(tag, attributes, parent);
  node.appendChild(nativeText(text));
  return node;
}

/** What Lynx is to draw once the drawing was on the page for a moment. */
async function shown(svg: Node): Promise<string> {
  drawn(svg);
  await Bun.sleep(5);
  return drawn(svg);
}

it('leaves plain words to Lynx, which draws them itself', async () => {
  const svg = html('svg', {}, styled('', TEMPLATE));
  words('Monday 1', { x: '10', y: '20', 'font-size': '12', fill: '#111111', 'text-anchor': 'end' }, svg);
  expect(await shown(svg)).toContain('>Monday 1</text>');
  expect(asked).toEqual([]);
});

it('gives it outlines for all that it would not show', async () => {
  const svg = html('svg', { viewBox: '0 0 100 50' }, styled('', TEMPLATE));
  words('AB', { x: '50%', y: '20', 'font-size': '10', 'font-weight': '700', 'text-anchor': 'middle', fill: '#111111' }, svg);
  expect(await shown(svg)).toContain('<path d="M 0 0 L 2 -10" fill="#111111" transform="matrix(1 0 0 1 45 20)"/>');
  expect(asked).toEqual([{ text: 'AB', size: 10, weight: 700, italic: false, families: 'sans-serif' }]);
});

it.each([
  ['a font of its own', { 'font-family': 'Syne, sans-serif' }],
  ['one that only begins as the usual one', { 'font-family': 'Arial Black' }],
  ['a slant', { 'font-style': 'italic' }],
  ['room between the letters', { 'letter-spacing': '2' }],
  ['another line to stand on', { 'dominant-baseline': 'middle' }],
  ['a line around the letters', { stroke: '#222222' }],
  ['a gradient', { fill: 'url(#sky)' }],
  ['a size in parts', { 'font-size': '1.5em' }],
  ['a step to the side', { dx: '4' }],
])('that is also %s', async (_what, attributes) => {
  const svg = html('svg', {}, styled('', TEMPLATE));
  words('C D', { x: '1', y: '20', 'font-size': '10', ...attributes }, svg);
  const text = await shown(svg);
  expect(text).toContain('<path d="M ');
  expect(text).not.toContain('<text');
});

it('takes the font from the page, and the size too where the words say none', async () => {
  const svg = html('svg', {}, styled('body { font-family: Inter; font-size: 18px }', TEMPLATE));
  words('Font', { y: '20' }, svg);
  await shown(svg);
  expect(asked).toMatchObject([{ families: 'Inter', size: 18 }]);
});

it('has Lynx\'s own words where one is a picture', async () => {
  const svg = html('svg', {}, styled('', TEMPLATE));
  words('Done 🎉', { x: '1', y: '20', 'font-weight': '700' }, svg);
  expect(await shown(svg)).toContain('Done 🎉</text>');
});

it('asks once for the same words, and shows them at once in the next drawing', async () => {
  const page = styled('', TEMPLATE);
  const first = html('svg', {}, page);
  words('Again', { x: '1', y: '20', 'font-size': '11', 'font-weight': '600' }, first);
  await shown(first);
  const second = html('svg', {}, page);
  words('Again', { x: '9', y: '20', 'font-size': '11', 'font-weight': '600' }, second);
  words('New', { x: '9', y: '40', 'font-size': '11', 'font-weight': '600' }, second);
  expect(drawn(second)).not.toContain('<text');
  expect(asked.map(({ text }) => text)).toEqual(['Again', 'New']);
});

it('stays with Lynx\'s words where the element does not answer, and does not ask for ever', async () => {
  code = 2;
  const svg = html('svg', {}, styled('', TEMPLATE));
  words('Silent', { x: '1', y: '20', 'font-weight': '700' }, svg);
  for (let time = 0; time < 8; time++) {
    expect(await shown(svg)).toContain('>Silent</text>');
  }
  const until = asked.length;
  await shown(svg);
  expect(asked.length).toBe(until);
  expect(until).toBeLessThanOrEqual(8);
});
