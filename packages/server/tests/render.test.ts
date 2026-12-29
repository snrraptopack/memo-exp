import '../../../test-support/dom';
/**
 * Phase 1.4 — LinkeDOM reference renderer.
 *
 * Proves compiled output renders deterministically through a server
 * document: correct structure, no effects executed, request runtime always
 * disposed, and structural parity with a client-side (happy-dom) creation
 * pass of the same compiled graph.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { compileModules } from '../../compiler/src';
import { resetScheduler, unregister } from '@auwla/runtime';
import { _internals } from '@auwla/runtime/testing';
import { render, renderToString, renderToReadableStream } from '../src/index';
import { createPayloadScriptTag } from '../src/render';
import { ViewElement } from '../src/element-record';
import { createDataRuntime } from '@auwla/data';
import { renderWithDom } from '../src/dom';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'tests', 'fixtures', 'out');
const fixture = join(outDir, 'server-render.compiled.ts');

const source = `
  let effectRuns = 0;
  export function effectRunCount() { return effectRuns; }

  export function App() {
    let open = 3;
    let tasks = ['Alpha', 'Beta'];

    $effect(() => {
      effectRuns++;
    });

    const visible = tasks.filter((t) => t.length > 0);

    return (
      <main id="app" class="board">
        <h1>Board</h1>
        <p
          if={open > 0}
          class="hint"
          style={{ width: open * 10, opacity: 0.5, '--open': open }}
        >{open} open</p>
        <ul>
          {visible.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      </main>
    );
  }
`;

function importFixture(): Promise<any> {
  return import(/* @vite-ignore */ pathToFileURL(fixture).href);
}

/**
 * A second module record for client-creation passes: compiled template
 * caches capture nodes from the document active at first creation, so the
 * server (LinkeDOM) and client (happy-dom) tiers must use separate module
 * instances - mirroring production, where server and client are separate
 * builds.
 */
function importClientFixture(): Promise<any> {
  return import(/* @vite-ignore */ pathToFileURL(fixture + '.client.mjs').href);
}

