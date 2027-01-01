/**
 * Server views (`src/view.ts`, `wiki/compiler/server-html.md`): what a server program's views print, without
 * numbers (markers) and with them. Each expectation is HTML a browser adopts. Until 2026-12-12 these
 * cases compared with the browser's program rendered on the string document; the literals are what
 * it printed then, and the delivered cases check adoption (`compiler/tests/harness/compilers.ts`).
 */
import { describe, expect, it } from 'bun:test';
import {
  cloneView,
  createApplicationRuntime,
  createPreparedRegion,
  createPrintedList,
  createKeyedRenderValue,
  createRenderValue,
  createViewTemplate,
  defineComponent,
  viewCond,
  viewFuse,
  viewLeaf,
  viewRouteSlot,
  viewRowList,
  viewSlot,
  viewValueBranch,
  getActiveEnvironment,
  getEntity,
  readPreparationScope,
  registerEntity,
  setScheduler,
  runWithApplicationRuntime,
  serverCreations,
  setAttributeValue,
  setClassAttribute,
  setStyleValue,
  textValue,
  setFormAction,
  registerNativeFormAction,
  type ServerView,
  type TemplateNode,
} from '@auwla/runtime/server';
import { writeCreations } from '../src/creation-numbers';
import { renderToString } from '../src/render';
import { RegionTracker, type StreamNode } from '../src/stream-regions';
import { buildAttrTagPlan, HTML_NAMESPACE, stringTier, SVG_NAMESPACE, writeAttrTag, type ServerNode } from '../src/view';
import { route } from '@auwla/router';
import { getActiveDataRuntime } from '@auwla/data';

type RenderProgram = Parameters<typeof createKeyedRenderValue>[0];

/** Renders `build` in a server runtime, numbered when `markers`, and writes what it returns. */
function render(markers: boolean, build: () => ServerNode | ServerNode[], initial = false): string {
  const ids = new WeakMap<object, string>();
  const creations = markers ? serverCreations(ids) : undefined;
  const runtime = createApplicationRuntime(`view-test-${markers}`, {
    mode: 'server-string',
    document: stringTier().document,
    effects: 'disabled',
    refs: 'disabled',
    ...(creations === undefined ? {} : { creations }),
  });
  return runWithApplicationRuntime(runtime, () => writeNodes(build(), ids, markers, initial));
}

/** `render`, for a build that finishes after the microtasks it waits for. */
async function renderLater(markers: boolean, build: () => Promise<ServerNode>): Promise<string> {
  const ids = new WeakMap<object, string>();
  const creations = markers ? serverCreations(ids) : undefined;
  const runtime = createApplicationRuntime(`view-test-later-${markers}`, {
    mode: 'server-string',
    document: stringTier().document,
    effects: 'disabled',
    refs: 'disabled',
    ...(creations === undefined ? {} : { creations }),
  });
  const built = await runWithApplicationRuntime(runtime, build);
  return writeNodes(built, ids, markers, false);
}

function writeNodes(built: ServerNode | ServerNode[], ids: WeakMap<object, string>, markers: boolean, initial: boolean): string {
  const nodes = Array.isArray(built) ? built : [built];
  const write = () => nodes.map((node) => node.toString(markers, initial)).join('');
  return markers ? writeCreations(ids, write) : write();
}

/** A view of `roots`, as a server program clones its template. */
function view(roots: readonly TemplateNode[], records?: readonly number[], namespace?: 'html' | 'svg'): ServerView {
  return cloneView(createViewTemplate(roots, records), namespace);
}

interface Case {
  readonly roots: readonly TemplateNode[];
  /** Holes with element records, as the compiler lists them. */
  readonly records?: readonly number[];
  /** The writes a program makes to the view's holes. */
  readonly write?: (view: ServerView) => void;
  readonly namespace?: 'html' | 'svg';
}

function written(test: Case, markers: boolean, initial = false): string {
  return render(markers, () => {
    const made = view(test.roots, test.records, test.namespace);
    test.write?.(made);
    return made as unknown as ServerNode;
  }, initial);
}

/** The case's HTML without numbers, then with them. */
function expectHtml(test: Case, plain: string, marked: string): void {
  expect(written(test, false)).toBe(plain);
  expect(written(test, true)).toBe(marked);
}

type SourceStatus = 'pending' | 'success' | 'error';

