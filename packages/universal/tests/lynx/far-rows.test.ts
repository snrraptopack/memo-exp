/** Long lists whose far rows are not made yet (`lynx/layout/far-rows.ts`). */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  clock, compiledList, componentList, createRowList, draw, element, endPage, fake, flushPage, heightOf, idOf, items, linesOf, lists, made, nativeRuntimeDocument,
  NativeNode, nativeText, owner, rowNode, scrollingOf, scrollTo, seen, startPage, storedList, view, wordsOf, type Item, type Node,
} from './laid-out-page';
import { afterEachFrame, webFrames } from '../../lynx/web-platform/frames';

beforeEach(() => startPage());
afterEach(endPage);

for (const [name, open] of [['rows without state', compiledList], ['rows with state', storedList], ['rows of components', componentList]] as const) {
  describe(name, () => {
    it('makes what the page shows and a little more, and has room for the others', async () => {
      const box = element('ul', 'box', view);
      open(box).show(items(0, 1000));
      flushPage();
      await draw(6);
      const count = made(box).length;
      expect(count).toBeGreaterThan(9);
      expect(count).toBeLessThan(80);
      expect(seen(box)).toMatchObject({ isFull: true });
      const content = fake(box).children[0]!;
      // About as tall as all the rows are: 1,000 of 47 pixels.
      expect(heightOf(content)).toBeGreaterThan(40_000);
      expect(heightOf(content)).toBeLessThan(56_000);
    });

    it('has the rows there before the reader comes to them, going down and back up', async () => {
      const box = element('ul', 'box', view);
      open(box).show(items(0, 1000));
      flushPage();
      await draw(6);
      let offset = 0;
      for (const step of [...Array(60).fill(120), ...Array(40).fill(-150)]) {
        const before = seen(box);
        offset = fake(box).offset;
        scrollTo(fake(box), offset + step);
        const moved = fake(box).offset - offset;
        await draw(1);
        const after = seen(box);
        expect(after.isFull).toBe(true);
        // Each row has moved by what was scrolled, and by nothing else.
        const kept = after.ids.findIndex((id) => before.ids.includes(id));
        expect(after.tops[kept]).toBeCloseTo(before.tops[before.ids.indexOf(after.ids[kept]!)]! - moved, 0);
      }
    });

    it('has the rows of a far place, and stays where it is as those before them come in', async () => {
      const box = element('ul', 'box', view);
      open(box).show(items(0, 1000));
      flushPage();
      await draw(6);
      box.scrollTo({ top: 30_000 });
      await draw(2);
      expect(seen(box).isFull).toBe(true);
      expect(seen(box).ids[0]).toBeGreaterThan(500);
      expect(made(box).length).toBeLessThan(140);
      await draw(4);
      for (let step = 0; step < 40; step += 1) {
        const before = seen(box);
        const from = fake(box).offset;
        scrollTo(fake(box), from - 90);
        await draw(1);
        const after = seen(box);
        expect(after.isFull).toBe(true);
        const kept = after.ids.find((id) => before.ids.includes(id))!;
        expect(Math.abs(after.tops[after.ids.indexOf(kept)]! - before.tops[before.ids.indexOf(kept)]! - 90)).toBeLessThan(1);
      }
    });

    it('opens at its end where the app scrolls it there', async () => {
      const box = element('ul', 'box', view);
      open(box).show(items(0, 1000));
      box.scrollTop = box.scrollHeight;
      expect(made(box).map(idOf).at(-1)).toBe(999);
      flushPage();
      await draw(6);
      expect(seen(box).ids.at(-1)).toBe(999);
      expect(seen(box).isFull).toBe(true);
      expect(made(box).length).toBeLessThan(200);
    });

    it('gives all of its rows to who asks for them', async () => {
      const box = element('ul', 'box', view);
      const list = open(box);
      list.show(items(0, 300));
      flushPage();
      await draw(2);
      const few = made(box).length;
      expect(few).toBeLessThan(100);
      // One that is there needs no others.
      expect(view.querySelector('#row-1')).toBe(made(box)[1]!);
      expect(made(box).length).toBe(few);
      expect(idOf(view.querySelector('#row-250')!)).toBe(250);
      expect(view.querySelectorAll('li').length).toBe(300);

      list.show(items(300, 900));
      flushPage();
      expect(made(box).length).toBeLessThan(400);
      expect(box.children.length).toBe(600);
      expect(box.children.map(idOf)).toEqual(items(300, 900).map(({ id }) => id));
    });

    it('leaves nothing behind as it goes', async () => {
      const box = element('ul', 'box', view);
      const list = open(box);
      list.show(items(0, 300));
      flushPage();
      await draw(2);
      list.show([]);
      flushPage();
      await draw(2);
      expect(fake(box).children[0]!.children).toEqual([]);
      list.show(items(0, 300));
      flushPage();
      expect(made(box).length).toBeGreaterThan(5);
      list.dispose();
      flushPage();
      expect(fake(box).children[0]!.children).toEqual([]);
    });
  });
}

