import { expect, it, spyOn } from 'bun:test';
import { Window } from 'happy-dom';
import { leaveInUse } from '../src/leave-bridge';
import {
  capturedRender, childSlot, createIndexedValueSlot, createPresentationValue, createRenderValue,
  createValueSlot, disposedValueSlot, presentationOf, rowIdentity, type RenderProgram, type ValueSlot,
} from '../src/render-value';
import { convertShown } from '../src/render-helpers';

const document = new Window().document as unknown as Document;

function slot() {
  const root = document.createElement('div');
  const text = document.createTextNode('');
  root.append(text);
  return { root, slot: createValueSlot(text, { id: 'value', entity: undefined, batch: null }) };
}

it('keeps JSX opaque without registering each new capture in a weak map', () => {
  const program: RenderProgram = {
    mount(values) {
      return { nodes: [document.createTextNode(String(values[0]))], update() {}, dispose() {} };
    },
  };
  const set = WeakMap.prototype.set;
  let writes = 0;
  let value: object;
  try {
    WeakMap.prototype.set = function (key, entry) {
      writes++;
      set.call(this, key, entry);
      return this;
    };
    value = createRenderValue(program, ['mounted']);
  } finally {
    WeakMap.prototype.set = set;
  }
  expect(writes).toBe(0);
  expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
  expect(Reflect.ownKeys(value)).toEqual([]);
  expect(convertShown({ ...value })).toBe('[object Object]');
  expect(convertShown(Object.create(value))).toBe('[object Object]');
  expect(convertShown(new Proxy(value, {
    has() { throw Error('unexpected lookup'); },
    get(target, key) {
      if (key !== Symbol.toPrimitive && key !== 'toString' && key !== Symbol.toStringTag) throw Error('unexpected read');
      return Reflect.get(target, key);
    },
  }))).toBe('[object Object]');
  const { root, slot: output } = slot();
  output.write(Object.freeze(value));
  expect(root.textContent).toBe('mounted');
  output.dispose();
});

it('retains the last ready value through replacement without caching loading or error UI', () => {
  const { root, slot: output } = slot();

  output.write('first');
  output.write(createPresentationValue(() => 'loading', false));
  expect(root.textContent).toBe('loading');

  output.write(createPresentationValue(() => 'replacement', true));
  expect(root.textContent).toBe('first');

  output.write(createPresentationValue(() => 'error', false));
  expect(root.textContent).toBe('error');

  output.write(createPresentationValue(() => 'retry', true));
  expect(root.textContent).toBe('first');

  output.write('second');
  output.write(createPresentationValue(() => 'loading again', true));
  expect(root.textContent).toBe('second');

  output.dispose();
});

it('shows initial pending presentation when the slot has no committed value', () => {
  const { root, slot: output } = slot();

  output.write(createPresentationValue(() => 'loading', true));
  expect(root.textContent).toBe('loading');

  output.write(undefined);
  output.write(createPresentationValue(() => 'replacement', true));
  expect(root.textContent).toBe('');

  output.dispose();
});

it('updates one compiled program in place, replaces another and drains primitive transitions', () => {
  const log: string[] = [];
  function program(tag: string): RenderProgram {
    return {
      mount(values) {
        log.push('mount:' + tag);
        const node = document.createElement(tag);
        node.textContent = String(values[0]);
        return {
          nodes: [node],
          update(next) {
            node.textContent = String(next[0]);
          },
          dispose() {
            log.push('dispose:' + tag);
          },
        };
      },
    };
  }

  const a = program('b');
  const b = program('i');
  const { root, slot: output } = slot();
  output.write(createRenderValue(a, [1]));
  const first = root.querySelector('b');
  output.write(createRenderValue(a, [2]));
  expect(root.querySelector('b')).toBe(first);
  expect(root.textContent).toBe('2');
  output.write(createRenderValue(b, [3]));
  expect(root.querySelector('b')).toBeNull();
  output.write(0);
  expect(root.textContent).toBe('0');
  expect(root.childNodes).toHaveLength(1);
  expect(log).toEqual(['mount:b', 'dispose:b', 'mount:i', 'dispose:i']);
  output.dispose();
  output.write(createRenderValue(a, [9]));
  expect(root.textContent).toBe('0');
});

