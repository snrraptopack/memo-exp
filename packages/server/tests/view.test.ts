/**
 * Server views (`src/view.ts`, `wiki5/design.md`) print what the string document printed for the
 * same template and the same writes: today's path (`cloneTemplate` on the string document) is the
 * oracle. Each case builds a template both ways, writes the same values, and compares the HTML
 * with numbers (markers) and without.
 */
import { describe, expect, it } from 'bun:test';
import {
  cloneTemplate,
  cloneView,
  createApplicationRuntime,
  createCondRegion,
  createPreparedRegion,
  createIndexedValueSlot,
  createKeyedRenderValue,
  createRowList,
  createTemplateCache,
  createValueSlot,
  createViewTemplate,
  fuseText,
  routeSlot,
  valueBranch,
  viewCond,
  viewFuse,
  viewRouteSlot,
  viewRowList,
  viewSlot,
  viewValueBranch,
  getActiveEnvironment,
  getEntity,
  readPreparationScope,
  registerEntity,
  setScheduler,
  numberedDocument,
  runWithApplicationRuntime,
  serverCreations,
  setAttributeValue,
  setClassAttribute,
  setFormAction,
  registerNativeFormAction,
  type ServerView,
  type TemplateNode,
} from '@auwla/runtime/server';
import { StringDocument, StringElement, writeCreations, type StringRenderableNode } from '../src/string-document';
import { RegionTracker, type StreamNode } from '../src/stream-regions';
import { stringTier, withBrowserPrograms } from '../src/view';

type RenderProgram = Parameters<typeof createKeyedRenderValue>[0];

interface Written {
  readonly html: string;
}

/**
 * Renders `build` in a server runtime, numbered when `markers`, and writes what it returns.
 * `withoutViews`: on a string document that renders no views, where the runtime's own programs
 * take their browser side, as a browser's would.
 */
function render(
  markers: boolean,
  build: () => StringRenderableNode | StringRenderableNode[],
  initial = false,
  withoutViews = false,
  serverProgram = false,
): Written {
  const ids = new WeakMap<object, string>();
  // The oracle clones templates on the string document, as a browser's build does there. A server
  // program's document makes records for the elements it creates itself.
  const tier = serverProgram ? stringTier() : withBrowserPrograms(() => stringTier());
  const document = withoutViews ? new StringDocument() : tier.document;
  const creations = markers ? serverCreations(ids) : undefined;
  const runtime = createApplicationRuntime(`view-test-${markers}`, {
    mode: 'server-string',
    document: creations === undefined ? document : numberedDocument(document, creations),
    effects: 'disabled',
    refs: 'disabled',
    ...(creations === undefined ? {} : { creations }),
  });
  return runWithApplicationRuntime(runtime, () => writeNodes(build(), ids, markers, initial));
}

function writeNodes(built: StringRenderableNode | StringRenderableNode[], ids: WeakMap<object, string>, markers: boolean, initial: boolean): Written {
  const nodes = Array.isArray(built) ? built : [built];
  const write = () => nodes.map((node) => node.toString(markers, initial)).join('');
  return { html: markers ? writeCreations(ids, write) : write() };
}

type SourceStatus = 'pending' | 'success' | 'error';

/**
 * A prepared region in a `<section>`, made in the active runtime, whose draft reads one source that
 * starts pending: `waiting` while it is, `failed` on its error, `<b>ready</b>` once it is ready.
 * `change` sets the source's status and updates the region, as the program's next render does.
 */
function preparedRegion() {
  // A source's change reaches the region in the same turn.
  setScheduler((work) => work());
  const document = getActiveEnvironment().document;
  let status: SourceStatus = 'pending';
  let invalidate = () => {};
  const cause = new Error('offline');
  const dependency = {
    key: {},
    snapshot: () => ({ status, error: cause }),
    subscribe(listen: () => void) { invalidate = listen; return () => {}; },
  };
  const text = (value: string) => ({ nodes: [document.createTextNode(value) as Node], update() {} });
  const region = createPreparedRegion(undefined, 'p1', () => {
    const read = () => readPreparationScope('p1', 'read', () => {
      getEntity('p1')!.preparation!.consume(dependency);
    });
    registerEntity({ id: 'p1', parent: null, render: read });
    read();
    const content = document.createElement('b');
    content.appendChild(document.createTextNode('ready'));
    return { nodes: [content], update() {} };
  }, () => text('waiting'), () => text('failed'));
  const holder = document.createElement('section');
  for (const node of region.nodes()) holder.appendChild(node);
  const change = (next: SourceStatus) => {
    status = next;
    invalidate();
    region.update();
  };
  return { region, holder: holder as unknown as StringRenderableNode, change };
}

