import { expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { universalWeb } from '../src/web';

it('type checks the generated components and reports invalid props', async () => {
  const folder = mkdtempSync(join(import.meta.dir, '../.types-test-'));

  await (async () => {
    const config = join(folder, 'tsconfig.json');
    const entry = join(folder, 'App.tsx');

    // Use the project's JSX declarations when checking the renderer's TSX.
    writeFileSync(config, JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: 'ESNext',
        module: 'Preserve',
        moduleResolution: 'Bundler',
        jsx: 'preserve',
        types: ['@auwla/jsx-plus/types'],
        lib: ['ESNext', 'DOM', 'DOM.Iterable'],
        skipLibCheck: true,
      },
      files: ['./App.tsx'],
    }));

    function check(authored: string) {
      const projected = universalWeb.toTsx(authored, './App.auwla');
      writeFileSync(entry, projected.code);
      const result = Bun.spawnSync([process.execPath, 'check', '-p', config], { cwd: folder });

      return {
        exitCode: result.exitCode,
        output: result.stdout.toString() + result.stderr.toString(),
      };
    }

    const counter = readFileSync(join(import.meta.dir, 'fixtures/counter/WebChecks.auwla'), 'utf8');
    const valid = check(counter);
    expect(valid.exitCode, valid.output).toBe(0);

    const invalid = check(counter.replace('disabled={count >= 3}', 'disabled="false"'));
    expect(invalid.exitCode, invalid.output).not.toBe(0);
    expect(invalid.output).toMatch(/(?:'string'|'"false"') is not assignable to type 'boolean/);
  })().finally(() => rmSync(folder, { recursive: true, force: true }));
});
