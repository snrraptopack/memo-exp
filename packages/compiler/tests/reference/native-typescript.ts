/**
 * Starts TypeScript's own compiler, which is another process that `typescript/sync` talks to.
 *
 * It writes to that process and reads from it by the numbers of its two pipes, and takes those from Node's internals
 * (`child.stdout._handle.fd`, `typescript/dist/api/syncChannel.js`). Bun has none there, so on Linux and macOS every call
 * failed before it was made. Here the pipes are made by hand, and the process is started on them. On Windows TypeScript
 * opens one pipe by its name, which Bun does as well.
 */
import { closeSync, mkdtempSync, openSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { API } from 'typescript/sync';

/** The module as TypeScript asks for it, each time it starts a process. */
const childProcess = process.getBuiltinModule('node:child_process');

export function startTypeScript(): API {
  if (process.platform === 'win32' || process.versions.bun === undefined) return new API();

  const { spawn } = childProcess;
  childProcess.spawn = spawnOnPipes as unknown as typeof spawn;
  try {
    return new API();
  } finally {
    childProcess.spawn = spawn;
  }

  function spawnOnPipes(file: string, args: readonly string[]) {
    const folder = mkdtempSync(join(tmpdir(), 'auwla-typescript-'));
    childProcess.execFileSync('mkfifo', [join(folder, 'requests'), join(folder, 'answers')]);
    const child = spawn('sh', ['-c', 'exec "$@" < "$0/requests" > "$0/answers"', folder, file, ...args], {
      stdio: ['ignore', 'ignore', 'inherit'],
    });

    // Each waits until the process has opened its end. After that the pipes need no names.
    const stdin = endOf(openSync(join(folder, 'requests'), 'w'));
    const stdout = endOf(openSync(join(folder, 'answers'), 'r'));
    rmSync(folder, { recursive: true });
    return { stdin, stdout, kill: () => child.kill(), unref: () => child.unref() };
  }
}

/** One end of a pipe, with what TypeScript uses of Node's stream for it. */
function endOf(fd: number) {
  return { _handle: { fd }, pause() {}, unref() {}, destroy: () => closeSync(fd) };
}
