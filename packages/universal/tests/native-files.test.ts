/** Files written for the native build, `share.native.ts` beside `share.ts` (`src/build/native-files.ts`). */
import { afterAll, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileSystemHost } from '@auwla/compiler';
import { nativeFile, readPath, withNativeFiles } from '../src/build/native-files.ts';

const root = mkdtempSync(join(tmpdir(), 'auwla-native-files-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

for (const file of [
  'src/share.ts', 'src/share.native.ts',
  'src/Card.auwla', 'src/Card.native.auwla',
  'src/plain.ts',
  // Nothing beside it to stand for.
  'src/alone.native.ts',
  'src/logo.png', 'src/logo.native.png',
  'server/mail.ts', 'server/mail.native.ts',
]) {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), file);
}

const host = withNativeFiles(fileSystemHost(root), { entry: './server.ts', folder: 'server' });

it('reads the native file in place of the one beside it', () => {
  expect(host.readFile('./src/share.ts')).toBe('src/share.native.ts');
  expect(host.readFile('./src/Card.auwla')).toBe('src/Card.native.auwla');
  expect(host.readFile('./src/plain.ts')).toBe('src/plain.ts');
});

it('leaves a native file that stands for nothing, and one imported by its own name', () => {
  // `./alone` is no module on the web, so it is none here either.
  expect(host.readFile('./src/alone.ts')).toBeUndefined();
  expect(host.readFile('./src/share.native.ts')).toBe('src/share.native.ts');
});

it("reads the server's files as they are", () => {
  expect(host.readFile('./server/mail.ts')).toBe('server/mail.ts');
});

it('finds the native picture, and names the file a mistake is in', () => {
  expect(nativeFile(join(root, 'src/logo.png'))).toEndWith('/src/logo.native.png');
  expect(nativeFile(join(root, 'src/none.png'))).toBe(join(root, 'src/none.png'));
  expect(readPath(root, './src/share.ts')).toBe('./src/share.native.ts');
  expect(readPath(root, './src/plain.ts')).toBe('./src/plain.ts');
});
