/** What a release needs, for a phone and for the desktop. */
import type { NativeSettings } from '../build/native-config.ts';
import type { NativeCommandOptions } from './run-app.ts';

/** What a release needs of the app itself: an id of its own, which is given back, and a server people can reach. */
export function checkRelease(options: Pick<NativeCommandOptions, 'server' | 'serverURL'>, settings: NativeSettings): string {
  if (settings.id === undefined) {
    throw new Error("auwla: a released app needs an id of its own, which can never change afterwards. Add one to native.config.ts: `id: 'com.yourcompany.myapp'`.");
  }

  const server = options.serverURL ?? settings.server;
  if (options.server !== undefined && server === undefined) {
    throw new Error("auwla: this app has a server, and a released app cannot reach the one on this PC. Say where it is deployed: `server: 'https://…'` in native.config.ts, or `--server <url>`.");
  }
  if (server !== undefined && !server.startsWith('https://')) {
    throw new Error(`auwla: a released app talks to its server over HTTPS only, and this one is ${server}.`);
  }
  return settings.id;
}
