/**
 * A drawing that is a file, `<img src="chart.svg">`: its own styles, its colors, its words and its pictures
 * (`elements/svg/file-styles.ts`). Every letter here is a box, half as wide as it is high, and every picture is 200 by 100 pixels.
 */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { drawn, endPage, html, startPage, styled, type Node } from './drawn-page';
import { connectHostCalls, type HostAnswer, type HostCall } from '../../lynx/host/host-calls';
import '../../elements/svg/desktop-words';
import '../../elements/svg/pictures';

let asked: unknown[] = [];
let receive: (answer: HostAnswer) => void = () => {};

connectHostCalls({
  send(call: HostCall) {
    asked.push(call.value);
    void Promise.resolve().then(() => {
      const { text } = call.value as { readonly text?: string };
      const letters = Object.fromEntries([...`ABC ${text}`].map((letter) => [letter, [50, letter === ' ' ? '' : 'M 0 0 L 50 80 Z']]));
      receive({ id: call.id, value: call.api === 'pictures'
        ? { width: 200, height: 100, address: 'file:///1.png' }
        : { units: 100, ascent: 90, descent: 20, bold: false, slanted: false, letters } });
    });
  },
  onAnswer(to) { receive = to; },
  onEvent() {},
});

beforeEach(() => {
  asked = [];
  startPage();
});
afterEach(endPage);

function pictureOf(svg: string, parent: Node = styled('')): Node {
  return html('img', { src: `data:image/svg+xml,${encodeURIComponent(svg)}`, width: '300' }, parent);
}

/** What Lynx is to draw in the end, without the outermost `<svg>`. */
async function inside(svg: string): Promise<string> {
  const image = pictureOf(svg);
  await Bun.sleep(10);
  return drawn(image).replace(/^<svg[^>]*>|<\/svg>$/g, '');
}

it('is black where it says nothing else, and says its colors as Lynx knows them', async () => {
  const image = pictureOf('<svg viewBox="0 0 10 10"><path d="M0 0h4"/><path d="M0 1h4" fill="tomato" stroke="hsl(0 100% 50%)"/></svg>');
  await Bun.sleep(5);
  expect(drawn(image)).toBe('<svg viewBox="0 0 10 10" fill="#000000"><path d="M0 0h4"/><path d="M0 1h4" fill="#ff6347" stroke="#ff0000"/></svg>');
});

it('gives each shape what the rules of its `<style>` say, the heavier one first and then the later one', async () => {
  expect(await inside(`<svg viewBox="0 0 10 10"><defs><style type="text/css"><![CDATA[
      /* From a drawing program. */
      .a, .b { fill: red }
      .b { fill: blue; stroke-width: 2px }
      #c { fill: lime }
      g > .d { fill: white }
      g .d.d { stroke: black }
      svg > .d { fill: yellow }
      rect { fill: gray !important }
      @media (min-width: 1px) { .a { fill: pink } }
      .a:hover { fill: pink }
    ]]></style></defs>
    <path class="a" d="1"/><path class="b a" d="2"/><path id="c" class="a" d="3"/><g><path class="d" d="4"/></g><rect class="a" style="fill: red"/></svg>`))
    .toMatch(new RegExp([
      '<path d="1" fill="#ff0000"/>',
      '<path d="2" fill="#0000ff" stroke-width="2(?:px)?"/>',
      '<path id="c" d="3" fill="#00ff00"/>',
      '<g><path d="4" fill="#ffffff" stroke="#000000"/></g>',
      '<rect fill="#808080"/>',
    ].join('\\s*')));
});

it('follows `color`, and leaves out what is not shown', async () => {
  expect(await inside('<svg viewBox="0 0 10 10" color="red"><style>.hidden{display:none}</style><path d="1" fill="currentColor"/>'
    + '<g style="color: blue"><path d="2" stroke="currentColor"/></g><g class="hidden"><g><path d="3"/></g><path d="4"/></g><path d="5" display="none"/><path d="6"/></svg>'))
    .toBe('<path d="1" fill="#ff0000"/><g><path d="2" stroke="#0000ff"/></g><path d="6"/>');
});

it('places a shape by the `transform` of a style', async () => {
  expect(await inside('<svg viewBox="0 0 100 100"><path d="1" style="transform: translate(10px, 5px)"/><path d="2" transform="rotate(4)"/></svg>'))
    .toBe('<path d="1" transform="matrix(1 0 0 1 10 5)"/><path d="2" transform="rotate(4)"/>');
});

it('draws its words, in its own coordinates and in no font of the page', async () => {
  const page = styled('body { font: 700 20px "Own", serif }');
  const image = pictureOf('<svg viewBox="0 0 200 100"><style>.day{font-size:10px;fill:red}</style><text class="day" x="50%" y="20">AB</text></svg>', page);
  await Bun.sleep(10);
  expect(drawn(image)).toContain('<path d="M 0 0 L 5 -8 Z M 5 0 L 10 -8 Z" fill="#ff0000" transform="matrix(1 0 0 1 100 20)"/>');
  expect(asked).toMatchObject([{ families: 'serif', weight: 400 }]);
});

it('shows the pictures in it where they are, in the sizes of the file and not of the `<img>`', async () => {
  const text = await inside('<svg viewBox="0 0 400 200"><image href="data:image/png;base64,AAAA" x="10" width="50%" height="100"/></svg>');
  expect(text).toContain('file:///1.png');
  expect(text).toMatch(/matrix\(1 0 0 1 10 0\)|x="10"/);
});

it('leaves an `<img>` alone that shows something else by the time the words are here', async () => {
  const image = pictureOf('<svg viewBox="0 0 10 10"><text>CC</text></svg>');
  await Promise.resolve();
  image.setAttribute('src', `data:image/svg+xml,${encodeURIComponent('<svg viewBox="0 0 1 1"><path d="new"/></svg>')}`);
  await Bun.sleep(10);
  expect(drawn(image)).toContain('<path d="new"/>');
});
