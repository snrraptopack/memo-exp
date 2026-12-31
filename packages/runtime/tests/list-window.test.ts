/** A list that has rows for a part of its items only, as a phone's renderer asks for (`list-window.ts`). */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Window } from 'happy-dom';
import { installListWindows, type ListWindow, type RowGap } from '../src/list-window';
import { createIndexedValueSlot, createKeyedRenderValue, createRenderValue, type RenderProgram } from '../src/render-value';
import { createRowList } from '../src/row-list';

const document = new Window().document as unknown as Document;
const owner = { id: 'rows', entity: undefined, batch: null };

interface Item { readonly id: number; label: string }

/** A window that keeps what it has, and is moved by the test. */
class TestWindow implements ListWindow {
  from = 0;
  to = 0;
  count = 0;
  gaps: readonly RowGap[] = [];
  first: Node | null = null;
  ended = false;
  private isNew = false;
  private made = 0;

  constructor(readonly more: () => void, readonly keepsRows: boolean, private readonly atFirst: number) {}

  fit(count: number, at: number | null): void {
    const had = this.to - this.from;
    this.isNew = at === null;
    this.made = 0;
    this.from = at === null || at < 0 ? 0 : at;
    this.to = at === null ? count : Math.min(count, this.from + had);
    this.count = count;
  }

  enough(): boolean {
    if (!this.isNew || ++this.made < this.atFirst) return false;
    this.to = Math.min(this.count, this.made);
    return true;
  }

  shown(first: Node | null, gaps: readonly RowGap[]): void {
    this.isNew = false;
    this.first = first;
    this.gaps = gaps;
  }

  end(): void {
    this.ended = true;
  }

  go(from: number, to: number): void {
    [this.from, this.to] = [from, to];
    this.more();
  }
}

let view: TestWindow;

beforeEach(() => {
  installListWindows((_place, more, keepsRows) => (view = new TestWindow(more, keepsRows, 3)));
});
afterEach(() => installListWindows(null));

interface Harness {
  readonly root: HTMLElement;
  readonly show: (items: readonly Item[]) => void;
  readonly dispose: () => void;
  /** Rows made and rows ended. */
  readonly log: string[];
}

/** Rows of a pure list, as the compiler writes them. */
function compiled(): Harness {
  const root = document.createElement('ul');
  const anchor = document.createTextNode('');
  root.append(anchor);
  const log: string[] = [];
  const list = createRowList(anchor, owner, (item) => (item as Item).id, (item) => {
    const node = document.createElement('li');
    log.push(`+${(item as Item).id}`);
    node.textContent = (item as Item).label;
    return {
      node,
      update(next) { node.textContent = (next as Item).label; },
      dispose() { log.push(`-${(item as Item).id}`); },
    };
  });
  return { root, log, show: (items) => list.map(items), dispose: () => list.dispose() };
}

/** Rows of JSX that is stored, or has state. `bounded`: the compiler knows that each is one element. */
function stored(bounded = true): Harness {
  const root = document.createElement('ul');
  const anchor = document.createTextNode('');
  root.append(anchor);
  const log: string[] = [];
  const program: RenderProgram = {
    mount([id, label]) {
      const node = document.createElement('li');
      log.push(`+${String(id)}`);
      node.textContent = String(label);
      const whole = document.createDocumentFragment();
      whole.append(node, document.createTextNode(''));
      return {
        nodes: [bounded ? node : whole],
        update([, next]) { node.textContent = String(next); },
        dispose() { log.push(`-${String(id)}`); },
      };
    },
  };
  const slot = createIndexedValueSlot(anchor, owner);
  return {
    root, log,
    show: (items) => slot.write(items.map(({ id, label }) => createRenderValue(program, [id, label], id, bounded))),
    dispose: () => slot.dispose(),
  };
}

