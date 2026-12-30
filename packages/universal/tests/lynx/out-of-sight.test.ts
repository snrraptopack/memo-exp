/** What is out of sight is not searched for what the mouse is over (`lynx/layout/out-of-sight.ts`), and all that is seen is found. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  BOX, compiledList, draw, drawTheRest, element, endPage, fake, flushPage, heightOf, idOf, items, made, nativeText, scrollTo, startPage, storedList,
  topOf, view, WINDOW, wordsOf, type FakeElement, type Node,
} from './laid-out-page';

beforeEach(() => startPage());
afterEach(endPage);

const NAME = 'user-interaction-enabled';

/**
 * What is at this height of the window, looked for as Lynx does: from the last child to the first, and into all that does not
 * cut off its content (`BaseView::HitTest`, `clay/ui/component/base_view.cc`). And how many elements it went through. With
 * `isAll` also through those that it is to pass over.
 */
function search(height: number, isAll = false): { readonly found: FakeElement | undefined; readonly count: number } {
  let count = 0;
  const within = (one: FakeElement): FakeElement | undefined => {
    if (one.attributes[NAME] === false && !isAll) {
      return undefined;
    }
    count += 1;
    const isOver = height >= topOf(one) && height < topOf(one) + heightOf(one);
    if (one.tag === 'scroll-view' && !isOver) {
      return undefined;
    }
    for (const child of one.children.toReversed()) {
      const found = within(child);
      if (found !== undefined) {
        return found;
      }
    }
    return isOver ? one : undefined;
  };
  return { found: within(fake(view).parent!), count };
}

/** Wherever the mouse is in the window, it finds what it would find if all were searched: several of the rows, one after another. */
function expectAllFound(): void {
  const found = new Set<string>();
  for (let height = 5; height < WINDOW; height += 20) {
    const [now, all] = [search(height).found, search(height, true).found];
    expect({ height, words: now && wordsOf(now) }).toEqual({ height, words: all && wordsOf(all) });
    expect(now === all).toBe(true);
    if (now?.tag === 'text') {
      found.add(wordsOf(now));
    }
  }
  expect(found.size).toBeGreaterThan(3);
}

const leftOut = (box: Node) => made(box).filter((row) => fake(row).attributes[NAME] === false).map(idOf);

/** Children for `box` that are all there from the start, each in an element of its own. */
function fill(box: Node, count: number, words?: (id: number) => string): Node {
  for (const { id, words: text } of items(0, count, words)) {
    const row = element('div', '', box);
    row.setAttribute('id', `row-${id}`);
    element('p', '', row).appendChild(nativeText(text));
  }
  return box;
}
const openBox = (count: number, words?: (id: number) => string) => fill(element('div', 'box', view), count, words);

