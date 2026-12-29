/**
 * The last step of a bundle on a Mac: Lynx's encoder turns the page's scripts and styles into the file that Lynx reads.
 *
 * Lynx has that encoder twice, as code compiled for a Mac or for Linux, and as WebAssembly for every other system. The one
 * for a Mac (`@lynx-js/tasm` 0.0.58) stops the whole process with a segmentation fault on our pages, in Node and in Bun alike.
 * So a Mac takes the one that Windows has always had, and both make the same bundle.
 *
 * To see whether a newer version still does it, leave this plugin out of `lynxBundler` and let GitHub's Mac bundle a page
 * (`.github/workflows/ios.yml`).
 */
import type { RsbuildPlugin, Rspack } from '@rsbuild/core';

/** What Lynx's own plugin offers to others (`LynxTemplatePlugin`), as far as it is used here. */
interface LynxTemplates {
  readonly LynxTemplatePlugin: {
    getLynxTemplatePluginHooks(compilation: Rspack.Compilation): {
      readonly encode: {
        tapPromise(
          options: { readonly name: string; readonly stage: number },
          encode: (args: { readonly encodeOptions: object }) => Promise<{ buffer: Buffer; debugInfo: string }>,
        ): void;
      };
    };
  };
}

const NAME = 'auwla:mac-encoder';

/** The plugin, to be listed after Lynx's own. It does nothing on other systems. */
export const pluginMacEncoder: RsbuildPlugin = {
  name: NAME,
  setup(api) {
    if (process.platform !== 'darwin') {
      return;
    }

    api.modifyRspackConfig((config) => {
      const { LynxTemplatePlugin } = api.useExposed<LynxTemplates>(Symbol.for('LynxTemplatePlugin'))!;
      config.plugins.push({
        name: NAME,
        apply(compiler: Rspack.Compiler) {
          compiler.hooks.thisCompilation.tap(NAME, (compilation) => {
            // The first to answer encodes the page, and Lynx's own is at a later stage.
            LynxTemplatePlugin.getLynxTemplatePluginHooks(compilation).encode.tapPromise({ name: NAME, stage: 0 }, async ({ encodeOptions }) => {
              const { encode_wasm: encode } = await import('@lynx-js/tasm');
              const { buffer, lepus_debug: debugInfo } = await encode(encodeOptions);
              return { buffer, debugInfo };
            });
          });
        },
      });
    });
  },
};
