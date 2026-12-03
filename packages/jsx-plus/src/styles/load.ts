/**
 * The stylesheet step (`stylesheet.ts`), loaded the first time a file with a `<style>` needs it.
 *
 * It parses CSS with CSS Tree, whose import builds its whole grammar: about 85 ms in Bun and
 * 250 ms in Node (2026-12-02), a quarter of JSX+'s load. A project, or the editor's checker,
 * whose `.auwla` files have no styles never pays it. `normalize.ts` imports this module as
 * `#auwla-stylesheet` (`package.json`, "imports"): here for Bun and Node, and `load-browser.ts`,
 * a plain import, in the compiler's browser build, which has no `require`.
 *
 * The step is required through the package's own export, `@auwla/jsx-plus/stylesheet`, so Bun
 * reads its source and Node its built entry (`rolldown.config.ts`), which shares its chunks with
 * the rest of JSX+: one `JsxPlusError` class, whichever loaded first.
 */
import { createRequire } from 'node:module';
import type * as Stylesheet from './stylesheet';

let loaded: typeof Stylesheet.stylesheetRecipe | undefined;

export function stylesheetRecipe(...args: Parameters<typeof Stylesheet.stylesheetRecipe>): ReturnType<typeof Stylesheet.stylesheetRecipe> {
  loaded ??= (createRequire(import.meta.url)('@auwla/jsx-plus/stylesheet') as typeof Stylesheet).stylesheetRecipe;
  return loaded(...args);
}