it('mounts independent nodes for two consumers of one captured value', () => {
  const program: RenderProgram = {
    mount(values) {
      const node = document.createElement('b');
      node.textContent = String(values[0]);
      return { nodes: [node], update() {}, dispose() {} };
    },
  };
  const value = createRenderValue(program, ['same']);
  const first = slot();
  const second = slot();
  first.slot.write(value);
  second.slot.write(value);
  expect(first.root.textContent).toBe('same');
  expect(second.root.textContent).toBe('same');
  expect(first.root.querySelector('b')).not.toBe(second.root.querySelector('b'));
  first.slot.dispose();
  second.slot.dispose();
});

it('does not probe an ordinary object or proxy for private render metadata', () => {
  const reads: PropertyKey[] = [];
  const value = new Proxy({ toString: () => 'native' }, {
    get(target, key, receiver) {
      reads.push(key);
      return Reflect.get(target, key, receiver);
    },
  });
  String(value);
  const native = [...reads];
  reads.length = 0;
  const output = slot();
  output.slot.write(value);
  expect(output.root.textContent).toBe('native');
  expect(reads).toEqual(native);
  output.slot.dispose();
});

/** A program that renders `<li>` with its first value, counting mounts. */
function item(log: string[]): RenderProgram {
  return {
    mount(values) {
      log.push(`mount:${String(values[0])}`);
      const node = document.createElement('li');
      node.textContent = String(values[0]);
      return {
        nodes: [node],
        update(next) { node.textContent = String(next[0]); },
        dispose() { log.push(`dispose:${node.textContent}`); },
      };
    },
  };
}

function indexedRows() {
  const root = document.createElement('ul');
  const end = document.createTextNode('');
  root.append(end);
  const output = createIndexedValueSlot(end, { id: 'rows', entity: undefined, batch: null });
  return { root, output };
}

it('leaves a direct row moved to another parent by an earlier cleanup', () => {
  const { root, output } = indexedRows();
  const destination = document.createElement('div');
  const log: string[] = [];
  const program: RenderProgram = {
    mount(values, owner) {
      const entry = item(log).mount(values, owner);
      return {
        ...entry,
        dispose() {
          if (values[0] === 'a') destination.append(root.lastElementChild!);
          entry.dispose();
        },
      };
    },
  };
  output.write(['a', 'b'].map(key => createRenderValue(program, [key], key, true)));
  output.write([]);
  expect(log).toEqual(['mount:a', 'mount:b', 'dispose:a', 'dispose:b']);
  expect(root.textContent).toBe('');
  expect(destination.textContent).toBe('b');
  output.dispose();
});

it('checks list ownership again after a cleanup inserts a sibling', () => {
  const { root, output } = indexedRows();
  const log: string[] = [];
  const program: RenderProgram = {
    mount(values, owner) {
      const entry = item(log).mount(values, owner);
      return {
        ...entry,
        dispose() {
          if (values[0] === 'a') root.prepend('before');
          entry.dispose();
        },
      };
    },
  };
  output.write(['a', 'b'].map(key => createRenderValue(program, [key], key, true)));
  output.dispose();
  expect(log).toEqual(['mount:a', 'mount:b', 'dispose:a', 'dispose:b']);
  expect(root.textContent).toBe('before');
  expect(root.childNodes.length).toBe(2);
});

it('mixes direct elements, ranges and new rows around a retained sibling', () => {
  const { root, output } = indexedRows();
  const log: string[] = [];
  const program = item(log);
  const row = (key: string) => createRenderValue(program, [key], key, true);
  const range = createRenderValue(item(log), ['X'], 'x');
  output.write([row('a'), range, row('b'), row('c')]);
  const [a, x, b, c] = [...root.children];
  expect(root.childNodes.length).toBe(8);
  output.write([row('d'), row('c'), range, row('e'), row('b'), row('a')]);
  expect(root.textContent).toBe('dcXeba');
  expect(root.children[1]).toBe(c!);
  expect(root.children[2]).toBe(x!);
  expect(root.children[4]).toBe(b!);
  expect(root.children[5]).toBe(a!);
  output.write([row('b'), createRenderValue(item(log), ['A'], 'a'), ['end']]);
  expect(root.textContent).toBe('bAend');
  expect(root.children[0]).toBe(b!);
  output.dispose();
  expect(root.childNodes.length).toBe(1);
  expect(log.filter(event => event.startsWith('dispose:')).length).toBe(7);
});

