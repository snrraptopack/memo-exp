/**
 * Shared CSR-equivalence harness.
 *
 * Compiles one authored source, instantiates it as TWO separate module
 * records (server tier + client tier - compiled template caches capture the
 * first-creation document), renders each through its tier, and normalizes
 * declared-irrelevant serializer details before comparison:
 *   - runtime comment anchors (when:/list:)
 *   - attribute order within a tag
 *   - whitespace runs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect } from 'bun:test';
import { compileModules } from '../../compiler/src';
import type { ApplicationRuntime } from '@auwla/runtime';
import {
  createDataRuntime,
  setActiveDataRuntime,
} from '@auwla/data';
import {
  createMemoryRouteHistory,
  createRouteRuntime,
  setActiveRouteRuntime,
} from '@auwla/router';
import { renderToString, type RenderOptions } from '../src/index';
import { renderWithDom, syncBooleanAttributes } from '../src/dom';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'tests', 'fixtures', 'out');

export interface CompiledTiers {
  /** The server's build (`routedEnvironment: 'server'`), as an application renders it. */
  serverModule: any;
  /** The browser's build, created in the test document. */
  clientModule: any;
  /** Another copy of the browser's build, for the LinkeDOM oracle (`renderBothTiers`). */
  domModule: any;
}

/**
 * Compiles `source` as an application does: once for the browser and once for the server, whose
 * templates are views (`wiki/compiler/server-html.md`). Each build has its own `routedEnvironment`.
 *
 * Both builds register the same routed preparations, and a process holds one registry, where an
 * application never loads both. A test that asks for `routedEnvironment: 'server'` exercises the
 * server's preparation, so it gets only the server's build (`clientModule` and `domModule` are
 * then empty).
 */
export async function compileFixture(
  name: string,
  source: string,
  compilerOptions: Record<string, unknown> = {},
  root = 'App',
  /** A second module for a server-only fixture, which imports it from `./parts`. */
  parts?: string,
): Promise<CompiledTiers> {
  mkdirSync(outDir, { recursive: true });
  if (parts !== undefined) source = source.replaceAll("'./parts'", `'./${name}-parts'`);
  const { routedEnvironment, ...shared } = compilerOptions;
  const serverOnly = routedEnvironment === 'server';
  const compileAll = (environment: 'client' | 'server') => compileModules(
    { [`./${name}.tsx`]: source,
      ...(parts === undefined ? {} : { [`./${name}-parts.tsx`]: parts }),
      './main.ts': `import {mount} from '@auwla/runtime';import {${root}} from './${name}';mount('root',${root});` },
    {
      runtimePath: '@auwla/runtime',
      ...shared,
      routedEnvironment: environment,
    },
  );
  const compile = (environment: 'client' | 'server') => compileAll(environment)[`./${name}.tsx`]!;
  const browser = serverOnly ? '' : compile('client');
  // Distinct module records per tier: a compiled template keeps the document that made it first.
  // The compiled output may retain authored TypeScript annotations, so every
  // record must keep a .ts extension for the test transform pipeline.
  const write = (tier: string, code: string): string => {
    const path = join(outDir, `${name}.${tier}.ts`);
    writeFileSync(path, code);
    return pathToFileURL(path).href;
  };
  // A module registers its routed preparations by id, the last one loaded winning: the server's
  // build loads last, so a server render prepares as the server's (not by fetching, as a
  // browser's does).
  const clientModule = serverOnly ? {} : await import(write('client', browser));
  const domModule = serverOnly ? {} : await import(write('dom', browser));
  const compiled = compileAll('server');
  if (parts !== undefined) writeFileSync(join(outDir, `${name}-parts.ts`), compiled[`./${name}-parts.tsx`]!);
  const serverModule = await import(write('server', compiled[`./${name}.tsx`]!));
  return { serverModule, clientModule, domModule };
}

/**
 * Normalize declared-irrelevant serializer details so only semantic
 * structure is compared:
 *   - runtime comment anchors (when:/list: region markers)
 *   - attribute order within a tag
 *   - boolean/empty attribute form (`checked` vs `checked=""`)
 *   - empty foreign-element form (`<circle />` vs `<circle></circle>`)
 *   - whitespace runs
 */
