/**
 * Lynx is told of a new element once: with all that it came to be as what it stands in was laid out (`NativeNode.bare`,
 * `lynx/layout/flow.ts`). Before that it hears nothing, and of an element that shows nothing it hears nothing at all.
 *
 * The elements here are made as an app's are, from compiled templates (`cloneTemplate`).
 */
import { afterEach, beforeEach, expect, it, mock } from 'bun:test';
import type { TemplateNode } from '@auwla/runtime/client';
import { stubGlobal, unstubAllGlobals } from '../../../../test-support/helpers';
import { cssContext, toLynxCss } from '../../src/css/lynx-css';

interface FakeElement {
  readonly tag: string;
  readonly children: FakeElement[];
  /** Every call that told Lynx something of it: `__SetClasses`. */
  readonly told: string[];
  classes: string;
  styles: string;
  text: string;
}

const parents = new WeakMap<FakeElement, FakeElement>();
let flushes = 0;

mock.module('@lynx-js/lynx-runtime/mts', () => ({
  flushElementTree() {
    flushes += 1;
  },
  isDestroyed: () => false,
}));

const { createApplicationRuntime, runWithApplicationRuntime } = await import('@auwla/runtime/client');
const { flushPage, showWhatChanged } = await import('../../lynx/tree/flush');
const { setStyleNotes } = await import('../../lynx/styles/style-notes');
const { attachNativePage, NativeNode, nativeRuntimeDocument } = await import('../../lynx/tree/native-tree');
const { cloneTemplate, createTemplateCache } = await import('../../lynx/tree/native-markup');

type Node = InstanceType<typeof NativeNode>;

function fakeElement(tag: string, text = ''): FakeElement {
  return { tag, children: [], told: [], classes: '', styles: '', text };
}

beforeEach(() => {
  flushes = 0;
  stubGlobal('SystemInfo', { platform: 'Linux' });
  for (const [name, tag] of Object.entries({ __CreateView: 'view', __CreateText: 'text', __CreateScrollView: 'scroll-view', __CreateImage: 'image' })) {
    stubGlobal(name, () => fakeElement(tag));
  }
  stubGlobal('__CreateElement', (tag: string) => fakeElement(tag));
  stubGlobal('__CreateRawText', (text: string) => fakeElement('words', text));
  const tells = (name: string, then: (element: FakeElement, ...values: never[]) => void = () => {}) => {
    stubGlobal(name, (element: FakeElement, ...values: never[]) => {
      element.told.push(name);
      then(element, ...values);
    });
  };
  tells('__SetClasses', (element, classes: string) => { element.classes = classes; });
  tells('__SetInlineStyles', (element, styles: string) => { element.styles = styles; });
  tells('__AddInlineStyle');
  tells('__AddEventListener');
  tells('__SetAttribute', (element, name: string, value: string) => {
    if (name === 'text') {
      element.text = value;
    }
  });
  for (const name of ['__SetID', '__RemoveEventListener', '__InvokeUIMethod']) {
    stubGlobal(name, () => undefined);
  }
  let id = 1;
  const ids = new WeakMap<FakeElement, number>();
  stubGlobal('__GetElementUniqueID', (element: FakeElement) => ids.get(element) ?? (ids.set(element, id), id++));
  stubGlobal('__GetParent', (child: FakeElement) => parents.get(child));
  stubGlobal('__NextElement', (child: FakeElement) => {
    const { children } = parents.get(child)!;
    return children[children.indexOf(child) + 1];
  });
  stubGlobal('__AppendElement', (parent: FakeElement, child: FakeElement) => {
    // Lynx has an element in one place at a time.
    expect(parents.get(child)).toBeUndefined();
    parent.children.push(child);
    parents.set(child, parent);
  });
  stubGlobal('__InsertElementBefore', (parent: FakeElement, child: FakeElement, before: FakeElement) => {
    expect(parents.get(child)).toBeUndefined();
    expect(parent.children).toContain(before);
    parent.children.splice(parent.children.indexOf(before), 0, child);
    parents.set(child, parent);
  });
  stubGlobal('__RemoveElement', (parent: FakeElement, child: FakeElement) => {
    expect(parent.children).toContain(child);
    parent.children.splice(parent.children.indexOf(child), 1);
    parents.delete(child);
  });
});

let main: Node | undefined;
let app: ReturnType<typeof createApplicationRuntime>;

afterEach(() => {
  main?.remove();
  main = undefined;
  flushPage();
  setStyleNotes(undefined);
  unstubAllGlobals();
});

