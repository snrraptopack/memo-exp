/**
 * The members every element has in a browser (`element-members.ts`), each beside a real DOM: the same steps on both must
 * leave the same tree. What Lynx was given is looked at too, as a tree that is right and not shown is of no use.
 */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import { Window } from 'happy-dom';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';

/** A Lynx element as the fake API keeps it. */
interface FakeElement {
  readonly id: number;
  readonly children: FakeElement[];
  parent: FakeElement | undefined;
  words: string | undefined;
  /** The classes that styles find it by (`__SetClasses`). */
  classes?: string;
}

let nextId = 1;
/** What Lynx says of where an element is. Undefined for a device that says so later. */
let answer: { readonly code: number; readonly data?: unknown } | undefined;

function fakeElement(words?: string): FakeElement {
  return { id: nextId++, children: [], parent: undefined, words };
}

mock.module('@lynx-js/lynx-runtime/mts', () => ({ flushElementTree() {}, isDestroyed: () => false }));

const { NativeNode } = await import('../../lynx/tree/native-tree');
const { setLinkFollower } = await import('../../lynx/tree/default-actions');
const { flushPage } = await import('../../lynx/tree/flush');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');
const { cssContext, toLynxCss } = await import('../../src/css/lynx-css');

beforeEach(() => {
  nextId = 1;
  answer = { code: 0, data: { left: 12, top: 40.5, width: 100.4, height: 20.6 } };
  stubGlobal('SystemInfo', { platform: 'Linux' });
  for (const name of ['__CreateView', '__CreateText', '__CreateElement', '__CreateScrollView', '__CreateImage']) {
    stubGlobal(name, () => fakeElement());
  }
  stubGlobal('__CreateRawText', (text: string) => fakeElement(text));
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => {
    parent.children.push(child);
    child.parent = parent;
  });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    // Lynx refuses a place that is not there.
    expect(parent.children).toContain(before);
    parent.children.splice(parent.children.indexOf(before), 0, child);
    child.parent = parent;
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => {
    expect(parent.children).toContain(child);
    parent.children.splice(parent.children.indexOf(child), 1);
    child.parent = undefined;
  });
  stubGlobal('__GetParent', (child: FakeElement) => child.parent);
  stubGlobal('__SetAttribute', (element: FakeElement, name: string, value: unknown) => {
    if (name === 'text') {
      element.words = String(value);
    }
  });
  for (const name of ['__SetInlineStyles', '__AddEventListener', '__RemoveEventListener']) {
    stubGlobal(name, () => {});
  }
  stubGlobal('__SetID', () => {});
  stubGlobal('__SetClasses', (element: FakeElement, classes: string) => {
    element.classes = classes;
  });
  stubGlobal('__GetElementUniqueID', (element: FakeElement) => element.id);
  stubGlobal('__InvokeUIMethod', (_element: FakeElement, _method: string, _parameters: object, answered: (said: unknown) => void) => {
    if (answer !== undefined) {
      answered(answer);
    }
  });
});

afterEach(unstubAllGlobals);

it("gives a link's whole address, from the page shown, and the written one as an attribute", () => {
  const link = NativeNode.element('a', 0);
  expect(link.href).toBe('');

  // An app with no server and no router: an address in full is itself, and any other stays as written.
  link.setAttribute('href', '/orders');
  expect(link.href).toBe('/orders');
  link.href = 'https://shop.test';
  expect(link.getAttribute('href')).toBe('https://shop.test');
  // The rest of a link is there too, empty when it has none: code asks `link.target.toLowerCase()`.
  expect([link.target, link.rel]).toEqual(['', '']);
  link.target = '_blank';
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.href).toBe('https://shop.test/');

  setLinkFollower(() => {}, () => 'https://shop.test/orders/7?tab=1');
  try {
    link.href = '/stores';
    expect(link.href).toBe('https://shop.test/stores');
    link.href = '?tab=2';
    expect(link.href).toBe('https://shop.test/orders/7?tab=2');
    link.href = 'mailto:ama@example.com';
    expect(link.href).toBe('mailto:ama@example.com');
    expect(NativeNode.element('div', 0).href).toBeUndefined();
  } finally {
    setLinkFollower(null);
  }
});

