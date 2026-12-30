/** Root-only adapters must not retain opaque mounting; dynamic tags still need it. */
import { expect, it } from 'bun:test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

// The first case also starts esbuild's service. Alone that takes well under a
// second, but beside the other suites of a parallel gate it has exceeded bun's
// 5 s default; the timed-out test then stopped the service under the second case.
const BUNDLE_TIMEOUT = 30_000;

it.each([
  {
    name: 'a root-only callable adapter',
    source: `
      import { defineComponent, componentValue } from './packages/runtime/src/components';
      import { mount } from './packages/runtime/src/mount';
      function Root() { return document.createElement('main'); }
      defineComponent(Root, 'root');
      mount('root', componentValue(Root));
    `,
    opaque: false,
  },
  {
    name: 'an opaque component tag',
    source: `
      import { createComponentValue } from './packages/runtime/src/host-component';
      globalThis.rendered = createComponentValue(globalThis.unknownTag, {});
    `,
    opaque: true,
  },
])('retains opaque mounting only when required by $name', async ({ source, opaque }) => {
  const result = await build({
    stdin: { contents: source, resolveDir: resolve(import.meta.dirname, '../../..') },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const code = result.outputFiles[0]!.text;

  // These anchors belong to the generic value/list renderer, not the metadata
  // needed to create an adapted value. Keep that capability out of root graphs.
  expect(code.includes('aw:value')).toBe(opaque);
  expect(code.includes('aw:list')).toBe(opaque);
}, BUNDLE_TIMEOUT);

it('tree-shakes mutation barriers, refs, dom-props, and leave from compiled component bundles', async () => {
  const source = `
    import {
      createCompiledValue,
      defineComponent,
      mutationTime,
      watchMutationRoots,
      checkMutationRoots,
    } from './packages/runtime/src/index';
    function Row() { return document.createElement('li'); }
    defineComponent(Row, 'row');
    globalThis.out = [createCompiledValue(Row, { label: 'a' }), mutationTime(), watchMutationRoots, checkMutationRoots];
  `;
  const result = await build({
    stdin: { contents: source, resolveDir: resolve(import.meta.dirname, '../../..') },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const code = result.outputFiles[0]!.text;
  expect(code.includes('auwla.refAssign')).toBe(false);
  expect(code.includes('aw:leave')).toBe(false);
  expect(code.includes('A JSX tag must be a component or a tag name')).toBe(false);
}, BUNDLE_TIMEOUT);
