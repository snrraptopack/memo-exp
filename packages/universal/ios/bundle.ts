/**
 * Put an app of this repository in the iPhone project: `Page/app.bundle`, and `Page/app.json` with what the host reads of
 * its `native.config.ts` (`App/AppSettings.swift`).
 *
 *     bun packages/universal/ios/bundle.ts examples/_ride
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readNativeConfig } from '../src/build/native-config.ts';
import { buildNative } from '../src/build/native-build.ts';

const root = resolve(process.argv[2] ?? 'examples/_ride');
const page = join(import.meta.dirname, 'Page');
mkdirSync(page, { recursive: true });

// The fonts are in the bundle, as the host has no way of its own for them yet.
await buildNative({ root, clientEntry: 'src/main.ts', outDir: page, name: 'app', fontsGo: 'inside' });

const { background, darkBackground, edgeToEdge } = await readNativeConfig(root);
writeFileSync(join(page, 'app.json'), JSON.stringify({ background: { light: background, dark: darkBackground }, edgeToEdge }));