const items = (from: number, to: number): Item[] => Array.from({ length: to - from }, (_none, index) => ({ id: from + index, label: `${from + index}` }));
const shown = ({ root }: Harness) => [...root.children].map((child) => child.textContent).join(' ');
/** What the row says that begins with `node`, which may be an anchor before its element. */
function wordsAt(node: Node | null): string | null {
  while (node !== null && node.nodeType !== 1) node = node.nextSibling;
  return node?.textContent ?? null;
}
const gaps = () => view.gaps.map(({ from, count, before }) => [from, count, wordsAt(before)]);

/** Rows of a component that the compiler cannot promise to be one element, as in a file that loads data. */
const components = () => stored(false);

for (const [name, open] of [['compiled rows', compiled], ['stored rows', () => stored()], ['rows of components', components]] as const) {
  describe(name, () => {
    it('makes the first ones, and the others as the window grows', () => {
      const list = open();
      list.show(items(0, 10));
      expect(shown(list)).toBe('0 1 2');
      expect(gaps()).toEqual([[3, 7, null]]);
      const [first] = list.root.children;
      view.go(0, 5);
      expect(shown(list)).toBe('0 1 2 3 4');
      expect(list.root.children[0]).toBe(first!);
      expect(list.log).toEqual(['+0', '+1', '+2', '+3', '+4']);
      view.go(0, 10);
      expect(shown(list)).toBe('0 1 2 3 4 5 6 7 8 9');
      expect(gaps()).toEqual([]);
      list.dispose();
      expect(view.ended).toBe(true);
      expect(list.root.children.length).toBe(0);
    });

    it('makes the first ones of a list that was empty at first', () => {
      const list = open();
      list.show([]);
      expect(gaps()).toEqual([]);
      list.show(items(0, 10));
      expect(shown(list)).toBe('0 1 2');
      expect(gaps()).toEqual([[3, 7, null]]);
      list.show([]);
      expect(shown(list)).toBe('');
      list.show(items(20, 30));
      expect(shown(list)).toBe('20 21 22');
      list.dispose();
    });

    it('shows what the items are now in the rows there are, and in those that come', () => {
      const list = open();
      list.show(items(0, 6));
      list.show(items(0, 6).map((item) => ({ ...item, label: `new ${item.id}` })));
      expect(shown(list)).toBe('new 0 new 1 new 2');
      view.go(0, 4);
      expect(shown(list)).toBe('new 0 new 1 new 2 new 3');
      list.dispose();
    });

    it('stays at the same items when others come before them', () => {
      const list = open();
      list.show(items(0, 6));
      const [first] = list.root.children;
      list.show(items(-2, 6));
      expect(shown(list)).toBe('0 1 2');
      expect(list.root.children[0]).toBe(first!);
      expect(gaps()).toEqual([[0, 2, '0'], [5, 3, null]]);
      expect(wordsAt(view.first)).toBe(first!.textContent);
      view.go(0, 5);
      expect(shown(list)).toBe('-2 -1 0 1 2');
      expect(list.root.children[2]).toBe(first!);
      list.dispose();
    });

    it('stays where it is when its first item goes', () => {
      const list = open();
      list.show(items(0, 6));
      list.show(items(1, 6));
      expect([view.from, view.to]).toEqual([0, 3]);
      expect(shown(list)).toBe('1 2 3');
      list.dispose();
    });

    it('takes rows out, moves them and puts others in within the window', () => {
      const list = open();
      const all = items(0, 9);
      list.show(all);
      view.go(0, 6);
      const kept = list.root.children[4]!;
      list.show([all[0]!, all[4]!, all[2]!, { id: 40, label: '40' }, ...all.slice(5)]);
      expect(shown(list)).toBe('0 4 2 40 5 6');
      expect(list.root.children[1]).toBe(kept);
      list.dispose();
    });
  });
}

it('lets the compiled rows outside the window go', () => {
  const list = compiled();
  list.show(items(0, 20));
  view.go(10, 13);
  expect(view.keepsRows).toBe(false);
  expect(shown(list)).toBe('10 11 12');
  expect(gaps()).toEqual([[0, 10, '10'], [13, 7, null]]);
  expect(list.log.filter((one) => one.startsWith('-')).length).toBe(3);
  view.go(8, 13);
  expect(shown(list)).toBe('8 9 10 11 12');
  list.dispose();
});