it('gives an element the class that the rules for its `#id` ask for', () => {
  const css = '#main { color: red }';
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  try {
    const hasClass = (node: InstanceType<typeof NativeNode>) => (
      (node.element as unknown as FakeElement).classes?.split(' ').includes(context.notes.attributes[0]!.className) === true
    );

    const main = NativeNode.element('main', 0);
    expect(main.id).toBe('');
    main.id = 'other';
    expect(hasClass(main)).toBe(false);
    main.id = 'main';
    expect(main.getAttribute('id')).toBe('main');
    expect(hasClass(main)).toBe(true);

    // A copy is told what it is once it is laid out with what it stands in.
    const copy = main.cloneNode(true);
    expect(copy.element).not.toBe(main.element);
    NativeNode.element('div', 0).appendChild(copy);
    flushPage();
    expect(hasClass(copy)).toBe(true);

    main.removeAttribute('id');
    expect([hasClass(main), hasClass(copy)]).toEqual([false, true]);
  } finally {
    setStyleNotes(undefined);
  }
});

/** What the steps below use of an element, which both kinds have. */
interface Tree {
  readonly nodeType: number;
  compareDocumentPosition(other: Tree): number;
  hasAttributes(): boolean;
  readonly localName: string;
  readonly childNodes: Iterable<Tree>;
  readonly children: ArrayLike<Tree>;
  readonly firstElementChild: Tree | null;
  readonly lastElementChild: Tree | null;
  readonly nextElementSibling: Tree | null;
  readonly previousElementSibling: Tree | null;
  readonly childElementCount: number;
  readonly dataset: Record<string, string | undefined>;
  readonly classList: Pick<DOMTokenList, 'add' | 'remove' | 'toggle' | 'replace' | 'contains' | 'length'> & Iterable<string>;
  className: string;
  title: string;
  textContent: string;
  append(...nodes: (Tree | string)[]): void;
  prepend(...nodes: (Tree | string)[]): void;
  before(...nodes: (Tree | string)[]): void;
  after(...nodes: (Tree | string)[]): void;
  replaceWith(...nodes: (Tree | string)[]): void;
  replaceChildren(...nodes: (Tree | string)[]): void;
  replaceChild(node: Tree, old: Tree): Tree;
  insertAdjacentElement(where: string, element: Tree): Tree | null;
  insertAdjacentText(where: string, text: string): void;
  hasChildNodes(): boolean;
  getAttribute(name: string): string | null;
  getAttributeNames(): string[];
  setAttribute(name: string, value: string): void;
  toggleAttribute(name: string, on?: boolean): boolean;
}

type Make = (tag: string) => Tree;

/** Every element and text inside `root`: `<b>one</b> two`. */
function written(root: Tree): string {
  return [...root.childNodes].map((node) => (
    node.nodeType === 3 ? node.textContent : `<${node.localName}>${written(node)}</${node.localName}>`
  )).join('');
}

/** The words Lynx shows, in the order it has them. */
function shownWords(element: FakeElement): string {
  return `${element.words ?? ''}${element.children.map(shownWords).join('')}`;
}

/** Do `steps` in a browser's DOM and on a native page. Gives what each says, and compares what each has then. */
function onBoth(steps: (root: Tree, make: Make) => unknown): unknown {
  const { document } = new Window();
  const web = document.createElement('div') as unknown as Tree;
  document.body.append(web as never);
  const saidByWeb = steps(web, (tag) => document.createElement(tag) as unknown as Tree);

  const element = fakeElement();
  const page = NativeNode.page(element as never);
  const native = NativeNode.element('div', 0);
  page.appendChild(native);
  const saidByNative = steps(native as unknown as Tree, (tag) => NativeNode.element(tag, 0) as unknown as Tree);
  flushPage();

  expect(written(native as unknown as Tree)).toBe(written(web));
  expect(shownWords(element)).toBe(web.textContent);
  expect(saidByNative).toEqual(saidByWeb);
  return saidByNative;
}

