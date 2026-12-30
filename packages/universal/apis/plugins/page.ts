/** An app's plugins on a native page, for `apis/plugins/app.ts`: over calls to the host, which has their native side. */
import { setPluginBackend } from '@auwla/universal/plugin';
import { callHost, onHostEvent } from '../../lynx/host/host-calls';

/** What the host tells of by itself. */
interface PluginEvent {
  readonly plugin: string;
  readonly event: string;
  readonly value: unknown;
}

/** `state` has each plugin of the app by its name, and whether this device can do it. */
export function installPlugins(_navigator: Record<string, unknown>, state: unknown): void {
  const here = (state ?? {}) as Readonly<Record<string, boolean>>;
  /** Who hears of each event, by the plugin and the event's name. */
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const keyOf = (plugin: string, event: string) => `${plugin} ${event}`;

  onHostEvent('plugins', (told) => {
    const { plugin, event, value } = told as PluginEvent;
    // Copied: a listener may end itself, or another.
    for (const listener of [...listeners.get(keyOf(plugin, event)) ?? []]) {
      listener(value);
    }
  });

  setPluginBackend({
    isHere: (plugin) => here[plugin] === true,
    call: async (plugin, method, args) => {
      const plain = args.map((arg, index) => plainData(arg, `${plugin}.${method}: value ${index + 1}`));
      return await callHost('plugins', 'call', { plugin, method, args: plain });
    },
    on(plugin, event, listener) {
      const key = keyOf(plugin, event);
      const those = listeners.get(key) ?? new Set();
      listeners.set(key, those);
      // One of its own for each call, so that the same function can listen twice.
      const own = (value: unknown) => listener(value);
      those.add(own);
      if (those.size === 1) {
        tellHost('listen', plugin, event);
      }
      return () => {
        if (those.delete(own) && those.size === 0) {
          tellHost('unlisten', plugin, event);
        }
      };
    },
  });
}

/** Nothing waits for these. The host says in its own log what went wrong with one. */
function tellHost(method: 'listen' | 'unlisten', plugin: string, event: string): void {
  callHost('plugins', method, { plugin, event }).catch(() => undefined);
}

/** `value`, once it is something that crosses to the native side. What does not would arrive there as nothing. */
function plainData(value: unknown, where: string): unknown {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => plainData(item, `${where}[${index}]`));
  }
  if (typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value) as never)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plainData(item, `${where}.${key}`)]));
  }
  const kind = typeof value === 'object' ? value.constructor?.name ?? 'object' : typeof value === 'number' ? String(value) : typeof value;
  throw new TypeError(`auwla: ${where} can't cross to a plugin: it is ${kind}, and only texts, numbers, booleans, null, lists and plain objects do.`);
}