it('makes all of a short list at once', () => {
  const box = element('ul', 'box', view);
  // Many words in each, so that a few would fill the page.
  compiledList(box).show(items(0, 12));
  flushPage();
  expect(made(box).length).toBe(12);
});

it('keeps to whole rows of a grid', async () => {
  const box = element('div', 'box', view);
  const grid = element('div', 'grid', box);
  compiledList(grid).show(items(0, 900, (id) => `${id}`));
  flushPage();
  await draw(6);
  box.scrollTo({ top: 6000 });
  await draw(4);
  expect(seen(box, grid).ids.length).toBeGreaterThan(20);
  for (const line of linesOf(fake(grid)).slice(0, -1).filter((one) => !one[0]!.styles.includes('grid-column'))) {
    expect(Number(wordsOf(line[0]!)) % 3).toBe(0);
  }
});

it('counts the rows that are not made, for `:nth-child` and the numbers of an `<ol>`', async () => {
  const box = element('ol', 'box', view);
  compiledList(box).show(items(0, 1000));
  flushPage();
  await draw(6);
  box.scrollTo({ top: 30_000 });
  await draw(3);
  const rows = made(box);
  expect(idOf(rows[0]!)).toBeGreaterThan(100);
  for (const row of rows) {
    // The first is the first child, so an odd number is an even place.
    expect(row.allClasses.includes('even')).toBe(idOf(row) % 2 === 1);
    expect(row.allClasses.includes('last')).toBe(idOf(row) === 999);
  }
});

it('makes all of a list whose rest no box can stand for', async () => {
  const row = element('div', 'row', view);
  compiledList(row).show(items(0, 200));
  flushPage();
  expect(made(row).length).toBeLessThan(100);
  await new Promise((resolve) => { setTimeout(resolve, 60); });
  expect(made(row).length).toBe(200);
});

it('never takes away a row that somebody may have written in', async () => {
  const box = element('ul', 'box', view);
  compiledList(box, 'input').show(items(0, 300));
  flushPage();
  await draw(3);
  const [first] = made(box);
  box.scrollTo({ top: 9000 });
  await draw(3);
  expect(first!.isConnected).toBe(true);
  expect(seen(box).isFull).toBe(true);
});

it('says what a scroller is as tall as before it is one', () => {
  const box = element('ul', 'box', view);
  expect(box.scrollHeight).toBe(0);
  expect(scrollingOf(box)).toBeDefined();
});