it('puts nodes and texts where the DOM puts them', () => {
  const cases: ((root: Tree, make: Make) => unknown)[] = [
    (root, make) => { root.append(make('p'), 'two', make('i')); },
    (root, make) => { root.append('one'); root.prepend(make('b'), 'zero'); },
    // Some of what goes in is there already.
    (root, make) => { const [a, b, c] = [make('p'), make('i'), make('b')]; root.append(a, b, c); root.prepend(c, a); },
    (root, make) => { const [a, b, c] = [make('p'), make('i'), make('b')]; root.append(a, b, c); a.before(c, 'x', a); },
    (root, make) => { const [a, b, c] = [make('p'), make('i'), make('b')]; root.append(a, b, c); a.after('x', c, b); },
    (root, make) => { const [a, b] = [make('p'), make('i')]; root.append(a, b); b.after('end'); a.before('start'); },
    (root, make) => { const [a, b] = [make('p'), make('i')]; root.append(a, b); a.replaceWith('one', make('b'), 'two'); },
    (root, make) => { const [a, b] = [make('p'), make('i')]; root.append(a, b, 'x'); root.replaceChildren('new', b); },
    (root, make) => { const [a, b] = [make('p'), make('i')]; root.append(a, 'x', b); return root.replaceChild(b, a) === a; },
    (root, make) => {
      const middle = make('p');
      root.append(middle);
      const inner = make('i');
      const given = middle.insertAdjacentElement('beforebegin', make('b')) !== null;
      middle.insertAdjacentText('afterbegin', '1');
      middle.insertAdjacentText('beforeend', '2');
      return [given, middle.insertAdjacentElement('afterend', inner) === inner, make('p').insertAdjacentElement('afterend', make('p'))];
    },
    // One on no page has nothing beside it.
    (_root, make) => { const alone = make('p'); alone.before('x'); alone.after('y'); alone.replaceWith('z'); return alone.hasChildNodes(); },
  ];
  for (const steps of cases) {
    onBoth(steps);
  }

  // An element among those it is replaced with stays, as the DOM's standard has it. happy-dom loses it.
  const root = NativeNode.element('div', 0);
  const [a, b] = [NativeNode.element('p', 0), NativeNode.element('i', 0)];
  root.append(a, b);
  a.replaceWith(b, a);
  expect(root.childNodes).toEqual([b, a]);
});

it('takes new words for an element or a text', () => {
  onBoth((root, make) => {
    const line = make('p');
    root.append(line);
    line.textContent = 'Not sent';
    line.append(make('b'));
    line.textContent = 'Sent';
    return [line.textContent, line.childElementCount];
  });
  onBoth((root) => {
    root.append('one');
    [...root.childNodes][0]!.textContent = 'two';
  });
  expect(onBoth((root) => {
    root.textContent = 'gone';
    (root as { textContent: string | null }).textContent = null;
    return root.hasChildNodes();
  })).toBe(false);
});

it('knows the elements around one, without the texts', () => {
  expect(onBoth((root, make) => {
    const [a, b] = [make('p'), make('i')];
    root.append('x', a, 'y', b, 'z');
    return [
      root.children.length, root.childElementCount, root.firstElementChild === a, root.lastElementChild === b,
      a.nextElementSibling === b, b.previousElementSibling === a, a.previousElementSibling, b.nextElementSibling, make('p').nextElementSibling,
    ];
  })).toEqual([2, 2, true, true, true, true, null, null, null]);
});

