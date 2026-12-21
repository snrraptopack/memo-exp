/**
 * `<head>` in markup (`wiki/compiler/head.md`): its title, meta and link tags go into the
 * document's head while the component is on the page.
 *
 *     <main>                                     <main>
 *       <head>                                     {$headValue(<>
 *         <title>"{page.title} · Desk"</title>         <title>{page.title} · Desk</title>
 *       </head>                                    </>)}
 *     </main>                                    </main>
 *
 * `headValue` (`runtime/src/head.ts`) is a value its site shows like any other, so the tags
 * follow what they read with no special case in the rest of the compiler. Only the tags are
 * rewritten; the content stays where it was written, so its errors are reported there.
 *
 * Checked here: `<head>` takes no attributes and holds only `title`, `meta`, `link` and window
 * menus (which also catches `<head>` written for `<header>`), with one `<title>` at most. A window
 * menu is `<menu label>` holding `<menuitem label>` items and nested menus; a native window shows
 * it, and a browser's head leaves it out (`runtime/src/head.ts`, `HeadMenu`).
 */
import { parse, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../../core/syntax';
import { CompileError, type Explanation } from '../../core/diagnostics';
import { applyEditsWithOrigin, UNEDITED, type Edit, type TextOrigin } from '../../core/parse/text-edits';
import { DEFAULT_RUNTIME_PATH } from '../../options';

type JsxElement = Extract<Node, { type: 'JSXElement' }>;

const ALLOWED = new Set(['title', 'meta', 'link', 'menu']);

/** What a window menu holds: items, and submenus. */
const MENU_ENTRIES = new Set(['menuitem', 'menu']);

/** A quick look before parsing: most modules have no `<head>`. */
export function mayHaveHead(source: string): boolean {
  return /<head[\s>/]/.test(source);
}

/**
 * `runtimePath` is the module the compiled code takes its runtime from (`options.ts`). `headValue`
 * comes from that same module: a build with its own runtime entry, such as a native renderer's,
 * would otherwise load a second copy of the runtime, whose head store no block ever reaches.
 */
export function lowerHeadWithOrigin(
  path: string,
  source: string,
  runtimePath: string = DEFAULT_RUNTIME_PATH,
): { text: string; origin: TextOrigin } {
  if (!mayHaveHead(source)) return { text: source, origin: UNEDITED };
  const { program } = parse(source, { lang: 'tsx', sourceType: 'module' });
  const heads = findAll(program, 'JSXElement').filter(isHead);
  if (heads.length === 0) return { text: source, origin: UNEDITED };

  const error = (explanation: Explanation, node: Node) => CompileError.at(explanation, path, source, node.start);
  const parents = parentsOf(program);
  const name = freshName(source, '$headValue');
  const edits: Edit[] = [{ start: 0, end: 0, text: `import { headValue as ${name} } from ${JSON.stringify(runtimePath)};\n` }];

  for (const head of heads) {
    check(head, error);
    const parent = parents.get(head);
    // A JSX child is wrapped in braces; anywhere else (`return <head>…</head>`) it is an expression.
    const child = parent !== undefined && (is.JSXElement(parent) || is.JSXFragment(parent));
    const closing = head.closingElement;
    if (closing === null) {
      edits.push({ start: head.start, end: head.end, text: child ? '' : 'null' });
      continue;
    }
    edits.push({ start: head.openingElement.start, end: head.openingElement.end, text: `${child ? '{' : ''}${name}(<>` });
    edits.push({ start: closing.start, end: closing.end, text: `</>)${child ? '}' : ''}` });
  }
  return applyEditsWithOrigin(source, edits);
}

function isHead(element: JsxElement): boolean {
  const name = element.openingElement.name;
  return is.JSXIdentifier(name) && name.name === 'head';
}

function check(head: JsxElement, error: (explanation: Explanation, node: Node) => CompileError): void {
  const attribute = head.openingElement.attributes[0];
  if (attribute !== undefined) {
    throw error({
      what: '<head> has an attribute',
      why: 'A component\'s <head> only adds its tags to the document\'s head, which the page owns, so there is nothing for an attribute to set.',
      fix: 'Remove the attribute. Put attributes on the <title>, <meta> or <link> tags inside instead.',
      code: 'AW-H001',
    }, attribute);
  }
  let titles = 0;
  for (const child of head.children) {
    if (is.JSXText(child)) {
      if (child.value.trim() !== '') {
        throw error({
          what: `<head> holds the text "${child.value.trim().slice(0, 40)}"`,
          why: 'The document\'s head isn\'t shown, so text there never reaches the page.',
          fix: 'Put the text inside a <title>, or move it into the page\'s markup.',
          example: { before: '<head>Orders</head>', after: '<head><title>Orders</title></head>' },
          code: 'AW-H002',
        }, child);
      }
      continue;
    }
    if (!is.JSXElement(child)) continue;
    const name = child.openingElement.name;
    const tag = is.JSXIdentifier(name) ? name.name : '';
    if (!ALLOWED.has(tag)) {
      throw error({
        what: tag === '' ? '<head> holds an element other than <title>, <meta>, <link> or <menu>' : `<head> holds a <${tag}>`,
        why: 'A component\'s <head> adds tags to the document\'s head, which only <title>, <meta> and <link> belong in, '
          + 'and window menus to a native window; anything else there isn\'t shown.',
        fix: tag === ''
          ? 'Move the element into the page\'s markup.'
          : `Move the <${tag}> into the page's markup. If you meant the page's header, write <header>.`,
        example: { before: '<head><nav>…</nav></head>', after: '<header><nav>…</nav></header>' },
        code: 'AW-H002',
      }, child);
    }
    if (tag === 'menu') {
      checkMenu(child, error);
    }
    if (tag === 'title' && ++titles > 1) {
      throw error({
        what: 'This <head> has a second <title>',
        why: 'A document has one title, so the second would replace the first.',
        fix: 'Keep one <title>, and put both parts in it.',
        example: { before: '<title>{page.title}</title>\n<title>Desk</title>', after: '<title>{page.title} · Desk</title>' },
        code: 'AW-H003',
      }, child);
    }
  }
}

/**
 * A window menu: a `label`, and only `<menuitem label>` items and nested `<menu label>` submenus
 * inside, around which expressions (an `if`, a `for`) may choose. An item's words are its label,
 * so it holds nothing.
 */
function checkMenu(menu: JsxElement, error: (explanation: Explanation, node: Node) => CompileError): void {
  requireLabel(menu, 'menu', error);

  for (const child of menu.children) {
    if (is.JSXText(child)) {
      if (child.value.trim() !== '') {
        throw error({
          what: `<menu> holds the text "${child.value.trim().slice(0, 40)}"`,
          why: 'A window menu shows its items\' labels, so text between them has nowhere to go.',
          fix: 'Give the words to a <menuitem> as its label.',
          example: { before: '<menu label="File">New</menu>', after: '<menu label="File"><menuitem label="New" /></menu>' },
          code: 'AW-H005',
        }, child);
      }
      continue;
    }
    if (!is.JSXElement(child)) continue;

    const name = child.openingElement.name;
    const tag = is.JSXIdentifier(name) ? name.name : '';
    if (!MENU_ENTRIES.has(tag)) {
      throw error({
        what: tag === '' ? '<menu> holds an element other than <menuitem> or <menu>' : `<menu> holds a <${tag}>`,
        why: 'A window menu shows items and submenus only.',
        fix: 'Use <menuitem label="…"> for an item and <menu label="…"> for a submenu.',
        example: { before: '<menu label="File"><button>New</button></menu>', after: '<menu label="File"><menuitem label="New" /></menu>' },
        code: 'AW-H005',
      }, child);
    }

    if (tag === 'menu') {
      checkMenu(child, error);
      continue;
    }

    requireLabel(child, 'menuitem', error);
    const content = child.children.find((part) => !is.JSXText(part) || part.value.trim() !== '');
    if (content !== undefined) {
      throw error({
        what: '<menuitem> has content',
        why: 'A menu item shows its label, so anything inside it would never be seen.',
        fix: 'Put the words in its label, and close the tag: <menuitem label="…" />.',
        example: { before: '<menuitem>New</menuitem>', after: '<menuitem label="New" />' },
        code: 'AW-H005',
      }, content);
    }
  }
}

/** A window menu or item needs a `label`: it is what the menu shows. */
function requireLabel(
  element: JsxElement,
  tag: 'menu' | 'menuitem',
  error: (explanation: Explanation, node: Node) => CompileError,
): void {
  const labelled = element.openingElement.attributes.some((attribute) => {
    return is.JSXAttribute(attribute) && is.JSXIdentifier(attribute.name) && attribute.name.name === 'label';
  });
  if (labelled) return;

  throw error({
    what: `<${tag}> has no label`,
    why: tag === 'menu' ? 'The label is the menu\'s name in the window\'s menu bar.' : 'The label is the words the menu shows for the item.',
    fix: `Add a label: <${tag} label="…">.`,
    code: 'AW-H004',
  }, element);
}

/** `base`, or `base` with a number, that the module's text does not already use. */
function freshName(source: string, base: string): string {
  let name = base;
  for (let suffix = 2; source.includes(name); suffix++) name = `${base}${suffix}`;
  return name;
}

/** Every node's parent. */
function parentsOf(root: Node): Map<Node, Node> {
  const parents = new Map<Node, Node>();
  const visit = (node: Node) => {
    for (const value of Object.values(node)) {
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child !== null && typeof child === 'object' && typeof (child as Node).type === 'string') {
          parents.set(child as Node, node);
          visit(child as Node);
        }
      }
    }
  };
  visit(root);
  return parents;
}