it('recovers unmounted elements after a failed mount and keeps duplicates distinct', () => {
  const { root, output } = indexedRows();
  const log: string[] = [];
  const program = item(log);
  const row = (key: string) => createRenderValue(program, [key], key, true);
  const failure = createRenderValue({ mount() { throw new Error('failed mount'); } }, [], 'b', true);
  output.write([row('a'), row('z')]);
  const last = root.lastElementChild;
  expect(() => output.write([row('a'), failure, row('c'), row('z')])).toThrow('failed mount');
  output.write([row('a'), row('b'), row('b'), row('c'), row('z')]);
  expect(root.textContent).toBe('abbcz');
  expect(root.lastElementChild).toBe(last);
  const first = root.children[1];
  output.write([row('b'), row('z')]);
  expect(root.firstElementChild).toBe(first);
  expect(root.childNodes.length).toBe(4);
  output.dispose();
  expect(log.filter(event => event.startsWith('dispose:')).length).toBe(5);
});

it('renders an array as rows, keeping keyed rows through reorder, insert and removal', () => {
  const log: string[] = [];
  const program = item(log);
  const row = (key: string) => createRenderValue(program, [key], key);
  const output = slot();
  output.slot.write([row('a'), row('b'), row('c')]);
  const [a, b, c] = [...output.root.querySelectorAll('li')];
  expect(output.root.textContent).toBe('abc');

  output.slot.write([row('c'), row('a'), row('d'), row('b')]);
  expect(output.root.textContent).toBe('cadb');
  const after = [...output.root.querySelectorAll('li')];
  expect([after[0], after[1], after[3]]).toEqual([c, a, b]);

  output.slot.write([row('d')]);
  expect(output.root.textContent).toBe('d');
  expect(log).toEqual(['mount:a', 'mount:b', 'mount:c', 'mount:d', 'dispose:c', 'dispose:a', 'dispose:b']);
  output.slot.dispose();
  expect(output.root.textContent).toBe('');
});

for (const create of [createValueSlot, createIndexedValueSlot]) {
  it(`${create.name} leaves retained ranges attached on insert and moves only one on rotation`, () => {
    const root = document.createElement('div');
    const end = document.createTextNode('');
    root.append(end);
    const output = create(end, { id: 'rows', entity: undefined, batch: null });
    const program = item([]);
    const show = (keys: string) => output.write([...keys].map(key => createRenderValue(program, [key], key)));
    show('abcd');
    const original = [...root.children];
    const observer = new document.defaultView!.MutationObserver(() => {});
    observer.observe(root, { childList: true });
    const removed = () => observer.takeRecords().flatMap(record => [...record.removedNodes]);
    show('xabyd');
    expect(root.textContent).toBe('xabyd');
    expect(removed().filter(node => node.nodeType === 1).map(node => node.textContent)).toEqual(['c']);
    show('dxaby');
    expect(root.textContent).toBe('dxaby');
    const moved = removed();
    expect(moved.length).toBe(3);
    expect(moved.includes(original[3]!)).toBe(true);
    show('xdaby');
    expect(removed().length).toBe(3);
    show('zxdaby');
    expect(removed().length).toBe(0);
    expect(root.children[3]).toBe(original[0]!);
    observer.disconnect();
    output.dispose();
  });
}

