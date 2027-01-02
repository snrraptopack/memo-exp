/**
 * The browser of the person, opened without a window and with an empty profile, and spoken to over Chrome's DevTools
 * protocol. Nothing is downloaded and nothing of theirs is touched.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

/** Where Chrome and its relatives are installed. All of them speak the protocol. */
function installedBrowsers(): string[] {
  const { env, platform } = process;

  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter((root) => root !== undefined);
    const names = ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe',
      'BraveSoftware/Brave-Browser/Application/brave.exe', 'Chromium/Application/chrome.exe'];
    return names.flatMap((name) => roots.map((root) => join(root, name)));
  }

  if (platform === 'darwin') {
    const names = ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'];
    return names.flatMap((name) => ['/Applications', join(homedir(), 'Applications')]
      .map((root) => `${root}/${name}.app/Contents/MacOS/${name}`));
  }

  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser'];
  const folders = (env.PATH ?? '').split(':').filter((folder) => folder !== '');
  return names.flatMap((name) => folders.map((folder) => join(folder, name)));
}

/** The browser to check with: `AUWLA_CHROME_PATH`, or the first one that is installed. `null`: none. */
export function findBrowser(): string | null {
  const chosen = process.env.AUWLA_CHROME_PATH;
  if (chosen !== undefined && chosen !== '') return chosen;
  return installedBrowsers().find((path) => existsSync(path)) ?? null;
}

type Params = Readonly<Record<string, unknown>>;
type Listener = (params: any) => void;

/** One tab. Its answers and events are JSON, as the protocol describes them. */
export interface Tab {
  send<T = any>(method: string, params?: Params): Promise<T>;
  on(event: string, listener: Listener): void;
  /** Runs `source`, an expression, in the page, and gives its value. */
  evaluate<T>(source: string): Promise<T>;
  close(): Promise<void>;
}

export interface Browser {
  openTab(): Promise<Tab>;
  close(): Promise<void>;
}

/** The one connection to the browser. Every tab speaks over it, with its session's name. */
class Connection {
  private nextId = 1;
  private readonly asked = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private readonly listeners = new Map<string, Listener[]>();

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener('message', ({ data }) => this.receive(JSON.parse(String(data))));
    socket.addEventListener('close', () => {
      for (const { reject } of this.asked.values()) reject(new Error('The browser closed.'));
      this.asked.clear();
    });
  }

  static open(url: string): Promise<Connection> {
    const socket = new WebSocket(url);
    return new Promise((resolve, reject) => {
      socket.addEventListener('open', () => resolve(new Connection(socket)), { once: true });
      socket.addEventListener('error', () => reject(new Error('The browser did not answer.')), { once: true });
    });
  }

  private receive(message: { id?: number; sessionId?: string; method?: string; params?: unknown; result?: unknown; error?: { message: string } }): void {
    if (message.id === undefined) {
      for (const listener of this.listeners.get(`${message.sessionId ?? ''} ${message.method}`) ?? []) listener(message.params);
      return;
    }

    const asked = this.asked.get(message.id);
    this.asked.delete(message.id);
    if (message.error === undefined) asked?.resolve(message.result);
    else asked?.reject(new Error(message.error.message));
  }

  send(method: string, params: Params, sessionId?: string): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.asked.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }));
    });
  }

  on(sessionId: string, event: string, listener: Listener): void {
    const key = `${sessionId} ${event}`;
    this.listeners.set(key, [...this.listeners.get(key) ?? [], listener]);
  }

  /** What one session said is of no interest once its tab is closed. */
  forget(sessionId: string): void {
    for (const key of [...this.listeners.keys()]) {
      if (key.startsWith(`${sessionId} `)) this.listeners.delete(key);
    }
  }
}

const FLAGS = [
  '--headless=new', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--mute-audio', '--hide-scrollbars',
  // For the check's own certificate (`certificate.ts`).
  '--ignore-certificate-errors',
];

const STARTS_WITHIN_MS = 30_000;

/** Where a started browser listens: it writes that into its profile. */
async function listeningAt(profile: string, child: ChildProcess): Promise<string> {
  let ended = false;
  let failure: Error | null = null;
  child.once('error', (error) => { failure = error; });
  child.once('exit', () => { ended = true; });

  for (const end = Date.now() + STARTS_WITHIN_MS; Date.now() < end;) {
    if (failure !== null) throw failure;
    if (ended) throw new Error('The browser closed while it was starting.');
    const lines = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((text) => text.split('\n'), () => []);
    if (lines.length >= 2 && lines[1] !== '') return `ws://127.0.0.1:${lines[0]}${lines[1]}`;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  throw new Error(`The browser did not start within ${STARTS_WITHIN_MS / 1000} seconds.`);
}

export async function openBrowser(path: string): Promise<Browser> {
  const profile = await mkdtemp(join(tmpdir(), 'auwla-check-'));
  // Chrome's sandbox needs rights that a container's root user does not have.
  const root = process.platform === 'linux' && process.getuid?.() === 0;
  const child = spawn(path, [...FLAGS, ...(root ? ['--no-sandbox'] : []), `--user-data-dir=${profile}`, 'about:blank'], {
    stdio: 'ignore', windowsHide: true,
  });
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => resolve());
    child.once('error', () => resolve());
  });

  const close = async (connection?: Connection) => {
    // Asked to, a browser ends its helper processes too.
    await connection?.send('Browser.close', {}).catch(() => {});
    const ended = await Promise.race([exited.then(() => true), new Promise<false>((resolve) => setTimeout(resolve, 5000, false))]);
    if (!ended) child.kill();
    // Windows holds the files for a moment longer.
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  };

  let connection: Connection;
  try {
    connection = await Connection.open(await listeningAt(profile, child));
  } catch (error) {
    child.kill();
    await close();
    throw error;
  }

  return {
    async openTab() {
      const { targetId } = await connection.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await connection.send('Target.attachToTarget', { targetId, flatten: true });
      const tab: Tab = {
        send: (method, params = {}) => connection.send(method, params, sessionId),
        on: (event, listener) => connection.on(sessionId, event, listener),
        async evaluate(source) {
          const { result, exceptionDetails } = await tab.send('Runtime.evaluate', { expression: source, returnByValue: true, awaitPromise: true });
          if (exceptionDetails !== undefined) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
          return result.value;
        },
        async close() {
          connection.forget(sessionId);
          await connection.send('Target.closeTarget', { targetId }).catch(() => {});
        },
      };
      return tab;
    },
    close: () => close(connection),
  };
}