it('keeps every stored row that was made, wherever the window goes', () => {
  const list = stored();
  list.show(items(0, 20));
  view.go(10, 13);
  expect(view.keepsRows).toBe(true);
  expect(shown(list)).toBe('0 1 2 10 11 12');
  expect(gaps()).toEqual([[3, 7, '10'], [13, 7, null]]);
  expect(view.first!.textContent).toBe('10');
  view.go(5, 6);
  expect(shown(list)).toBe('0 1 2 5 10 11 12');
  expect(gaps()).toEqual([[3, 2, '5'], [6, 4, '10'], [13, 7, null]]);
  expect(list.log.filter((one) => one.startsWith('-'))).toEqual([]);
  list.dispose();
});

it('waits for the pass that is to come when the array was written in place', () => {
  const list = compiled();
  const all = items(0, 8);
  list.show(all);
  all.splice(3, 5);
  view.go(0, 8);
  expect(shown(list)).toBe('0 1 2');
  list.show(all);
  expect(shown(list)).toBe('0 1 2');
  list.dispose();
});

it('windows stored rows when bounded is set on the RenderProgram itself', () => {
  const root = document.createElement('ul');
  const anchor = document.createTextNode('');
  root.append(anchor);
  const slot = createIndexedValueSlot(anchor, owner);
  const program: RenderProgram = {
    bounded: true,
    mount([, label]) {
      const node = document.createElement('li');
      node.textContent = String(label);
      return {
        nodes: [node],
        update([, next]) { node.textContent = String(next); },
        dispose() {},
      };
    },
  };
  slot.write(items(0, 10).map((item) => createKeyedRenderValue(program, [item.id, item.label], 0)));
  expect([...root.children].map((c) => c.textContent).join(' ')).toBe('0 1 2');
  expect(view.gaps.map(({ from, count }) => [from, count])).toEqual([[3, 7]]);
  view.go(0, 5);
  expect([...root.children].map((c) => c.textContent).join(' ')).toBe('0 1 2 3 4');
  slot.dispose();
});

for (const [name, open] of [['compiled rows', compiled], ['stored rows', () => stored()], ['rows of components', components]] as const) {
  it(`shows the items of its window whatever changes: ${name}`, () => {
    let seed = 7;
    const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
    for (let round = 0; round < 60; round++) {
      const list = open();
      let now = items(0, random(14));
      let next = 100;
      list.show(now);
      for (let step = 0; step < 14; step++) {
        const at = random(now.length + 1);
        const change = random(6);
        if (change === 0) now = [...now.slice(0, at), ...items(next, next += random(5)), ...now.slice(at)];
        else if (change === 1) now = now.filter((_item, index) => index < at || index > at + random(4));
        else if (change === 2) now = [...now].reverse();
        else if (change === 3) now = now.map((item) => (random(3) === 0 ? { ...item, label: `${item.id}'${step}` } : item));
        else if (change === 4 && now.length > 0) view.go(...[random(now.length + 1), random(now.length + 1)].sort((a, b) => a - b) as [number, number]);
        if (change !== 4) list.show(now);

        const rows = [...list.root.children].map((child) => child.textContent);
        const without = new Set(view.gaps.flatMap(({ from, count }) => Array.from({ length: count }, (_none, index) => from + index)));
        if (now.length > 0 && rows.length > 0) {
          expect(rows).toEqual(now.filter((_item, index) => !without.has(index)).map(({ label }) => label));
        }
        for (let index = view.from; index < view.to; index++) expect(without.has(index)).toBe(false);
        for (const { from, count, before } of view.gaps) expect(wordsAt(before)).toBe(now[from + count]?.label ?? null);
      }
      list.dispose();
      expect(list.root.children.length).toBe(0);
      const count = (sign: string) => list.log.filter((one) => one.startsWith(sign)).length;
      expect(count('-')).toBe(count('+'));
    }
  });
}