it('places deferred component inserts without inspecting every retained DOM boundary', () => {
  const root = document.createElement('div');
  const end = document.createTextNode('');
  root.append(end);
  const output = createIndexedValueSlot(end, { id: 'rows', entity: undefined, batch: null });
  let reads = 0;
  const program: RenderProgram = {
    mount(values) {
      const node = document.createElement('b');
      node.textContent = String(values[0]);
      const nodes = [node];
      return {
        get nodes() { reads++; return nodes; },
        update() {},
        dispose() {},
      };
    },
  };
  const row = (key: number) => createRenderValue(program, [key], key, true);
  const initial = Array.from({ length: 100 }, (_, i) => row(i));
  output.write(initial);
  const first = root.firstElementChild;
  reads = 0;
  output.write([row(100), ...initial]);
  expect(root.firstElementChild!.textContent).toBe('100');
  expect(root.children[1]).toBe(first);
  expect(reads).toBeLessThanOrEqual(3);

  // A mixed insertion still needs to place the unbounded row's anchor.
  output.write([row(100), row(101), 'text', ...initial]);
  expect(root.textContent!.startsWith('100101text012')).toBe(true);
  expect(root.children[2]).toBe(first);
  output.dispose();
});

it('stops before reading an index when a proxy presence check replaces the value', () => {
  const output = slot();
  const outer = new Proxy(['outer'], {
    has(target, key) {
      if (key === '0') output.slot.write(['inner']);
      return Reflect.has(target, key);
    },
    get(target, key) {
      if (key === '0') throw new Error('superseded read');
      return Reflect.get(target, key);
    },
  });
  output.slot.write(outer);
  expect(output.root.textContent).toBe('inner');
  output.slot.dispose();
});

it('an interrupted array read leaves no extra anchors and a reentrant write wins', () => {
  const output = slot();
  output.slot.write(['a']);
  const count = output.root.childNodes.length;
  const bad = ['a', 'b', 'c'];
  Object.defineProperty(bad, 2, { get() { throw new Error('read'); } });
  expect(() => output.slot.write(bad)).toThrow('read');
  expect(output.root.childNodes.length).toBe(count);
  const nested = ['outer'];
  Object.defineProperty(nested, 0, { get() {
    output.slot.write(['inner']);
    return 'outer';
  } });
  output.slot.write(nested);
  expect(output.root.textContent).toBe('inner');
  output.slot.dispose();
});

it('matches unkeyed rows by position, and renders nested arrays and primitives', () => {
  const log: string[] = [];
  const program = item(log);
  const output = slot();
  output.slot.write([createRenderValue(program, [1]), 'x', [2, [3]], null, false, 0]);
  expect(output.root.textContent).toBe('1x230');
  const first = output.root.querySelector('li');
  output.slot.write([createRenderValue(program, [5]), 'y']);
  expect(output.root.textContent).toBe('5y');
  expect(output.root.querySelector('li')).toBe(first);
  output.slot.write('text');
  expect(output.root.textContent).toBe('text');
  expect(log).toEqual(['mount:1', 'dispose:5']);
});

it('mounts again when one value keeps its program but changes its key', () => {
  const log: string[] = [];
  const program = item(log);
  const output = slot();
  output.slot.write(createRenderValue(program, ['v1'], 1));
  output.slot.write(createRenderValue(program, ['v1!'], 1));
  output.slot.write(createRenderValue(program, ['v2'], 2));
  expect(output.root.textContent).toBe('v2');
  expect(log).toEqual(['mount:v1', 'dispose:v1!', 'mount:v2']);
});

it('renders sparse arrays without losing the original positions of unkeyed rows', () => {
  const log: string[] = [];
  const program = item(log);
  const output = slot();
  const values = new Array(5);
  values[1] = createRenderValue(program, ['a']);
  values[4] = createRenderValue(program, ['b']);
  output.slot.write(values);
  const [a, b] = [...output.root.querySelectorAll('li')];
  values[0] = createRenderValue(program, ['new']);
  values[1] = createRenderValue(program, ['A']);
  output.slot.write(values);
  expect(output.root.textContent).toBe('newAb');
  expect([...output.root.querySelectorAll('li')].slice(1)).toEqual([a, b]);
  output.slot.dispose();
});

it('reads each present array value once while rendering children', () => {
  let reads = 0;
  const values = new Array(1);
  Object.defineProperty(values, 0, {
    get() {
      reads++;
      return 'child';
    },
  });
  const output = slot();
  output.slot.write(values);
  expect(output.root.textContent).toBe('child');
  expect(reads).toBe(1);
  output.slot.dispose();
});

