/**
 * The page of the network check (`tests/smoke/network-page.ts`), for the iPhone app: `Check/app.bundle` and `Check/app.json`,
 * which take the place of those in `Page/`.
 *
 *     bun packages/universal/ios/check-bundle.ts
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundleLynxPage } from '../src/build/native-build.ts';

const check = join(import.meta.dirname, 'Check');

await bundleLynxPage({
  work: join(import.meta.dirname, 'build', 'check'),
  entry: join(import.meta.dirname, '..', 'tests', 'smoke', 'network-page.ts'),
  name: 'app',
  outDir: check,
});
writeFileSync(join(check, 'app.json'), JSON.stringify({ background: { light: '#ffffff', dark: '#000000' }, edgeToEdge: false }));