/**
 * A prepared region in a `<section>`, made in the active runtime, whose draft reads one source that
 * starts pending: `waiting` while it is, `failed` on its error, `<b>ready</b>` once it is ready.
 * Each branch is a view, as a server program's are. `change` sets the source's status and updates
 * the region, as the program's next render does.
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
  const branch = (roots: TemplateNode[]) => ({ nodes: [view(roots) as unknown as Node], update() {} });
  const region = createPreparedRegion(undefined, 'p1', () => {
    const read = () => readPreparationScope('p1', 'read', () => {
      getEntity('p1')!.preparation!.consume(dependency);
    });
    registerEntity({ id: 'p1', parent: null, render: read });
    read();
    return branch([['b', 0, 'ready']]);
  }, () => branch(['waiting']), () => branch(['failed']));
  // The server program's document makes the section's record.
  const holder = document.createElement('section');
  for (const node of region.nodes()) holder.appendChild(node);
  const change = (next: SourceStatus) => {
    status = next;
    invalidate();
    region.update();
  };
  return { region, holder: holder as unknown as ServerNode, change };
}

describe('server views', () => {
  it('write a static template, escaped', () => {
    expectHtml(
      { roots: [['div', ['class', 'card', 'id', 'x', 'data-n', 'a&b"c'], 'Hello <you> ', ['b', 0, 'world'], ['br', 0], ['img', ['alt', '']]]] },
      '<div class="card" id="x" data-n="a&amp;b&quot;c">Hello &lt;you&gt; <b>world</b><br><img alt></div>',
      '<!--[0--><div class="card" id="x" data-n="a&amp;b&quot;c">Hello &lt;you&gt; <b>world</b><br><img alt></div>',
    );
  });

  it('write text holes escaped, and an empty one as an address in initial bindings', () => {
    const test: Case = {
      roots: [['p', 0, '', ' and ', '']],
      write: (made) => {
        made.v[1] = '<b> & ';
      },
    };
    expectHtml(test, '<p>&lt;b&gt; &amp;  and </p>', '<!--[0--><p>&lt;b&gt; &amp;  and </p>');
    expect(written(test, false, true)).toBe('<p>&lt;b&gt; &amp;  and <!--aw:empty--></p>');
  });

  it('write an element record through the browser setters, statics and all', () => {
    expectHtml({
      roots: [['tr', ['data-row', '1'], ['td', ['class', 'col'], ''], ['td', 0, ['a', ['href', '#'], '']]]],
      records: [0, 4],
      write: (made) => {
        setClassAttribute(made.e(0), 'danger');
        setAttributeValue(made.e(0), 'aria-selected', true);
        setAttributeValue(made.e(4), 'href', null);
        made.v[2] = '5';
      },
    },
    '<tr class="danger" data-row="1" aria-selected="true"><td class="col">5</td><td><a></a></td></tr>',
    '<!--[0--><tr class="danger" data-row="1" aria-selected="true"><td class="col">5</td><td><a></a></td></tr>');
  });

  it('number one root, several roots, and roots that are texts or regions', () => {
    expectHtml({ roots: [['section', 0, 'one']] }, '<section>one</section>', '<!--[0--><section>one</section>');
    expectHtml(
      { roots: [['h1', 0, 'title'], 'between', ['p', 0, '']] },
      '<h1>title</h1>between<p></p>',
      '<!--[0.0--><h1>title</h1><!--[0.1-->between<!--[0.2--><p></p>',
    );
    expectHtml(
      { roots: [['i', 0], '', null], write: (made) => { made.v[1] = 'text root'; } },
      '<i></i>text root',
      '<!--[0.0--><i></i><!--[0.1-->text root<!--[0.2--><!---->',
    );
    // An empty text root is numbered `<!--[N.r/-->`, as HTML cannot hold it.
    expectHtml({ roots: [['i', 0], ''] }, '<i></i>', '<!--[0.0--><i></i><!--[0.1/-->');
  });

  it('choose the option a select was given, from its own template', () => {
    expectHtml({
      roots: [['select', ['name', 's'], ['option', ['value', 'a'], 'A'], ['option', 0, ' b  '], ['option', ['value', 'b', 'selected', ''], 'B2']]],
      records: [0],
      write: (made) => {
        (made.e(0) as HTMLSelectElement).value = 'b';
      },
    },
    '<select name="s"><option value="a">A</option><option selected> b  </option><option value="b">B2</option></select>',
    '<!--[0--><select name="s"><option value="a">A</option><option selected> b  </option><option value="b">B2</option></select>');
  });

  it('write script and style text raw, with a forged end tag neutralized', () => {
    expectHtml({
      roots: [['script', 0, ''], ['style', 0, 'a > b {}']],
      write: (made) => {
        made.v[1] = 'if (a < b) "</script>"';
      },
    },
    '<script>if (a < b) "\\u003C/script>"</script><style>a > b {}</style>',
    '<!--[0.0--><script>if (a < b) "\\u003C/script>"</script><!--[0.1--><style>a > b {}</style>');
  });

  // From the string document's tests, which went with it (2026-12-12).
  it('write raw text unforgeable in any case, and a title escaped', () => {
    const roots: TemplateNode[] = [['style', 0, ''], ['script', 0, ''], ['title', 0, '']];
    const write = (made: ServerView) => {
      made.v[1] = 'a{content:"</STYLE><b>"}';
      made.v[3] = 'if (a < b && c > d) run("</script><img>", "<!--")';
      made.v[5] = 'a < b & c';
    };
    expect(written({ roots, write }, false)).toBe(
      '<style>a{content:"\\3C /STYLE><b>"}</style>'
      + '<script>if (a < b && c > d) run("\\u003C/script><img>", "\\u003C!--")</script>'
      + '<title>a &lt; b &amp; c</title>',
    );
  });

  it('write an SVG element name with its case, and HTML inside a foreignObject as HTML', () => {
    // Lowercased, `<foreignobject>` is a different element to a reader that is not an HTML parser
    // (one adjusts known SVG names back), and adoption found no `foreignObject` (2026-12-11).
    expect(written({ roots: [['svg', 0, ['linearGradient', 0], ['foreignObject', 0, ['DIV', 0, 'html']]]] }, false))
      .toBe('<svg><linearGradient></linearGradient><foreignObject><div>html</div></foreignObject></svg>');
    // HTML's void elements are HTML's: a foreign `<img>` still gets its end tag.
    expect(written({ roots: [['img', 0]], namespace: 'svg' }, false)).toBe('<img></img>');
  });

  it('choose an option in an optgroup by value, and one without a value by its text', () => {
    const roots: TemplateNode[] = [['select', 0, ['option', ['value', 'a'], 'A'], ['optgroup', 0, ['option', ['value', 'b'], 'B']], ['option', 0, ' C ']]];
    const choose = (value: string): Case => ({ roots, records: [0], write: (made) => { (made.e(0) as HTMLSelectElement).value = value; } });
    expect(written(choose('b'), false)).toBe(
      '<select><option value="a">A</option><optgroup><option value="b" selected>B</option></optgroup><option> C </option></select>',
    );
    expect(written(choose('C'), false)).toContain('<option selected> C </option>');
  });

  it('keep SVG attribute case, and lowercase HTML attributes', () => {
    expectHtml(
      { roots: [['svg', ['viewBox', '0 0 1 1'], ['path', ['strokeWidth', '2']]], ['div', ['dataX', 'y']]] },
      '<svg viewBox="0 0 1 1"><path strokeWidth="2"></path></svg><div datax="y"></div>',
      '<!--[0.0--><svg viewBox="0 0 1 1"><path strokeWidth="2"></path></svg><!--[0.1--><div datax="y"></div>',
    );
    expectHtml({ roots: [['g', ['viewBox', '0 0 1 1']]], namespace: 'svg' }, '<g viewBox="0 0 1 1"></g>', '<!--[0--><g viewBox="0 0 1 1"></g>');
  });

  // A server's value slot is a record in its hole (`runtime/src/view-region.ts`): it prints what the
  // browser's slot leaves between its anchors, through every kind of content.
  it('write a region through rows that move and leave, then text', () => {
    const outer: TemplateNode[] = [['ul', 0, ''], ''];
    const row: TemplateNode[] = [['li', 0, '']];
    const owner = { id: 'list', entity: undefined, batch: null };
    const program: RenderProgram = {
      mount(values) {
        const made = view(row);
        made.t(1, String(values[1]));
        return { nodes: [made as unknown as Node], update(next) { made.t(1, String(next[1])); }, dispose() {} };
      },
    };
    const rows = (labels: readonly string[]) => labels.map((label) => createKeyedRenderValue(program, [label, label.toUpperCase()], 0));
    const run = (markers: boolean) => render(markers, () => {
      const made = view(outer);
      const first = rows(['a', 'b', 'c']);
      const list = viewSlot(null, made, 1, first, owner, true)!;
      const zed = rows(['z'])[0];
      const root = viewSlot(null, made, 2, zed, owner, false)!;
      list.write(first);
      root.write(zed);
      // A settlement: rows move and one leaves; the root region holds text again.
      list.write(rows(['c', 'a']));
      root.write('done');
      return made as unknown as ServerNode;
    });
    expect(run(false)).toBe('<ul><li>C</li><li>A</li></ul>done');
    expect(run(true)).toBe('<!--[0.0--><ul><!--aw:list--><!--aw:value--><!--[1r2v:0--><li>C</li><!--aw:value--><!--[1r0v:0--><li>A</li></ul><!--[0.1-->done');
  });

  it("give a written row's text what its hole prints, and refuse cuts that are not the template's", () => {
    // A writer (`PrintedProgram.write`, as `emitPrintedWriter` emits one): its record by the
    // mount's setter, its texts by the server's `text`, which takes the raw value and skips the
    // escape only where no character could need one.
    const row = createViewTemplate([['li', ['title', 'a&b'], ['b', 0, ''], ' & ', '']], [0]);
    const writes = (values: readonly unknown[], made: ServerView) => {
      setClassAttribute(made.e(0), values[0]);
      made.t(2, textValue(values[1]));
      made.t(4, textValue(values[2]));
    };
    const mounted: RenderProgram = {
      mount(values) {
        const made = cloneView(row);
        writes(values, made);
        return { nodes: [made as unknown as Node], update(next) { writes(next, made); }, dispose() {} };
      },
    };
    const written = (cuts: readonly number[]): RenderProgram => ({
      ...mounted,
      print: {
        template: row, values: [0, 1, 2], fill: writes, cuts,
        write(values, statics, text, element, markers) {
          const record = element(0);
          setClassAttribute(record, values[0]);
          return statics[0] + record.openTag(markers) + statics[1] + text(values[1]) + statics[2] + text(values[2]) + statics[3];
        },
      },
    });
    const texts: unknown[] = [0, -1.5, 1e21, NaN, 'a<b&c>', '', null, undefined, true, false, 10n, ' '];
    const run = (program: RenderProgram, markers: boolean, initial: boolean) => render(markers, () => {
      const made = view([['ul', 0, '']]);
      const list = viewSlot(null, made, 1, [], { id: 'list', entity: undefined, batch: null }, true)!;
      list.write(texts.map((value, index) => createKeyedRenderValue(program, [index % 2 ? 'odd' : null, value, texts[texts.length - 1 - index]], index)));
      return made as unknown as ServerNode;
    }, initial);
    for (const markers of [false, true]) {
      for (const initial of [false, true]) expect(run(written([0, 2, 4]), markers, initial)).toBe(run(mounted, markers, initial));
    }
    expect(run(written([0, 2, 4]), true, true)).toContain('<li class="odd" title="a&amp;b"><b>-1.5</b> &amp; 10</li>');
    // A writer given another program's cuts is a compiler bug: refused, never printed wrong.
    expect(() => run(written([0, 4]), false, false)).toThrow("a written row's cuts (0, 4) are not its template's");
  });

  // A stateless row is kept as its values (`PrintedProgram`) and printed into one view per template;
  // it prints what its mount prints, through a settlement, and a row whose value is an object mounts.
  it('write rows printed from their values as their mounts write them', () => {
    const outer: TemplateNode[] = [['ul', 0, '']];
    const row = createViewTemplate([['li', 0, '']], [0]);
    const owner = { id: 'list', entity: undefined, batch: null };
    const writes = (values: readonly unknown[], made: ServerView) => {
      setClassAttribute(made.e(0), values[1]);
      made.t(1, String(values[2]));
    };
    const mounted: RenderProgram = {
      mount(values) {
        const made = cloneView(row);
        writes(values, made);
        return { nodes: [made as unknown as Node], update(next) { writes(next, made); }, dispose() {} };
      },
    };
    const printed: RenderProgram = {
      ...mounted,
      print: { template: row, values: [1, 2], fill: (values, made) => writes(values, made) },
    };
    const run = (program: RenderProgram, markers: boolean) => render(markers, () => {
      const rows = (labels: readonly unknown[]) => labels.map((label, index) =>
        createKeyedRenderValue(program, [index, index === 0 ? 'first' : '', label], 0));
      const made = view(outer);
      const first = rows(['a', 'b<c']);
      const list = viewSlot(null, made, 1, first, owner, true)!;
      list.write(first);
      // A settlement: a row's label changes, and one becomes a stored value, which mounts.
      list.write(rows(['a2', createKeyedRenderValue(mounted, [9, '', 'inner'], 0), 'c']));
      return made as unknown as ServerNode;
    });
    for (const markers of [false, true]) expect(run(printed, markers)).toBe(run(mounted, markers));
    expect(run(printed, true)).toBe('<!--[0--><ul><!--aw:list--><!--aw:value--><!--[1r0v:0--><li class="first">a2</li>'
      + '<!--aw:value--><!--[1r1v:0--><li>[object Object]</li><!--aw:value--><!--[1r2v:0--><li>c</li></ul>');
  });

  it('stops a server list read when a presence check replaces its contents', () => {
    for (const initial of [true, false]) {
      const html = render(false, () => {
        const made = view([['ul', 0, '']]);
        const owner = { id: 'list', entity: undefined, batch: null };
        const list = viewSlot(null, made, 1, [], owner, true)!;
        if (!initial) list.write(['previous']);
        list.write(new Proxy(['outer'], {
          has(target, key) {
            if (key === '0') list.write(['inner']);
            return Reflect.has(target, key);
          },
          get(target, key) {
            if (key === '0') throw new Error('superseded read');
            return Reflect.get(target, key);
          },
        }));
        return made as unknown as ServerNode;
      });
      expect(html).toBe('<ul>inner</ul>');
    }
  });

  it('keep a first list of printed rows as its values, and make its rows as that write would have', () => {
    // A first write matches nothing, so a list whose rows all print keeps its items and makes no
    // region for each (`ViewRegion.printedRows`). A later write makes those rows first: their
    // numbers, their identities (a keyless row's is its index, holes counted) and the order the
    // authored code runs in must be the first write's.
    const row = createViewTemplate([['li', 0, '']]);
    const writes = (values: readonly unknown[], made: ServerView) => made.t(1, String(values[0]));
    const mounted: RenderProgram = {
      mount(values) {
        const made = cloneView(row);
        writes(values, made);
        return { nodes: [made as unknown as Node], update(next) { writes(next, made); }, dispose() {} };
      },
    };
    const printed: RenderProgram = { ...mounted, print: { template: row, values: [0], fill: (values, made) => writes(values, made) } };
    const owner = { id: 'list', entity: undefined, batch: null };
    const run = (program: RenderProgram, markers: boolean) => {
      const log: string[] = [];
      const pages: string[] = [];
      const keyless = (labels: readonly (string | undefined)[]) => {
        const items: unknown[] = [];
        labels.forEach((label, index) => { if (label !== undefined) items[index] = createKeyedRenderValue(program, [label], undefined); });
        return items;
      };
      pages.push(render(markers, () => {
        const made = view([['ul', 0, '']]);
        const list = viewSlot(null, made, 1, [], owner, true)!;
        // A hole: the row after it is `#2`, so writing the list again updates it in place.
        list.write(keyless(['a', undefined, 'b']));
        list.write(keyless(['a2', undefined, 'b2']));
        // Text, then a list again: its rows are numbered after the first list's.
        list.write('none');
        list.write(keyless(['c']));
        list.write(keyless(['c', 'd']));
        return made as unknown as ServerNode;
      }));
      pages.push(render(markers, () => {
        const made = view([['ul', 0, '']]);
        const list = viewSlot(null, made, 1, [], owner, true)!;
        // A first render alone, the one the table takes.
        list.write(['x', 'y'].map((label, index) => createKeyedRenderValue(program, [label], index)));
        return made as unknown as ServerNode;
      }));
      pages.push(render(markers, () => {
        const made = view([['ul', 0, '']]);
        const list = viewSlot(null, made, 1, [], owner, true)!;
        // The second row's key is an object, whose conversion is authored code; the third is read
        // through a getter. Both run where the general path runs them.
        const key = { toString() { log.push('key'); return 'k'; } };
        const items = [createKeyedRenderValue(program, ['p'], 1), createKeyedRenderValue(program, ['q'], key)];
        Object.defineProperty(items, 2, { enumerable: true, get() { log.push('get'); return createKeyedRenderValue(program, ['r'], 3); } });
        list.write(items);
        return made as unknown as ServerNode;
      }));
      return { pages, log };
    };
    for (const markers of [false, true]) expect(run(printed, markers)).toEqual(run(mounted, markers));
    expect(run(printed, true)).toEqual({
      pages: [
        // `a` and `b` took 0 and 1, so the list after the text starts at 2.
        '<!--[0--><ul><!--aw:list--><!--aw:value--><!--[1r2v:0--><li>c</li><!--aw:value--><!--[1r3v:0--><li>d</li></ul>',
        '<!--[0--><ul><!--aw:list--><!--aw:value--><!--[1r0v:0--><li>x</li><!--aw:value--><!--[1r1v:0--><li>y</li></ul>',
        '<!--[0--><ul><!--aw:list--><!--aw:value--><!--[1r0v:0--><li>p</li><!--aw:value--><!--[1r1v:0--><li>q</li>'
          + '<!--aw:value--><!--[1r2v:0--><li>r</li></ul>',
      ],
      log: ['key', 'get'],
    });
  });

  it('give streaming a printed row as a region of its own', () => {
    const ids = new WeakMap<object, string>();
    const creations = serverCreations(ids);
    const runtime = createApplicationRuntime('view-stream-printed', {
      mode: 'server-string', document: stringTier().document, effects: 'disabled', refs: 'disabled', creations,
    });
    const row = createViewTemplate([['li', 0, '']]);
    const program: RenderProgram = {
      mount() { throw new Error('a printed row does not mount'); },
      print: { template: row, values: [1], fill: (values, made) => made.t(1, String(values[1])) },
    };
    const changes = runWithApplicationRuntime(runtime, () => {
      const made = view([['ul', 0, '']]);
      const list = viewSlot(null, made, 1, [], { id: 'list', entity: undefined, batch: null }, true)!;
      const rows = (labels: readonly string[]) => labels.map((label, index) => createKeyedRenderValue(program, [index, label], 0));
      list.write(rows(['a', 'b']));
      const tracker = new RegionTracker(
        made as unknown as StreamNode,
        (node) => writeCreations(ids, () => node.toString(true, false)),
        (node) => ids.get(node),
      );
      list.write(rows(['a', 'settled']));
      return tracker.changes();
    });
    expect(changes).toEqual([{ id: '[1r1v:0', html: '<!--[1r1v:0--><li>settled</li>' }]);
  });

  it("give `<head>` a printed row's elements, each from its own values", () => {
    // `<head>` reads a view's elements after it is built (`runtime/src/head.ts`); rows share one
    // print view, so each element is read from a view of its own.
    const meta = createViewTemplate([['meta', ['name', 'x']]], [0]);
    const program: RenderProgram = {
      mount() { throw new Error('a printed row does not mount'); },
      print: { template: meta, values: [1], fill: (values, made) => setAttributeValue(made.e(0), 'content', values[1]) },
    };
    const contents = runWithApplicationRuntime(createApplicationRuntime('view-head-printed', {
      mode: 'server-string', document: stringTier().document, effects: 'disabled', refs: 'disabled', creations: serverCreations(new WeakMap()),
    }), () => {
      const made = view(['']);
      const list = viewSlot(null, made, 0, [], { id: 'head', entity: undefined, batch: null }, true)!;
      list.write(['a', 'b'].map((content, index) => createKeyedRenderValue(program, [index, content], 0)));
      return made.elements().map((element) => element.getAttribute('content'));
    });
    expect(contents).toEqual(['a', 'b']);
  });

  // A fused text holding an object is a region per part (`ViewFused`): what the browser's slots
  // leave at the site's text and at the texts it creates for the parts after it.
  it('write fused text with an object as the browser expands it, in an element and at a root', () => {
    const outer: TemplateNode[] = [['p', 0, ''], ''];
    const item: TemplateNode[] = [['em', 0, '']];
    const owner = { id: 'fused', entity: undefined, batch: null };
    const program: RenderProgram = {
      mount(values) {
        const made = view(item);
        made.t(1, String(values[0]));
        return { nodes: [made as unknown as Node], update() {}, dispose() {} };
      },
    };
    const run = (markers: boolean, initial: boolean) => render(markers, () => {
      const parts = (label: string) => ['a ', createKeyedRenderValue(program, [label], 0), '', ' b'];
      const made = view(outer);
      let inner = viewFuse(null, made, 1, ['plain'], owner);
      inner = viewFuse(inner, made, 1, parts('one'), owner);
      viewFuse(null, made, 2, parts('two'), owner);
      viewFuse(inner, made, 1, ['c ', 'text again', [], ''], owner);
      return made as unknown as ServerNode;
    }, initial);

    expect(run(false, false)).toBe('<p>c text again</p>a <em>two</em> b');
    expect(run(true, false)).toBe('<!--[0.0--><p>c text again<!--aw:list--></p><!--[0.1-->a <!--aw:value--><!--[6v:0--><em>two</em> b');
    expect(run(true, true)).toBe(
      '<!--[0.0--><p>c text again<!--aw:list--><!--aw:empty--><!--aw:empty--></p>'
      + '<!--[0.1-->a <!--aw:value--><!--[6v:0--><em>two</em><!--aw:empty--><!--aw:empty--> b',
    );
  });

  // A server's conditional is a record in its placeholder's hole (`runtime/src/view-cond.ts`): it
  // prints what the browser's region leaves between its comments, through a branch swap, an update
  // in place, and a disposal that removes it.
  it('write a conditional as the browser region writes its comments and branch', () => {
    const outer: TemplateNode[] = [['p', 0, null], null, ['i', 0, 'after']];
    const yes: TemplateNode[] = [['b', 0, '']];
    const no: TemplateNode[] = ['no ', ['s', 0, 'way']];
    const run = (markers: boolean) => render(markers, () => {
      let shown = 0;
      let label = 'one';
      const branch = (roots: TemplateNode[]) => () => {
        const made = view(roots);
        if (roots === yes) made.t(1, label);
        return { nodes: [made as unknown as Node], update() { if (roots === yes) made.t(1, label); }, dispose() {} };
      };
      const branches = [branch(yes), branch(no), null];
      const made = view(outer);
      const inner = viewCond(made, 1, 'c1', () => shown, branches);
      const root = viewCond(made, 2, 'c2', () => 2 - shown, branches);
      // The same branch updates in place; another swaps; the root region leaves.
      label = 'two';
      inner.update();
      shown = 1;
      inner.update();
      root.update();
      shown = 0;
      label = 'three';
      inner.update();
      root.dispose();
      return made as unknown as ServerNode;
    });

    expect(run(false)).toBe('<p><b>three</b></p><i>after</i>');
    expect(run(true)).toBe('<!--[0.0--><p><!--[1--><!--aw:g:c1--><!--[3b0:0--><b>three</b><!--[2--><!--/aw--></p><!--[0.2--><i>after</i>');
  });

  // A compiled row list in a server view is a record in its hole (`viewRowList`): it prints the
  // rows the browser's list leaves before its anchor, through rows that move, leave and are made
  // again, and an empty list.
  it('write a row list as the browser list leaves its rows before the anchor', () => {
    const outer: TemplateNode[] = [['ul', 0, ''], ['i', 0, 'after']];
    const row: TemplateNode[] = [['li', 0, '']];
    const owner = { id: 'rows', entity: undefined, batch: null };
    const run = (markers: boolean) => render(markers, () => {
      const create = (item: unknown) => {
        const made = view(row);
        made.t(1, String(item));
        return { node: made as unknown as ChildNode, update(next: unknown) { made.t(1, String(next)); } };
      };
      const made = view(outer);
      const list = viewRowList(made, 1, owner, (item: unknown) => item, create, null);
      list.map(['a', 'b', 'c']);
      list.map(['c', 'a', 'd']);
      list.map([]);
      list.map(['e', 'a']);
      return made as unknown as ServerNode;
    });

    expect(run(false)).toBe('<ul><li>e</li><li>a</li></ul><i>after</i>');
    expect(run(true)).toBe('<!--[0.0--><ul><!--[1r0:0--><li>e</li><!--[1r1:0--><li>a</li></ul><!--[0.1--><i>after</i>');
  });

  it('disposes a compiled server row when its key changes from a number to the same string', () => {
    const disposed: unknown[] = [];
    const html = render(false, () => {
      const made = view([['ul', 0, '']]);
      const owner = { id: 'keys', entity: undefined, batch: null };
      const list = viewRowList(made, 1, owner, item => item, item => {
        const row = view([['li', 0, '']]);
        row.t(1, typeof item);
        return {
          node: row as unknown as ChildNode,
          update() {},
          dispose() { disposed.push(item); },
        };
      }, null);
      list.map([1, 2]);
      list.map([2, '1']);
      return made as unknown as ServerNode;
    });
    expect(disposed).toEqual([1]);
    expect(html).toBe('<ul><li>number</li><li>string</li></ul>');
  });

  // A route region (`viewRouteSlot`) writes the router's match as the browser's route slot does: a
  // region from the first write when eager, the hole's text until content needs one otherwise.
  it('write a route region as the browser route slot writes its range', () => {
    const outer: TemplateNode[] = [['main', 0, ''], ''];
    const owner = { id: 'route', entity: undefined, batch: { mark() {} } as never };
    const page: RenderProgram = {
      mount() {
        return { nodes: [view([['h1', 0, 'Page']]) as unknown as Node], update() {}, dispose() {} };
      },
    };
    const run = (markers: boolean) => render(markers, () => {
      const value = createKeyedRenderValue(page, [], 0);
      const made = view(outer);
      viewRouteSlot(made, 1, owner, true, () => value);
      viewRouteSlot(made, 2, owner, false, () => 'plain').dispose();
      return made as unknown as ServerNode;
    });

    expect(run(false)).toBe('<main><h1>Page</h1></main>plain');
    expect(run(true)).toBe('<!--[0.0--><main><!--aw:value--><!--[1v:0--><h1>Page</h1></main><!--[0.1-->plain');
  });

  // A conditional's branch that is a value (`cond ? <b /> : text`) is a view holding a region on a
  // server (`viewValueBranch`), numbered as the browser's text and fragment, through an object and
  // text again.
  it('write a value branch as the browser one writes its text and slot', () => {
    const owner = { id: 'branch', entity: undefined, batch: null };
    const run = (markers: boolean, again: boolean) => render(markers, () => {
      let value: unknown = createKeyedRenderValue({
        mount() {
          return { nodes: [view([['em', 0, 'shown']]) as unknown as Node], update() {}, dispose() {} };
        },
      }, [], 0);
      const branch = viewValueBranch(owner.id, null, undefined, undefined, () => value);
      const made = view([['p', 0, null]]);
      const region = viewCond(made, 1, 'v1', () => 0, [branch, null]);
      if (again) {
        value = 'text again';
        region.update();
      }
      return made as unknown as ServerNode;
    });

    expect(run(false, false)).toBe('<p><em>shown</em></p>');
    expect(run(false, true)).toBe('<p>text again</p>');
    expect(run(true, false)).toBe('<!--[0--><p><!--[1--><!--aw:g:v1--><!--aw:value--><!--[3b0:2v:0--><em>shown</em><!--[3b0:0/--><!--[2--><!--/aw--></p>');
    expect(run(true, true)).toBe('<!--[0--><p><!--[1--><!--aw:g:v1--><!--[3b0:0-->text again<!--[2--><!--/aw--></p>');
  });

  // A prepared region (`Group`, `suspend`) is a record on a server (`ViewPrepared`): its decisions
  // are the browser's, and it prints what the browser's comments hold through its pending fallback,
  // its error while the failed draft is kept off the page, that draft published once its request
  // recovers, and disposal.
  it('write a prepared region as the browser range holds its fallback, draft and error', () => {
    const run = (markers: boolean, steps: number) => render(markers, () => {
      const { region, holder, change } = preparedRegion();
      const changes: SourceStatus[] = ['error', 'success'];
      for (const next of changes.slice(0, steps)) change(next);
      if (steps > changes.length) region.dispose();
      return holder;
    });

    const plain = [
      '<section>waiting</section>',
      '<section>failed</section>',
      '<section><b>ready</b></section>',
      '<section></section>',
    ];
    // Its comments carry their numbers until it is disposed, which takes them away. The draft's
    // fragment is creation 3, its view 4, the fallback's 5 and the error's 6.
    const marked = [
      '<section><!--[1--><!--aw:g:p1--><!--[5-->waiting<!--[2--><!--/aw--></section>',
      '<section><!--[1--><!--aw:g:p1--><!--[6-->failed<!--[2--><!--/aw--></section>',
      '<section><!--[1--><!--aw:g:p1--><!--[4--><b>ready</b><!--[2--><!--/aw--></section>',
      '<section></section>',
    ];
    for (let steps = 0; steps < plain.length; steps++) {
      expect(run(false, steps)).toBe(plain[steps]!);
      expect(run(true, steps)).toBe(marked[steps]!);
    }
  });

  // A published draft whose request fails before its activation runs goes back off the page
  // (`withdraw`), and is published again from there once the request recovers.
  it('write a prepared region whose published draft fails before activation, then recovers', async () => {
    const run = async (markers: boolean, steps: number) => renderLater(markers, async () => {
      const { holder, change } = preparedRegion();
      change('success');
      change('error');
      // The activation waits a microtask, then finds the request failed.
      await Promise.resolve();
      if (steps > 0) change('success');
      return holder;
    });

    expect(await run(false, 0)).toBe('<section>failed</section>');
    expect(await run(false, 1)).toBe('<section><b>ready</b></section>');
    expect(await run(true, 0)).toBe('<section><!--[1--><!--aw:g:p1--><!--[6-->failed<!--[2--><!--/aw--></section>');
    expect(await run(true, 1)).toBe('<section><!--[1--><!--aw:g:p1--><!--[4--><b>ready</b><!--[2--><!--/aw--></section>');
  });

  it('take a number for each fragment the browser program makes for a root', () => {
    // The browser's program makes a fragment for a root that is a region (`template.ts`): a
    // numbered creation that writes nothing, so the next clone's number is one further on.
    const run = (markers: boolean) => render(markers, () => [
      cloneView(createViewTemplate([['i', 0, 'first']], [], 1)),
      view([['b', 0, 'next']]),
    ] as unknown as ServerNode[]);
    expect(run(false)).toBe('<i>first</i><b>next</b>');
    expect(run(true)).toBe('<!--[0--><i>first</i><!--[2--><b>next</b>');
  });

  it('give streaming each root element as a region numbered as the clone root is', () => {
    const ids = new WeakMap<object, string>();
    const creations = serverCreations(ids);
    const runtime = createApplicationRuntime('view-stream', {
      mode: 'server-string', document: stringTier().document, effects: 'disabled', refs: 'disabled', creations,
    });
    const changes = runWithApplicationRuntime(runtime, () => {
      // The view is the root, as a session's root component returns it.
      const made = view([['h1', 0, ''], ['p', 0, '']]);
      const tracker = new RegionTracker(
        made as unknown as StreamNode,
        (node) => writeCreations(ids, () => node.toString(true, false)),
        (node) => ids.get(node),
      );
      made.t(3, 'settled');
      return tracker.changes();
    });
    expect(changes).toEqual([{ id: '[0.1', html: '<!--[0.1--><p>settled</p>' }]);
  });

  it('write a record property: innerHTML, textContent and form state', () => {
    expectHtml({
      roots: [['div', 0, ['b', 0, 'replaced']], ['input', ['type', 'checkbox']], ['textarea', 0]],
      records: [0, 3, 4],
      write: (made) => {
        (made.e(0) as HTMLElement).innerHTML = '<em>trusted</em>';
        (made.e(3) as HTMLInputElement).checked = true;
        (made.e(4) as HTMLTextAreaElement).value = 'a < b';
      },
    },
    '<div><em>trusted</em></div><input type="checkbox" checked><textarea>a &lt; b</textarea>',
    '<!--[0.0--><div><em>trusted</em></div><!--[0.1--><input type="checkbox" checked><!--[0.2--><textarea>a &lt; b</textarea>');
  });

  it("write a native form's hidden fields after its template's children, and take them back", () => {
    // The fields are records (`element-record.ts`) the server program's document makes, appended to
    // the form's record.
    const action = registerNativeFormAction(() => {}, { path: '/_fn/notes/save', instance: 2 });
    const other = registerNativeFormAction(() => {}, { path: '/_fn/notes/remove' });
    const saved = '<form method="post" action><button>Save</button>'
      + '<input type="hidden" data-aw-form-field name="__aw_form_action" value="/_fn/notes/save">'
      + '<input type="hidden" data-aw-form-field name="__aw_form_instance" value="2"></form>';
    expectHtml({
      roots: [['form', ['method', 'get'], ['button', 0, 'Save']]],
      records: [0],
      write: (made) => setFormAction(made.e(0), action),
    }, saved, `<!--[0-->${saved}`);
    // A second action takes the first one's fields back and appends its own.
    const removed = '<form action method="post"><button>Remove</button>'
      + '<input type="hidden" data-aw-form-field name="__aw_form_action" value="/_fn/notes/remove"></form>';
    expectHtml({
      roots: [['form', 0, ['button', 0, 'Remove']]],
      records: [0],
      write: (made) => {
        setFormAction(made.e(0), action);
        setFormAction(made.e(0), other);
      },
    }, removed, `<!--[0-->${removed}`);
  });

  it('reuses PrintPlan element records without leaking attributes, classes, or styles across rows', () => {
    const row = createViewTemplate([['li', ['data-base', '1'], '']], [0]);
    const writes = (values: readonly unknown[], made: ServerView) => {
      const record = made.e(0);
      setClassAttribute(record, values[0]);
      setAttributeValue(record, 'id', values[1]);
      setAttributeValue(record, 'data-x', values[2]);
      setStyleValue(record, values[3]);
      made.t(1, textValue(values[4]));
    };
    const mounted: RenderProgram = {
      mount(values) {
        const made = cloneView(row);
        writes(values, made);
        return { nodes: [made as unknown as Node], update(next) { writes(next, made); }, dispose() {} };
      },
    };
    const written: RenderProgram = {
      ...mounted,
      print: {
        template: row,
        values: [0, 1, 2, 3, 4],
        fill: writes,
        cuts: [0, 1],
        write(values, statics, text, element, markers) {
          const record = element(0);
          setClassAttribute(record, values[0]);
          setAttributeValue(record, 'id', values[1]);
          setAttributeValue(record, 'data-x', values[2]);
          setStyleValue(record, values[3]);
          return record.openTag(markers) + statics[1] + text(values[4]) + statics[2];
        },
      },
    };
    const rows = [
      ['active', 'r1', 'yes', { color: 'red' }, 'one'],
      [null, null, null, null, 'two'],
      ['other', 'r3', null, 'margin:0', 'three'],
    ];
    const run = (program: RenderProgram, markers: boolean) => render(markers, () => {
      const made = view([['ul', 0, '']]);
      const list = viewSlot(null, made, 1, [], { id: 'list', entity: undefined, batch: null }, true)!;
      list.write(rows.map((entry, index) => createKeyedRenderValue(program, entry, index)));
      return made as unknown as ServerNode;
    });
    for (const markers of [false, true]) {
      expect(run(written, markers)).toBe(run(mounted, markers));
    }
    expect(run(written, false)).toBe(
      '<ul>'
      + '<li class="active" style="color: red" data-base="1" id="r1" data-x="yes">one</li>'
      + '<li data-base="1">two</li>'
      + '<li class="other" style="margin:0" data-base="1" id="r3">three</li>'
      + '</ul>',
    );
  });

  it('matches mounted HTML across classTag values in HTML and SVG namespaces', () => {
    const classValues: unknown[] = ['', '   ', null, undefined, false, true, 'danger', 'a "b" & c', 42];
    const runCase = (namespace: 'html' | 'svg', tag: string) => {
      const row = createViewTemplate([[tag, 0, '']], [0]);
      const writes = (values: readonly unknown[], made: ServerView) => {
        setClassAttribute(made.e(0), values[0]);
        made.t(1, textValue(values[1]));
      };
      const mounted: RenderProgram = {
        mount(values) {
          const made = cloneView(row, namespace);
          writes(values, made);
          return { nodes: [made as unknown as Node], update(next) { writes(next, made); }, dispose() {} };
        },
      };
      const written: RenderProgram = {
        ...mounted,
        print: {
          template: row,
          values: [0, 1],
          fill: writes,
          cuts: [0, 1],
          write(values, statics, text, _element, _markers, classTag) {
            return classTag!(0, values[0], 1) + text(values[1]) + statics[2];
          },
        },
      };
      const run = (program: RenderProgram, markers: boolean) => render(markers, () => {
        const made = view([[namespace === 'svg' ? 'svg' : 'ul', 0, '']]);
        const list = viewSlot(null, made, 1, [], { id: 'list', entity: undefined, batch: null }, true)!;
        list.write(classValues.map((value, index) => createKeyedRenderValue(program, [value, index], index)));
        return made as unknown as ServerNode;
      });
      for (const markers of [false, true]) {
        expect(run(written, markers)).toBe(run(mounted, markers));
      }
    };
    runCase('html', 'li');
    runCase('svg', 'g');
  });

  it('alternates cached empty and escaped classTag values across marked and plain row lists', () => {
    const row = createViewTemplate([['tr', 0, ['td', 0, '']]], [0]);
    const writes = (values: readonly unknown[], made: ServerView) => {
      setClassAttribute(made.e(0), values[0]);
      made.t(2, textValue(values[1]));
    };
    const mounted: RenderProgram = {
      mount(values) {
        const made = cloneView(row);
        writes(values, made);
        return { nodes: [made as unknown as Node], update(next) { writes(next, made); }, dispose() {} };
      },
    };
    const written: RenderProgram = {
      ...mounted,
      print: {
        template: row,
        values: [0, 1],
        fill: writes,
        cuts: [0, 2],
        write(values, statics, text, _element, _markers, classTag) {
          return `${classTag!(0, values[0], 1)}${text(values[1])}${statics[2]}`;
        },
      },
    };
    const rows: unknown[] = ['', 'danger', null, 'a & "b" <c>', false, '   ', 'ok'];
    const run = (program: RenderProgram, markers: boolean) => render(markers, () => {
      const made = view([['tbody', 0, '']]);
      const list = viewSlot(null, made, 1, [], { id: 'rows', entity: undefined, batch: null }, true)!;
      list.write(rows.map((value, index) => createKeyedRenderValue(program, [value, `<${index}>`], index)));
      return made as unknown as ServerNode;
    });
    for (const markers of [false, true]) {
      expect(run(written, markers)).toBe(run(mounted, markers));
    }
    expect(run(written, false)).toBe(
      '<tbody>'
      + '<tr><td>&lt;0&gt;</td></tr>'
      + '<tr class="danger"><td>&lt;1&gt;</td></tr>'
      + '<tr><td>&lt;2&gt;</td></tr>'
      + '<tr class="a &amp; &quot;b&quot; &lt;c&gt;"><td>&lt;3&gt;</td></tr>'
      + '<tr><td>&lt;4&gt;</td></tr>'
      + '<tr><td>&lt;5&gt;</td></tr>'
      + '<tr class="ok"><td>&lt;6&gt;</td></tr>'
      + '</tbody>',
    );
  });

  it('activates lazy route and data runtimes on first access during synchronous renderToString', () => {
    const seenData = new Set<object>();
    const Page = defineComponent(() => {
      seenData.add(getActiveDataRuntime());
      const made = cloneView(createViewTemplate([['p', 0, '']]));
      made.t(1, route.pathname);
      return made as unknown as Node;
    }, './lazy-test.tsx#Page');
    expect(renderToString(Page as never, { url: '/first?x=1' })).toBe('<p>/first</p>');
    expect(renderToString(Page as never, { url: '/second' })).toBe('<p>/second</p>');
    expect(seenData.size).toBe(2);
  });

  it('prints flat-buffered lists identically to mounted lists across plain, marked, element records, and sparse holes', () => {
    const row = createViewTemplate([['tr', 0, ['td', 0, ''], ['td', 0, '']]], [0, 1]);
    const writes = (values: readonly unknown[], made: ServerView) => {
      setClassAttribute(made.e(0), values[1]);
      setAttributeValue(made.e(1), 'data-id', values[0]);
      made.t(2, textValue(values[0]));
      made.t(4, textValue(values[2]));
    };
    const mounted: RenderProgram = {
      mount(values) {
        const made = cloneView(row);
        writes(values, made);
        return { nodes: [made as unknown as Node], update(next) { writes(next, made); }, dispose() {} };
      },
    };
    const written: RenderProgram = {
      ...mounted,
      print: {
        template: row,
        values: [0, 1, 2],
        fill: writes,
        cuts: [0, 1, 2, 4],
        write(values, statics, text, element, markers, _classTag, o = 0) {
          const r0 = element(0);
          setClassAttribute(r0, values[o + 1]);
          const r1 = element(1);
          setAttributeValue(r1, 'data-id', values[o]);
          return `${r0.openTag(markers)}${statics[1]}${r1.openTag(markers)}${statics[2]}${text(values[o])}${statics[3]}${text(values[o + 2])}${statics[4]}`;
        },
      },
    };
    const capture = (buf: unknown[], o: number, item: { id: number; cls: string; label: string } | undefined, index: number) => {
      buf[o] = item === undefined ? index : item.id;
      buf[o + 1] = item === undefined ? '' : item.cls;
      buf[o + 2] = item === undefined ? 'hole' : item.label;
    };
    // eslint-disable-next-line no-sparse-arrays
    const sparse = [{ id: 1, cls: 'a', label: '<one>' }, , { id: 3, cls: '', label: 'three' }] as ({ id: number; cls: string; label: string } | undefined)[];
    for (const isFrom of [false, true]) {
      for (const markers of [false, true]) {
        const flatHtml = render(markers, () => {
          const made = view([['tbody', 0, '']]);
          const list = viewSlot(null, made, 1, [], { id: 'rows', entity: undefined, batch: null }, true)!;
          list.write(createPrintedList(sparse, isFrom, written, 3, 0, capture));
          return made as unknown as ServerNode;
        });
        const mountedHtml = render(markers, () => {
          const made = view([['tbody', 0, '']]);
          const list = viewSlot(null, made, 1, [], { id: 'rows', entity: undefined, batch: null }, true)!;
          list.write(createPrintedList(sparse, isFrom, mounted, 3, 0, capture));
          return made as unknown as ServerNode;
        });
        expect(flatHtml).toBe(mountedHtml);
      }
    }
  });

  it('bails out mid-list on non-primitive values or object keys without re-evaluating earlier rows', () => {
    const row = createViewTemplate([['li', 0, '']]);
    const inner = createViewTemplate([['b', 0, '']]);
    const innerProgram: RenderProgram = {
      mount(values) {
        const made = cloneView(inner);
        made.t(1, textValue(values[0]));
        return { nodes: [made as unknown as Node], update(next) { made.t(1, textValue(next[0])); }, dispose() {} };
      },
    };
    const written: RenderProgram = {
      mount(values) {
        const made = cloneView(row);
        const slot = viewSlot(null, made, 1, values[1], { id: 'item', entity: undefined, batch: null }, false);
        slot?.write(values[1]);
        return { nodes: [made as unknown as Node], update() {}, dispose() { slot?.dispose(); } };
      },
      print: {
        template: row,
        values: [1],
        fill(values, made) { made.t(1, textValue(values[1])); },
        cuts: [1],
        write(values, statics, text, _element, _markers, _classTag, o = 0) {
          return `${statics[0]}${text(values[o + 1])}${statics[1]}`;
        },
      },
    };
    const calls = [0, 0, 0, 0];
    // eslint-disable-next-line no-sparse-arrays
    const items = ['a', 'b', , 'c'];
    const html = render(false, () => {
      const made = view([['ul', 0, '']]);
      const list = viewSlot(null, made, 1, [], { id: 'list', entity: undefined, batch: null }, true)!;
      list.write(createPrintedList(items, false, written, 2, 0, (buf, o, item, index) => {
        calls[index]!++;
        buf[o] = index === 1 ? { objKey: 1 } : index;
        buf[o + 1] = index === 3 ? createRenderValue(innerProgram, [item]) : item;
      }));
      return made as unknown as ServerNode;
    });
    expect(calls).toEqual([1, 1, 0, 1]);
    expect(html).toBe('<ul><li>a</li><li>b</li><li><b>c</b></li></ul>');
  });

  it('falls back cleanly for Sets, custom map, custom iterator, updates, textContent, and streaming', () => {
    const row = createViewTemplate([['li', 0, '']]);
    const written: RenderProgram = {
      mount(values) {
        const made = cloneView(row);
        made.t(1, textValue(values[0]));
        return { nodes: [made as unknown as Node], update(next) { made.t(1, textValue(next[0])); }, dispose() {} };
      },
      print: {
        template: row,
        values: [0],
        fill(values, made) { made.t(1, textValue(values[0])); },
        cuts: [1],
        write(values, statics, text, _element, _markers, _classTag, o = 0) {
          return `${statics[0]}${text(values[o])}${statics[1]}`;
        },
      },
    };
    const capture = (buf: unknown[], o: number, item: string) => {
      buf[o] = item;
    };

    // Set via Array.from fallback + custom iterator + custom map.
    const setHtml = render(false, () => {
      const made = view([['ul', 0, '']]);
      const list = viewSlot(null, made, 1, [], { id: 's', entity: undefined, batch: null }, true)!;
      list.write(createPrintedList(new Set(['x', 'y']), true, written, 1, 0, capture));
      return made as unknown as ServerNode;
    });
    expect(setHtml).toBe('<ul><li>x</li><li>y</li></ul>');

    const customIter = ['p', 'q'];
    (customIter as unknown as { [Symbol.iterator]: () => Iterator<string> })[Symbol.iterator] = function* () {
      yield 'custom';
    };
    const iterHtml = render(false, () => {
      const made = view([['ul', 0, '']]);
      const list = viewSlot(null, made, 1, [], { id: 'i', entity: undefined, batch: null }, true)!;
      list.write(createPrintedList(customIter, true, written, 1, 0, capture));
      return made as unknown as ServerNode;
    });
    expect(iterHtml).toBe('<ul><li>custom</li></ul>');

    const customMap = ['a'];
    (customMap as unknown as { map: () => unknown[] }).map = () => [createKeyedRenderValue(written, ['override'], 0)];
    const mapHtml = render(false, () => {
      const made = view([['ul', 0, '']]);
      const list = viewSlot(null, made, 1, [], { id: 'm', entity: undefined, batch: null }, true)!;
      list.write(createPrintedList(customMap, false, written, 1, 0, capture));
      return made as unknown as ServerNode;
    });
    expect(mapHtml).toBe('<ul><li>override</li></ul>');

    // Update transitions (flatRows -> flatRows -> primitive), textContent, and streamParts.
    const updatesAndStream = render(true, () => {
      const made = view([['ul', 0, '']]);
      const list = viewSlot(null, made, 1, [], { id: 'u', entity: undefined, batch: null }, true)!;
      list.write(createPrintedList(['one', 'two'], false, written, 1, 0, capture));
      expect((made as unknown as ServerNode).textContent).toBe('onetwo');
      const topParts = (made as unknown as { streamParts(): StreamNode[] }).streamParts();
      expect(topParts).toHaveLength(1);
      const rowParts = topParts[0]!.streamParts!();
      expect(rowParts).toHaveLength(2);
      expect(rowParts.map((part) => part.toString(false, false))).toEqual(['<li>one</li>', '<li>two</li>']);
      list.write(createPrintedList(['two', 'three'], false, written, 1, 0, capture));
      expect((made as unknown as ServerNode).textContent).toBe('twothree');
      list.write('cleared');
      expect((made as unknown as ServerNode).textContent).toBe('cleared');
      list.write(createPrintedList(['again'], false, written, 1, 0, capture));
      return made as unknown as ServerNode;
    });
    expect(updatesAndStream).toContain('<li>again</li>');
  });

  it('writes a static leaf component view in place without trailing empty text markers', () => {
    const leafTpl = createViewTemplate([['td', ['class', 'cell'], '']]);
    const renderLeaf = (marked: boolean) => render(marked, () => {
      const row = view([['tr', 0, '']]);
      const cell = cloneView(leafTpl);
      cell.t(1, '#1');
      viewLeaf(row, 1, cell);
      expect((row as unknown as ServerNode).textContent).toBe('#1');
      const topParts = (row as unknown as { streamParts(): StreamNode[] }).streamParts();
      expect(topParts).toHaveLength(1);
      if (marked) {
        const children = topParts[0]!.streamParts!();
        expect(children).toHaveLength(1);
        expect(children[0]!.toString(false, false)).toBe('<td class="cell">#1</td>');
      }
      return row as unknown as ServerNode;
    });
    expect(renderLeaf(false)).toBe('<tr><td class="cell">#1</td></tr>');
    expect(renderLeaf(true)).toBe('<!--[0--><tr><!--[1--><td class="cell">#1</td></tr>');
  });

  it('prints flat-buffered viewRowList rows identically to mounted views across plain, marked, sparse, bailout, and streaming', () => {
    const rowTpl = createViewTemplate([['tr', 0, ['td', 0, '']]], [0]);
    const print = {
      template: rowTpl,
      values: [0, 1],
      fill(values: readonly unknown[], made: ServerView) {
        setClassAttribute(made.e(0), values[0]);
        made.t(2, textValue(values[1]));
      },
      cuts: [0, 2],
      write(
        values: readonly unknown[],
        statics: readonly string[],
        text: (value: unknown) => string,
        _element: (k: number) => unknown,
        _markers: boolean,
        classTag: (k: number, value: unknown, next: number) => string,
        o = 0,
      ) {
        return `${classTag(0, values[o], 1)}${text(values[o + 1])}${statics[2]}`;
      },
    };
    const owner = { id: 'rows', entity: undefined, batch: null };
    const create = (item: unknown) => {
      const r = item as { id: number; cls: string; label: unknown };
      const made = cloneView(rowTpl);
      setClassAttribute(made.e(0), r.cls);
      const slot = viewSlot(null, made, 2, r.label, owner, true);
      slot?.write(r.label);
      return { node: made as unknown as ChildNode, update() {}, dispose() { slot?.dispose(); } };
    };
    const capture = (buf: unknown[], o: number, item: unknown) => {
      const r = item as { cls: string; label: unknown };
      buf[o] = r.cls;
      buf[o + 1] = r.label;
    };

    const items = [
      { id: 1, cls: 'active', label: 'one' },
      { id: 2, cls: '', label: '<two>' },
    ];
    const runPrinted = (marked: boolean, data: unknown[]) => render(marked, () => {
      const tbody = view([['tbody', 0, '']]);
      const list = viewRowList(tbody, 1, owner, (item) => (item as { id: number }).id, create, null, print, 2, capture);
      list.map(data);
      return tbody as unknown as ServerNode;
    });
    const runMounted = (marked: boolean, data: unknown[]) => render(marked, () => {
      const tbody = view([['tbody', 0, '']]);
      const list = viewRowList(tbody, 1, owner, (item) => (item as { id: number }).id, create, null);
      list.map(data);
      return tbody as unknown as ServerNode;
    });

    expect(runPrinted(false, items)).toBe(runMounted(false, items));
    expect(runPrinted(true, items)).toBe(runMounted(true, items));
    expect(runPrinted(true, items)).toBe('<!--[0^--><tbody><!--[1r0:0--><tr class="active"><td>one</td></tr><!--[1r1:0--><tr><td>&lt;two&gt;</td></tr></tbody>');

    // Sparse array keeps original array index in marked creation IDs.
    // eslint-disable-next-line no-sparse-arrays
    const sparse = [{ id: 1, cls: 'a', label: 'x' }, , { id: 3, cls: 'b', label: 'z' }];
    expect(runPrinted(true, sparse)).toBe(runMounted(true, sparse));

    // Non-primitive value bails out cleanly to mounted viewRowList.
    const innerTpl = createViewTemplate([['b', 0, 'hi']]);
    const nonPrim = [{ id: 1, cls: 'a', label: createRenderValue({ mount: () => ({ nodes: [cloneView(innerTpl) as unknown as Node], update() {}, dispose() {} }) }, []) }];
    expect(runPrinted(false, nonPrim)).toBe('<tbody><tr class="a"><td><b>hi</b></td></tr></tbody>');

    // textContent and streamParts materialize rows on demand.
    render(true, () => {
      const tbody = view([['tbody', 0, '']]);
      const list = viewRowList(tbody, 1, owner, (item) => (item as { id: number }).id, create, null, print, 2, capture);
      list.map(items);
      expect((tbody as unknown as ServerNode).textContent).toBe('one<two>');
      const top = (tbody as unknown as { streamParts(): StreamNode[] }).streamParts();
      expect(top).toHaveLength(1);
      const parts = top[0]!.streamParts!();
      expect(parts.map((p) => p.toString(false, false))).toEqual(['<tr class="active"><td>one</td></tr>', '<tr><td>&lt;two&gt;</td></tr>']);
      return tbody as unknown as ServerNode;
    });
  });

  it('escapes HTML text and attributes cleanly across empty, clean, leading, trailing, and consecutive specials', async () => {
    const { escapeHtml, escapeAttribute } = await import('../src/element-record');
    expect(escapeHtml('')).toBe('');
    expect(escapeHtml('plain text 123')).toBe('plain text 123');
    expect(escapeHtml('<script>alert("a&b")</script>')).toBe('&lt;script&gt;alert("a&amp;b")&lt;/script&gt;');
    expect(escapeHtml('&&<<>>')).toBe('&amp;&amp;&lt;&lt;&gt;&gt;');
    expect(escapeHtml('x>')).toBe('x&gt;');
    expect(escapeHtml('&x')).toBe('&amp;x');
    expect(escapeAttribute('')).toBe('');
    expect(escapeAttribute('clean-attr')).toBe('clean-attr');
    expect(escapeAttribute('"a&<b>"')).toBe('&quot;a&amp;&lt;b&gt;&quot;');
    expect(escapeAttribute('""&&')).toBe('&quot;&quot;&amp;&amp;');
  });

  it('escapes JSON for script tags identically across clean and special payloads', async () => {
    const { escapeJsonForScriptTag } = await import('../src/json-script');
    expect(escapeJsonForScriptTag('')).toBe('');
    expect(escapeJsonForScriptTag('{"id":1,"title":"clean"}')).toBe('{"id":1,"title":"clean"}');
    expect(escapeJsonForScriptTag('{"html":"</script>&<>"}')).toBe('{"html":"\\u003c/script\\u003e\\u0026\\u003c\\u003e"}');
    expect(escapeJsonForScriptTag('<>&')).toBe('\\u003c\\u003e\\u0026');
  });

  it('settles dependent async chains and staggered derivations without re-evaluating settled ancestors', async () => {
    const { compileFixture } = await import('./parity-harness');
    const { render: renderApp } = await import('../src/render');
    const { serverModule } = await compileFixture('text-advance-waterfall', `
      import { $read } from '@auwla/data';
      function microStep(level: number, prev: number) {
        return Promise.resolve(prev * 3 + level);
      }
      function timedStep(level: number, prev: number) {
        return new Promise<number>((resolve) => setTimeout(() => resolve(prev * 3 + level), 1));
      }
      function MicroChain({ level, depth, prev }: { level: number; depth: number; prev: number }) {
        const value = $read(microStep(level, prev));
        return (
          <section data-level={level}>
            <span>{'L' + level + '=' + value}</span>
            {level < depth && <MicroChain level={level + 1} depth={depth} prev={value} />}
          </section>
        );
      }
      function TimedChain({ level, depth, prev }: { level: number; depth: number; prev: number }) {
        const value = $read(timedStep(level, prev));
        return (
          <section data-level={level}>
            <span>{'L' + level + '=' + value}</span>
            {level < depth && <TimedChain level={level + 1} depth={depth} prev={value} />}
          </section>
        );
      }
      export function MicroWaterfallApp() {
        return <main><MicroChain level={1} depth={4} prev={1} /></main>;
      }
      export function TimedWaterfallApp() {
        return <main><TimedChain level={1} depth={4} prev={1} /></main>;
      }
      function delayed(val: string, ms: number) {
        return new Promise<string>((resolve) => setTimeout(() => resolve(val), ms));
      }
      export function StaggeredApp() {
        const fast = $read(delayed('fast', 1));
        const slow = $read(delayed('slow', 15));
        const a = 'A:' + fast;
        const b = 'B:' + slow;
        return <div><p>{a}</p><p>{b}</p></div>;
      }
    `);

    const microRes = await renderApp(serverModule.MicroWaterfallApp, { mode: 'resolve', markers: true, text: true });
    expect(microRes.html.replace(/<!--.*?-->/g, '')).toBe(
      '<main><section data-level="1"><span>L1=4</span><section data-level="2"><span>L2=14</span>'
      + '<section data-level="3"><span>L3=45</span><section data-level="4"><span>L4=139</span></section></section></section></section></main>',
    );

    const textRes = await renderApp(serverModule.TimedWaterfallApp, { mode: 'resolve', markers: true, text: true });
    const viewRes = await renderApp(serverModule.TimedWaterfallApp, { mode: 'resolve', markers: true, text: false });
    expect(textRes.html.replace(/<!--.*?-->/g, '')).toBe(viewRes.html.replace(/<!--.*?-->/g, ''));

    const stagText = await renderApp(serverModule.StaggeredApp, { mode: 'resolve', markers: true, text: true });
    const stagView = await renderApp(serverModule.StaggeredApp, { mode: 'resolve', markers: true, text: false });
    expect(stagText.html).toContain('<p>A:fast</p><p>B:slow</p>');
    expect(stagText.html.replace(/<!--.*?-->/g, '')).toBe(stagView.html.replace(/<!--.*?-->/g, ''));
  });

  it('uses guarded createPrintedList for unresolved external lists beside $read waterfalls and falls back cleanly', async () => {
    const { compileModules } = await import('@auwla/compiler');
    const dataMod = await import('@auwla/data');
    const dataInternal = await import('@auwla/data/internal');
    const runtimeServer = await import('@auwla/runtime/server');
    const { render: renderApp } = await import('../src/render');

    const source = `
      import { $read } from '@auwla/data';
      import { ROWS, step } from './external-data';
      function Chain({ level, depth, prev }: { level: number; depth: number; prev: number }) {
        const value = $read(step(level, prev));
        return <section><span>{'L' + level + '=' + value}</span>{level < depth && <Chain level={level + 1} depth={depth} prev={value} />}</section>;
      }
      export function Page() {
        return <div class="page"><ul>{ROWS.map(r => <li key={r.id}><span>{'#' + r.id}</span><em>{r.label}</em></li>)}</ul><Chain level={1} depth={3} prev={1} /></div>;
      }
    `;
    const compiled = compileModules(
      { './Page.tsx': source },
      { entries: ['./Page.tsx'], routedEnvironment: 'server', runtimePath: '@auwla/runtime', resolveImport: () => false },
    )['./Page.tsx']!;

    expect(compiled).toContain('plainSourceArray');
    expect(compiled).toContain('createPrintedList');

    const body = compiled
      .replace(/^import [^\n]+$/gm, '')
      .replace(/export function /g, 'function ')
      + '\nreturn { Page };';
    const makeApp = (rows: unknown, stepFn: (level: number, prev: number) => Promise<number>) =>
      new Function('_MD', '_data', '$read', 'ROWS', 'step', body)(
        runtimeServer, dataInternal, dataMod.$read, rows, stepFn,
      ) as { Page: ServerComponent };

    const plainRows = [
      { id: 1, label: 'Alpha <1>' },
      { id: 2, label: 'Beta & Co' },
    ];
    const microStep = (level: number, prev: number) => Promise.resolve(prev * 5 + level);
    const timedStep = (level: number, prev: number) =>
      new Promise<number>((resolve) => setTimeout(() => resolve(prev * 5 + level), 1));
    const microApp = makeApp(plainRows, microStep);
    const timedApp = makeApp(plainRows, timedStep);

    // Text fast path matches mounted view tier and remains isolated across 32 concurrent renders.
    const expectedHtml = (await renderApp(timedApp.Page, { mode: 'resolve', markers: true, text: false })).html.replace(/<!--.*?-->/g, '');
    const concurrent = await Promise.all(
      Array.from({ length: 32 }, () => renderApp(microApp.Page, { mode: 'resolve', markers: true, text: true })),
    );
    for (const result of concurrent) {
      expect(result.html.replace(/<!--.*?-->/g, '')).toBe(expectedHtml);
    }
    expect(expectedHtml).toContain('<li><span>#1</span><em>Alpha &lt;1&gt;</em></li>');
    expect(expectedHtml).toContain('<span>L3=163</span>');

    // Fallback: custom `.map` object must still invoke its custom `.map` method.
    let customMapCalled = false;
    const customList = {
      map(fn: (item: { id: number; label: string }) => unknown) {
        customMapCalled = true;
        return [{ id: 9, label: 'Custom' }].map(fn);
      },
    };
    const customApp = makeApp(customList, microStep);
    const customRes = await renderApp(customApp.Page, { mode: 'resolve', markers: true, text: true });
    expect(customMapCalled).toBe(true);
    expect(customRes.html.replace(/<!--.*?-->/g, '')).toContain('<li><span>#9</span><em>Custom</em></li>');
  });

  it('matches mounted HTML across single-attribute classTag fast paths (HTML, boolean, ARIA, SVG, static attrs) and folded static cuts', async () => {
    const { compileModules } = await import('@auwla/compiler');
    const runtimeServer = await import('@auwla/runtime/server');
    const { render: renderApp } = await import('../src/render');

    const source = `
      import { ITEMS } from './external-data';
      export function Page() {
        return (
          <div>
            <ul class="static-folded">
              {ITEMS.map((item) => (
                <li key={item.id} class="row" data-kind="static">
                  <span>{item.label}</span>
                  <hr class="sep" />
                </li>
              ))}
            </ul>
            <ul class="attr-fast">
              {ITEMS.map((item) => (
                <li key={item.id} class="card" data-id={item.dataId}>
                  <button class="btn" disabled={item.disabled}>{item.label}</button>
                  <button aria-pressed={item.pressed}>Toggle</button>
                  <a class="link" href={item.href}>Go</a>
                </li>
              ))}
            </ul>
            <svg viewBox="0 0 10 10">
              {ITEMS.map((item) => (
                <g key={item.id} class="node" aria-pressed={item.pressed}>
                  <svg viewBox={item.vb}><text>{item.label}</text></svg>
                </g>
              ))}
            </svg>
            <section class="text-plan">
              <a class="top-link" href={ITEMS[0].href}>{ITEMS[0].label}</a>
              <button disabled={ITEMS[0].disabled}>Top</button>
              <button aria-pressed={ITEMS[0].pressed}>TopAria</button>
            </section>
            <form onSubmit={() => {}}>
              <button type="submit">Send</button>
            </form>
          </div>
        );
      }
    `;
    const compiled = compileModules(
      { './AttrPage.tsx': source },
      { entries: ['./AttrPage.tsx'], routedEnvironment: 'server', runtimePath: '@auwla/runtime', resolveImport: () => false },
    )['./AttrPage.tsx']!;

    const body = compiled
      .replace(/^import [^\n]+$/gm, '')
      .replace(/export function /g, 'function ')
      + '\nreturn { Page };';

    const items = [
      { id: 1, label: 'Num & clean', dataId: 42, disabled: true, pressed: true, href: '/items/1', vb: '0 0 10 10' },
      { id: 2, label: 'False / empty', dataId: 0, disabled: false, pressed: false, href: '', vb: '' },
      { id: 3, label: 'Null / undef', dataId: null, disabled: undefined, pressed: undefined, href: null, vb: null },
      { id: 4, label: 'Escaped', dataId: 'a & "b" <c>', disabled: '', pressed: 'mixed', href: '/q?a=1&b="2"', vb: '0 0 20 "30"' },
    ];
    const App = new Function('_MD', 'ITEMS', body)(runtimeServer, items) as { Page: ServerComponent };

    for (const markers of [false, true]) {
      const mounted = await renderApp(App.Page, { mode: 'resolve', markers, text: false });
      const text = await renderApp(App.Page, { mode: 'resolve', markers, text: true });
      if (!markers) {
        expect(text.html).toBe(mounted.html);
        expect(text.html).toContain('<form>');
      } else {
        expect(text.html.replace(/<!--.*?-->/g, '')).toBe(mounted.html.replace(/<!--.*?-->/g, ''));
        expect(text.html).toContain('<form method="dialog">');
        expect(mounted.html).toContain('<form method="dialog">');
      }
    }
  });

  it('isolates cached attrTag plans when structurally identical templates bind different attributes', async () => {
    const { compileModules } = await import('@auwla/compiler');
    const runtimeServer = await import('@auwla/runtime/server');
    const { render: renderApp } = await import('../src/render');

    const source = `
      import { ITEMS } from './external-data';
      function HrefLink({ value, label }: { value: string; label: string }) {
        return <a href={value}>{label}</a>;
      }
      function TitleLink({ value, label }: { value: string; label: string }) {
        return <a title={value}>{label}</a>;
      }
      export function Page() {
        return (
          <div>
            <ul class="hrefs">
              {ITEMS.map((item) => (
                <li key={item.id}><a href={item.href}>{item.label}</a></li>
              ))}
            </ul>
            <ul class="titles">
              {ITEMS.map((item) => (
                <li key={item.id}><a title={item.title}>{item.label}</a></li>
              ))}
            </ul>
            <section class="components">
              <HrefLink value={ITEMS[0].href} label={ITEMS[0].label} />
              <TitleLink value={ITEMS[0].title} label={ITEMS[0].label} />
            </section>
          </div>
        );
      }
    `;
    const compiled = compileModules(
      { './SharedAttrPage.tsx': source },
      { entries: ['./SharedAttrPage.tsx'], routedEnvironment: 'server', runtimePath: '@auwla/runtime', resolveImport: () => false },
    )['./SharedAttrPage.tsx']!;

    const body = compiled
      .replace(/^import [^\n]+$/gm, '')
      .replace(/export function /g, 'function ')
      + '\nreturn { Page };';

    const items = [
      { id: 1, href: '/first', title: 'first title', label: 'First' },
      { id: 2, href: '/second', title: 'second title', label: 'Second' },
    ];
    const App = new Function('_MD', 'ITEMS', body)(runtimeServer, items) as { Page: ServerComponent };

    for (const markers of [false, true]) {
      const mounted = await renderApp(App.Page, { mode: 'resolve', markers, text: false });
      const text = await renderApp(App.Page, { mode: 'resolve', markers, text: true });
      const expectedVisible =
        '<div>'
        + '<ul class="hrefs"><li><a href="/first">First</a></li><li><a href="/second">Second</a></li></ul>'
        + '<ul class="titles"><li><a title="first title">First</a></li><li><a title="second title">Second</a></li></ul>'
        + '<section class="components"><a href="/first">First</a><a title="first title">First</a></section>'
        + '</div>';
      expect(mounted.html.replace(/<!--.*?-->/g, '')).toBe(expectedVisible);
      expect(text.html.replace(/<!--.*?-->/g, '')).toBe(expectedVisible);
    }
  });

  it('writes true and false in an opening tag as the browser does: a word where HTML has one', () => {
    const written = (attribute: string, value: boolean, namespace = HTML_NAMESPACE) =>
      writeAttrTag(buildAttrTagPlan('p', namespace, [], attribute, ''), value);

    expect(written('spellcheck', false)).toBe('<p spellcheck="false">');
    expect(written('translate', false)).toBe('<p translate="no">');
    expect(written('translate', true)).toBe('<p translate="yes">');
    expect(written('aria-hidden', false)).toBe('<p aria-hidden="false">');
    expect(written('hidden', true)).toBe('<p hidden>');
    expect(written('hidden', false)).toBe('<p>');
    expect(written('hidden', true, SVG_NAMESPACE)).toBe('<p hidden="true">');
  });

  it('renders self-recursive leaf row components identically across mounted and text SSR tiers', async () => {
    const { compileModules } = await import('@auwla/compiler');
    const runtimeServer = await import('@auwla/runtime/server');
    const { render: renderApp } = await import('../src/render');

    const source = `
      import { NODES } from './external-data';
      interface TreeNode { id: number; label: string; children: TreeNode[]; }
      function CondTree({ node, depth }: { node: TreeNode; depth: number }) {
        return (
          <li data-id={node.id} data-depth={depth} class={node.children.length === 0 ? 'leaf' : 'container'}>
            <span>{node.label}</span>
            {node.children.length > 0 && <ul>{node.children.map((n) => <CondTree key={n.id} node={n} depth={depth + 1} />)}</ul>}
          </li>
        );
      }
      function DirectTree({ node }: { node: TreeNode }) {
        return (
          <li data-id={node.id}>
            <span>{node.label}</span>
            <ul>{node.children.map((n) => <DirectTree key={n.id} node={n} />)}</ul>
          </li>
        );
      }
      export function Page() {
        return (
          <div>
            <ul class="cond">{NODES.map((n) => <CondTree key={n.id} node={n} depth={0} />)}</ul>
            <ul class="direct">{NODES.map((n) => <DirectTree key={n.id} node={n} />)}</ul>
          </div>
        );
      }
    `;
    const compiled = compileModules(
      { './RecursiveTreePage.tsx': source },
      { entries: ['./RecursiveTreePage.tsx'], routedEnvironment: 'server', runtimePath: '@auwla/runtime', resolveImport: () => false },
    )['./RecursiveTreePage.tsx']!;
    expect(compiled).toContain('_CondTree_row');
    expect(compiled).toContain('_DirectTree_row');

    const body = compiled
      .replace(/^import [^\n]+$/gm, '')
      .replace(/export function /g, 'function ')
      + '\nreturn { Page };';
    const nodes = [
      { id: 1, label: 'root', children: [{ id: 2, label: 'a', children: [] }, { id: 3, label: 'b', children: [{ id: 4, label: 'c', children: [] }] }] },
      { id: 5, label: 'leaf', children: [] },
    ];
    const App = new Function('_MD', 'NODES', body)(runtimeServer, nodes) as { Page: ServerComponent };

    for (const markers of [false, true]) {
      const mounted = await renderApp(App.Page, { mode: 'resolve', markers, text: false });
      const text = await renderApp(App.Page, { mode: 'resolve', markers, text: true });
      if (!markers) {
        expect(text.html).toBe(mounted.html);
      } else {
        expect(text.html.replace(/<!--.*?-->/g, '')).toBe(mounted.html.replace(/<!--.*?-->/g, ''));
      }
      expect(text.html).toContain('data-depth="2"');
      expect(text.html).toContain('class="container"');
      expect(text.html).toContain('class="leaf"');
    }
  });

  it('disposes transient child $fetch sources on mid-render branch unmount during text SSR', async () => {
    const { compileModules } = await import('@auwla/compiler');
    const runtimeServer = await import('@auwla/runtime/server');
    const dataMod = await import('@auwla/data');
    const dataInternal = await import('@auwla/data/internal');
    const { render: renderApp } = await import('../src/render');

    const source = `
      import { $fetch, $track } from '@auwla/data';
      function SlowChild() {
        const never = $fetch<string>('/api/never');
        return <p>{never}</p>;
      }
      export function Page() {
        const flag = $fetch<{ show: boolean }>('/api/flag');
        const show = $track(flag).pending ? true : flag.show;
        return <main>{show ? <SlowChild /> : <span>done</span>}</main>;
      }
    `;
    const compiled = compileModules(
      { './TransientUnmount.tsx': source },
      { entries: ['./TransientUnmount.tsx'], routedEnvironment: 'server', runtimePath: '@auwla/runtime', resolveImport: () => false },
    )['./TransientUnmount.tsx']!;
    const body = compiled
      .replace(/^import [^\n]+$/gm, '')
      .replace(/export function /g, 'function ')
      + '\nreturn { Page };';
    const App = new Function('_MD', '_data', '$fetch', '$track', body)(
      runtimeServer,
      dataInternal,
      dataMod.$fetch,
      dataMod.$track,
    ) as { Page: ServerComponent };

    let neverStarted = false;
    let neverAborted = false;
    const customFetch: typeof fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/flag')) {
        return new Promise((resolve) => {
          setTimeout(() => resolve(new Response(JSON.stringify({ show: false }), {
            headers: { 'content-type': 'application/json' },
          })), 5);
        });
      }
      neverStarted = true;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          neverAborted = true;
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    };

    const result = await renderApp(App.Page, {
      mode: 'resolve',
      text: true,
      timeout: 500,
      fetch: customFetch,
    });
    expect(neverStarted).toBe(true);
    expect(result.settlement.status).toBe('complete');
    expect(neverAborted).toBe(true);
    expect(result.html.replace(/<!--.*?-->/g, '')).toBe('<main><span>done</span></main>');
  });

  it('preserves reverse-registration cleanup order when a text SSR component mixes $fetch and $cleanup', async () => {
    const { compileModules } = await import('@auwla/compiler');
    const runtimeServer = await import('@auwla/runtime/server');
    const dataMod = await import('@auwla/data');
    const dataInternal = await import('@auwla/data/internal');
    const { render: renderApp } = await import('../src/render');

    const source = `
      import { $fetch, $track } from '@auwla/data';
      function FetchThenCleanup() {
        const never = $fetch<string>('/api/never-1');
        $cleanup(() => log('cleanup-after'));
        return <p>{never}</p>;
      }
      function InterleavedCleanup() {
        $cleanup(() => log('cleanup-before'));
        const never = $fetch<string>('/api/never-2');
        $cleanup(() => log('cleanup-after'));
        return <p>{never}</p>;
      }
      export function Page1() {
        const flag = $fetch<{ show: boolean }>('/api/flag');
        const show = $track(flag).pending ? true : flag.show;
        return <main>{show ? <FetchThenCleanup /> : <span>done1</span>}</main>;
      }
      export function Page2() {
        const flag = $fetch<{ show: boolean }>('/api/flag');
        const show = $track(flag).pending ? true : flag.show;
        return <main>{show ? <InterleavedCleanup /> : <span>done2</span>}</main>;
      }
    `;
    const compiled = compileModules(
      { './CleanupOrder.tsx': source },
      { entries: ['./CleanupOrder.tsx'], routedEnvironment: 'server', runtimePath: '@auwla/runtime', resolveImport: () => false },
    )['./CleanupOrder.tsx']!;
    const body = compiled
      .replace(/^import [^\n]+$/gm, '')
      .replace(/^export /gm, '')
      + '\nreturn { Page1, Page2 };';

    const events: string[] = [];
    const App = new Function('_MD', '_data', '$fetch', '$track', 'log', body)(
      runtimeServer,
      dataInternal,
      dataMod.$fetch,
      dataMod.$track,
      (e: string) => events.push(e),
    ) as { Page1: ServerComponent; Page2: ServerComponent };

    const makeFetch = (): typeof fetch => (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/flag')) {
        return new Promise((resolve) => {
          setTimeout(() => resolve(new Response(JSON.stringify({ show: false }), {
            headers: { 'content-type': 'application/json' },
          })), 5);
        });
      }
      events.push('fetch-start');
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          events.push('fetch-abort');
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    };

    events.length = 0;
    const r1 = await renderApp(App.Page1, { mode: 'resolve', text: true, timeout: 500, fetch: makeFetch() });
    expect(r1.settlement.status).toBe('complete');
    expect(r1.html.replace(/<!--.*?-->/g, '')).toBe('<main><span>done1</span></main>');
    expect(events).toEqual(['fetch-start', 'cleanup-after', 'fetch-abort']);

    events.length = 0;
    const r2 = await renderApp(App.Page2, { mode: 'resolve', text: true, timeout: 500, fetch: makeFetch() });
    expect(r2.settlement.status).toBe('complete');
    expect(r2.html.replace(/<!--.*?-->/g, '')).toBe('<main><span>done2</span></main>');
    expect(events).toEqual(['fetch-start', 'cleanup-after', 'fetch-abort', 'cleanup-before']);
  });

  it('keeps ViewElement flat-pair attributes consistent across static seeding, mutations, reset, and lazy Map access', async () => {
    const { normalizeAttributePairs, ViewElement } = await import('../src/element-record');
    const htmlPairs = normalizeAttributePairs(['DATA-ID', '1', 'data-id', '2', 'title', 'a&b']);
    expect(htmlPairs).toEqual(['data-id', '2', 'title', 'a&b']);

    const el = new ViewElement('div', undefined, undefined, htmlPairs.slice());
    expect(el.getAttribute('DATA-ID')).toBe('2');
    expect(el.hasAttribute('title')).toBe(true);
    el.setAttribute('DATA-ID', '3');
    el.setAttribute('role', 'region');
    el.removeAttribute('title');
    expect(el.openTag(false)).toBe('<div data-id="3" role="region">');
    // Original pre-normalized static array must not be mutated.
    expect(htmlPairs).toEqual(['data-id', '2', 'title', 'a&b']);

    // Lazy `.attributes` Map stays live for subsequent DOM mutations and reset().
    const map = el.attributes;
    expect(map.get('data-id')).toBe('3');
    expect(map.get('role')).toBe('region');
    el.setAttribute('aria-label', 'box');
    expect(map.get('aria-label')).toBe('box');
    el.removeAttribute('role');
    expect(map.has('role')).toBe(false);
    expect(el.openTag(false)).toBe('<div data-id="3" aria-label="box">');
    el.reset();
    expect(el.openTag(false)).toBe('<div>');
    expect(map.size).toBe(0);

    // SVG namespace preserves attribute case.
    const svgPairs = normalizeAttributePairs(['viewBox', '0 0 10 10'], 'http://www.w3.org/2000/svg');
    const svg = new ViewElement('svg', 'http://www.w3.org/2000/svg', undefined, svgPairs.slice());
    expect(svg.getAttribute('viewBox')).toBe('0 0 10 10');
    expect(svg.getAttribute('viewbox')).toBeNull();
    expect(svg.openTag(false)).toBe('<svg viewBox="0 0 10 10">');
  });

  it('prints homogeneous flat RenderValue arrays in TextView without double-reading getters or double-executing bailed rows', async () => {
    const { compileModules } = await import('@auwla/compiler');
    const runtimeServer = await import('@auwla/runtime/server');
    const { render: renderApp } = await import('../src/render');

    const source = `
      function Leaf({ label }: { label: unknown }) {
        log('leaf:' + String(label));
        return <b>{label}</b>;
      }
      export function PlainPage() {
        const items = getPlain();
        const rows = Array.from(items, (item) => <li key={item.id}>{item.text}</li>);
        return <ul>{rows}</ul>;
      }
      export function BailPage() {
        const items = getBail();
        const rows = Array.from(items, (item) => <li key={item.id}>{item.rich ? <Leaf label={item.label} /> : item.label}</li>);
        return <ul>{rows}</ul>;
      }
      export function DirectRowsPage() {
        return <ul>{getDirect()}</ul>;
      }
    `;
    const compiled = compileModules(
      { './FlatRows.tsx': source },
      { entries: ['./FlatRows.tsx'], routedEnvironment: 'server', runtimePath: '@auwla/runtime', resolveImport: () => false },
    )['./FlatRows.tsx']!;
    const body = compiled
      .replace(/^import [^\n]+$/gm, '')
      .replace(/^export /gm, '')
      + '\nreturn { PlainPage, BailPage, DirectRowsPage };';

    const calls: string[] = [];
    let currentPlain: { id: string; text: unknown }[] = [];
    let currentBail: { id: string; label: string; rich: boolean }[] = [];
    let currentDirect: unknown[] = [];
    const Mod = new Function('_MD', 'log', 'getPlain', 'getBail', 'getDirect', body)(
      runtimeServer,
      (entry: string) => calls.push(entry),
      () => currentPlain,
      () => currentBail,
      () => currentDirect,
    ) as { PlainPage: ServerComponent; BailPage: ServerComponent; DirectRowsPage: ServerComponent };

    const stripComments = (html: string) => html.replace(/<!--.*?-->/g, '');
    const runParity = async (comp: ServerComponent) => {
      const [textMarked, viewMarked, textPlain, viewPlain] = await Promise.all([
        renderApp(comp, { mode: 'resolve', text: true, markers: true }),
        renderApp(comp, { mode: 'resolve', text: false, markers: true }),
        renderApp(comp, { mode: 'resolve', text: true, markers: false }),
        renderApp(comp, { mode: 'resolve', text: false, markers: false }),
      ]);
      expect(textPlain.html).toBe(viewPlain.html);
      expect(stripComments(textMarked.html)).toBe(stripComments(viewMarked.html));
      return { textMarked: textMarked.html, textPlain: textPlain.html };
    };

    // 1. Plain homogeneous list + markers parity.
    currentPlain = [{ id: 'a', text: 'One' }, { id: 'b', text: '<Two>' }, { id: 'c', text: 'Three' }];
    const plainRes = await runParity(Mod.PlainPage);
    expect(plainRes.textPlain).toBe('<ul><li>One</li><li>&lt;Two&gt;</li><li>Three</li></ul>');
    expect(plainRes.textMarked).toContain('<!--.1r0v--><li>One</li><!--.--><li>&lt;Two&gt;</li><!--.--><li>Three</li>');

    // 2. Empty list and index-0 nested array fallback parity.
    currentPlain = [];
    expect((await runParity(Mod.PlainPage)).textPlain).toBe('<ul></ul>');
    currentPlain = [{ id: 'a', text: ['x', 'y'] }, { id: 'b', text: 'z' }];
    expect((await runParity(Mod.PlainPage)).textPlain).toBe('<ul><li>xy</li><li>z</li></ul>');

    // 3. Direct getter-backed array with mixed items (nested array at index 0 + sparse hole) reads each index once.
    const reads = [0, 0, 0];
    const getterArr: unknown[] = new Array(3);
    Object.defineProperty(getterArr, 0, {
      enumerable: true,
      configurable: true,
      get() { reads[0]!++; return ['first', '-part']; },
    });
    // Index 1 intentionally left as a sparse hole.
    Object.defineProperty(getterArr, 2, {
      enumerable: true,
      configurable: true,
      get() { reads[2]!++; return 'third'; },
    });
    currentDirect = getterArr;
    const directRes = await renderApp(Mod.DirectRowsPage, { mode: 'resolve', text: true, markers: false });
    expect(directRes.html).toBe('<ul>first-partthird</ul>');
    expect(reads).toEqual([1, 0, 1]);

    // 4. Mid-list bailout to a component child executes each Leaf exactly once in TextView.
    currentBail = [
      { id: '1', label: 'plain-1', rich: false },
      { id: '2', label: 'plain-2', rich: false },
      { id: '3', label: 'rich-3', rich: true },
      { id: '4', label: 'rich-4', rich: true },
    ];
    calls.length = 0;
    const textBail = await renderApp(Mod.BailPage, { mode: 'resolve', text: true, markers: true });
    expect(calls).toEqual(['leaf:rich-3', 'leaf:rich-4']);
    calls.length = 0;
    const viewBail = await renderApp(Mod.BailPage, { mode: 'resolve', text: false, markers: true });
    expect(calls).toEqual(['leaf:rich-3', 'leaf:rich-4']);
    expect(stripComments(textBail.html)).toBe(stripComments(viewBail.html));
  });
});
