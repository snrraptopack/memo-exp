import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { documentUri, withLanguageServer, type CompletionItem } from '../../jsx-plus/tests/lsp';
import { positionAt, typescriptExecutable } from '../../jsx-plus/tests/rpc';

const fixture = join(import.meta.dir, 'fixtures/checking');
const source = readFileSync(join(fixture, 'App.auwla'), 'utf8');

it('checks an opted-in .auwla project through TypeScript under Node', () => {
  const result = Bun.spawnSync([typescriptExecutable, '-p', fixture, '--runExternalCode', '--pretty', 'false']);

  expect(result.exitCode, result.stdout.toString() + result.stderr.toString()).toBe(0);
});

it('maps built-in prop diagnostics and completions to the authored file', async () => {
  const uri = documentUri(fixture, 'App.auwla');
  await withLanguageServer(fixture, {}, async (server) => {
    await server.show(uri, source);
    expect(await server.diagnostics(uri)).toEqual([]);

    const invalid = source.replace('disabled={false}', 'disabled="false"');
    await server.show(uri, invalid);
    const [diagnostic, ...rest] = await server.diagnostics(uri);
    const start = invalid.indexOf('disabled=');
    expect(rest).toEqual([]);
    expect(diagnostic).toMatchObject({
      code: 2322,
      range: { start: positionAt(invalid, start), end: positionAt(invalid, start + 'disabled'.length) },
    });

    const partial = source.replace('disabled={false}', 'disa');
    await server.show(uri, partial);
    const completion = await server.request<{ items: CompletionItem[] }>('textDocument/completion', {
      textDocument: { uri },
      position: positionAt(partial, partial.indexOf('disa') + 'disa'.length),
    });
    expect(completion.items.some((item) => /^disabled\??$/.test(item.label))).toBe(true);

    // The imported component should still get its own prop diagnostics.
    const wrongProp = source.replace('label={browserText.data}', 'label={42}');
    await server.show(uri, wrongProp);
    const errors = await server.diagnostics(uri);
    expect(errors[0]?.code).toBe(2322);
    expect(errors[0]?.message).toContain('number');
    expect(errors[0]?.message).toContain('string');
  });
}, 25000);

it('keeps the browser constructor available next to the built-in Text tag', async () => {
  const uri = documentUri(fixture, 'App.auwla');
  const builtIn = source.replace("import { Text } from './labels';", '')
    .replace('globalThis.Text', 'Text')
    .replace('<Text label={browserText.data} />', '<Text>browserText.data</Text>')
    .replace('<Text label="Save" />', '<Text>"Save"</Text>');

  await withLanguageServer(fixture, {}, async (server) => {
    await server.show(uri, builtIn);
    expect(await server.diagnostics(uri)).toEqual([]);
  });
}, 25000);
