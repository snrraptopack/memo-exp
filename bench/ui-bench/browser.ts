import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'esbuild';

export const executablePath = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(path => path && existsSync(path));
if (!executablePath) throw new Error('auwla: set PUPPETEER_EXECUTABLE_PATH to a Chromium browser');

export async function browserBundle(output: Record<string, string>, source = false) {
  const result = await build({
    entryPoints: ['./main.ts'], bundle: true, platform: 'browser', write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'compiled-app',
      setup(build) {
        if (source) {
          build.onResolve({ filter: /^@auwla\/runtime$/ }, () => ({
            path: resolve(import.meta.dirname, '../../packages/runtime/src/index.ts'),
          }));
        }
        build.onResolve({ filter: /^\.\// }, args => {
          if (args.kind !== 'entry-point' && args.namespace !== 'app') return;
          return { path: args.path === './store' ? './store.ts' : args.path, namespace: 'app' };
        });
        build.onLoad({ filter: /.*/, namespace: 'app' }, args => ({
          contents: output[args.path]!, loader: 'ts', resolveDir: process.cwd(),
        }));
      },
    }],
  });
  return result.outputFiles[0]!.text;
}
