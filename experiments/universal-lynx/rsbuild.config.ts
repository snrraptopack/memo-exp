import { pluginLynxConfig } from '@lynx-js/config-rsbuild-plugin';
import { pluginLynx } from '@lynx-js/rsbuild-plugin';
import { defineConfig, type RsbuildPlugin } from '@rsbuild/core';

/**
 * One Lynx bundle per app: `dist/counter.bundle`, `dist/todo.bundle`, `dist/places.bundle`,
 * `dist/huddle.bundle`; and `dist/network.bundle`, the network check's page (`network-smoke.js`).
 */
const ENTRIES = {
  counter: './src/counter-page.ts',
  todo: './src/todo-page.ts',
  places: './src/places-page.ts',
  huddle: './src/huddle-page.ts',
  network: './src/network-page.ts',
};

/**
 * The CSS behavior Auwla's styles expect, as options of Lynx's template plugin, which encodes
 * each bundle. Both are off by default.
 *
 * - `enableCSSInheritance` with `customCSSInheritanceList`: text inherits `font-family`, `color`,
 *   `font-size` and the other properties CSS inherits from its ancestors, as in a browser.
 *   Without it, a font set on the page never reaches the text.
 *   https://lynxjs.org/api/rspeedy/react-rsbuild-plugin.pluginreactlynxoptions.enablecssinheritance
 * - `enableCSSInvalidation`: a class change restyles the descendants a rule selects through it,
 *   as `.row.done .title` does. Without it, finishing a task restyles the row but not its title.
 *   https://lynxjs.org/api/rspeedy/react-rsbuild-plugin.pluginreactlynxoptions.enablecssinvalidation
 */
const TEMPLATE_CSS_OPTIONS = {
  enableCSSInheritance: true,
  /**
   * The text properties CSS itself inherits. Lynx's default list also passes `text-decoration`
   * down, which a browser never inherits; a strike set on a label shows without inheritance.
   */
  customCSSInheritanceList: [
    'color',
    'direction',
    'font-family',
    'font-size',
    'font-style',
    'font-weight',
    'letter-spacing',
    'line-height',
    'text-align',
    'text-shadow',
  ],
  enableCSSInvalidation: true,
};

/**
 * Set `TEMPLATE_CSS_OPTIONS` on each bundle's template plugin. The vanilla Lynx plugin creates one
 * per entry, named `lynx:rsbuild:vanilla:template:<entry>`, and has no option of its own for
 * these (the React and Vue Lynx plugins do), so this adds them to the options it gives.
 */
const pluginAuwlaLynxCss: RsbuildPlugin = {
  name: 'auwla:lynx-css',
  // The vanilla Lynx plugin adds the template plugins late, in its own `post` step; this plugin
  // is set up after it, and its step runs after that one.
  enforce: 'post',
  pre: ['lynx:rsbuild:vanilla'],
  setup(api) {
    api.modifyBundlerChain({
      order: 'post',
      handler(chain) {
        for (const entry of Object.keys(ENTRIES)) {
          chain.plugin(`lynx:rsbuild:vanilla:template:${entry}`).tap(([options, ...rest]) => {
            return [{ ...options, ...TEMPLATE_CSS_OPTIONS }, ...rest];
          });
        }
      },
    });
  },
};

/**
 * Pass the compiled apps (`.auwla/<app>/*.auwla`, `build/build-apps.ts`) through the same
 * JavaScript transform as the rest of the page. They are plain JavaScript under the `.auwla`
 * name, which Rsbuild's rule for scripts does not match, so without this they reach Lynx as the
 * compiler wrote them. Lynx's main thread does not parse everything a browser does: the plugin's
 * transform lowers syntax such as `??=`, which compiled code uses.
 */
const pluginCompiledAuwla: RsbuildPlugin = {
  name: 'auwla:compiled-modules',
  setup(api) {
    api.modifyBundlerChain((chain) => {
      chain.module.rule('js').test(/\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts|auwla)$/);
    });
  },
};

export default defineConfig({
  environments: { lynx: {} },
  resolve: {
    alias: {
      // The runtime module the compiled apps import (`build/build-apps.ts`, `RUNTIME_PATH`).
      'auwla-native-runtime': './src/native-runtime.ts',
    },
  },
  source: {
    entry: ENTRIES,
    include: [/[\\/]node_modules[\\/]@lynx-js[\\/]lynx-runtime[\\/]/],
    define: {
      // The app's server, for a host that does not name one in the page's start data, such as Lynx
      // Explorer on a phone: `AUWLA_SERVER=http://localhost:3000 npm run phone` (`page.ts`).
      __AUWLA_SERVER__: JSON.stringify(process.env.AUWLA_SERVER ?? ''),
      // Log each request Lynx's own network makes, and each part of its response, for finding out
      // what a phone does: `AUWLA_NETWORK_LOG=1`, or `npm run phone -- --log-network`
      // (`network/background.ts`).
      __AUWLA_NETWORK_LOG__: JSON.stringify(process.env.AUWLA_NETWORK_LOG === '1'),
    },
  },
  output: {
    // Pictures go inside the bundle as data URLs. A bundle is one file the host loads from disk
    // or a phone downloads, so there is no server to fetch a picture from beside it.
    dataUriLimit: { image: Number.MAX_SAFE_INTEGER },
  },
  performance: {
    chunkSplit: { strategy: 'all-in-one' },
  },
  plugins: [
    pluginLynx({ output: { filename: { bundle: '[name].bundle' } } }),
    pluginLynxConfig({
      enableEventHandleRefactor: true,
      // Lynx's own `fetch` gives a response body as a stream only with this on: live data needs
      // each chunk as it arrives (`network/background.ts`).
      enableFetchAPIStandardStreaming: true,
    }),
    pluginAuwlaLynxCss,
    pluginCompiledAuwla,
  ],
});