/** A page with these styles, and an empty `<main>` on it. */
function pageWith(css: string): Node {
  const context = cssContext([css]);
  toLynxCss(css, context);
  setStyleNotes(context.notes);
  app = createApplicationRuntime('dressing', { document: nativeRuntimeDocument });
  attachNativePage(app, 1);
  const page = NativeNode.page(fakeElement('page') as never);
  main = make(['main', 0]);
  page.appendChild(main);
  flushPage();
  return main;
}

function make(template: TemplateNode): Node {
  return runWithApplicationRuntime(app, () => cloneTemplate(createTemplateCache([template])));
}

/** Put a new element in `parent`, and show it. */
function add(template: TemplateNode, parent: Node): Node {
  const node = make(template);
  parent.appendChild(node);
  flushPage();
  return node;
}

const fake = (node: { readonly element?: unknown }) => node.element as FakeElement;

/** What Lynx has: its element, the app's classes, and what is in it. `view.row(text.name("Ama") view)`. */
function seen(node: Node | FakeElement): string {
  const element = node instanceof NativeNode ? fake(node) : node;
  if (element.tag === 'words') {
    return JSON.stringify(element.text);
  }
  const own = element.classes.split(' ').filter((name) => name !== '' && !name.startsWith('aw-')).map((name) => `.${name}`).join('');
  return `${element.tag}${own}${element.children.length === 0 ? '' : `(${element.children.map(seen).join(' ')})`}`;
}

/** An element, and all that is in it. */
function within(element: FakeElement): FakeElement[] {
  return [element, ...element.children.flatMap(within)];
}

const times = (element: FakeElement, call: string) => element.told.filter((name) => name === call).length;

it('tells Lynx once of each element of a new row, with all that it is', () => {
  const page = pageWith(`
    .row { display: flex; }
    .row:last-child .name { padding: 4px; }
    .group .name { color: #123456; }
    .badge { width: 20px; margin: 0 auto; }
    .bubble > p:first-child { margin: 0; }
  `);
  const list = add(['ul', ['class', 'group']], page);
  const row = make(['li', ['class', 'row'],
    ['div', ['class', 'bubble'], ['p', ['class', 'name'], 'Ama'], ['p', 0, 'Good morning, ', ['strong', 0, 'everyone']], ['div', ['class', 'badge'], ['svg', ['viewBox', '0 0 8 8']], '3']],
    ['button', ['type', 'button', 'aria-label', 'More'], '…'],
  ]);
  expect(within(fake(row)).flatMap(({ told }) => told)).toEqual([]);

  // The app's own code writes to it before it is on the page, as a row's bindings do.
  row.className = 'row mine';
  row.setAttribute('style', 'gap: 2px');
  row.style.setProperty('gap', '4px');
  row.childNodes[1]!.addEventListener('click', () => {});
  expect(within(fake(row)).flatMap(({ told }) => told)).toEqual([]);
  list.appendChild(row);
  flushPage();

  expect(seen(row)).toBe('view.row.mine(view.bubble(text.name("Ama") text("Good morning, " text("everyone")) text.badge(svg "3")) view(text("…")))');
  const elements = within(fake(row)).filter(({ tag }) => tag !== 'words');
  // The `<text>` around the button's words is the page's own.
  expect(elements.map((element) => times(element, '__SetClasses'))).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 0]);
  expect(elements.every((element) => times(element, '__SetInlineStyles') <= 1)).toBe(true);
  expect(fake(row).styles).toContain('gap: 4px');
  // With the classes for its place, and for the room that is left beside it.
  expect(fake(row).classes).toContain('aw-last-child');
  expect(fake(row.childNodes[0]!.childNodes[0]!).classes).toContain('aw-first-child');
  expect(fake(row.childNodes[0]!.childNodes[2]!).classes).toContain('aw-across-center');
  expect(times(fake(row.childNodes[1]!), '__AddEventListener')).toBeGreaterThan(0);
});

it('needs one flush for a new row, and says nothing more of it later', () => {
  const page = pageWith('.row { color: #111111; } .row .name { color: #222222; font-weight: 700; } .row:nth-child(even) .name { color: #333333; }');
  const list = add(['ul', 0], page);
  add(['li', ['class', 'row'], ['span', ['class', 'name'], 'Ama']], list);
  flushes = 0;
  const row = add(['li', ['class', 'row'], ['span', ['class', 'name'], 'Kofi']], list);
  expect(flushes).toBe(1);

  const told = within(fake(row)).map((element) => [...element.told]);
  showWhatChanged();
  expect(flushes).toBe(1);
  flushPage();
  expect(within(fake(row)).map((element) => element.told)).toEqual(told);
});

