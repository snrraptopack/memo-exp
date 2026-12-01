import { expect, it } from 'bun:test';
import { compileModulesDetailed, createProject, isSourcePath } from '@auwla/compiler';
import { authoredOffset } from '@auwla/jsx-plus';
import spec from '../../../wiki3/spec/cases.json';
import { normalizeDocument } from '../src';

for (const { id, source, expected } of spec.cases) {
  it(id, () => {
    if (expected.code !== undefined) {
      expect(() => normalizeDocument(source)).toThrow(expect.objectContaining({ code: expected.code, range: expected.range }));
      return;
    }

    const document = normalizeDocument(source, './Guide.auwla.md');
    const body = document.code.match(/export default function \w+\(\) \{\n  return ([\s\S]*);\n\}/)?.[1];
    expect(body?.replace(/>\n+</g, '><')).toBe(expected.body);
    if (expected.headings) {
      expect(document.headings).toEqual(expected.headings);
    }

    for (const code of expected.moduleCode ?? []) {
      expect(document.code).toContain(code);
    }
  });
}

it('keeps code fences literal and renders GFM tables, task lists, links, and footnotes', () => {
  const source = [
    '# Formatting', '',
    '```tsx', '<Fake>{notCode}</Fake>', '\tindented', '```', '',
    '| Key | Value |', '| :--- | ---: |', '| count | ~~old~~ |', '',
    '- [x] Done', '',
    '[A link](https://example.test/a/{id}) and a note[^note].', '',
    '[Query](https://example.test/?a=1&b=2)', '',
    '[^note]: Details.',
  ].join('\n');
  const { code } = normalizeDocument(source);
  expect(code).toContain('<pre><code class="language-tsx">{"<Fake>{notCode}</Fake>\\n\\tindented\\n"}</code></pre>');
  expect(code).toContain('<th style="text-align: right">Value</th>');
  expect(code).toContain('<td style="text-align: right"><del>old</del></td>');
  expect(code).toMatch(/<input[^>]*type="checkbox"[^>]*checked/);
  expect(code).toContain('href="https://example.test/a/%7Bid%7D"');
  expect(code).toContain('href="https://example.test/?a=1&amp;b=2"');
  expect(code).toContain('class="footnotes"');
});

it('keeps exact UTF-16 mappings for copied expressions and attributes', () => {
  const source = '# Intro\r\n\r\n😀 Value {total}\r\n\r\n<Badge count=other />\r\n';
  const { code, mappings } = normalizeDocument(source);
  expect(authoredOffset(mappings, code.indexOf('total'))).toBe(source.indexOf('total'));
  expect(authoredOffset(mappings, code.indexOf('other'))).toBe(source.indexOf('other'));
});

it('maps a compiler diagnostic back to the document after normalization', () => {
  const invalid = '# Demo\n\nThe element supplies content twice.\n\n<span innerHTML="<b>x</b>">Text</span>\n';
  expect(() => compileModulesDetailed({ './Demo.auwla.md': invalid })).toThrow(expect.objectContaining({
    path: './Demo.auwla.md', line: 5, column: invalid.split('\n')[4]!.indexOf('Text') + 1,
  }));
});

it('collects a document through a project and ships prose-only pages as HTML', async () => {
  const files: Record<string, string> = {
    './main.ts': `import { mount } from '@auwla/runtime';
import Guide from './Guide';
mount('root', Guide);`,
    './Guide.auwla.md': '# Static guide\n\nA **plain** paragraph.\n',
    './Ignored.md': '# Ordinary Markdown',
  };
  expect(isSourcePath('./Guide.auwla.md')).toBe(true);
  expect(isSourcePath('./Ignored.md')).toBe(false);

  const project = createProject({ entries: ['./main.ts'], host: { readFile: (path) => files[path] }, sourceMaps: true });
  const result = await project.build();
  if (!result.ok) {
    throw result.error;
  }

  expect(result.initialRender).toMatchObject({
    kind: 'html',
    html: '<h1 id="static-guide">Static guide</h1><p>A <strong>plain</strong> paragraph.</p>',
  });
  expect(result.maps?.['./Guide.auwla.md']?.sourcesContent).toEqual([files['./Guide.auwla.md']!]);

  files['./Guide.auwla.md'] = '# Edited guide';
  const update = await project.update(['./Guide.auwla.md']);
  expect(update.build.ok && update.build.initialRender).toMatchObject({
    kind: 'html', html: '<h1 id="edited-guide">Edited guide</h1>',
  });
});

it('resolves references and numbers footnotes across nested component bodies', () => {
  const source = [
    '[Inside][nested] uses a definition from its child. Here is a note[^inner].', '',
    '<Callout>', '',
    '[Guide][docs] and a second note[^outer]. Repeat[^inner].', '',
    '[nested]: /inside', '',
    '[^inner]: **From inside.**', '',
    '</Callout>', '',
    '[docs]: /docs', '',
    '[^outer]: From outside.', '',
    '```md', '[docs]: /fixture',
  ].join('\n');
  const { code } = normalizeDocument(source);
  expect(code).toContain('<a href="/inside">Inside</a>');
  expect(code).toContain('<a href="/docs">Guide</a>');
  expect(code).toContain('id="user-content-fnref-inner"');
  expect(code).toContain('id="user-content-fnref-inner-2"');
  expect(code.match(/class="footnotes"/g)).toHaveLength(1);
  expect(code.indexOf('From inside.')).toBeLessThan(code.indexOf('From outside.'));
  expect(code).toContain('{"[docs]: /fixture\\n"}');
});

it('keeps the document extension on the generated companion for namespace imports', () => {
  const { output } = compileModulesDetailed({
    './App.tsx': `import * as Guide from './Guide.auwla.md';
export function App() { return <button onClick={Guide.increment}>{Guide.count}</button>; }`,
    './Guide.auwla.md': `export let count = 0;
export function increment() { count++; }

# Guide`,
  });
  expect(output['./Guide.aw.auwla.md']).toBeDefined();
  expect(output['./App.tsx']).toContain('./Guide.aw.auwla.md');
  expect(isSourcePath('./Guide.aw.auwla.md')).toBe(true);
});