describe('LinkeDOM reference renderer', () => {
  let App: any;

  beforeAll(async () => {
    mkdirSync(outDir, { recursive: true });
    // The server renders the server's build; client creation uses the browser's.
    const build = (routedEnvironment: 'client' | 'server') => compileModules(
      { './server-render.tsx': source,
        './main.ts': `import {mount} from '@auwla/runtime';import {App} from './server-render';mount('root',App);` },
      { runtimePath: '@auwla/runtime', routedEnvironment },
    )['./server-render.tsx']!;
    writeFileSync(fixture, build('server'));
    writeFileSync(fixture + '.client.mjs', build('client'));
    const mod = await import(pathToFileURL(fixture).href);
    App = mod.App;
  });

  beforeEach(() => {
    document.body.replaceChildren();
    resetScheduler();
  });

  afterEach(() => {
    // Client-creation passes register into the ambient default runtime.
    _internals().registry.forEach((_, id) => unregister(id));
  });

  it('rejects unregistered components before invoking them in every renderer', async () => {
    let calls = 0;
    function Unregistered() {
      calls++;
      throw new Error('must not render');
    }
    const message = 'server render received a component that is not a compiled application root';
    expect(() => renderToString(Unregistered)).toThrow(message);
    await expect(render(Unregistered)).rejects.toThrow(message);
    expect(() => renderToReadableStream(Unregistered)).toThrow(message);
    expect(calls).toBe(0);
  });

  it('uses the registered root name for markers and the payload channel', async () => {
    const { serverModule } = await import('./parity-harness').then(({ compileFixture }) =>
      compileFixture('named-server-root', 'export function Dashboard() { return <main>Ready</main>; }', {}, 'Dashboard'));
    const result = await render(serverModule.Dashboard, { markers: true });
    // The compiler names a root by its component's key (`wiki/compiler/components.md`, "Keys").
    expect(result.html).toContain('<!--aw:r:./named-server-root.tsx#Dashboard-->');
    expect(result.scriptTag).toContain('data-aw-root="./named-server-root.tsx#Dashboard"');
    expect(result.html).not.toContain('<!--aw:r:App-->');
  });

  it('renders deterministic HTML through the server document', () => {
    const html = renderToString(App);

    expect(html).toContain('id="app"');
    expect(html).toContain('class="board"');
    expect(html).toContain('<h1>Board</h1>');
    expect(html).toContain('3 open');
    expect(html).toContain('style="width: 30px; opacity: 0.5; --open: 3"');
    expect((html.match(/<li>/g) ?? []).length).toBe(2);
    expect(html).toContain('<li>Alpha</li>');
    expect(html).toContain('<li>Beta</li>');
    expect(html.startsWith('<main')).toBe(true);
  });

  it('never executes effects during server rendering', async () => {
    const mod = await importFixture();
    const html = renderToString(mod.App);
    expect(html).toContain('<main');
    expect(mod.effectRunCount()).toBe(0);
  });

  it('produces structurally identical output to client creation', async () => {
    // Separate module records per tier: compiled template caches capture
    // nodes from the document active at first creation, mirroring
    // production where server and client are separate builds.
    const serverMod = await importFixture();
    const clientMod = await importClientFixture();

    const serverHtml = renderToString(serverMod.App);

    // Client-side creation in happy-dom through the normal factory call.
    const clientRoot = clientMod.App('ClientApp', null) as Element;

    // Serializer details (attribute order, comment anchors) are declared
    // irrelevant; element/attribute/text structure must match exactly.
    const normalize = (html: string): string =>
      html
        .replace(/<!--.*?-->/g, '')
        .replace(/ style="[^"]*"/g, '')
        .replace(
          /<([a-z][a-z0-9]*)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*>/g,
          (_match, tag: string, attrs: string) => {
            const sorted = attrs
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .sort()
              .join(' ');
            return `<${tag}${sorted ? ' ' + sorted : ''}>`;
          },
        )
        .replace(/\s+/g, ' ')
        .trim();

    const clientHtml =
      clientRoot.nodeType === 11
        ? Array.from(clientRoot.childNodes)
            .map((node) => (node as Element).outerHTML)
            .join('')
        : (clientRoot as Element).outerHTML;

    expect(normalize(serverHtml)).toBe(normalize(clientHtml));
  });

  it('isolates successive renders: each gets a fresh request runtime', () => {
    const first = renderToString(App);
    const second = renderToString(App);
    expect(first).toBe(second);
  });

  it('escapes rootId and serializes payload fields accurately in createPayloadScriptTag', () => {
    const tag = createPayloadScriptTag('App<"1">&', {
      version: 1,
      state: {
        formatVersion: 1,
        sources: [
          {
            sourceId: 's1',
            contractId: 'aw-fetch/v1:raw',
            requestFingerprint: 's1',
            snapshot: { status: 'success', data: { html: '</script>&<b>' }, revalidate: false },
          },
        ],
      },
      routed: { formatVersion: 1, entries: [] },
    });
    expect(tag).toContain('data-aw-root="App&lt;&quot;1&quot;&gt;&amp;"');
    expect(tag).not.toContain('</script>&');
    const jsonText = tag.slice(tag.indexOf('>') + 1, tag.lastIndexOf('</script>'));
    const parsed = JSON.parse(jsonText);
    expect(parsed.version).toBe(1);
    expect(parsed.state.sources[0].snapshot.data.html).toBe('</script>&<b>');
    expect(parsed.routed).toEqual({ formatVersion: 1, entries: [] });
  });

  it('preserves top-level streaming and per-snapshot streamed flags when serializing answerText sources', async () => {
    const runtime = createDataRuntime({
      baseURL: null,
      fetch: async () => new Response('{"ok":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    });
    runtime.$fetch('/_fn/demo/item');
    await runtime.settle();
    const state = runtime.serializeState();
    expect(state.sources.length).toBe(1);
    // Attach `streamed: true` to the answerText-backed snapshot to mirror streaming SSR.
    Object.assign(state.sources[0]!.snapshot, { streamed: true });

    const tag = createPayloadScriptTag('StreamApp', {
      version: 1,
      streaming: true,
      state,
    });
    const jsonText = tag.slice(tag.indexOf('>') + 1, tag.lastIndexOf('</script>'));
    const parsed = JSON.parse(jsonText);
    expect(parsed.version).toBe(1);
    expect(parsed.streaming).toBe(true);
    expect(parsed.state.sources[0].snapshot).toEqual({
      status: 'success',
      data: { ok: true },
      revalidate: false,
      streamed: true,
    });
    runtime.clear();
  });

  it('clears multi-select values and reuses cached attribute names on ViewElement.reset()', () => {
    const select = new ViewElement('select');
    select.value = ['a', 'b'];
    expect(select.selectedValue).toBeInstanceOf(Set);
    select.setAttribute('data-id', '1');
    expect(select.getAttribute('data-id')).toBe('1');
    select.reset();
    expect(select.selectedValue).toBeUndefined();
    expect(select.getAttribute('data-id')).toBeNull();
  });
});