it('tells nothing of an element that is not displayed, nor of what is in it, until it is', () => {
  const page = pageWith('.actions { display: none; } .row.open .actions { display: flex; } .open .icon { width: 20px; }');
  const row = add(['div', ['class', 'row'], ['p', 0, 'Hello'], ['div', ['class', 'actions'], ['span', ['class', 'icon'], '+'], ['span', 0, 'Reply']]], page);
  const actions = row.childNodes[1]!;
  const ofActions = () => [actions, ...actions.childNodes].flatMap((node) => fake(node).told);
  expect(seen(row)).toBe('view.row(text("Hello"))');
  expect(ofActions()).toEqual([]);

  // Other things happen around it, and in it.
  add(['p', 0, 'Bye'], row);
  actions.childNodes[1]!.className = 'word';
  actions.childNodes[1]!.childNodes[0]!.data = 'Answer';
  actions.appendChild(make(['span', 0, 'Delete']));
  actions.removeChild(actions.childNodes[0]!);
  flushPage();
  expect(seen(row)).toBe('view.row(text("Hello") text("Bye"))');
  expect(ofActions()).toEqual([]);

  row.className = 'row open';
  flushPage();
  expect(seen(row)).toBe('view.row.open(text("Hello") view.actions(text.word("Answer") text("Delete")) text("Bye"))');
  expect(times(fake(actions), '__SetClasses')).toBe(1);

  row.className = 'row';
  flushPage();
  expect(seen(row)).toBe('view.row(text("Hello") text("Bye"))');
  row.className = 'row open';
  flushPage();
  expect(seen(row)).toBe('view.row.open(text("Hello") view.actions(text.word("Answer") text("Delete")) text("Bye"))');
});

it('shows an element that was not displayed once its own class, its `style` or `hidden` says so', () => {
  const page = pageWith('.off { display: none; } .out { position: absolute; top: 0; left: 0; }');
  const box = add(['section', 0, ['p', ['class', 'off'], 'one'], ['p', ['style', 'display: none'], 'two'], ['p', ['hidden', ''], 'three'], ['div', ['class', 'off'], ['p', ['class', 'off'], 'four']]], page);
  const [one, two, three, four] = box.childNodes as [Node, Node, Node, Node];
  expect(seen(box)).toBe('view');

  one.className = '';
  flushPage();
  expect(seen(box)).toBe('view(text("one"))');
  two.style.setProperty('display', 'block');
  flushPage();
  expect(seen(box)).toBe('view(text("one") text("two"))');
  three.removeAttribute('hidden');
  flushPage();
  expect(seen(box)).toBe('view(text("one") text("two") text("three"))');
  // The inner one is off by itself.
  four.className = '';
  flushPage();
  expect(seen(box)).toBe('view(text("one") text("two") text("three") view)');
  four.childNodes[0]!.className = 'out';
  flushPage();
  expect(seen(box)).toBe('view(text("one") text("two") text("three") view(text.out("four")))');
});

it('looks again at one that is not displayed as its place, its neighbors or what is in it are others', () => {
  const page = pageWith(`
    .tick { display: none; } .tick:last-child { display: block; }
    .panel { display: none; } .on + .panel { display: block; }
    .note:empty { display: none; }
    .card .title { display: none; } .card:has(.badge) .title { display: block; }
  `);
  const row = add(['div', 0, ['p', ['class', 'tick'], 'seen'], ['p', 0, 'later']], page);
  expect(seen(row)).toBe('view(text("later"))');
  row.removeChild(row.childNodes[1]!);
  flushPage();
  expect(seen(row)).toBe('view(text.tick("seen"))');

  const fold = add(['div', 0, ['p', ['class', 'head'], 'More'], ['p', ['class', 'panel'], 'Text']], page);
  expect(seen(fold)).toBe('view(text.head("More"))');
  fold.childNodes[0]!.className = 'head on';
  flushPage();
  expect(seen(fold)).toBe('view(text.head.on("More") text.panel("Text"))');

  const notes = add(['div', 0, ['p', ['class', 'note'], '']], page);
  expect(seen(notes)).toBe('view');
  notes.childNodes[0]!.childNodes[0]!.data = 'New';
  flushPage();
  expect(seen(notes)).toBe('view(text.note("New"))');

  const card = add(['div', ['class', 'card'], ['p', ['class', 'title'], 'Offer']], page);
  expect(seen(card)).toBe('view.card');
  const badge = add(['b', ['class', 'badge'], '!'], card);
  expect(seen(card)).toBe('view.card(text.title("Offer") text.badge("!"))');
  card.removeChild(badge);
  flushPage();
  expect(seen(card)).toBe('view.card');
});

