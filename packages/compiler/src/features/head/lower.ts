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
 * Checked here: `<head>` takes no attributes and holds only `title`, `meta` and `link` (which also
 * catches `<head>` written for `<header>`), with one `<title>` at most.
 */
import { parse, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../../core/syntax';
import { CompileError, type Explanation } from '../../core/diagnostics';
import { applyEditsWithOrigin, UNEDITED, type Edit, type TextOrigin } from '../../core/parse/text-edits';
import { DEFAULT_RUNTIME_PATH } from '../../options';

type JsxElement = Extract<Node, { type: 'JSXElement' }>;

const ALLOWED = new Set(['title', 'meta', 'link']);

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
        what: tag === '' ? '<head> holds an element other than <title>, <meta> or <link>' : `<head> holds a <${tag}>`,
        why: 'A component\'s <head> adds tags to the document\'s head, which only <title>, <meta> and <link> belong in; '
          + 'anything else there isn\'t shown.',
        fix: tag === ''
          ? 'Move the element into the page\'s markup.'
          : `Move the <${tag}> into the page's markup. If you meant the page's header, write <header>.`,
        example: { before: '<head><nav>…</nav></head>', after: '<header><nav>…</nav></header>' },
        code: 'AW-H002',
      }, child);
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
