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
  createTemplateCache,
  createViewTemplate,
  getActiveEnvironment,
  numberedDocument,
  runWithApplicationRuntime,
  serverCreations,
  setAttributeValue,
  setClassAttribute,
  type ServerView,
  type TemplateNode,
} from '@auwla/runtime/server';
import { StringElement, writeCreations, type StringRenderableNode } from '../src/string-document';
import { RegionTracker, type StreamNode } from '../src/stream-regions';
import { stringTier, withBrowserPrograms } from '../src/view';

interface Written {
  readonly html: string;
}

/** Renders `build` in a server runtime, numbered when `markers`, and writes what it returns. */
function render(markers: boolean, build: () => StringRenderableNode | StringRenderableNode[], initial = false): Written {
  const ids = new WeakMap<object, string>();
  // The oracle clones templates on the string document, as a browser's build does there.
  const tier = withBrowserPrograms(() => stringTier());
  if (initial) tier.configureInitialBindings();
  const creations = markers ? serverCreations(ids) : undefined;
  const runtime = createApplicationRuntime(`view-test-${markers}`, {
    mode: 'server-string',
    document: creations === undefined ? tier.document : numberedDocument(tier.document, creations),
    effects: 'disabled',
    refs: 'disabled',
    ...(creations === undefined ? {} : { creations }),
  });
  return runWithApplicationRuntime(runtime, () => {
    const built = build();
    const nodes = Array.isArray(built) ? built : [built];
    const write = () => nodes.map((node) => node.toString(markers, initial)).join('');
    return { html: markers ? writeCreations(ids, write) : write() };
  });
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
  }, initial).html;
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
});