it('has an element where it was put last, whether it was dressed by then or not', () => {
  const page = pageWith('.left p { display: none; } .right p { color: #654321; }');
  const [left, right] = [add(['div', ['class', 'left']], page), add(['div', ['class', 'right']], page)];

  // Moved before anything was shown of it.
  const early = make(['p', 0, 'early']);
  left.appendChild(early);
  right.appendChild(early);
  flushPage();
  expect([seen(left), seen(right)]).toEqual(['view.left', 'view.right(text("early"))']);

  // Laid out and not displayed there. Then moved.
  const late = add(['p', 0, 'late'], left);
  expect(seen(left)).toBe('view.left');
  right.insertBefore(late, early);
  flushPage();
  expect(seen(right)).toBe('view.right(text("late") text("early"))');
  // And one that was shown, to where it is not.
  left.appendChild(early);
  flushPage();
  expect([seen(left), seen(right)]).toEqual(['view.left', 'view.right(text("late"))']);

  // One that is shown goes into something that is new.
  const box = make(['section', 0, ['h2', 0, 'Box']]);
  box.appendChild(late);
  right.appendChild(box);
  flushPage();
  expect(seen(right)).toBe('view.right(view(text("Box") text("late")))');
});

it('forgets one that is gone before it was shown, and has it again if it comes back', () => {
  const page = pageWith('.a .name { color: #123456; }');
  const box = add(['div', ['class', 'a']], page);
  const row = make(['div', 0, ['p', ['class', 'name'], 'Ama']]);
  box.appendChild(row);
  box.removeChild(row);
  flushPage();
  expect(seen(box)).toBe('view.a');
  expect(within(fake(row)).flatMap(({ told }) => told)).toEqual([]);

  box.appendChild(row);
  row.childNodes[0]!.childNodes[0]!.data = 'Kofi';
  flushPage();
  expect(seen(box)).toBe('view.a(view(text.name("Kofi")))');
  box.removeChild(row);
  flushPage();
  expect(seen(box)).toBe('view.a');
  box.appendChild(row);
  flushPage();
  expect(seen(box)).toBe('view.a(view(text.name("Kofi")))');
});

it('makes words or a box of an element by what came to be in it, and by the rules around it', () => {
  const page = pageWith('.bar span { display: flex; } .scroll { overflow-y: auto; }');
  const row = make(['p', 0, ['span', ['class', 'who'], ''], ['span', ['class', 'what'], '']]);
  row.childNodes[0]!.childNodes[0]!.data = 'Ama';
  row.childNodes[1]!.appendChild(make(['svg', ['viewBox', '0 0 8 8', 'class', 'icon'], ['path', ['d', 'M0 0h8v8z']]]));
  page.appendChild(row);
  flushPage();
  // The two stand in one line, so there is a row around them.
  expect(seen(row)).toBe('view(view(text.who("Ama") view.what(svg.icon)))');

  const bar = add(['div', ['class', 'bar'], ['span', 0, 'Ama']], page);
  expect(seen(bar)).toBe('view.bar(view(text("Ama")))');
  // One that scrolls has a box of its own in it, with the same classes.
  const list = add(['div', ['class', 'scroll'], ['p', 0, 'one'], ['p', 0, 'two']], page);
  expect(seen(list)).toBe('scroll-view.scroll(view.scroll(text("one") text("two")))');
});

it('answers for one that waits, to code that asks before it is shown', () => {
  const page = pageWith('.list .row { display: flex; } .off { display: none; }');
  const list = add(['div', ['class', 'list']], page);
  const row = make(['div', ['class', 'row'], ['p', ['class', 'off'], 'Hello']]);
  list.appendChild(row);
  expect([row.matches('.list > .row'), row.isConnected, list.querySelector('.off') === row.childNodes[0]]).toEqual([true, true, true]);
  expect([row.isUnshown, row.childNodes[0]!.isUnshown]).toEqual([false, true]);
  // It was only looked at: Lynx hears of it with the flush, and once.
  expect(fake(row).told).toEqual([]);
  flushPage();
  expect(seen(list)).toBe('view.list(view.row)');
  expect(times(fake(row), '__SetClasses')).toBe(1);
});

it('puts the boxes that a style adds in a new element, and lets go of them', () => {
  const page = pageWith('.tag::before { content: "#"; } .row.done .tag::after { content: " ok"; } .off { display: none; }');
  const row = add(['div', ['class', 'row'], ['span', ['class', 'tag'], 'news'], ['div', ['class', 'off'], ['span', ['class', 'tag'], 'old']]], page);
  expect(seen(row)).toBe('view.row(text.tag(text.tag--before("#") "news"))');
  row.className = 'row done';
  flushPage();
  expect(seen(row)).toBe('view.row.done(text.tag(text.tag--before("#") "news" text.tag--after(" ok")))');
  row.childNodes[1]!.className = '';
  flushPage();
  expect(seen(row.childNodes[1]!)).toBe('text(text.tag(text.tag--before("#") "old" text.tag--after(" ok")))');
});