/** `render`, for a build that finishes after the microtasks it waits for. */
async function renderLater(markers: boolean, build: () => Promise<StringRenderableNode>, withoutViews: boolean): Promise<Written> {
  const ids = new WeakMap<object, string>();
  const tier = withBrowserPrograms(() => stringTier());
  const document = withoutViews ? new StringDocument() : tier.document;
  const creations = markers ? serverCreations(ids) : undefined;
  const runtime = createApplicationRuntime(`view-test-later-${markers}`, {
    mode: 'server-string',
    document: creations === undefined ? document : numberedDocument(document, creations),
    effects: 'disabled',
    refs: 'disabled',
    ...(creations === undefined ? {} : { creations }),
  });
  const built = await runWithApplicationRuntime(runtime, build);
  return writeNodes(built, ids, markers, false);
}

/** Node `path` of a clone, by child positions from its roots (several roots arrive in a fragment). */
function walk(clone: Node, path: readonly number[]): Node {
  let node = clone;
  for (const position of path) {
    let child = node.firstChild!;
    for (let index = 0; index < position; index++) child = child.nextSibling!;
    node = child;
  }
  return node;
}

interface Case {
  readonly roots: readonly TemplateNode[];
  /** Holes with element records, as the compiler lists them. */
  readonly records?: readonly number[];
  /** The same writes, to the clone's nodes and to the view's holes. */
  readonly dom?: (clone: Node) => void;
  readonly view?: (view: ServerView) => void;
  readonly namespace?: 'html' | 'svg';
}

function both(test: Case, markers: boolean, initial = false): [string, string] {
  const cache = createTemplateCache(test.roots);
  const template = createViewTemplate(test.roots, test.records);
  const dom = render(markers, () => {
    const clone = cloneTemplate(cache, test.namespace);
    test.dom?.(clone);
    return clone as unknown as StringRenderableNode;
  }, initial).html;
  const view = render(markers, () => {
    const made = cloneView(template, test.namespace);
    test.view?.(made);
    return made as unknown as StringRenderableNode;
  }, initial, false, true).html;
  return [view, dom];
}

function expectSame(test: Case): void {
  for (const markers of [false, true]) {
    const [view, dom] = both(test, markers);
    expect(view).toBe(dom);
  }
}

