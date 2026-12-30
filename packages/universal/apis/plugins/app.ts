/**
 * An app's own native code: a folder with one file that the app imports, and a folder for each platform.
 *
 *     src/plugins/torch/
 *       index.ts               this module's user
 *       android/Torch.java
 *       desktop/Torch.ts
 *
 *     import { hostPlugin } from '@auwla/universal/plugin';
 *
 *     const torch = hostPlugin<{ set(on: boolean): void }>('torch');
 *
 *     export const hasTorch = torch.isHere;
 *     export function setTorch(on: boolean): Promise<void> {
 *       return torch.call('set', on);
 *     }
 *
 * The build finds the folders by the name, which is written out where `hostPlugin` is called
 * (`src/build/native-plugins.ts`). In a browser, and while a server renders the page, there is no such code: `isHere` is
 * false, and the file does there what a browser can do.
 */

/** What the native side has, as a type: each method with what it takes and gives. */
type MethodsOf<Methods> = { readonly [Name in keyof Methods]: (...args: never[]) => unknown };

/** A plugin's native side. */
export interface HostPlugin<Methods extends MethodsOf<Methods>> {
  /** Whether this device can do it. False in a browser, on a server, and on a platform the plugin has no folder for. */
  readonly isHere: boolean;
  /**
   * Run `method` of the plugin's class. Only plain data crosses: texts, numbers, booleans, null, and lists and objects of
   * them. An error there rejects, as does a call where `isHere` is false (`NotSupportedError`).
   */
  call<Name extends keyof Methods & string>(
    method: Name, ...args: Parameters<Methods[Name]>
  ): Promise<Awaited<ReturnType<Methods[Name]>>>;
  /** Hear of what the native side tells by itself (`emit`). Gives a function that ends it. */
  on<Value>(event: string, listener: (value: Value) => void): () => void;
}

/** How a host reaches its plugins. A native one installs its own with `setPluginBackend`. */
export interface PluginBackend {
  isHere(plugin: string): boolean;
  call(plugin: string, method: string, args: readonly unknown[]): Promise<unknown>;
  on(plugin: string, event: string, listener: (value: unknown) => void): () => void;
}

let backend: PluginBackend | null = null;

/** Install the host's way to its plugins. A native page does so before the app's modules load; `null` takes it away. */
export function setPluginBackend(installed: PluginBackend | null): void {
  backend = installed;
}

/** The build writes this before a name, to find in the finished app which plugins are used. */
const FOUND_BY = 'auwla-plugin:';

/** The native side of the plugin called `name`: small letters, and dashes between words. */
export function hostPlugin<Methods extends MethodsOf<Methods>>(name: string): HostPlugin<Methods> {
  const plugin = name.startsWith(FOUND_BY) ? name.slice(FOUND_BY.length) : name;
  const isHere = () => backend?.isHere(plugin) === true;
  return {
    get isHere() {
      return isHere();
    },
    call(method, ...args) {
      if (!isHere()) {
        // The name in brackets is also how the native build finds that an app has plugins (`native-apis.ts`).
        return Promise.reject(new DOMException(`auwla: [auwla-plugin] the plugin "${plugin}" is not on this device. Ask \`isHere\` first.`, 'NotSupportedError'));
      }
      return backend!.call(plugin, method, args) as Promise<never>;
    },
    on(event, listener) {
      return isHere() ? backend!.on(plugin, event, listener as (value: unknown) => void) : () => {};
    },
  };
}
