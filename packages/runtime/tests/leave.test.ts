/**
 * `leave` (`src/leave.ts`): an element a conditional, a list or a value slot removes stays until its
 * exit ends. happy-dom runs no CSS animations, so the class form's animations are stubbed on the
 * element. The compiler wiki records the browser verification for real CSS.
 */
import { afterAll, afterEach, beforeAll, expect, it, jest, spyOn } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { createCondRegion } from '../src/cond';
import { disposeBeforeRemoving, LEAVE_LIMIT, removeUnlessEnclosed, setLeave } from '../src/leave';
import { createRowList, type RowEntry } from '../src/row-list';
import { createIndexedValueSlot, createRenderValue } from '../src/render-value';

// Another test file in the same run may have registered a global DOM already.
let registered = false;
beforeAll(() => {
  if (GlobalRegistrator.isRegistered) return;
  const native = Object.fromEntries(['setTimeout', 'clearTimeout'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)!]));
  GlobalRegistrator.register({ url: 'http://localhost:3000' });
  Object.defineProperties(globalThis, native);
  registered = true;
});
afterAll(async () => {
  if (registered) await GlobalRegistrator.unregister();
});
afterEach(() => {
  jest.useRealTimers();
  document.body.replaceChildren();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** An animation that ends when `end()` is called, as `getAnimations()` reports one. */
function animation(endTime = 200) {
  let end!: () => void;
  const finished = new Promise<void>((resolve) => { end = resolve; });
  return { finished, effect: { getComputedTiming: () => ({ endTime }) }, end };
}

/** Stub `getAnimations` on `element`: `running` before the class, `started` once it is added. */
function animate(element: Element, running: object[], started: object[], leaving: string) {
  (element as unknown as { getAnimations(): object[] }).getAnimations = () => (
    element.classList.contains(leaving) ? [...running, ...started] : running
  );
}

/** A host with one conditional region: branch 0 is `first`, branch 1 a new `<b>`. */
function conditional(first: Element) {
  const host = document.createElement('main');
  document.body.append(host);
  let index = 0;
  const region = createCondRegion(host, 'leave', () => index, [
    () => ({ nodes: [first], update() {} }),
    () => ({ nodes: [document.createElement('b')], update() {} }),
  ]);
  return { host, show(next: number) { index = next; region.update(); }, region };
}

it('removes an element without leave at once', () => {
  const first = document.createElement('p');
  const { host, show } = conditional(first);
  show(1);
  expect(first.isConnected).toBe(false);
  expect(host.querySelector('b')).not.toBeNull();
});

it('honors leave installed by the cleanup of a direct row', async () => {
  const end = document.createTextNode('');
  document.body.append(end);
  const output = createIndexedValueSlot(end, { id: 'late', entity: undefined, batch: null });
  const node = document.createElement('p');
  let finish!: () => void;
  output.write([createRenderValue({
    mount: () => ({
      nodes: [node],
      update() {},
      dispose() {
        setLeave(node, () => new Promise<void>(resolve => { finish = resolve; }));
      },
    }),
  }, [], 1, true)]);
  output.write([]);
  expect(node.isConnected).toBe(true);
  finish();
  await settle();
  expect(node.isConnected).toBe(false);
  output.dispose();
});

it('keeps an element with a leave class until the animations that class started end', async () => {
  const first = document.createElement('p');
  setLeave(first, 'closing');
  const exit = animation();
  animate(first, [], [exit], 'closing');
  const { host, show } = conditional(first);

  show(1);
  // Still there, marked and out of reach, with the new branch beside it.
  expect(first.isConnected).toBe(true);
  expect(first.classList.contains('closing')).toBe(true);
  expect((first as HTMLElement).inert).toBe(true);
  expect([...host.children].map((element) => element.localName)).toEqual(['p', 'b']);

  exit.end();
  await settle();
  expect(first.isConnected).toBe(false);
  expect([...host.children].map((element) => element.localName)).toEqual(['b']);
});

it("doesn't wait for animations already running, or endless ones", async () => {
  const first = document.createElement('p');
  setLeave(first, 'closing');
  const spinner = animation(Infinity);
  const endless = animation(Infinity);
  animate(first, [spinner], [endless], 'closing');
  const { show } = conditional(first);
  show(1);
  await settle();
  expect(first.isConnected).toBe(false);
});

it('removes an element at once when its class starts no animation', async () => {
  const first = document.createElement('p');
  setLeave(first, 'closing');
  animate(first, [], [], 'closing');
  const { show } = conditional(first);
  show(1);
  await settle();
  expect(first.isConnected).toBe(false);
});

it('keeps a direct row until its leave ends when its keyed branch changes', async () => {
  const end = document.createTextNode('');
  document.body.append(end);
  const output = createIndexedValueSlot(end, { id: 'rows', entity: undefined, batch: null });
  const old = document.createElement('p');
  let done!: () => void;
  setLeave(old, () => new Promise<void>(resolve => { done = resolve; }));
  const row = (node: Element) => createRenderValue({
    mount: () => ({ nodes: [node], update() {}, dispose() {} }),
  }, [], 'same', true);
  output.write([row(old)]);
  const fresh = document.createElement('div');
  output.write([row(fresh)]);
  expect(old.isConnected).toBe(true);
  expect(fresh.isConnected).toBe(true);
  done();
  await settle();
  expect(old.isConnected).toBe(false);
  expect(fresh.isConnected).toBe(true);
  output.dispose();
});

it('waits for the promise a leave function returns', async () => {
  const first = document.createElement('p');
  let done!: () => void;
  const seen: Element[] = [];
  setLeave(first, (element: Element) => {
    seen.push(element);
    return new Promise<void>((resolve) => { done = resolve; });
  });
  const { show } = conditional(first);
  show(1);
  expect(seen).toEqual([first]);
  expect(first.isConnected).toBe(true);
  done();
  await settle();
  expect(first.isConnected).toBe(false);
});

it('removes the element after LEAVE_LIMIT when its exit never ends', () => {
  jest.useFakeTimers();
  const first = document.createElement('p');
  setLeave(first, () => new Promise(() => {}));
  const { show } = conditional(first);
  show(1);
  jest.advanceTimersByTime(LEAVE_LIMIT - 1);
  expect(first.isConnected).toBe(true);
  jest.advanceTimersByTime(1);
  expect(first.isConnected).toBe(false);
});

it('removes the element and the rest of the range when a leave function throws', async () => {
  const logged = spyOn(console, 'error').mockImplementation(() => {});
  try {
    const host = document.createElement('main');
    document.body.append(host);
    const failing = document.createElement('p');
    const after = document.createElement('span');
    setLeave(failing, () => { throw new Error('broken exit'); });
    let index = 0;
    const region = createCondRegion(host, 'throws', () => index, [
      () => ({ nodes: [failing, after], update() {} }),
      () => ({ nodes: [], update() {} }),
    ]);
    index = 1;
    region.update();
    expect(failing.isConnected).toBe(false);
    expect(after.isConnected).toBe(false);
    expect(String(logged.mock.calls[0]?.[0])).toStartWith('auwla: The `leave` of this <');
    expect(String(logged.mock.calls[0]?.[0])).toEndWith('[AW-W003] docs-next/reference/errors.md#aw-w003');
  } finally {
    logged.mockRestore();
  }
});

it('lets a leaving element finish when its range is cleared again', async () => {
  const first = document.createElement('p');
  let done!: () => void;
  let calls = 0;
  setLeave(first, () => { calls++; return new Promise<void>((resolve) => { done = resolve; }); });
  const { host, show } = conditional(first);
  show(1);
  show(0);
  show(1);
  expect(calls).toBe(1);
  done();
  await settle();
  expect(first.isConnected).toBe(false);
  expect(host.querySelectorAll('b')).toHaveLength(1);
});

it('removes a detached element at once', () => {
  const host = document.createElement('main');
  const first = document.createElement('p');
  setLeave(first, () => new Promise(() => {}));
  let index = 0;
  const region = createCondRegion(host, 'detached', () => index, [() => ({ nodes: [first], update() {} }), null]);
  index = 1;
  region.update();
  expect(first.parentNode).toBeNull();
});

it('explains a leave value that is neither a class nor a function', () => {
  expect(() => setLeave(document.createElement('div'), 42)).toThrow('`leave` takes a class name or a function');
  expect(() => setLeave(document.createElement('div'), {})).toThrow('<div> got an object');
});

it('keeps a leaving list row in place while the other rows are placed', async () => {
  const list = document.createElement('ul');
  document.body.append(list);
  const anchor = document.createTextNode('');
  list.append(anchor);
  const exits = new Map<string, () => void>();
  const rows = createRowList(anchor, { id: 'rows', entity: undefined, batch: null } as never, (item) => item, (item): RowEntry => {
    const node = document.createElement('li');
    node.textContent = String(item);
    setLeave(node, () => new Promise<void>((resolve) => exits.set(String(item), resolve)));
    return { node, update() {} };
  });
  rows.map(['a', 'b', 'c']);
  rows.map(['a', 'c', 'd']);
  // `b` stays where it was, leaving; `d` is placed after `c`.
  expect([...list.children].map((element) => element.textContent)).toEqual(['a', 'b', 'c', 'd']);
  expect((list.children[1] as HTMLElement).inert).toBe(true);
  exits.get('b')!();
  await settle();
  expect([...list.children].map((element) => element.textContent)).toEqual(['a', 'c', 'd']);
});

it('keeps leaving rows when a list empties, rather than clearing its parent in one call', async () => {
  const list = document.createElement('ul');
  document.body.append(list);
  const anchor = document.createTextNode('');
  list.append(anchor);
  const exits: (() => void)[] = [];
  const rows = createRowList(anchor, { id: 'rows', entity: undefined, batch: null } as never, (item) => item, (item): RowEntry => {
    const node = document.createElement('li');
    node.textContent = String(item);
    setLeave(node, () => new Promise<void>((resolve) => exits.push(resolve)));
    return { node, update() {} };
  });
  rows.map(['a', 'b']);
  rows.map([]);
  expect(list.children).toHaveLength(2);
  for (const exit of exits) exit();
  await settle();
  expect(list.children).toHaveLength(0);
});

/** A conditional whose first branch is a section holding a list of `items`; branch 1 is empty. */
function sectionWithList(items: readonly string[], row: (item: string) => RowEntry) {
  const host = document.createElement('main');
  document.body.append(host);
  let index = 0;
  let list!: HTMLUListElement;
  const region = createCondRegion(host, 'section', () => index, [
    () => {
      const section = document.createElement('section');
      list = document.createElement('ul');
      section.append(list);
      const anchor = document.createTextNode('');
      list.append(anchor);
      const rows = createRowList(anchor, { id: 'rows', entity: undefined, batch: null } as never, (item) => item, row);
      rows.map(items);
      return { nodes: [section], update() {}, dispose() { rows.dispose(); } };
    },
    null,
  ]);
  return { host, list: () => list, show(next: number) { index = next; region.update(); } };
}

it('disposes the rows of a list whose branch goes away, and clears it in one call once off the page', () => {
  // A thousand rows were cleared row by row while still on the page, before the section was
  // removed again (`navigate` in the application benchmark). The list clears after the section
  // has gone, in one call; it still clears, whatever code moved it meanwhile (`23bab886` review).
  const disposed: string[] = [];
  const { host, list, show } = sectionWithList(['a', 'b', 'c'], (item) => {
    const node = document.createElement('li');
    node.textContent = item;
    return { node, update() {}, dispose() { disposed.push(item); } };
  });
  const inner = list();
  let connectedWhenCleared: boolean | null = null;
  const replaceChildren = spyOn(inner, 'replaceChildren').mockImplementation(function (this: Element, ...nodes) {
    connectedWhenCleared = this.isConnected;
    Element.prototype.replaceChildren.apply(this, nodes);
  });
  show(1);
  expect(disposed).toEqual(['a', 'b', 'c']);
  expect(host.querySelector('section')).toBeNull();
  expect(replaceChildren).toHaveBeenCalledTimes(1);
  expect(connectedWhenCleared).toBe(false);
  expect(inner.children).toHaveLength(0);
});

it('keeps the rows inside a branch that leaves with an animation, until it has left', async () => {
  // Inside an element that stays to leave, the rows stay with it: the element leaves whole.
  const { host, list, show } = sectionWithList(['a', 'b'], (item) => {
    const node = document.createElement('li');
    node.textContent = item;
    return { node, update() {} };
  });
  const section = host.querySelector('section')!;
  let exit!: () => void;
  setLeave(section, () => new Promise<void>((resolve) => { exit = resolve; }));
  show(1);
  expect(host.querySelector('section')).toBe(section);
  expect(list().children).toHaveLength(2);
  exit();
  await settle();
  expect(host.querySelector('section')).toBeNull();
});

it('still clears a list on its own when its branch stays', () => {
  const host = document.createElement('main');
  document.body.append(host);
  const list = document.createElement('ul');
  host.append(list);
  const anchor = document.createTextNode('');
  list.append(anchor);
  const rows = createRowList(anchor, { id: 'rows', entity: undefined, batch: null } as never, (item) => item, (item): RowEntry => {
    const node = document.createElement('li');
    node.textContent = String(item);
    return { node, update() {} };
  });
  rows.map(['a', 'b']);
  rows.dispose();
  expect(list.children).toHaveLength(0);
});

it('removes the rows itself when a cleanup moves the list out of the branch going away', () => {
  // A review of `a12c9402`: a row's cleanup moved its list into a sibling container, out of the
  // section being removed, and the rows stayed visible. Whether nodes leave with an enclosing one
  // is decided after the disposals, where they are then.
  const outside = document.createElement('aside');
  const { host, list, show } = sectionWithList(['a', 'b'], (item) => {
    const node = document.createElement('li');
    node.textContent = item;
    return { node, update() {}, dispose() { if (list().parentNode !== outside) outside.append(list()); } };
  });
  host.after(outside);
  show(1);
  expect(host.querySelector('section')).toBeNull();
  expect(outside.querySelector('ul')!.children).toHaveLength(0);
});

it('removes a branch content a cleanup moved out of the branch going away', () => {
  // The same for an enclosing node itself: moved out by a cleanup, it no longer goes with the
  // branch, so what is inside it is removed by its own regions.
  const outside = document.createElement('aside');
  let section!: Element;
  const { host, list, show } = sectionWithList(['a', 'b'], (item) => {
    const node = document.createElement('li');
    node.textContent = item;
    return { node, update() {}, dispose() { section ??= list().parentElement!; if (section.parentNode !== outside) outside.append(section); } };
  });
  host.after(outside);
  show(1);
  expect(outside.querySelector('ul')!.children).toHaveLength(0);
});

it('removes the rows when a later sibling cleanup moves the list out of the closing branch', () => {
  // A review of `fcd396d3`: the list disposed first and left its rows to the section; a sibling
  // disposed after it then moved the list out. Nested removals wait until the whole branch has
  // disposed, and are decided then.
  const host = document.createElement('main');
  const parking = document.createElement('aside');
  document.body.append(host, parking);
  let index = 0;
  let list!: HTMLUListElement;
  const region = createCondRegion(host, 'siblings', () => index, [
    () => {
      const section = document.createElement('section');
      list = document.createElement('ul');
      const toolbar = document.createElement('div');
      section.append(list, toolbar);
      const anchor = document.createTextNode('');
      list.append(anchor);
      const rows = createRowList(anchor, { id: 'rows', entity: undefined, batch: null } as never, (item) => item, (item): RowEntry => {
        const node = document.createElement('li');
        node.textContent = String(item);
        return { node, update() {} };
      });
      rows.map(['a', 'b']);
      return { nodes: [section], update() {}, dispose() { rows.dispose(); parking.append(list); } };
    },
    null,
  ]);
  index = 1;
  region.update();
  expect(host.querySelector('section')).toBeNull();
  expect(parking.querySelector('ul')!.children).toHaveLength(0);
});

it('removes the rows when removing the branch moves the list out of it', () => {
  // A review of `4027dee3`: a custom element's `disconnectedCallback` ran during the branch's own
  // removal and moved the list out, after the waiting removals had been decided. They are decided
  // after the region has removed its nodes.
  const host = document.createElement('main');
  const parking = document.createElement('aside');
  document.body.append(host, parking);
  let list!: HTMLUListElement;
  customElements.define('x-move-list-out', class extends HTMLElement {
    disconnectedCallback() { parking.append(list); }
  });
  let index = 0;
  const region = createCondRegion(host, 'mover', () => index, [
    () => {
      const section = document.createElement('section');
      list = document.createElement('ul');
      section.append(list, document.createElement('x-move-list-out'));
      const anchor = document.createTextNode('');
      list.append(anchor);
      const rows = createRowList(anchor, { id: 'rows', entity: undefined, batch: null } as never, (item) => item, (item): RowEntry => {
        const node = document.createElement('li');
        node.textContent = String(item);
        return { node, update() {} };
      });
      rows.map(['a', 'b']);
      return { nodes: [section], update() {}, dispose() { rows.dispose(); } };
    },
    null,
  ]);
  index = 1;
  region.update();
  expect(host.querySelector('section')).toBeNull();
  expect(parking.querySelector('ul')).not.toBeNull();
  expect(parking.querySelector('ul')!.children).toHaveLength(0);
});

it('runs every waiting removal when one fails, and keeps the cleanup error first', () => {
  // A review of `4027dee3`: a failed removal stopped the queue and replaced the cleanup's error.
  const host = document.createElement('main');
  const parking = document.createElement('aside');
  document.body.append(host, parking);
  const section = document.createElement('section');
  const first = document.createElement('ul');
  const second = document.createElement('ul');
  section.append(first, second);
  host.append(section);
  const cleanup = new Error('cleanup failed');
  const ran: string[] = [];
  let thrown: unknown;
  try {
    disposeBeforeRemoving([section], () => {
      removeUnlessEnclosed(first, () => { ran.push('first'); throw new Error('removal failed'); });
      removeUnlessEnclosed(second, () => { ran.push('second'); });
      parking.append(first, second);
      throw cleanup;
    }, () => section.remove());
  } catch (error) {
    thrown = error;
  }
  expect(ran).toEqual(['first', 'second']);
  expect(host.querySelector('section')).toBeNull();
  expect(thrown).toBeInstanceOf(AggregateError);
  expect((thrown as AggregateError).errors[0]).toBe(cleanup);
});

it('removes the rows when a later removal moves the list out, after it was left with its branch', () => {
  // A review of `1868042f`: a custom element holding the list moved it out while another waiting
  // removal ran, after the list's own removal had been dropped. Removals left behind are looked
  // at again whenever one runs.
  const host = document.createElement('main');
  const parking = document.createElement('aside');
  const elsewhere = document.createElement('aside');
  document.body.append(host, parking, elsewhere);
  let list!: HTMLUListElement;
  // Moving the box disconnects and reconnects it: only its removal moves the list.
  let moves = 0;
  customElements.define('x-move-list-later', class extends HTMLElement {
    disconnectedCallback() { if (++moves === 2) parking.append(list); }
  });
  let index = 0;
  const region = createCondRegion(host, 'later', () => index, [
    () => {
      const section = document.createElement('section');
      list = document.createElement('ul');
      const box = document.createElement('div');
      section.append(list, box);
      const anchor = document.createTextNode('');
      list.append(anchor);
      const rows = createRowList(anchor, { id: 'rows', entity: undefined, batch: null } as never, (item) => item, (item): RowEntry => {
        const node = document.createElement('li');
        node.textContent = String(item);
        return { node, update() {} };
      });
      rows.map(['a', 'b']);
      const inner = createCondRegion(box, 'inner', () => 0, [
        () => ({ nodes: [document.createElement('x-move-list-later')], update() {}, dispose() {} }),
      ]);
      return { nodes: [section], update() {}, dispose() { rows.dispose(); inner.dispose(); elsewhere.append(box); } };
    },
    null,
  ]);
  index = 1;
  region.update();
  expect(host.querySelector('section')).toBeNull();
  expect(elsewhere.querySelector('x-move-list-later')).toBeNull();
  expect(parking.querySelector('ul')!.children).toHaveLength(0);
});

it('removes the rows when the list is moved out of a branch while it leaves', async () => {
  // A review of `1868042f`: the list was moved out during the branch's exit, and its disposed
  // rows stayed visible after the branch left. A removal waiting inside a root that stays to leave
  // is decided again once it has left.
  const parking = document.createElement('aside');
  document.body.append(parking);
  const { host, list, show } = sectionWithList(['a', 'b'], (item) => {
    const node = document.createElement('li');
    node.textContent = item;
    return { node, update() {} };
  });
  const section = host.querySelector('section')!;
  let exit!: () => void;
  setLeave(section, () => new Promise<void>((resolve) => { exit = resolve; }));
  show(1);
  expect(list().children).toHaveLength(2);
  parking.append(list());
  exit();
  await settle();
  expect(host.querySelector('section')).toBeNull();
  expect(parking.querySelector('ul')!.children).toHaveLength(0);
});

it('removes the rows of every list once a leaving branch has left, whatever moved them meanwhile', async () => {
  // A review of `23bab886`: as the exit finished, removing one list ran a custom element's
  // `disconnectedCallback`, which put the other list, already passed over, back on the page with
  // its disposed rows. Waiting removals always run now, after the branch has left.
  const host = document.createElement('main');
  const parking = document.createElement('aside');
  document.body.append(host, parking);
  let first!: HTMLUListElement;
  // Its list is moved out during the exit (a disconnect and reconnect); only its removal acts.
  let disconnects = 0;
  customElements.define('x-bring-list-back', class extends HTMLElement {
    disconnectedCallback() { if (++disconnects === 2) parking.append(first); }
  });
  const list = (parent: Element, items: string[], row: (item: string) => Node) => {
    const ul = document.createElement('ul');
    parent.append(ul);
    const anchor = document.createTextNode('');
    ul.append(anchor);
    const rows = createRowList(anchor, { id: 'rows', entity: undefined, batch: null } as never, (item) => item, (item): RowEntry => ({ node: row(String(item)), update() {} }));
    rows.map(items);
    return { ul, rows };
  };
  let index = 0;
  let section!: HTMLElement;
  let second!: { ul: HTMLUListElement };
  let exit!: () => void;
  const elsewhere = document.createElement('div');
  document.body.append(elsewhere);
  const region = createCondRegion(host, 'two-lists', () => index, [
    () => {
      section = document.createElement('section');
      const a = list(section, ['a', 'b'], (item) => Object.assign(document.createElement('li'), { textContent: item }));
      first = a.ul;
      const b = second = list(section, ['c'], () => {
        const li = document.createElement('li');
        li.append(document.createElement('x-bring-list-back'));
        return li;
      });
      setLeave(section, () => new Promise<void>((resolve) => { exit = resolve; }));
      return { nodes: [section], update() {}, dispose() { a.rows.dispose(); b.rows.dispose(); } };
    },
    null,
  ]);
  index = 1;
  region.update();
  expect(first.children).toHaveLength(2);
  elsewhere.append(second.ul);
  exit();
  await settle();
  expect(host.querySelector('section')).toBeNull();
  expect(parking.querySelector('ul')!.children).toHaveLength(0);
  expect(elsewhere.querySelector('ul')!.children).toHaveLength(0);
});

it('keeps a node the list does not own when a cleanup put it among the rows', () => {
  // A review of `ab37edf4`: a sibling's cleanup replaced the first row with an outside <li> and
  // moved the list out; the list then cleared its parent in one call, the outside node with it.
  const host = document.createElement('main');
  const parking = document.createElement('aside');
  document.body.append(host, parking);
  const outside = document.createElement('li');
  outside.textContent = 'outside';
  let list!: HTMLUListElement;
  let index = 0;
  const region = createCondRegion(host, 'outside', () => index, [
    () => {
      const section = document.createElement('section');
      list = document.createElement('ul');
      section.append(list);
      const anchor = document.createTextNode('');
      list.append(anchor);
      const rows = createRowList(anchor, { id: 'rows', entity: undefined, batch: null } as never, (item) => item, (item): RowEntry => {
        const node = document.createElement('li');
        node.textContent = String(item);
        return { node, update() {} };
      });
      rows.map(['a', 'b']);
      return { nodes: [section], update() {}, dispose() {
        rows.dispose();
        list.replaceChild(outside, list.firstChild!);
        parking.append(list);
      } };
    },
    null,
  ]);
  index = 1;
  region.update();
  expect([...parking.querySelector('ul')!.children].map((node) => node.textContent)).toEqual(['outside']);
});

it('keeps a node the list does not own when a row cleanup put it among the rows of a list clearing alone', () => {
  // The same check when the list clears on its own: a row's disposal can run code too.
  const host = document.createElement('ul');
  document.body.append(host);
  const anchor = document.createTextNode('');
  host.append(anchor);
  const outside = document.createElement('li');
  outside.textContent = 'outside';
  const nodes = new Map<string, HTMLLIElement>();
  const rows = createRowList(anchor, { id: 'rows', entity: undefined, batch: null } as never, (item) => item, (item): RowEntry => {
    const node = document.createElement('li');
    node.textContent = String(item);
    nodes.set(String(item), node);
    return { node, update() {}, dispose() { if (item === 'a') host.replaceChild(outside, nodes.get('b')!); } };
  });
  rows.map(['a', 'b']);
  rows.map([]);
  expect([...host.children].map((node) => node.textContent)).toEqual(['outside']);
});