describe('server views', () => {
  it('write a static template as the string document does', () => {
    expectSame({
      roots: [['div', ['class', 'card', 'id', 'x', 'data-n', 'a&b"c'], 'Hello <you> ', ['b', 0, 'world'], ['br', 0], ['img', ['alt', '']]]],
    });
  });

  it('write text holes escaped, and an empty one as an address in initial bindings', () => {
    const test: Case = {
      roots: [['p', 0, '', ' and ', '']],
      dom: (clone) => {
        (walk(clone, [0]) as Text).data = '<b> & ';
      },
      view: (view) => {
        view.v[1] = '<b> & ';
      },
    };
    expectSame(test);
    const [view, dom] = both(test, false, true);
    expect(view).toBe(dom);
    expect(view).toContain('<!--aw:empty-->');
  });

  it('write an element record through the browser setters, statics and all', () => {
    expectSame({
      roots: [['tr', ['data-row', '1'], ['td', ['class', 'col'], ''], ['td', 0, ['a', ['href', '#'], '']]]],
      records: [0, 4],
      dom: (clone) => {
        setClassAttribute(clone as Element, 'danger');
        setAttributeValue(clone as Element, 'aria-selected', true);
        setAttributeValue(walk(clone, [1, 0]) as Element, 'href', null);
        (walk(clone, [0, 0]) as Text).data = '5';
      },
      view: (view) => {
        setClassAttribute(view.e(0), 'danger');
        setAttributeValue(view.e(0), 'aria-selected', true);
        setAttributeValue(view.e(4), 'href', null);
        view.v[2] = '5';
      },
    });
  });

  it('number one root, several roots, and roots that are texts or regions', () => {
    expectSame({ roots: [['section', 0, 'one']] });
    expectSame({ roots: [['h1', 0, 'title'], 'between', ['p', 0, '']] });
    expectSame({
      roots: [['i', 0], '', null],
      dom: (clone) => {
        (walk(clone, [1]) as Text).data = 'text root';
      },
      view: (view) => {
        view.v[1] = 'text root';
      },
    });
    // An empty text root is numbered `<!--[N.r/-->`, as HTML cannot hold it.
    expectSame({ roots: [['i', 0], ''] });
  });

  it('number a root anchor where it ends up, after what a region puts before it', () => {
    expectSame({
      roots: [['i', 0], ''],
      dom: (clone) => {
        const anchor = walk(clone, [1]);
        anchor.parentNode!.insertBefore(anchor.ownerDocument!.createComment('aw:value'), anchor);
      },
      view: (view) => {
        const anchor = view.a(1);
        anchor.parentNode!.insertBefore(anchor.ownerDocument!.createComment('aw:value'), anchor);
      },
    });
  });

  it('choose the option a select was given, from its own template', () => {
    expectSame({
      roots: [['select', ['name', 's'], ['option', ['value', 'a'], 'A'], ['option', 0, ' b  '], ['option', ['value', 'b', 'selected', ''], 'B2']]],
      records: [0],
      dom: (clone) => {
        (clone as HTMLSelectElement).value = 'b';
      },
      view: (view) => {
        (view.e(0) as HTMLSelectElement).value = 'b';
      },
    });
  });

  it('write script and style text raw, with a forged end tag neutralized', () => {
    expectSame({
      roots: [['script', 0, ''], ['style', 0, 'a > b {}']],
      dom: (clone) => {
        (walk(clone, [0, 0]) as Text).data = 'if (a < b) "</script>"';
      },
      view: (view) => {
        view.v[1] = 'if (a < b) "</script>"';
      },
    });
  });

  it('keep SVG attribute case, and lowercase HTML attributes', () => {
    expectSame({ roots: [['svg', ['viewBox', '0 0 1 1'], ['path', ['strokeWidth', '2']]], ['div', ['dataX', 'y']]] });
    expectSame({ roots: [['g', ['viewBox', '0 0 1 1']]], namespace: 'svg' });
  });

  it('write a text into its anchor once region code made one, and the anchor starts with the text', () => {
    expectSame({
      roots: [['p', 0, '', ' / ', '']],
      dom: (clone) => {
        (walk(clone, [0]) as Text).data = 'later';
        (walk(clone, [2]) as Text).data = 'first';
      },
      view: (view) => {
        view.a(1);
        view.t(1, 'later');
        view.t(3, 'first');
        view.a(3);
      },
    });
  });

  // A server's value slot is a record in its hole (`runtime/src/view-region.ts`): what it prints
  // must be what the browser's slot left between its anchors, through every kind of content.
  it('write a region as the browser slot writes its range, through rows that move and leave, then text', () => {
    const outer: TemplateNode[] = [['ul', 0, ''], ''];
    const row: TemplateNode[] = [['li', 0, '']];
    const owner = { id: 'list', entity: undefined, batch: null };
    const domRow: RenderProgram = {
      mount(values) {
        const clone = cloneTemplate(createTemplateCache(row));
        const text = walk(clone, [0]) as Text;
        text.data = String(values[1]);
        return { nodes: [clone], update(next) { text.data = String(next[1]); }, dispose() {} };
      },
    };
    const viewRow: RenderProgram = {
      mount(values) {
        const view = cloneView(createViewTemplate(row));
        view.t(1, String(values[1]));
        return { nodes: [view as unknown as Node], update(next) { view.t(1, String(next[1])); }, dispose() {} };
      },
    };
    const rows = (program: RenderProgram, labels: readonly string[]) =>
      labels.map((label) => createKeyedRenderValue(program, [label, label.toUpperCase()], 0));

    for (const markers of [false, true]) {
      const dom = render(markers, () => {
        const clone = cloneTemplate(createTemplateCache(outer));
        const list = createIndexedValueSlot(walk(clone, [0, 0]) as Text, owner);
        const root = createValueSlot(walk(clone, [1]) as Text, owner);
        list.write(rows(domRow, ['a', 'b', 'c']));
        root.write(rows(domRow, ['z'])[0]);
        // A settlement: rows move and one leaves; the root region holds text again.
        list.write(rows(domRow, ['c', 'a']));
        root.write('done');
        return clone as unknown as StringRenderableNode;
      }).html;
      const view = render(markers, () => {
        const made = cloneView(createViewTemplate(outer));
        const first = rows(viewRow, ['a', 'b', 'c']);
        const list = viewSlot(null, made, 1, first, owner, true)!;
        const zed = rows(viewRow, ['z'])[0];
        const root = viewSlot(null, made, 2, zed, owner, false)!;
        list.write(first);
        root.write(zed);
        list.write(rows(viewRow, ['c', 'a']));
        root.write('done');
        return made as unknown as StringRenderableNode;
      }).html;
      expect(view).toBe(dom);
      expect(view).toContain(markers ? '<!--aw:list--><!--aw:value-->' : '<ul><li>C</li><li>A</li></ul>done');
    }
  });

  // A fused text holding an object is a region per part (`ViewFused`): what the browser's slots
  // left at the site's text and at the texts it created for the parts after it, numbered alike.
  it('write fused text with an object as the browser expands it, in an element and at a root', () => {
    const outer: TemplateNode[] = [['p', 0, ''], ''];
    const item: TemplateNode[] = [['em', 0, '']];
    const owner = { id: 'fused', entity: undefined, batch: null };
    const program = (browser: boolean): RenderProgram => ({
      mount(values) {
        if (browser) {
          const clone = cloneTemplate(createTemplateCache(item));
          (walk(clone, [0]) as Text).data = String(values[0]);
          return { nodes: [clone], update() {}, dispose() {} };
        }
        const view = cloneView(createViewTemplate(item));
        view.t(1, String(values[0]));
        return { nodes: [view as unknown as Node], update() {}, dispose() {} };
      },
    });
    const run = (markers: boolean, initial: boolean, browser: boolean) => render(markers, () => {
      const shown = program(browser);
      const parts = (label: string) => ['a ', createKeyedRenderValue(shown, [label], 0), '', ' b'];
      if (browser) {
        const clone = cloneTemplate(createTemplateCache(outer));
        let inner = fuseText(null, walk(clone, [0, 0]) as Text, ['plain'], owner);
        inner = fuseText(inner, walk(clone, [0, 0]) as Text, parts('one'), owner);
        fuseText(null, walk(clone, [1]) as Text, parts('two'), owner);
        fuseText(inner, walk(clone, [0, 0]) as Text, ['c ', 'text again', [], ''], owner);
        return clone as unknown as StringRenderableNode;
      }
      const view = cloneView(createViewTemplate(outer));
      let inner = viewFuse(null, view, 1, ['plain'], owner);
      inner = viewFuse(inner, view, 1, parts('one'), owner);
      viewFuse(null, view, 2, parts('two'), owner);
      viewFuse(inner, view, 1, ['c ', 'text again', [], ''], owner);
      return view as unknown as StringRenderableNode;
    }, initial).html;

    for (const [markers, initial] of [[false, false], [true, false], [true, true]] as const) {
      const view = run(markers, initial, false);
      expect(view).toBe(run(markers, initial, true));
      if (!markers) expect(view).toBe('<p>c text again</p>a <em>two</em> b');
    }
  });

  // A server's conditional is a record in its placeholder's hole (`runtime/src/view-cond.ts`): it
  // prints what the browser's region left between its comments, numbered the same, through a
  // branch swap, an update in place, and a disposal that removes it.
  it('write a conditional as the browser region writes its comments and branch', () => {
    const outer: TemplateNode[] = [['p', 0, null], null, ['i', 0, 'after']];
    const yes: TemplateNode[] = [['b', 0, '']];
    const no: TemplateNode[] = ['no ', ['s', 0, 'way']];
    const run = (markers: boolean, browser: boolean) => render(markers, () => {
      let shown = 0;
      let label = 'one';
      const branch = (roots: TemplateNode[]) => () => {
        if (browser) {
          const clone = cloneTemplate(createTemplateCache(roots));
          // One root clones as itself: its text is its first child.
          const text = roots === yes ? walk(clone, [0]) as Text : null;
          if (text !== null) text.data = label;
          const nodes = clone.nodeType === 11 ? [...clone.childNodes] : [clone];
          return { nodes, update() { if (text !== null) text.data = label; }, dispose() {} };
        }
        const view = cloneView(createViewTemplate(roots));
        if (roots === yes) view.t(1, label);
        return { nodes: [view as unknown as Node], update() { if (roots === yes) view.t(1, label); }, dispose() {} };
      };
      const branches = [branch(yes), branch(no), null];
      let inner: { update(): void; dispose(): void };
      let root: { update(): void; dispose(): void };
      let made: unknown;
      if (browser) {
        const clone = cloneTemplate(createTemplateCache(outer));
        const slot = walk(clone, [0, 0]);
        inner = createCondRegion(slot.parentNode!, 'c1', () => shown, branches, slot);
        slot.parentNode!.removeChild(slot);
        const rootSlot = walk(clone, [1]);
        root = createCondRegion(rootSlot.parentNode!, 'c2', () => 2 - shown, branches, rootSlot);
        rootSlot.parentNode!.removeChild(rootSlot);
        made = clone;
      } else {
        const view = cloneView(createViewTemplate(outer));
        inner = viewCond(view, 1, 'c1', () => shown, branches);
        root = viewCond(view, 2, 'c2', () => 2 - shown, branches);
        made = view;
      }
      // The same branch updates in place; another swaps; the root region leaves.
      label = 'two';
      inner.update();
      shown = 1;
      inner.update();
      root.update();
      const kept = inner;
      shown = 0;
      label = 'three';
      kept.update();
      root.dispose();
      return made as StringRenderableNode;
    }).html;

    for (const markers of [false, true]) {
      const view = run(markers, false);
      expect(view).toBe(run(markers, true));
      expect(view).toContain(markers ? '<!--aw:g:c1-->' : '<p><b>three</b></p><i>after</i>');
    }
  });

  // A compiled row list in a server view is a record in its hole (`viewRowList`): it prints the
  // rows the browser's list left before its anchor, numbered alike, through rows that move, leave
  // and are made again, and an empty list.
  it('write a row list as the browser list leaves its rows before the anchor', () => {
    const outer: TemplateNode[] = [['ul', 0, ''], ['i', 0, 'after']];
    const row: TemplateNode[] = [['li', 0, '']];
    const owner = { id: 'rows', entity: undefined, batch: null };
    const run = (markers: boolean, browser: boolean) => render(markers, () => {
      const create = (item: unknown) => {
        if (browser) {
          const clone = cloneTemplate(createTemplateCache(row)) as ChildNode;
          const text = walk(clone, [0]) as Text;
          text.data = String(item);
          return { node: clone, update(next: unknown) { text.data = String(next); } };
        }
        const view = cloneView(createViewTemplate(row));
        view.t(1, String(item));
        return { node: view as unknown as ChildNode, update(next: unknown) { view.t(1, String(next)); } };
      };
      const key = (item: unknown) => item;
      let made: unknown;
      let list;
      if (browser) {
        const clone = cloneTemplate(createTemplateCache(outer));
        list = createRowList(walk(clone, [0, 0]) as Text, owner, key, create, null);
        made = clone;
      } else {
        const view = cloneView(createViewTemplate(outer));
        list = viewRowList(view, 1, owner, key, create, null);
        made = view;
      }
      list.map(['a', 'b', 'c']);
      list.map(['c', 'a', 'd']);
      list.map([]);
      list.map(['e', 'a']);
      return made as StringRenderableNode;
    }).html;

    for (const markers of [false, true]) {
      const view = run(markers, false);
      expect(view).toBe(run(markers, true));
      if (!markers) expect(view).toBe('<ul><li>e</li><li>a</li></ul><i>after</i>');
    }
  });

  // A route region (`viewRouteSlot`) writes the router's match as `routeSlot` does: a region from
  // the first write when eager, the hole's text until content needs one otherwise.
  it('write a route region as the browser route slot writes its range', () => {
    const outer: TemplateNode[] = [['main', 0, ''], ''];
    const shown: TemplateNode[] = [['h1', 0, 'Page']];
    const owner = { id: 'route', entity: undefined, batch: { mark() {} } as never };
    const page = (browser: boolean): RenderProgram => ({
      mount() {
        const node = browser ? cloneTemplate(createTemplateCache(shown)) : cloneView(createViewTemplate(shown)) as unknown as Node;
        return { nodes: [node], update() {}, dispose() {} };
      },
    });
    const run = (markers: boolean, browser: boolean) => render(markers, () => {
      const value = createKeyedRenderValue(page(browser), [], 0);
      if (browser) {
        const clone = cloneTemplate(createTemplateCache(outer));
        routeSlot(walk(clone, [0, 0]) as Text, owner, true, () => value);
        routeSlot(walk(clone, [1]) as Text, owner, false, () => 'plain').dispose();
        return clone as unknown as StringRenderableNode;
      }
      const view = cloneView(createViewTemplate(outer));
      viewRouteSlot(view, 1, owner, true, () => value);
      viewRouteSlot(view, 2, owner, false, () => 'plain').dispose();
      return view as unknown as StringRenderableNode;
    }).html;

    for (const markers of [false, true]) {
      const view = run(markers, false);
      expect(view).toBe(run(markers, true));
      if (!markers) expect(view).toBe('<main><h1>Page</h1></main>plain');
    }
  });

  // A conditional's branch that is a value (`cond ? <b /> : text`) is a view holding a region on a
  // server (`viewValueBranch`): numbered as the browser's text and fragment, through an object and
  // text again.
  it('write a value branch as the browser one writes its text and slot', () => {
    const outer: TemplateNode[] = [['p', 0, null]];
    const item: TemplateNode[] = [['em', 0, 'shown']];
    const owner = { id: 'branch', entity: undefined, batch: null };
    const run = (markers: boolean, browser: boolean, again: boolean) => render(markers, () => {
      let value: unknown = createKeyedRenderValue({
        mount() {
          const node = browser ? cloneTemplate(createTemplateCache(item)) : cloneView(createViewTemplate(item)) as unknown as Node;
          return { nodes: [node], update() {}, dispose() {} };
        },
      }, [], 0);
      const branch = browser
        ? valueBranch(getActiveEnvironment().document, owner.id, null, undefined, undefined, () => value)
        : viewValueBranch(owner.id, null, undefined, undefined, () => value);
      let region: { update(): void };
      let made: unknown;
      if (browser) {
        const clone = cloneTemplate(createTemplateCache(outer));
        const slot = walk(clone, [0]);
        region = createCondRegion(slot.parentNode!, 'v1', () => 0, [branch, null], slot);
        slot.parentNode!.removeChild(slot);
        made = clone;
      } else {
        const view = cloneView(createViewTemplate(outer));
        region = viewCond(view, 1, 'v1', () => 0, [branch, null]);
        made = view;
      }
      if (again) {
        value = 'text again';
        region.update();
      }
      return made as StringRenderableNode;
    }).html;

    for (const markers of [false, true]) {
      for (const again of [false, true]) {
        const view = run(markers, false, again);
        expect(view).toBe(run(markers, true, again));
        if (!markers) expect(view).toBe(again ? '<p>text again</p>' : '<p><em>shown</em></p>');
      }
    }
  });

  // A program that leaves its nodes in the fragment it built them in, and changes them there later
  // (a prepared region swapping in its ready branch), shows what the fragment holds now: the browser's
  // slot moved them into its range, where the program's later change lands.
  it('write a region whose program changes the nodes it left in their fragment', () => {
    const outer: TemplateNode[] = [['section', 0, '']];
    const owner = { id: 'later', entity: undefined, batch: null };
    const run = (markers: boolean, browser: boolean) => render(markers, () => {
      const document = getActiveEnvironment().document;
      let ready: (() => void) | null = null;
      const later: RenderProgram = {
        mount() {
          const fragment = document.createDocumentFragment();
          const close = document.createComment('end');
          const waiting = document.createTextNode('waiting');
          for (const node of [document.createComment('start'), waiting, close]) fragment.appendChild(node);
          ready = () => {
            const shown = document.createElement('b');
            shown.appendChild(document.createTextNode('ready'));
            close.parentNode!.insertBefore(shown, close);
            waiting.parentNode!.removeChild(waiting);
          };
          return { nodes: [...fragment.childNodes], update() {}, dispose() {} };
        },
      };
      const value = createKeyedRenderValue(later, [], 0);
      let made: unknown;
      if (browser) {
        const clone = cloneTemplate(createTemplateCache(outer));
        createValueSlot(walk(clone, [0]) as Text, owner).write(value);
        made = clone;
      } else {
        const view = cloneView(createViewTemplate(outer));
        viewSlot(null, view, 1, value, owner, false)!.write(value);
        made = view;
      }
      ready!();
      return made as StringRenderableNode;
    }).html;

    for (const markers of [false, true]) {
      const view = run(markers, false);
      expect(view).toBe(run(markers, true));
      if (!markers) expect(view).toBe('<section><b>ready</b></section>');
    }
  });

  // A prepared region (`Group`, `suspend`) is a record on a server (`ViewPrepared`): its decisions
  // are the browser's, and it prints what the browser's comments hold, numbered alike, through its
  // pending fallback, its error while the failed draft is kept off the page, that draft published
  // once its request recovers, and disposal.
  it('write a prepared region as the browser range holds its fallback, draft and error', () => {
    const run = (markers: boolean, browser: boolean, steps: number) => render(markers, () => {
      const { region, holder, change } = preparedRegion();
      const changes: SourceStatus[] = ['error', 'success'];
      for (const next of changes.slice(0, steps)) change(next);
      if (steps > changes.length) region.dispose();
      return holder;
    }, false, browser).html;

    const expected = [
      '<section>waiting</section>',
      '<section>failed</section>',
      '<section><b>ready</b></section>',
      '<section></section>',
    ];
    for (const markers of [false, true]) {
      for (let steps = 0; steps < expected.length; steps++) {
        const view = run(markers, false, steps);
        expect(view).toBe(run(markers, true, steps));
        if (!markers) expect(view).toBe(expected[steps]!);
        // Its comments carry their numbers until it is disposed, which takes them away.
        else expect(view.includes('<!--aw:g:p1-->')).toBe(steps < 3);
      }
    }
  });

  // A published draft whose request fails before its activation runs goes back off the page
  // (`withdraw`), and is published again from there once the request recovers.
  it('write a prepared region whose published draft fails before activation, then recovers', async () => {
    const run = async (markers: boolean, browser: boolean, steps: number) => (await renderLater(markers, async () => {
      const { holder, change } = preparedRegion();
      change('success');
      change('error');
      // The activation waits a microtask, then finds the request failed.
      await Promise.resolve();
      if (steps > 0) change('success');
      return holder;
    }, browser)).html;

    for (const markers of [false, true]) {
      for (const steps of [0, 1]) {
        const view = await run(markers, false, steps);
        expect(view).toBe(await run(markers, true, steps));
        if (!markers) expect(view).toBe(steps === 0 ? '<section>failed</section>' : '<section><b>ready</b></section>');
      }
    }
  });

  it('take a number for each fragment the browser program makes for a root', () => {
    // The browser's program makes a fragment for a root that is a region (`template.ts`): a
    // numbered creation that writes nothing, so the next clone's number is one further on.
    const next: TemplateNode[] = [['b', 0, 'next']];
    for (const markers of [false, true]) {
      const dom = render(markers, () => {
        const first = cloneTemplate(createTemplateCache([['i', 0, 'first']]));
        getActiveEnvironment().document.createDocumentFragment();
        return [first, cloneTemplate(createTemplateCache(next))] as unknown as StringRenderableNode[];
      }).html;
      const view = render(markers, () => [
        cloneView(createViewTemplate([['i', 0, 'first']], [], 1)),
        cloneView(createViewTemplate(next)),
      ] as unknown as StringRenderableNode[]).html;
      expect(view).toBe(dom);
    }
  });

  it('give streaming each root element as a region numbered as the clone root is', () => {
    const roots: TemplateNode[] = [['h1', 0, ''], ['p', 0, '']];
    const changes = (build: () => { root: StreamNode; write: (text: string) => void }) => {
      const ids = new WeakMap<object, string>();
      const creations = serverCreations(ids);
      const tier = withBrowserPrograms(() => stringTier());
      const runtime = createApplicationRuntime('view-stream', {
        mode: 'server-string', document: numberedDocument(tier.document, creations), effects: 'disabled', refs: 'disabled', creations,
      });
      return runWithApplicationRuntime(runtime, () => {
        const { root, write } = build();
        // A host holds the clone, as the session's root does.
        const host = new StringElement('main');
        host.appendChild(root as unknown as StringRenderableNode);
        const tracker = new RegionTracker(
          host as unknown as StringRenderableNode,
          (node) => writeCreations(ids, () => node.toString(true, false)),
          (node) => ids.get(node),
        );
        write('settled');
        return tracker.changes();
      });
    };
    const dom = changes(() => {
      const clone = cloneTemplate(createTemplateCache(roots));
      // Taken before the host empties the fragment.
      const text = walk(clone, [1, 0]) as Text;
      return { root: clone as unknown as StreamNode, write: (data) => { text.data = data; } };
    });
    const view = changes(() => {
      const made = cloneView(createViewTemplate(roots));
      return { root: made as unknown as StreamNode, write: (text) => made.t(3, text) };
    });
    expect(view).toEqual([{ id: '[0.1', html: '<!--[0.1--><p>settled</p>' }]);
    expect(view).toEqual(dom);
  });

  it('write a record property: innerHTML, textContent and form state', () => {
    expectSame({
      roots: [['div', 0, ['b', 0, 'replaced']], ['input', ['type', 'checkbox']], ['textarea', 0]],
      records: [0, 3, 4],
      dom: (clone) => {
        (walk(clone, [0]) as HTMLElement).innerHTML = '<em>trusted</em>';
        (walk(clone, [1]) as HTMLInputElement).checked = true;
        (walk(clone, [2]) as HTMLTextAreaElement).value = 'a < b';
      },
      view: (view) => {
        (view.e(0) as HTMLElement).innerHTML = '<em>trusted</em>';
        (view.e(3) as HTMLInputElement).checked = true;
        (view.e(4) as HTMLTextAreaElement).value = 'a < b';
      },
    });
  });

  it("write a native form's hidden fields after its template's children, and take them back", () => {
    // Since 2026-12-12 the fields are records (`element-record.ts`) the server program's document
    // makes, appended to the form's record; before, string document elements.
    const action = registerNativeFormAction(() => {}, { path: '/_fn/notes/save', instance: 2 });
    const other = registerNativeFormAction(() => {}, { path: '/_fn/notes/remove' });
    expectSame({
      roots: [['form', ['method', 'get'], ['button', 0, 'Save']]],
      records: [0],
      dom: (clone) => setFormAction(clone as Element, action),
      view: (view) => setFormAction(view.e(0), action),
    });
    // A second action takes the first one's fields back and appends its own.
    expectSame({
      roots: [['form', 0, ['button', 0, 'Remove']]],
      records: [0],
      dom: (clone) => {
        setFormAction(clone as Element, action);
        setFormAction(clone as Element, other);
      },
      view: (view) => {
        setFormAction(view.e(0), action);
        setFormAction(view.e(0), other);
      },
    });
    const [html] = both({
      roots: [['form', 0, ['button', 0, 'Save']]],
      records: [0],
      view: (view) => setFormAction(view.e(0), action),
    }, false);
    expect(html).toBe('<form action method="post"><button>Save</button>'
      + '<input type="hidden" data-aw-form-field name="__aw_form_action" value="/_fn/notes/save">'
      + '<input type="hidden" data-aw-form-field name="__aw_form_instance" value="2"></form>');
  });
});
