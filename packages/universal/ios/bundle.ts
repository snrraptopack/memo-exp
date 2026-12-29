/**
 * Put an app of this repository in the iPhone project: `Page/app.bundle`, and `Page/app.json` with what the host reads of
 * its `native.config.ts` (`App/AppSettings.swift`).
 *
 *     bun packages/universal/ios/bundle.ts examples/_ride
 *     bun packages/universal/ios/bundle.ts examples/_kasa --server http://127.0.0.1:5199
 *
 * An app with a server has it in `server.ts` and `server/`, as all of this repository do.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readNativeConfig } from '../src/build/native-config.ts';
import { buildNative } from '../src/build/native-build.ts';

const { positionals: [app = 'examples/_ride'], values } = parseArgs({ allowPositionals: true, options: { server: { type: 'string' } } });
const root = resolve(app);
const page = join(import.meta.dirname, 'Page');
mkdirSync(page, { recursive: true });

const hasServer = existsSync(join(root, 'server.ts'));
if (hasServer && values.server === undefined) {
  // Never the deployed one of its settings: what is tried here would be done there.
  throw new Error(`auwla: ${app} has a server. Start it, and give its address: --server http://127.0.0.1:5199`);
}

const { background, darkBackground, edgeToEdge, leaveOut, keepData } = await readNativeConfig(root);
await buildNative({
  root,
  clientEntry: 'src/main.ts',
  ...(hasServer ? { server: { entry: 'server.ts', folder: 'server' } } : {}),
  ...(values.server === undefined ? {} : { serverURL: values.server }),
  leaveOut,
  keepData,
  outDir: page,
  name: 'app',
  // The fonts are in the bundle, as the host has no way of its own for them yet.
  fontsGo: 'inside',
});
writeFileSync(join(page, 'app.json'), JSON.stringify({ background: { light: background, dark: darkBackground }, edgeToEdge }));