it('does not call an authored array method to render its children', () => {
  const values = ['child'];
  Object.defineProperty(values, 'map', {
    value() {
      throw new Error('an authored method was invoked by the renderer');
    },
  });
  const output = slot();
  output.slot.write(values);
  expect(output.root.textContent).toBe('child');
  output.slot.dispose();
});

// A JSX value carries what it holds in a private field: telling one from an authored object runs
// none of that object's code, as the `WeakMap` it replaced ran none.
it('tells stored JSX and presentations from an authored proxy without running its traps', () => {
  const ran: string[] = [];
  const watched = new Proxy({}, new Proxy({}, {
    get: (_target, trap) => (...args: unknown[]) => {
      ran.push(String(trap));
      return Reflect[trap as keyof typeof Reflect](...(args as [object, PropertyKey]));
    },
  }));
  expect(capturedRender(watched)).toBeUndefined();
  expect(presentationOf(watched)).toBeUndefined();
  expect(rowIdentity(watched, 3)).toBe('#3');
  expect(ran).toEqual([]);

  const program: RenderProgram = { mount: () => ({ nodes: [], update() {}, dispose() {} }) };
  const stored = createRenderValue(program, ['a'], 7);
  expect(capturedRender(stored)?.program).toBe(program);
  expect(rowIdentity(stored, 0)).toBe(7);
  expect(rowIdentity(createRenderValue(program, ['b'], '7'), 1)).toBe(rowIdentity(stored, 0));
  // A proxy of a JSX value is an authored object, not the value.
  expect(capturedRender(new Proxy(stored, {}))).toBeUndefined();
  expect(presentationOf(createPresentationValue(() => 'shown'))?.shown).toBe('shown');
});

it('keeps a child site as text until an object, then stores its slot before the first write', () => {
  const root = document.createElement('div');
  const text = document.createTextNode('');
  root.append(text);
  const owner = { id: 'child', entity: undefined, batch: null };
  let site: ValueSlot | null = null;

  for (const value of ['a', 1, null, false]) {
    site = childSlot(site, text, value, owner, false);
    expect(site).toBeNull();
  }
  expect(root.textContent).toBe('');
  site = childSlot(site, text, 'b', owner, false);
  expect(root.textContent).toBe('b');

  // A program whose mount throws: the caller already holds the new slot.
  const failing = createRenderValue({ mount() { throw new Error('mount failed'); } }, []);
  expect(() => (site = childSlot(site, text, failing, owner, false))?.write(failing)).toThrow('mount failed');
  expect(site).not.toBeNull();
  const created = site!;

  // The slot stays for later text, and a disposed site ignores writes.
  expect(childSlot(site, text, 'c', owner, false)).toBe(created);
  created.write('c');
  expect(root.textContent).toBe('c');
  created.dispose();
  expect(childSlot(disposedValueSlot, text, 'd', owner, false)).toBe(disposedValueSlot);
});

