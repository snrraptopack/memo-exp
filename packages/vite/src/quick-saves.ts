/**
 * Saves that come right after another one of the same file.
 *
 * Vite's watcher (chokidar) passes on a change of a file, and then no other change of it for 50 ms. Nothing ever saw a
 * save in that time, so the page stayed on the one before it until the file was saved again. A formatter that runs at
 * each save writes that soon, and so does a tool that makes two edits in a row.
 */
import { statSync } from 'node:fs';
import type { ViteDevServer } from 'vite';

/** When a changed file is looked at again: a little after the watcher passes on its changes again. */
const LOOKS_AGAIN_AFTER = 60;

/** Passes on the changes of a file that the server's watcher leaves out. */
export function noticeQuickSaves({ watcher }: Pick<ViteDevServer, 'watcher'>): void {
  const looks = new Map<string, ReturnType<typeof setTimeout>>();

  watcher.on('change', (file) => {
    // Taken before anyone who hears of this change reads the file: whatever is written later is another state.
    const state = stateOf(file);

    clearTimeout(looks.get(file));
    looks.set(file, setTimeout(() => {
      looks.delete(file);
      const now = stateOf(file);

      // The watcher itself tells of a file that is gone. Once it is closed, nobody listens to it any more.
      if (now !== undefined && now !== state) {
        watcher.emit('change', file);
      }
    }, LOOKS_AGAIN_AFTER));
  });
}

/** When a file was written and how long it is. Undefined when there is none. */
function stateOf(file: string): string | undefined {
  const stats = statSync(file, { throwIfNoEntry: false });
  return stats === undefined ? undefined : `${stats.mtimeMs} ${stats.size}`;
}
