import { pluginLynxConfig } from '@lynx-js/config-rsbuild-plugin';
import { pluginLynx } from '@lynx-js/rsbuild-plugin';
import type { LynxTemplatePlugin } from '@lynx-js/template-webpack-plugin';
import { defineConfig, type RsbuildPlugin } from '@rsbuild/core';

/**
 * Restyle an element's descendants when its classes change.
 *
 * Auwla's styles select through ancestors, as `.row.done .title` does. Lynx only recalculates
 * such a rule for the descendants when CSS invalidation is on; otherwise a rule matches the
 * classes an element had when it was created, and a later class change on the row restyles the
 * row but not its title. The template plugin leaves it off by default, and `pluginLynxConfig`
 * does not pass this option on, so this plugin sets it on each bundle as it is encoded.
 *
 * https://lynxjs.org/api/rspeedy/react-rsbuild-plugin.pluginreactlynxoptions.enablecssinvalidation
 */
const pluginCssInvalidation: RsbuildPlugin = {
  name: 'auwla:lynx-css-invalidation',
  setup(api) {
    api.modifyBundlerChain((chain) => {
      // The Lynx plugin shares its template plugin class, as `pluginLynxConfig` uses it.
      const exposed = api.useExposed<{ LynxTemplatePlugin: typeof LynxTemplatePlugin }>(
        Symbol.for('LynxTemplatePlugin'),
      );
      if (exposed === undefined) {
        throw new Error('auwla: the Lynx plugin did not share its template plugin.');
      }

      const { LynxTemplatePlugin: TemplatePlugin } = exposed;
      chain.plugin('auwla:lynx-css-invalidation').use(class {
        apply(compiler: Parameters<LynxTemplatePlugin['apply']>[0]) {
          compiler.hooks.thisCompilation.tap('auwla:lynx-css-invalidation', (compilation) => {
            TemplatePlugin.getLynxTemplatePluginHooks(compilation).beforeEncode.tap(
              'auwla:lynx-css-invalidation',
              (template) => {
                template.encodeData.compilerOptions.enableCSSInvalidation = true;
                return template;
              },
            );
          });
        }
      });
    });
  },
};

/** One Lynx bundle per app: `dist/counter.bundle` and `dist/todo.bundle`. */
export default defineConfig({
  environments: { lynx: {} },
  source: {
    entry: {
      counter: './src/counter-page.ts',
      todo: './src/todo-page.ts',
    },
    include: [/[\\/]node_modules[\\/]@lynx-js[\\/]lynx-runtime[\\/]/],
  },
  performance: {
    chunkSplit: { strategy: 'all-in-one' },
  },
  plugins: [
    pluginLynx({ output: { filename: { bundle: '[name].bundle' } } }),
    pluginLynxConfig({ enableEventHandleRefactor: true }),
    pluginCssInvalidation,
  ],
});
