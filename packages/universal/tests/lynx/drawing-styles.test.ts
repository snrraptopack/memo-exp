/**
 * What the styles of an app make of its drawings: `src/css/css-drawings.ts` notes the rules, and `elements/svg/drawing-styles.ts`
 * writes what they say into the text that Lynx draws. Each case says what a browser would paint.
 */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { cssContext, plainCss, toLynxCss } from '../../src/css/lynx-css.ts';

interface FakeElement {
  readonly children: FakeElement[];
  styles?: string;
  content?: string;
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

const { flushPage } = await import('../../lynx/tree/flush');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');
const { NativeNode, nativeText } = await import('../../lynx/tree/native-tree');
const { documentElement } = await import('../../lynx/window/html-element');
await import('../../elements/svg/drawing-styles');
type Node = InstanceType<typeof NativeNode>;

const make = (): FakeElement => ({ children: [] });
const parents = new Map<FakeElement, FakeElement>();
let isDark = false;
let id = 1;
beforeEach(() => {
  isDark = false;
  stubGlobal('SystemInfo', { platform: 'Linux' });
  stubGlobal('matchMedia', (query: string) => ({ get matches() { return isDark && query.includes('dark'); }, addEventListener() {} }));
  for (const name of ['__CreateView', '__CreateText', '__CreateScrollView', '__CreateRawText', '__CreateImage', '__CreateElement']) {
    stubGlobal(name, make);
  }
  for (const name of ['__SetID', '__SetClasses', '__AddInlineStyle', '__AddEventListener', '__RemoveEventListener', '__InvokeUIMethod']) {
    stubGlobal(name, () => undefined);
  }
  stubGlobal('__SetInlineStyles', (element: FakeElement, styles: string) => { element.styles = styles; });
  stubGlobal('__SetAttribute', (element: FakeElement, name: string, value: string) => {
    if (name === 'content') {
      element.content = value;
    }
  });
  stubGlobal('__GetElementUniqueID', (element: { id?: number }) => (element.id ??= id++));
  stubGlobal('__GetParent', (child: FakeElement) => parents.get(child));
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => { parent.children.push(child); parents.set(child, parent); });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    parent.children.splice(parent.children.indexOf(before), 0, child);
    parents.set(child, parent);
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => { parent.children.splice(parent.children.indexOf(child), 1); });
});

let main: Node | undefined;
afterEach(() => {
  main?.remove();
  flushPage();
  documentElement.removeAttribute('data-theme');
  setStyleNotes(undefined);
  unstubAllGlobals();
});

/** The start of a page with these styles. `code` is what the app's templates have. */
function styled(css: string, code = ''): Node {
  setStyleNotes(notesOf(css, code).notes);
  const page = NativeNode.page(make() as never);
  documentElement.show();
  main = html('main', {}, page);
  return main;
}

function notesOf(css: string, code = '') {
  const [plain = ''] = plainCss([css]);
  const context = cssContext([plain], [], '', code);
  return { lynx: toLynxCss(plain, context), notes: context.notes };
}

function html(tag: string, attributes: Readonly<Record<string, string>>, parent: Node): Node {
  return put(NativeNode.element(tag, 0), attributes, parent);
}

function shape(tag: string, attributes: Readonly<Record<string, string>>, parent: Node): Node {
  return put(NativeNode.shape(tag), attributes, parent);
}

function put(node: Node, attributes: Readonly<Record<string, string>>, parent: Node): Node {
  Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
  parent.appendChild(node);
  return node;
}

/** What Lynx is to draw, without what each drawing has. */
function drawn(svg: Node): string {
  flushPage();
  return (svg.element as unknown as FakeElement).content!.replace(' xmlns="http://www.w3.org/2000/svg"', '');
}

it('paints a drawing as the rules for it say, over its attributes', () => {
  const page = styled('.icon { fill: none; stroke: teal; stroke-width: 2px }');
  const svg = html('svg', { class: 'icon', viewBox: '0 0 24 24', stroke: 'red' }, page);
  shape('path', { d: 'M0 0h4' }, svg);
  expect(drawn(svg)).toBe('<svg viewBox="0 0 24 24" stroke="#008080" fill="none" stroke-width="2px"><path d="M0 0h4"/></svg>');
});