it('clears a full list with one replaceChildren when parent boundaries hold, and falls back otherwise', () => {
  const { root, output } = indexedRows();
  const log: string[] = [];
  const program = item(log);
  const row = (key: string) => createRenderValue(program, [key], key, true);

  output.write([row('a'), row('b'), row('c')]);
  const replaceSpy = spyOn(root, 'replaceChildren');
  output.write([]);
  expect(replaceSpy).toHaveBeenCalledTimes(1);
  expect(log).toEqual(['mount:a', 'mount:b', 'mount:c', 'dispose:a', 'dispose:b', 'dispose:c']);
  expect(root.textContent).toBe('');
  expect(root.childNodes.length).toBe(2);

  // Subsequent write repopulates cleanly.
  output.write([row('d'), row('e')]);
  expect(root.textContent).toBe('de');

  // Foreign node inside parent prevents replaceChildren and falls back safely.
  replaceSpy.mockClear();
  const removeSpy = spyOn(root, 'removeChild');
  const foreign = document.createElement('span');
  foreign.textContent = 'stay';
  root.prepend(foreign);
  output.write([]);
  expect(replaceSpy).toHaveBeenCalledTimes(0);
  expect(removeSpy).toHaveBeenCalledTimes(2);
  expect(root.textContent).toBe('stay');
  expect(root.firstChild).toBe(foreign);

  // Mid-clear throw detaches disposed rows and leaves later rows for outer disposal.
  const bombLog: string[] = [];
  const bomb: RenderProgram = {
    mount(values) {
      const entry = item(bombLog).mount(values, { id: 'bomb', entity: undefined, batch: null });
      return {
        ...entry,
        dispose() {
          entry.dispose();
          if (values[0] === 'x') throw new Error('boom');
        },
      };
    },
  };
  output.write([createRenderValue(bomb, ['x'], 'x', true), createRenderValue(bomb, ['y'], 'y', true)]);
  expect(() => output.write([])).toThrow('boom');
  expect(bombLog).toEqual(['mount:x', 'mount:y', 'dispose:x']);
  expect(root.textContent).toBe('stayy');
  output.dispose();
  expect(bombLog).toEqual(['mount:x', 'mount:y', 'dispose:x', 'dispose:y']);
  expect(root.textContent).toBe('stay');

  // Reentrant write during clear does not wipe the replacement rows.
  const reenter = indexedRows();
  const reLog: string[] = [];
  const reProgram: RenderProgram = {
    mount(values) {
      const entry = item(reLog).mount(values, { id: 're', entity: undefined, batch: null });
      return {
        ...entry,
        dispose() {
          entry.dispose();
          if (values[0] === 'a') reenter.output.write([createRenderValue(item(reLog), ['z'], 'z', true)]);
        },
      };
    },
  };
  reenter.output.write([createRenderValue(reProgram, ['a'], 'a', true), createRenderValue(reProgram, ['b'], 'b', true)]);
  const reReplaceSpy = spyOn(reenter.root, 'replaceChildren');
  reenter.output.write([]);
  expect(reReplaceSpy).toHaveBeenCalledTimes(0);
  expect(reenter.root.textContent).toBe('z');
  reenter.output.dispose();
});

it('defers nested list removals during connected bulk clear and still cleans up moved-out subtrees', () => {
  const host = document.createElement('div');
  const rescued = document.createElement('div');
  document.body.append(host, rescued);
  try {
    const outerAnchor = document.createTextNode('');
    host.appendChild(outerAnchor);
    const owner = { id: 'defer', entity: undefined, batch: null };
    const outer = createIndexedValueSlot(outerAnchor, owner);
    const leaf = item([]);
    let stayDomOps = 0;
    let movedDomOps = 0;
    const makeContainer = (moveOut: boolean): RenderProgram => ({
      mount([label]) {
        const ul = document.createElement('ul');
        const innerAnchor = document.createTextNode('');
        ul.appendChild(innerAnchor);
        const inner = createIndexedValueSlot(innerAnchor, owner);
        inner.write([createRenderValue(leaf, [`${label}-1`], '1', true), createRenderValue(leaf, [`${label}-2`], '2', true)]);
        const origReplace = ul.replaceChildren.bind(ul);
        const origRemove = ul.removeChild.bind(ul);
        ul.replaceChildren = (...nodes) => { if (moveOut) movedDomOps++; else stayDomOps++; return origReplace(...nodes); };
        ul.removeChild = <T extends Node>(child: T): T => { if (moveOut) movedDomOps++; else stayDomOps++; return origRemove(child); };
        return {
          nodes: [ul],
          update() {},
          dispose() {
            if (moveOut) rescued.appendChild(ul);
            inner.dispose();
          },
        };
      },
    });
    const stayIn = makeContainer(false);
    const moveOut = makeContainer(true);
    outer.write([
      createRenderValue(stayIn, ['a'], 'a', true),
      createRenderValue(moveOut, ['b'], 'b', true),
    ]);
    expect(host.querySelectorAll('li').length).toBe(4);

    outer.write([]);
    // The disconnected subtree skips inner DOM mutations; the subtree moved into `rescued`
    // stays connected and runs its inner cleanup cleanly.
    if (!leaveInUse()) expect(stayDomOps).toBe(0);
    expect(movedDomOps).toBeGreaterThan(0);
    expect(host.querySelectorAll('ul').length).toBe(0);
    expect(rescued.querySelectorAll('ul').length).toBe(1);
    expect(rescued.querySelectorAll('li').length).toBe(0);
    outer.dispose();
  } finally {
    host.remove();
    rescued.remove();
  }
});