it('says where one element is beside another', () => {
  expect(onBoth((root, make) => {
    const [a, b, inA] = [make('p'), make('i'), make('b')];
    root.append(a, b);
    a.append(inA);
    return [a.compareDocumentPosition(b), b.compareDocumentPosition(a), a.compareDocumentPosition(inA), inA.compareDocumentPosition(a), inA.compareDocumentPosition(b), a.compareDocumentPosition(a), a.hasAttributes()];
  })).toEqual([4, 2, 20, 10, 4, 0, false]);
});

it('hides an element with `hidden`, before what the app\'s own classes say', () => {
  const note = NativeNode.element('div', 0);
  note.className = 'note';
  note.hidden = true;
  expect([note.hidden, note.hasAttribute('hidden'), (note.element as unknown as FakeElement).classes]).toEqual([true, true, 'aw-html aw-div aw-hidden note']);
  note.hidden = false;
  expect([note.hidden, (note.element as unknown as FakeElement).classes]).toEqual([false, 'aw-html aw-div note']);
  expect([note.tabIndex, NativeNode.element('button', 0).tabIndex]).toEqual([-1, 0]);
});

it('has its attributes and classes by their other names', () => {
  onBoth((root) => {
    root.dataset.chatId = '12';
    root.dataset.open = '';
    const has = ['chatId' in root.dataset, 'other' in root.dataset, root.dataset.other, root.getAttribute('data-chat-id')];
    delete root.dataset.open;
    root.title = 'A chat';
    const toggled = [root.toggleAttribute('hidden'), root.toggleAttribute('hidden'), root.toggleAttribute('inert', true), root.toggleAttribute('inert', true), root.toggleAttribute('lang', false)];
    return [has, toggled, root.title, root.getAttributeNames().sort()];
  });
  onBoth((root) => {
    root.className = 'card  open';
    const { classList } = root;
    classList.add('big', 'card');
    const said = [classList.toggle('open'), classList.toggle('open'), classList.toggle('big', true), classList.toggle('none', false), classList.replace('big', 'small'), classList.replace('none', 'other')];
    classList.remove('card');
    return [said, root.className, classList.length, [...classList], classList.contains('small')];
  });
});

it('says where it is, as Lynx last laid it out', () => {
  const page = NativeNode.page(fakeElement() as never);
  const box = NativeNode.element('div', 0);
  const none = { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  // On no page it is nowhere, as in a browser.
  expect(box.getBoundingClientRect()).toEqual(none);
  page.appendChild(box);
  expect(box.getBoundingClientRect()).toEqual({ x: 12, y: 40.5, left: 12, top: 40.5, right: 112.4, bottom: 61.1, width: 100.4, height: 20.6 });
  expect([box.offsetWidth, box.offsetHeight, box.clientWidth, box.clientHeight]).toEqual([100, 21, 100, 21]);
  // Not laid out yet.
  answer = { code: 1 };
  expect(box.getBoundingClientRect()).toEqual(none);
});

it('asks Android in a way that is answered at once, whatever a handler has changed before', () => {
  const page = NativeNode.page(fakeElement() as never);
  const box = NativeNode.element('div', 0);
  page.appendChild(box);
  // As Lynx has it there: after a change, `boundingClientRect` waits until the phone has placed its views.
  stubGlobal('SystemInfo', { platform: 'Android' });
  stubGlobal('__InvokeUIMethod', (_element: FakeElement, method: string, wanted: object, answered: (said: unknown) => void) => {
    if (method === 'requestUIInfo') {
      expect(wanted).toEqual({ rect: true, size: true });
      answered({ code: 0, data: { left: 12, top: 40, right: 112, bottom: 60, width: 100, height: 20 } });
    }
  });
  expect(box.getBoundingClientRect()).toEqual({ x: 12, y: 40, left: 12, top: 40, right: 112, bottom: 60, width: 100, height: 20 });
});