it('paints a shape by its tag, its class, its place and its attributes, by the weight of each rule', () => {
  const page = styled(`
    .chart rect.high { fill: tomato }
    .chart rect { fill: teal; opacity: 50% }
    rect { fill: blue; stroke: red }
    .chart g > rect:last-child { stroke: none }
    .chart [data-kind="new"] { fill: lime }
  `);
  const svg = html('svg', { class: 'chart' }, page);
  const group = shape('g', {}, svg);
  shape('rect', { width: '4' }, group);
  shape('rect', { class: 'high', width: '5' }, group);
  shape('circle', { r: '4', 'data-kind': 'new' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black"><g><rect width="4" fill="#008080" stroke="#ff0000" opacity=".5"/>'
    + '<rect width="5" fill="#ff6347" stroke="none" opacity=".5"/></g><circle r="4" fill="#0f0"/></svg>');
});

it('lets a shape\'s own style win over a rule, and an !important one over both', () => {
  const page = styled('.a { fill: red; stroke: red !important }');
  const svg = html('svg', {}, page);
  shape('path', { class: 'a', style: 'fill: hsl(200, 80%, 50%); stroke: blue' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black"><path fill="#19a1e6" stroke="#ff0000"/></svg>');
});

it('hands on what is said around the drawing, and follows the classes there', () => {
  const page = styled('.nav { stroke: red; fill: none } .nav.on { stroke: blue } .on path { opacity: .3 }');
  const nav = html('nav', { class: 'nav' }, page);
  const svg = html('svg', {}, html('span', {}, nav));
  shape('path', { d: 'M0 0' }, svg);
  expect(drawn(svg)).toBe('<svg stroke="#ff0000" fill="none"><path d="M0 0"/></svg>');
  nav.className = 'nav on';
  expect(drawn(svg)).toBe('<svg stroke="#00f" fill="none"><path d="M0 0" opacity=".3"/></svg>');
  nav.setAttribute('style', 'stroke: green');
  expect(drawn(svg)).toBe('<svg stroke="#008000" fill="none"><path d="M0 0" opacity=".3"/></svg>');
  nav.removeAttribute('style');
  expect(drawn(svg)).toContain('stroke="#00f"');

  // The drawing's own attribute is nearer.
  svg.setAttribute('stroke', 'lime');
  expect(drawn(svg)).toContain('<svg stroke="#00ff00" fill="none">');
});

it('follows the classes and the style of the drawing and of its shapes', () => {
  const page = styled('.icon { stroke: red } .icon.on { stroke: blue } .dot { fill: red } .dot.on { fill: blue }');
  const svg = html('svg', { class: 'icon', fill: 'none' }, page);
  const dot = shape('circle', { class: 'dot' }, svg);
  expect(drawn(svg)).toBe('<svg fill="none" stroke="#ff0000"><circle fill="#ff0000"/></svg>');
  svg.className = 'icon on';
  dot.className = 'dot on';
  expect(drawn(svg)).toBe('<svg fill="none" stroke="#00f"><circle fill="#00f"/></svg>');
  svg.setAttribute('style', 'stroke: lime');
  dot.style.setProperty('fill', 'lime');
  expect(drawn(svg)).toBe('<svg fill="none" stroke="#00ff00"><circle fill="#00ff00"/></svg>');
});

it('works out variables, sums and the theme', () => {
  const page = styled(`
    :root { --ink: 0 0% 0%; --accent: hsl(var(--ink)) }
    :root[data-theme="dark"] { --ink: 0 0% 100% }
    .ring { stroke: var(--accent); stroke-dashoffset: calc(100 - var(--part)) }
    .card { --tone: red }
  `, '["circle", ["fill", "var(--tone)"]]');
  const card = html('div', { class: 'card' }, page);
  const svg = html('svg', {}, card);
  shape('circle', { class: 'ring', fill: 'var(--tone)', style: '--part: 40' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black"><circle fill="#ff0000" stroke="#000000" stroke-dashoffset="60"/></svg>');
  documentElement.setAttribute('data-theme', 'dark');
  expect(drawn(svg)).toContain('stroke="#ffffff"');
  card.setAttribute('style', '--tone: #0af');
  expect(drawn(svg)).toContain('fill="#0af"');
});

it('knows the color of the words, of the drawing and of a part of it', () => {
  const page = styled('.box { color: hsl(120, 100%, 25%) } .box svg { fill: currentColor } .blue { color: blue } .soft { fill: color-mix(in srgb, currentColor 20%, transparent) }', '["g", ["class", "blue"]]');
  const box = html('div', { class: 'box' }, page);
  const svg = html('svg', {}, box);
  shape('path', { stroke: 'currentColor' }, shape('g', { class: 'blue' }, svg));
  shape('path', { class: 'soft' }, svg);
  expect(drawn(svg)).toBe('<svg fill="#008000"><g><path stroke="#00f"/></g><path fill="rgba(0, 128, 0, 0.2)"/></svg>');
});

it('gives a drawing the color that a rule says by its tag', () => {
  const page = styled('.box { color: red } .box svg { color: blue }');
  const svg = html('svg', { stroke: 'currentColor' }, html('div', { class: 'box' }, page));
  shape('path', {}, svg);
  expect(drawn(svg)).toBe('<svg fill="black" stroke="#00f"><path/></svg>');
});

it('leaves out what a style hides, and takes what is inherited', () => {
  const page = styled('.off { display: none } .hidden { visibility: hidden } .shown { visibility: visible } .same { fill: inherit }', '["path", ["class", "off hidden shown"]]');
  const svg = html('svg', {}, page);
  shape('path', { class: 'off' }, svg);
  const group = shape('g', { class: 'hidden', fill: 'red' }, svg);
  shape('path', { id: 'a' }, group);
  shape('path', { id: 'b', class: 'shown same', fill: 'blue' }, group);
  shape('path', { id: 'c', fill: 'inherit' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black"><g fill="#ff0000"><path id="b"/></g><path id="c"/></svg>');
});

it('turns a shape about its origin', () => {
  const page = styled(`
    .ring { transform: rotate(-90deg); transform-origin: center }
    rect { transform-box: fill-box; transform-origin: 100% 50%; transform: scale(2) }
    .moved { transform: translate(10px, 50%) }
  `, '["circle", ["class", "ring moved"]]');
  const svg = html('svg', { viewBox: '0 0 40 20' }, page);
  shape('circle', { class: 'ring', r: '4' }, svg);
  shape('rect', { x: '2', y: '4', width: '6', height: '8' }, svg);
  shape('circle', { class: 'moved' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black" viewBox="0 0 40 20"><circle r="4" transform="matrix(0 -1 1 0 10 30)"/>'
    + '<rect x="2" y="4" width="6" height="8" transform="matrix(2 0 0 2 -8 -8)"/><circle transform="matrix(1 0 0 1 10 10)"/></svg>');
});

it('says dashes, shares and the stops of a gradient as Lynx reads them', () => {
  const page = styled('.dash { stroke-dasharray: 4px 2px; fill-opacity: 30% } stop { stop-color: rebeccapurple; stop-opacity: 50% }');
  const svg = html('svg', {}, page);
  shape('stop', {}, shape('linearGradient', { id: 'g' }, svg));
  shape('path', { class: 'dash', fill: 'url(#g)', style: 'opacity: 40%' }, svg);
  shape('path', { fill: 'RGB(255 0 0 / 50%)', 'stroke-dasharray': '5' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black"><linearGradient id="g"><stop stop-color="#663399" stop-opacity="0.5"/></linearGradient>'
    + '<path fill="url(#g)" stroke-dasharray="4 2" fill-opacity=".3" opacity="0.4"/><path fill="rgba(255, 0, 0, 0.5)" stroke-dasharray="5 5"/></svg>');
});

it('counts a rule for as long as its @media holds, and only in its own component', () => {
  const page = styled('path:where([data-aw-s-ab]) { fill: red } @media (prefers-color-scheme: dark) { path { stroke: white } }');
  const svg = html('svg', {}, page);
  shape('path', { 'data-aw-s-ab': '' }, svg);
  shape('path', { 'data-aw-s-cd': '' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black"><path fill="#ff0000"/><path/></svg>');
  isDark = true;
  documentElement.show();
  expect(drawn(svg)).toBe('<svg fill="black"><path fill="#ff0000" stroke="#fff"/><path stroke="#fff"/></svg>');
});

it('paints a drawing that is given as a text, as far as the rules are for all of it', () => {
  const page = styled('.icon svg { stroke: teal; fill: none } .icon { color: red }');
  const icon = html('span', { class: 'icon' }, page);
  icon.innerHTML = '<svg viewBox="0 0 24 24" stroke="currentColor"><path fill="currentColor" stroke="hsl(0 100% 50%)" d="M1 1"/></svg>';
  expect(drawn(icon.childNodes[0]!)).toBe('<svg viewBox="0 0 24 24" stroke="#008080" fill="none"><path fill="#ff0000" stroke="#ff0000" d="M1 1"/></svg>');
});

it('is as wide as what it stands in where nothing says its size', () => {
  const page = styled('.small svg { width: 24px } .high { height: 30px }');
  const svg = html('svg', { viewBox: '0 0 40 20' }, html('div', {}, page));
  const small = html('svg', { viewBox: '0 0 40 20' }, html('div', { class: 'small' }, page));
  const styles = (node: Node) => {
    flushPage();
    return (node.element as unknown as FakeElement).styles;
  };
  expect(styles(svg)).toBe('--auwla-own-width: 100%; --auwla-own-ratio: 2; ');
  expect(styles(small)).toBe('--auwla-own-ratio: 2; ');
  svg.className = 'high';
  expect(styles(svg)).toBe('--auwla-own-ratio: 2; ');
  svg.className = '';
  svg.setAttribute('width', '12');
  expect(styles(svg)).toBe('--auwla-own-width: 12px; --auwla-own-ratio: 2; ');
});

it('paints shapes with the same classes each as it stands: by its group, its own style and its own color', () => {
  const page = styled('.bar { fill: var(--of); stroke: currentColor } .low { --of: #0000aa } .low .bar { opacity: .5 }', '["path", ["class", "bar"]]');
  const svg = html('svg', { style: '--of: #00aa00; color: #111111' }, page);
  const low = shape('g', { class: 'low' }, svg);
  shape('path', { class: 'bar', d: 'a' }, low);
  shape('path', { class: 'bar', d: 'b' }, svg);
  shape('path', { class: 'bar', d: 'c', style: '--of: #aa0000' }, svg);
  shape('path', { class: 'bar', d: 'd', color: '#222222' }, svg);
  shape('path', { class: 'bar', d: 'e' }, svg);
  expect(drawn(svg)).toBe('<svg fill="black">'
    + '<g><path d="a" fill="#00a" stroke="#111111" opacity=".5"/></g>'
    + '<path d="b" fill="#00aa00" stroke="#111111"/>'
    + '<path d="c" fill="#aa0000" stroke="#111111"/>'
    + '<path d="d" fill="#00aa00" stroke="#222222"/>'
    + '<path d="e" fill="#00aa00" stroke="#111111"/></svg>');
});

it('writes words and what stands between the shapes as they are', () => {
  const page = styled('svg text { fill: red; font-size: 12px }');
  const svg = html('svg', {}, page);
  const words = shape('text', {}, svg);
  words.appendChild(nativeText('A & B', false));
  expect(drawn(svg)).toBe('<svg fill="black"><text fill="#ff0000" font-size="12px">A &amp; B</text></svg>');
});

it('gives Lynx nothing of what only a drawing needs, and notes no more than a drawing may need', () => {
  expect(notesOf('.icon { fill: red; width: 24px } .icon path { opacity: .5 } circle, .dot { stroke: red; opacity: 0 }').lynx).toBe('.icon{width:24px}.dot{opacity:0}');
  // One that only boxes have is for no shape.
  const code = '["button", ["class", "btn"], ["path", ["class", "line"]]]';
  const { notes } = notesOf('.btn { opacity: .5 } .line { opacity: .5 } .on { opacity: 1 } .btn.on { opacity: 1 } div { opacity: 0 }', code);
  expect(notes.drawn?.map(({ classes }) => classes.join('.'))).toEqual(['line', 'on']);
  expect(notesOf('.btn { opacity: .5; color: red }').notes.drawn).toBeUndefined();
});
