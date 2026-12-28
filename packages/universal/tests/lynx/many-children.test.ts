/** A box of many boxes is settled by those that something happened to (`Flow.settleTouched`), and comes out as if all were looked at. */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { stubGlobal } from '../../../../test-support/helpers';
import { endPage, flushPage, html, NativeNode, nativeText, startPage, styled, type FakeElement, type Node } from './drawn-page';

interface Shown extends FakeElement { classes?: string; readonly children: Shown[] }

beforeEach(() => {
  startPage();
  stubGlobal('__SetClasses', (element: Shown, classes: string) => { element.classes = classes; });
  // The rest of a long list comes right after its first look.
  stubGlobal('requestAnimationFrame', () => 0);
});
afterEach(endPage);

/** What Lynx has in `element`: the classes, the styles and what is in it. */
const tree = ({ classes, styles, children }: Shown): unknown => [classes, styles ?? '', children.map(tree)];
const shown = (node: Node) => JSON.stringify(tree(node.outerElement as unknown as Shown));

const STYLES = {
  'a list': '.gone { display: none } .over { position: absolute } .wide { margin: 0 auto } li:nth-child(3n) { color: red } li:last-child { color: blue }',
  'a list where only the start counts': 'li:first-child { color: red }',
  'a flexbox': '.box { display: flex; flex-direction: column } .gone { display: none } .line { display: inline } li:nth-last-child(2) { color: red }',
  'a list with places by tag': 'li:nth-of-type(2n) { color: red } .gone { display: none }',
  'a list with siblings that count': '.wide + li { color: red } .gone ~ li { color: blue }',
};

/** The same numbers in each run. */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
}

describe('a box of many boxes', () => {
  for (const [name, css] of Object.entries(STYLES)) {
    for (const tag of ['ul', 'ol', 'div']) {
      it(`has the same after each of many changes as if all of it were looked at: ${name}, <${tag}>`, async () => {
        const list = html(tag, { class: 'box' }, styled(css));
        const item = (words: string) => {
          const row = NativeNode.element(tag === 'div' ? 'section' : 'li', 0);
          const inside = NativeNode.element('p', 0);
          inside.appendChild(nativeText(words, true));
          row.appendChild(inside);
          return row;
        };
        for (let index = 0; index < 30; index += 1) {
          list.appendChild(item(`${index}`));
        }
        flushPage();
        await new Promise((resolve) => { setTimeout(resolve, 60); });

        const pick = random(css.length + tag.length);
        const rows = () => list.childNodes.filter(({ nodeType }) => nodeType === 1);
        let away: Node | undefined;
        for (let step = 0; step < 150; step += 1) {
          for (let count = pick(3); count >= 0; count -= 1) {
            const all = rows();
            const one = all[pick(all.length)]!;
            const other = all[pick(all.length)]!;
            [
              () => list.insertBefore(item(`new ${step}`), one),
              () => list.appendChild(item(`last ${step}`)),
              () => { if (all.length > 14) { one.remove(); away = one; } },
              () => { if (one !== other) { list.insertBefore(one, other); } },
              () => { one.className = ['', 'gone', 'over', 'wide', 'line'][pick(5)]!; },
              () => { one.className = ''; },
              () => one.setAttribute('style', ['', 'display: none', 'position: absolute', 'color: red'][pick(4)]!),
              () => one.removeAttribute('style'),
              () => one.toggleAttribute('hidden'),
              () => { const words = one.childNodes[0]?.childNodes[0]; if (words?.nodeType === 3) { words.data = pick(4) === 0 ? '' : `words ${step}`; } },
              () => one.appendChild(html('p', {}, one)),
              () => one.replaceChildren(nativeText(`only words ${step}`, true)),
              () => { const image = html('img', { class: pick(2) === 0 ? 'gone' : '' }, list); list.insertBefore(image, one); },
              () => { const words = nativeText(pick(3) === 0 ? 'between' : '', true); list.insertBefore(words, one); if (pick(2) === 0) { flushPage(); } words.remove(); },
              () => { if (away !== undefined && away.parentNode === null) { away.className = 'wide'; list.insertBefore(away, one); } },
            ][pick(15)]!();
          }
          flushPage();
          const now = shown(list);
          list.flow!.update();
          flushPage();
          expect(`${step} ${now}`).toBe(`${step} ${shown(list)}`);
        }
      });
    }
  }

  it('shows a picture again that a class had taken away', () => {
    const box = html('div', {}, styled('.gone { display: none }'));
    const image = html('img', { class: 'gone' }, box);
    flushPage();
    expect((box.outerElement as unknown as Shown).children).toEqual([]);
    image.className = '';
    flushPage();
    expect((box.outerElement as unknown as Shown).children).toEqual([image.outerElement as unknown as Shown]);
  });

  it('gives the marker of an item the classes that the item has now', () => {
    const item = html('li', {}, html('ul', {}, styled('.on::marker { color: red }')));
    item.appendChild(nativeText('one', true));
    flushPage();
    item.className = 'on';
    flushPage();
    expect(shown(item)).toContain('on--marker');
  });

  it('looks at the row that comes, and not at the hundreds there are', async () => {
    const list = html('ul', {}, styled('li:nth-child(2n) { color: red }'));
    const add = (index: number) => {
      const row = html('li', {}, list);
      row.appendChild(nativeText(`${index}`, true));
      return row;
    };
    for (let index = 0; index < 400; index += 1) {
      add(index);
    }
    flushPage();
    await new Promise((resolve) => { setTimeout(resolve, 60); });
    list.flow!.update();
    flushPage();

    const asked = spyOn(NativeNode.prototype, 'getAttribute');
    const row = add(400);
    flushPage();
    expect(asked.mock.calls.length).toBeLessThan(60);
    asked.mockRestore();
    expect((list.outerElement as unknown as Shown).children.at(-1)).toBe(row.outerElement as unknown as Shown);
    expect((list.outerElement as unknown as Shown).children).toHaveLength(401);
  });
});
