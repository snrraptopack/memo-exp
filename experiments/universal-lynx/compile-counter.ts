import { compileModules, type SourceLanguage } from '@auwla/compiler';
import { auwlaSource } from '@auwla/jsx-plus/language';
import { resolveBuiltIns, type TagRange } from '@auwla/universal/resolve';

const source = new URL('../../packages/universal/tests/fixtures/counter/', import.meta.url);
const output = new URL('./.auwla/', import.meta.url);
const tags = { View: 'view', Text: 'text', Pressable: 'pressable' } as const;

const nativeLanguage: SourceLanguage = {
  extensions: auwlaSource.extensions,
  toTsx(text, path) {
    const normalized = auwlaSource.toTsx(text, path);
    const { tags: builtIns } = resolveBuiltIns(normalized.code, ['View', 'Text', 'Pressable']);
    const edits: (TagRange & { readonly replacement: string })[] = [];

    for (const { name, opening, closing, attributes } of builtIns) {
      edits.push({ ...opening, replacement: tags[name] });
      if (closing !== undefined) {
        edits.push({ ...closing, replacement: tags[name] });
      }

      if (name === 'Pressable') {
        for (const attribute of attributes) {
          if (attribute.name === 'onPress') {
            // Reuse the compiler's event site. The native host binds it to tap.
            edits.push({ ...attribute, replacement: 'onClick' });
          }
        }
      }
    }

    // Every replacement keeps the original width, including onPress/onClick.
    // The JSX+ source map still refers to the characters the author wrote.
    const parts: string[] = [];
    let cursor = 0;
    edits.sort((left, right) => left.start - right.start);
    for (const edit of edits) {
      parts.push(normalized.code.slice(cursor, edit.start), edit.replacement);
      cursor = edit.end;
    }
    parts.push(normalized.code.slice(cursor));

    return { ...normalized, code: parts.join('') };
  },
};

const modules = {
  './App.auwla': await Bun.file(new URL('App.auwla', source)).text(),
  './Counter.auwla': await Bun.file(new URL('Counter.auwla', source)).text(),
};

const compiled = compileModules(modules, {
  entries: ['./App.auwla'],
  languages: [nativeLanguage],
  runtimePath: '../src/counter-runtime',
});

// Preserve the relative import between the two compiled modules.
for (const [path, code] of Object.entries(compiled)) {
  await Bun.write(new URL(path, output), code);
}
