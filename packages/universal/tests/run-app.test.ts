/** The app's server that `auwla desktop`, `phone` and `android` start (`src/commands/run-app.ts`). */
import { afterAll, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/commands/run-app.ts';

const root = mkdtempSync(join(tmpdir(), 'auwla-run-app-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A command line whose `start` and `dev` run `code`, which has the port as `port`. */
function optionsFor(code: string, port: number) {
  const commandLine = join(root, 'cli.mjs');
  writeFileSync(commandLine, `import { createServer } from 'node:http';\nconst port = Number(process.argv.at(-1));\n${code}\n`);
  return { root, clientEntry: 'main.ts', commandLine, configArguments: [], port };
}

/** A program that listens on a port of its own. */
async function listening() {
  const other = createServer((_request, response) => {
    response.end('another app');
  });
  await new Promise<void>((resolve) => {
    other.listen(0, 'localhost', resolve);
  });
  return { port: (other.address() as AddressInfo).port, stop: () => new Promise((resolve) => other.close(resolve)) };
}

async function freePort(): Promise<number> {
  const { port, stop } = await listening();
  await stop();
  return port;
}

it('starts the app\'s server and waits for its first answer', async () => {
  const port = await freePort();
  const server = await startServer(optionsFor('createServer((_, response) => response.end("this app")).listen(port, "localhost");', port), 'localhost');
  try {
    expect(server.url).toBe(`http://localhost:${port}`);
    expect(await (await fetch(server.url)).text()).toBe('this app');
  } finally {
    server.stop();
  }
});

it('does not take the server of another app for this one\'s', async () => {
  const other = await listening();
  try {
    for (const command of ['start', 'dev'] as const) {
      await expect(startServer(optionsFor('process.exit(1);', other.port), 'localhost', command)).rejects.toThrow(`port ${other.port} is in use, by another app's server`);
    }
  } finally {
    await other.stop();
  }
});

it('says that the server stopped as it started', async () => {
  await expect(startServer(optionsFor('process.exit(1);', await freePort()), 'localhost')).rejects.toThrow('the app\'s server stopped as it started');
});
