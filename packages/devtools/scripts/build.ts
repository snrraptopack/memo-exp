/** `bun run build`: `dist/index.js`. TypeScript writes the types beside it. */
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { bundleDevtools } from './bundle';

const dist = resolve(import.meta.dir, '../dist');

rmSync(dist, { recursive: true, force: true });
await bundleDevtools(resolve(dist, 'index.js'));