it('weights multi-element rows so rich cards do not over-mount on the first frame', () => {
  const box = element('ul', 'box', view);
  const place = nativeRuntimeDocument.createTextNode('') as unknown as Node;
  box.appendChild(place);
  const list = createRowList(place as never, owner, (item) => (item as Item).id, (item) => {
    const node = NativeNode.element('li', 1);
    node.setAttribute('id', `row-${(item as Item).id}`);
    // 18 nested elements with only 2 text nodes, mirroring a rich message bubble.
    for (let i = 0; i < 16; i += 1) {
      element('span', '', node);
    }
    element('p', '', node).appendChild(nativeText((item as Item).words));
    element('span', '', node).appendChild(nativeText('12:00'));
    return { node: node as never, update() {}, dispose() {} };
  });
  lists.push(list);
  list.map(items(0, 120));
  flushPage();
  // Weight ceil(19/3) = 7 -> SCREENFUL (60) stops well below the 30 rows words-only would mount.
  expect(made(box).length).toBeGreaterThanOrEqual(8);
  expect(made(box).length).toBeLessThanOrEqual(15);
});

it('caps the first synchronous batch when heavy rows exceed the first-look time budget', () => {
  let now = 1000;
  clock.mockImplementation(() => now);
  const box = element('ul', 'box', view);
  const place = nativeRuntimeDocument.createTextNode('') as unknown as Node;
  box.appendChild(place);
  const list = createRowList(place as never, owner, (item) => (item as Item).id, (item) => {
    now += 60;
    const node = rowNode(item as Item);
    return { node: node as never, update() {}, dispose() {} };
  });
  lists.push(list);
  list.map(items(0, 120));
  expect(made(box).length).toBe(2);
  flushPage();
  expect(made(box).length).toBeLessThanOrEqual(8);
});

describe('a new list and the frame that the app asks for', () => {
  /** The app's `requestAnimationFrame`, over the one of the page that these tests draw. */
  const appFrame = (callback: () => void): void => {
    webFrames((call) => { globalThis.requestAnimationFrame(call); return ++frame; }, () => {}).requestAnimationFrame(callback);
  };
  let frame = 0;
  beforeEach(() => afterEachFrame(flushPage));
  afterEach(() => afterEachFrame(() => {}));

  it('has only the rows of its end where the app sends it there', async () => {
    const box = element('ul', 'box', view);
    const everMade = new Set<number>();
    const place = nativeRuntimeDocument.createTextNode('') as unknown as Node;
    box.appendChild(place);
    const list = createRowList(place as never, owner, (item) => (item as Item).id, (item) => {
      everMade.add((item as Item).id);
      return { node: rowNode(item as Item) as never, update() {}, dispose() {} };
    });
    lists.push(list);
    list.map(items(0, 1000));
    appFrame(() => { box.scrollTop = box.scrollHeight; });
    flushPage();
    expect(everMade.size).toBe(2);
    await draw(6);
    expect(seen(box).ids.at(-1)).toBe(999);
    expect(seen(box).isFull).toBe(true);
    // Two that it began with, and none on the way.
    expect([...everMade].filter((id) => id < 900)).toEqual([0, 1]);
  });

  it('has its first screenful with that frame where the app wants something else in it', async () => {
    const box = element('ul', 'box', view);
    compiledList(box).show(items(0, 1000));
    let ran = 0;
    appFrame(() => { ran += 1; });
    flushPage();
    expect(made(box).length).toBe(2);
    await draw(1);
    expect(ran).toBe(1);
    expect(seen(box).isFull).toBe(true);
  });

  it('does not wait for an app that asks for the next frame in each', async () => {
    const box = element('ul', 'box', view);
    let isOver = false;
    const again = (): void => {
      if (!isOver) {
        appFrame(again);
      }
    };
    again();
    compiledList(box).show(items(0, 1000));
    flushPage();
    await draw(1);
    isOver = true;
    expect(seen(box).isFull).toBe(true);
  });

  it('has its first screenful at once where the app asks for none', () => {
    const box = element('ul', 'box', view);
    compiledList(box).show(items(0, 1000));
    expect(made(box).length).toBe(2);
    flushPage();
    expect(made(box).length).toBeGreaterThan(20);
  });
});