export function normalizeHtml(html: string): string {
  return (
    html
      .replace(/<!--.*?-->/g, '')
      // Serializers only ever self-close foreign (SVG) elements, whose
      // counterpart form elsewhere is an explicit empty pair, so expanding
      // is loss-free for every input the tiers can produce.
      .replace(
        /<([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s/>=]+(?:="[^"]*")?)*)\s*\/>/g,
        '<$1$2></$1>',
      )
      .replace(
        /<([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s/>=]+(?:="[^"]*")?)*)\s*>/g,
        (_match, tag: string, attrs: string) => {
          const canonical = (
            attrs.match(/[^\s/>=]+(?:="[^"]*")?/g) ?? []
          )
            .map((attribute) => {
              const eq = attribute.indexOf('="');
              if (eq === -1) return attribute;
              const name = attribute.slice(0, eq);
              let value = attribute.slice(eq + 2, -1);
              if (name === 'style') {
                // happy-dom appends a serialization semicolon.
                value = value.replace(/;+$/, '');
              }
              // LinkeDOM leaves bare '&' unescaped in attribute values;
              // ambiguous ampersands parse literally, so canonicalize both
              // spellings to the escaped form for comparison.
              value = value.replace(
                /&(?!(#[0-9]+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);)/g,
                '&amp;',
              );
              // The string tier additionally escapes `<`/`>` in attribute
              // values; both spellings parse to the same attribute.
              value = value.replace(/&lt;/g, '<').replace(/&gt;/g, '>');
              // `checked` and `checked=""` are the same DOM state.
              return value === '' ? name : `${name}="${value}"`;
            })
            .sort()
            .join(' ');
          return `<${tag.toLowerCase()}${canonical ? ' ' + canonical : ''}>`;
        },
      )
      .replace(/\s+/g, ' ')
      .trim()
  );
}

export interface ParityResult {
  serverHtml: string;
  /**
   * Render the production string tier, held to the LinkeDOM oracle. Lazy:
   * a complete string render disposes its request runtime, which must not
   * interleave with assertions about the caller-owned oracle runtime.
   */
  renderStringTier(): string;
  clientHtml: string;
  serverNodes: readonly Node[];
  serverDocument: Document;
  serverRuntime: ApplicationRuntime;
  clientRoot: Element;
}

/**
 * Render the fixture through both tiers. The caller must dispose
 * `result.serverRuntime` when finished inspecting the server document.
 */
export function renderBothTiers(
  tiers: CompiledTiers,
  entry = 'App',
  options: RenderOptions = {},
): ParityResult {
  // The oracle: the browser's build through a real DOM implementation. The production string tier
  // renders the server's build (`renderStringTier`).
  const rendered = renderWithDom(tiers.domModule[entry], options);

  // The client tier must see the same request-local router/data state as the
  // server tier: activate an equivalent memory-history runtime for the
  // duration of client creation, then restore the ambient default.
  const url = options.url ?? '/';
  const routeHistory = createMemoryRouteHistory({ initialEntries: [url] });
  const routeRuntime = createRouteRuntime({ routeHistory });
  const dataRuntime = createDataRuntime(
    options.fetch === undefined ? {} : { fetch: options.fetch },
  );
  const previousRouteRuntime = setActiveRouteRuntime(routeRuntime);
  const previousDataRuntime = setActiveDataRuntime(dataRuntime);
  let clientRoot: Element;
  let clientHtml: string;
  try {
    clientRoot = tiers.clientModule[entry](`${entry}Client`, null) as Element;
    // Serialize INSIDE the activation window: clearing the data runtime
    // resets source state and would flip availability-driven regions before
    // the output is captured.
    syncBooleanAttributes(clientRoot);
    clientHtml =
      clientRoot.nodeType === 11
        ? Array.from(clientRoot.childNodes)
            .map((node) => (node as Element).outerHTML ?? '')
            .join('')
        : (clientRoot as Element).outerHTML;
  } finally {
    setActiveRouteRuntime(previousRouteRuntime);
    setActiveDataRuntime(previousDataRuntime);
    routeRuntime.dispose();
    dataRuntime.clear();
  }

  // Both tiers set compiled boolean attributes as properties; some DOM
  // implementations serialize only attributes. Apply the same property →
  // attribute sync the server renderer applies so both sides expose the
  // same semantic state before serialization.

  return {
    serverHtml: rendered.html,
    renderStringTier: () => renderToString(tiers.serverModule[entry], options),
    clientHtml,
    serverNodes: rendered.nodes,
    serverDocument: rendered.document,
    serverRuntime: rendered.runtime,
    clientRoot,
  };
}

/** Assert structural parity between the two tiers. */
export function expectParity(result: ParityResult): void {
  expect(normalizeHtml(result.serverHtml)).toBe(
    normalizeHtml(result.clientHtml),
  );
  expect(normalizeHtml(result.renderStringTier())).toBe(
    normalizeHtml(result.serverHtml),
  );
}