describe('a box with many children', () => {
  it('has few of them searched, and finds each that is seen, wherever it is scrolled', async () => {
    const box = openBox(400);
    flushPage();
    await drawTheRest();
    expect(search(200).count).toBeLessThan(120);
    expect(leftOut(box).length).toBeGreaterThan(360);
    for (const step of [...Array(30).fill(100), ...Array(20).fill(-140), 9000, ...Array(8).fill(60), -20_000, 50_000, ...Array(12).fill(-300)]) {
      scrollTo(fake(box), fake(box).offset + step);
      await draw(2);
      expectAllFound();
      expect(search(200).count).toBeLessThan(120);
    }
  });

  it('asks and says little at each step, and says nothing while all stands still', async () => {
    const box = openBox(400);
    flushPage();
    await drawTheRest();
    let told = 0;
    let asked = 0;
    const lynx = globalThis as unknown as { __SetAttribute(...of: unknown[]): void; __InvokeUIMethod(...of: unknown[]): void };
    const { __SetAttribute: tell, __InvokeUIMethod: ask } = lynx;
    lynx.__SetAttribute = (...of) => { told += of[1] === NAME ? 1 : 0; tell(...of); };
    lynx.__InvokeUIMethod = (...of) => { asked += 1; ask(...of); };
    // Down by 2,000 pixels, which are 42 rows: each comes near once, and goes far once.
    for (let step = 0; step < 40; step += 1) {
      scrollTo(fake(box), fake(box).offset + 50);
      await draw(1);
    }
    expect(told).toBeGreaterThan(40);
    expect(told).toBeLessThan(100);
    // Three at a step, and some 40 where the others are worked out, which is every third of a box.
    expect(asked).toBeLessThan(40 * 3 + 16 * 40);
    told = 0;
    asked = 0;
    element('p', '', view).appendChild(nativeText('something else'));
    flushPage();
    await draw(3);
    expect(told).toBe(0);
    expect(asked).toBeLessThan(10);
  });

  it('leaves a box with few children alone, and one that has few now', async () => {
    const box = openBox(23, (id) => `${id}!`);
    flushPage();
    await drawTheRest();
    expect(leftOut(box)).toEqual([]);
    const one = element('div', '', box);
    one.setAttribute('id', 'row-23');
    element('p', '', one).appendChild(nativeText('23!'));
    flushPage();
    await drawTheRest();
    expect(leftOut(box).length).toBeGreaterThan(5);
    one.remove();
    flushPage();
    await draw(2);
    expect(leftOut(box)).toEqual([]);
  });

  it('finds what comes into sight by another order, or as others leave', async () => {
    const box = openBox(200);
    flushPage();
    await drawTheRest();
    for (const row of made(box).reverse()) {
      box.appendChild(row);
    }
    flushPage();
    await drawTheRest();
    expect(idOf(made(box)[0]!)).toBe(199);
    expectAllFound();
    expect(search(200).count).toBeLessThan(120);

    // One from far away comes between those that are seen.
    const far = made(box)[150]!;
    expect(fake(far).attributes[NAME]).toBe(false);
    box.insertBefore(far, made(box)[2]!);
    flushPage();
    await draw(2);
    expect(made(box).indexOf(far)).toBe(2);
    expectAllFound();

    made(box).slice(0, 160).forEach((row) => row.remove());
    flushPage();
    await draw(2);
    expect(made(box).length).toBe(40);
    expectAllFound();
  });

  it('leaves out those that changed places far from what is seen', async () => {
    const box = openBox(200);
    flushPage();
    await drawTheRest();
    for (const row of made(box).slice(100).reverse()) {
      box.appendChild(row);
    }
    flushPage();
    await draw(2);
    expect(leftOut(box).length).toBeGreaterThan(150);
    expectAllFound();
  });

  it('finds what comes into sight as something above it goes', async () => {
    const tall = element('div', '', view);
    tall.setAttribute('style', 'height: 6000px');
    const list = fill(element('div', '', view), 100);
    flushPage();
    await drawTheRest();
    // None of it is in the window. The nearest is ready.
    expect(leftOut(list)).toEqual(made(list).slice(1).map(idOf));
    tall.remove();
    flushPage();
    await draw(2);
    expectAllFound();
    expect(leftOut(list).length).toBeGreaterThan(50);
  });

  it('goes by the window where the page scrolls it', async () => {
    const list = fill(element('div', '', view), 200);
    flushPage();
    await drawTheRest();
    expectAllFound();
    expect(leftOut(list).length).toBeGreaterThan(150);
    expect(search(100).count).toBeLessThan(150);
  });

  it('is as it was when it comes back to the page', async () => {
    const outer = element('div', '', view);
    const box = fill(element('div', 'box', outer), 200);
    flushPage();
    await drawTheRest();
    outer.remove();
    flushPage();
    await draw(2);
    view.appendChild(outer);
    flushPage();
    await draw(2);
    expectAllFound();
    scrollTo(fake(box), 5000);
    await draw(2);
    expectAllFound();
    expect(search(200).count).toBeLessThan(120);
  });

  it('leaves alone what sticks to an edge, or stands apart', async () => {
    const box = openBox(100);
    const [first, second] = made(box) as unknown as { sticky: unknown; setAttribute(name: string, value: string): void }[];
    second!.setAttribute('style', 'position: absolute; top: 0px');
    first!.sticky = { letGo() {} };
    flushPage();
    await drawTheRest();
    scrollTo(fake(box), 3000);
    await draw(2);
    expect(leftOut(box)).not.toContain(0);
    expect(leftOut(box)).not.toContain(1);
    expect(leftOut(box)).toContain(2);
    first!.sticky = undefined;
  });

  it('has one touched again that comes to stick to an edge, or to stand apart, while it is out of sight', async () => {
    const box = openBox(100);
    flushPage();
    await drawTheRest();
    const [apart, sticks] = [made(box)[80]!, made(box)[90]! as unknown as { sticky: unknown; setAttribute(name: string, value: string): void }];
    expect(leftOut(box)).toContain(80);
    expect(leftOut(box)).toContain(90);
    apart.setAttribute('style', 'position: absolute; top: 0px');
    sticks.setAttribute('style', 'color: red');
    sticks.sticky = { letGo() {} };
    flushPage();
    await draw(2);
    expect(leftOut(box)).not.toContain(80);
    expect(leftOut(box)).not.toContain(90);
    expect(leftOut(box)).toContain(85);
    sticks.sticky = undefined;
  });

  it('has one touched again that goes to another box, or leaves this one', async () => {
    const other = element('div', '', view);
    const box = openBox(100);
    flushPage();
    await drawTheRest();
    const [goes, leaves] = [made(box)[80]!, made(box)[90]!];
    expect(leftOut(box)).toContain(80);
    other.appendChild(goes);
    leaves.remove();
    flushPage();
    await draw(2);
    expect(leftOut(other)).toEqual([]);
    expect(fake(goes).attributes[NAME]).toBe(true);
    // It comes back as the box has few, which says nothing of any.
    made(box).slice(5).forEach((row) => row.remove());
    box.appendChild(leaves);
    flushPage();
    await draw(2);
    expect(leftOut(box)).toEqual([]);
  });

  it('goes on where one has another Lynx element by now', async () => {
    const box = openBox(100);
    flushPage();
    await drawTheRest();
    const row = made(box)[80]!;
    const before = fake(row);
    expect(before.attributes[NAME]).toBe(false);
    // It scrolls by itself from now on.
    row.className = 'box';
    flushPage();
    await draw(2);
    expect(fake(row)).not.toBe(before);
    scrollTo(fake(box), 600);
    await draw(2);
    expect(fake(row).attributes[NAME]).toBe(false);
    // Half way down the box, with others above it.
    scrollTo(fake(box), topOf(fake(row)) - topOf(fake(box)) + 600 - BOX / 2);
    await draw(2);
    expect(fake(row).attributes[NAME]).toBe(true);
    expectAllFound();
  });

  it('leaves alone one that is dragged along as the list scrolls', async () => {
    const box = openBox(200);
    flushPage();
    await drawTheRest();
    const dragged = made(box)[3]!;
    for (let step = 0; step < 30; step += 1) {
      scrollTo(fake(box), fake(box).offset + 100);
      dragged.setAttribute('style', `transform: translateY(${fake(box).offset}px)`);
      flushPage();
      await draw(2);
      expect(leftOut(box)).not.toContain(3);
    }
    expect(leftOut(box).length).toBeGreaterThan(150);
  });

  it('has all of them searched where they stand in no order, until there are many others', async () => {
    const box = openBox(100);
    // The app puts them where it wants: every other one is far above the one before it.
    made(box).forEach((row, index) => row.setAttribute('style', `transform: translateY(${index % 2 === 0 ? -index * 40 : 0}px)`));
    flushPage();
    await drawTheRest();
    for (let step = 0; step < 6; step += 1) {
      expectAllFound();
      scrollTo(fake(box), fake(box).offset + 500);
      await draw(2);
    }
    expect(leftOut(box)).toEqual([]);

    made(box).forEach((row) => row.removeAttribute('style'));
    fill(box, 40);
    flushPage();
    await drawTheRest();
    expectAllFound();
    expect(leftOut(box).length).toBeGreaterThan(80);
  });

  it('says nothing of it on a phone', async () => {
    await endPage();
    startPage('Android');
    const box = openBox(200);
    flushPage();
    await drawTheRest();
    scrollTo(fake(box), 3000);
    await draw(2);
    expect(leftOut(box)).toEqual([]);
  });
});

for (const [name, open] of [['rows without state', compiledList], ['rows with state', storedList]] as const) {
  it(`finds each row of a long list as it is made and scrolled: ${name}`, async () => {
    const box = element('ul', 'box', view);
    const list = open(box);
    list.show(items(0, 600));
    flushPage();
    await draw(6);
    for (const step of [...Array(40).fill(110), 12_000, ...Array(30).fill(-130)]) {
      scrollTo(fake(box), fake(box).offset + step);
      await draw(2);
      expectAllFound();
      expect(search(200).count).toBeLessThan(220);
    }
    list.show([...items(300, 600), ...items(0, 300)]);
    flushPage();
    await draw(4);
    expectAllFound();
  });
}

it('has the box of a scroller searched only where it is', () => {
  // What the imitation above goes by: a scroller cuts off its content, and nothing below it is found in it.
  openBox(20);
  element('p', '', view).appendChild(nativeText('below'));
  flushPage();
  expect(wordsOf(search(BOX + 10).found!)).toBe('below');
});
