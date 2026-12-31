/**
 * What a `@media` asks, and who can say it: Lynx knows the size of the window, and a phone's tells it of the dark look. All else
 * is asked of the page (`css-media.ts`), or known as the app is built.
 */
import { generate, List, parse, walk, type Atrule, type CssNode } from 'css-tree';

/** What a query has when Lynx can say it: sizes and the dark look, one after the other. */
const KNOWN = /^(?:(?:only\s+)?(?:screen|all)|\((?:(?:min-|max-)?(?:width|height)|prefers-color-scheme)\s*:[^()]*\)|\([^():]*\b(?:width|height)\b[^():]*\))$/;

/** The dark look by another name, where the page has to say it. */
const SCHEME = 'prefers-color-scheme';
const SCHEME_OF_PAGE = '-aw-color-scheme';

/** What a query asks, in small letters. `generate` leaves out spaces where a parser needs none, and a reader does. */
function written(prelude: CssNode): string {
  return generate(prelude).toLowerCase().replace(/\)(and|or)\b/g, ') $1').replace(/\b(and|or|not)\(/g, '$1 (');
}

/** What a `@media` asks that Lynx can't say, as the page is asked it. Undefined for one that Lynx knows. */
export function queryForPage(prelude: CssNode): string | undefined {
  const query = written(prelude);
  const isKnown = query.split(',').every((one) => one.split(/\s+(?:and|or)\s+|(?<=\))(?:and|or)\s*(?=\()/).every((part) => KNOWN.test(part.trim())));
  return isKnown ? undefined : query.replaceAll(SCHEME_OF_PAGE, SCHEME);
}

/** Whether what is in `node` has a class around it that says when it counts: one of the page's, or of a box by its size (`css-containers.ts`). */
export function hasMark({ name, prelude }: Atrule): boolean {
  return prelude !== null && (name === 'container' || (name === 'media' && !/^(?:print)?$/.test(queryForPage(prelude) ?? '')));
}

/**
 * `css` with the dark look asked of the page. Lynxtron can't tell its engine that the PC is set to one, and the engine says light
 * for ever. The page is told by the host (`desktop/device.js`).
 */
export function withSchemeOfPage(css: string): string {
  return css.replace(/@media\b[^{]*/g, (query) => query.replaceAll(SCHEME, SCHEME_OF_PAGE));
}

/** What a phone is, which never changes: a finger does not hover, and is not as fine as a mouse (`lynx/window/media-query.ts`). */
const FINGER = /^\((?:any-)?(?:hover:none|pointer:coarse)\)$/;
const MOUSE = /^\((?:any-)?(?:hover(?::hover)?|pointer:fine)\)$/;
/** What only a window on a desktop is, for the title bar that an app draws there. */
const OWN_BAR = /^\(display-(?:mode:(?:borderless|window-controls-overlay)|state:(?:maximized|minimized))\)$/;

/**
 * `css` for a phone: without what is for a mouse, `@media (hover: hover)`, or for a window, `(display-mode: borderless)`, and what is
 * for a finger as if nothing was asked.
 */
export function forFingers(css: string): string {
  if (!/@media[^{]*\b(?:hover|pointer|display-(?:mode|state))\b/.test(css)) {
    return css;
  }
  const ast = parse(css, { parseCustomProperty: false });
  walk(ast, {
    visit: 'Atrule',
    leave(node: CssNode, item, list) {
      if (node.type !== 'Atrule' || node.name !== 'media' || node.prelude === null || node.block === null || item === null || list === null) {
        return;
      }
      const query = written(node.prelude);
      if (query.split(',').every((one) => MOUSE.test(one) || OWN_BAR.test(one))) {
        list.remove(item);
      } else if (FINGER.test(query)) {
        list.replace(item, new List<CssNode>().fromArray(node.block.children.toArray()));
      }
    },
  });
  return generate(ast);
}
