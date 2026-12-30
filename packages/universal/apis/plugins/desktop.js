/**
 * An app's plugins on the desktop (`apis/plugins/app.ts`). The build puts their classes in one file beside the app's bundle
 * (`src/build/native-plugins.ts`), which is loaded before the window opens.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The file the build writes. */
const PLUGINS_FILE = 'plugins.mjs';

/** What `desktop-app.ts` tells the page by. */
const SEND = Symbol.for('auwla.plugin.send');

/** Each plugin this PC can do, by its name, with the methods the page may call and who hears of its events. */
const running = new Map();

/** Every plugin the app has a desktop side of, and whether this PC can do it. */
let here = {};

/** Load the plugins of the app whose bundle is at `bundle`. A mistake in one ends the start, and says which file it is in. */
export async function loadPlugins(bundle) {
  const file = join(dirname(bundle), PLUGINS_FILE);
  running.clear();
  here = {};
  if (!existsSync(file)) {
    return;
  }
  const { plugins } = await import(pathToFileURL(file).href);
  for (const [name, { from, Plugin }] of Object.entries(plugins)) {
    if (typeof Plugin !== 'function') {
      throw new Error(`auwla: ${from} exports no class for the plugin "${name}". Export it by the file's name: \`export class ${from.replace(/^.*\/|\.\w+$/g, '')} extends Plugin\`.`);
    }
    const plugin = new Plugin();
    const methods = Plugin.fromPage ?? [];
    for (const method of methods) {
      if (typeof plugin[method] !== 'function') {
        throw new Error(`auwla: ${from} names "${method}" in \`fromPage\`, and has no such method.`);
      }
    }
    const tells = new Map();
    plugin[SEND] = (event, value) => {
      tells.get(event)?.({ plugin: name, event, value: plainData(value, `${name}: what it tells of ${event}`) });
    };
    here[name] = isHere(name, plugin);
    if (here[name]) {
      running.set(name, { plugin, methods: new Set(methods), tells, last: Promise.resolve() });
    }
  }
}

function isHere(name, plugin) {
  try {
    return plugin.isHere() === true;
  } catch (error) {
    console.error(`auwla: the plugin ${name} is taken as not here, as its isHere() failed:`, error);
    return false;
  }
}

/** What the page must know as it starts. */
export function state() {
  return here;
}

/** The window was closed. */
export function closed() {
  for (const [name, { plugin }] of running) {
    try {
      plugin.onDestroy();
    } catch (error) {
      console.error(`auwla: the plugin ${name} failed as the window closed:`, error);
    }
  }
}

export const methods = {
  call({ plugin: name, method, args }) {
    const it = pluginCalled(name);
    if (!it.methods.has(method)) {
      throw named('NotSupportedError', `the plugin ${name} has no method ${method} for the page. Name it in \`fromPage\`.`);
    }
    // One after another, as on a phone. A call that failed holds up none after it.
    const done = it.last.then(async () => {
      let given;
      try {
        given = await it.plugin[method](...args);
      } catch (error) {
        console.error(`auwla: ${name}.${method} failed:`, error);
        const isNamed = error instanceof Error && error.name !== 'Error';
        throw isNamed ? error : named('OperationError', error instanceof Error ? error.message : String(error));
      }
      return plainData(given, `${name}.${method}: what it gives`);
    });
    it.last = done.catch(() => undefined);
    return done;
  },
  listen({ plugin: name, event }, _window, tell) {
    const it = pluginCalled(name);
    it.tells.set(event, tell);
    it.plugin.onListening(event);
  },
  unlisten({ plugin: name, event }) {
    const it = pluginCalled(name);
    it.tells.delete(event);
    it.plugin.onStoppedListening(event);
  },
};

function pluginCalled(name) {
  const it = running.get(name);
  if (it === undefined) {
    throw named('NotSupportedError', `the plugin ${name} is not on this device.`);
  }
  return it;
}

function named(name, message) {
  return Object.assign(new Error(message), { name });
}

/** `value`, once it is something that crosses to the page. */
function plainData(value, what) {
  if (value === undefined || value === null) {
    return null;
  }
  if (['string', 'boolean', 'number'].includes(typeof value)) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => plainData(item, what));
  }
  if (typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plainData(item, what)]));
  }
  throw named('DataCloneError', `${what} is ${typeof value === 'object' ? value.constructor?.name : typeof value}, which can't cross to the page: only texts, numbers, booleans, null, lists and plain objects do.`);
}
