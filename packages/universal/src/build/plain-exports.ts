/**
 * The functions that a bundle's modules export, as plain values in place of getters.
 *
 *     __webpack_require__.d(__webpack_exports__, { JZ: () => (getActive), v: () => (version) });
 *     __webpack_require__.d(__webpack_exports__, { v: () => (version) }, { JZ: getActive });
 *
 * The bundler joins modules into one where it can, and a call from one to another is then a call like any other. It
 * cannot join a module that two parts of the bundle use, and an app's native page has two parts: the page itself, and
 * the app's modules, which run once the page has the phone's saved data (`pageEntry`). So the runtime, the page's tree
 * and the data layer stay apart, and each call into them first calls a getter for the function. In an engine that only
 * interprets, as Lynx's main thread has, that is one call in six of all that opening a page makes.
 *
 * A getter is needed for what may change, or has no value yet as the module starts. **A function declaration that
 * nothing assigns to is neither**: JavaScript has it ready before the first line of its module runs. The parser says
 * which those are, and every other export keeps its getter.
 */
import { parse, type Node } from 'yuku';

/** How the bundler writes a module's exports, up to the first of them. */
const EXPORTS = '__webpack_require__.d(__webpack_exports__, {';

/** One of them, on its own line: `JZ: () => (/* binding *\/ getActive),`. */
const EXPORT = /^\s*([\w$]+|"[^"]*"): \(\) => \((?:\/\* [^*]* \*\/ )?([\w$]+)\),?\s*$/;

/** The bundler's own function for exports, which takes the plain ones after the getters. */
const TAKES_VALUES = /__webpack_require__\.d = \(exports, getters, values\)/;

/** `code`, a finished script of the bundler that is not minified yet, with those exports as values. */
export function withPlainExports(code: string): string {
  if (!code.includes(EXPORTS) || !TAKES_VALUES.test(code)) {
    return code;
  }

  const file = parse(code, { lang: 'js', sourceType: 'script', analyze: true });
  let result = '';
  let done = 0;
  for (let start = code.indexOf(EXPORTS); start !== -1; start = code.indexOf(EXPORTS, start + 1)) {
    const from = start + EXPORTS.length;
    const end = code.indexOf('});', from);
    const getters: string[] = [];
    const values: string[] = [];
    let at = from;
    for (const line of code.slice(from, end).split('\n')) {
      const written = EXPORT.exec(line);
      if (written !== null) {
        const name = written[2]!;
        const node = file.nodeAt(at + line.lastIndexOf(name)) as Node | null;
        if (node !== null && isFixedFunction(node)) {
          values.push(`${written[1]!}: ${name}`);
        } else {
          getters.push(line.trim().replace(/,$/, ''));
        }
      } else if (line.trim() !== '') {
        // Written in a way that is not known here: it stays.
        getters.push(line.trim().replace(/,$/, ''));
      }
      at += line.length + 1;
    }
    if (values.length > 0) {
      result += `${code.slice(done, from)} ${getters.join(', ')} }, { ${values.join(', ')} });`;
      done = end + '});'.length;
    }
  }
  return result + code.slice(done);

  /** Whether `node` names a function that its module declares, and that is that function for good. */
  function isFixedFunction(node: Node): boolean {
    if (node.type !== 'Identifier') {
      return false;
    }
    const binding = file.referenceOf(node)?.binding;
    if (binding == null || binding.declarations.length !== 1 || binding.references.some((reference) => reference.isWrite)) {
      return false;
    }
    const declaration = file.parentOf(binding.declarations[0]! as Node);
    if (declaration?.type !== 'FunctionDeclaration') {
      return false;
    }
    // Among the module's own statements, as the list of exports is. One in a block is there only once the block runs.
    const body = file.parentOf(declaration);
    return body !== null && [...file.ancestors(node)].includes(body);
  }
}
