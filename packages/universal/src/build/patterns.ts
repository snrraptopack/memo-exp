/**
 * A pattern with `\p{…}`, in what PrimJS can read. The engine of a native page knows none, so it is spelled out: thousands of
 * characters.
 *
 * **They are in the app once**, however many patterns have them (`unicode-classes.ts`).
 *
 * **One in a function is made once**, and not at every call:
 *
 *     /\p{L}$/u.test(symbol)   →   (__auwlaPattern0 || (__auwlaPattern0 = /\p{L}$/u)).test(symbol)
 *
 * Reading that text took 2.5 ms in a desktop app, twice for each price that was written. A browser keeps a pattern ready, so
 * code has them in its functions, and should.
 *
 * Each time code comes by a pattern it gets an object of its own, with a place it goes on from (`lastIndex`). So only one
 * that nothing holds on to is kept: tried where it stands (`.test`, `.exec`), or given to a text's own method. One with
 * `g` starts at the beginning again. The others stay as they are written, and so does a pattern outside any function,
 * which is made once as it is.
 */
import { parse, walk, type Node } from 'yuku';
import { languageOf } from './script-names.ts';
import { piecesOf } from './unicode-classes.ts';

/** Whether `code` may have one at all, which most modules do not. */
const MAY_HAVE = /\\p\{/i;

/** What a pattern does itself, and what a text does with one. */
const OWN_METHODS: ReadonlySet<string> = new Set(['test', 'exec']);
const TEXT_METHODS: ReadonlySet<string> = new Set(['match', 'matchAll', 'replace', 'replaceAll', 'search', 'split']);

const FUNCTIONS: ReadonlySet<string> = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

/** Whether a line has `\-` and, after it, what may be the end of a pattern with `u` or `v`. */
const MAY_ESCAPE_A_DASH = /\\-.*\/[a-z]*[uv]/;

/**
 * `code` with patterns that PrimJS can read. It stops at `\-` in one with `u`, which every browser takes: `/[\w\-]/u`.
 * The dash is written as its number instead, `/[\w\x2d]/u`, which is the same character. `path` is its file.
 */
export function withDashesSpelledOut(code: string, path = 'module.ts'): string {
  if (!MAY_ESCAPE_A_DASH.test(code)) {
    return code;
  }

  let result = '';
  let done = 0;
  walk(parse(code, { lang: languageOf(path), sourceType: 'module' }).program, {
    Literal(node) {
      const { regex } = node as { readonly regex?: { readonly flags: string } | null };
      if (regex == null || !/[uv]/.test(regex.flags)) {
        return;
      }
      // Two characters at a time after a backslash, so that the second of `\\` does not begin the next.
      const written = code.slice(node.start, node.end).replace(/\\./g, (escaped) => escaped === '\\-' ? '\\x2d' : escaped);
      result += code.slice(done, node.start) + written;
      done = node.end;
    },
  });
  return result + code.slice(done);
}

/** `code` with those patterns kept. `path` is its file, and `moduleOf` has a module for the characters of `\p{L}`. Without it they stay as written. */
export function withPatternsKept(code: string, path = 'module.ts', moduleOf?: (property: string) => string): string {
  if (!MAY_HAVE.test(code)) {
    return code;
  }

  const file = parse(code, { lang: languageOf(path), sourceType: 'module' });
  const names: string[] = [];
  const isModule = file.program.body.some(({ type }) => /^(?:Import|Export)/.test(type));
  /** The name in this file for each class, by its module. */
  const classes = new Map<string, string>();
  const classOf = (property: string): string => {
    const module = JSON.stringify(moduleOf!(property));
    if (!isModule) {
      return `require(${module}).default`;
    }
    const name = classes.get(module) ?? `__auwlaClass${classes.size}`;
    classes.set(module, name);
    return name;
  };
  /** A pattern as it goes into the app. */
  const inPlace = (node: Node, { pattern, flags }: { readonly pattern: string; readonly flags: string }): string => {
    const pieces = moduleOf === undefined ? undefined : piecesOf(pattern, flags);
    return pieces === undefined
      ? code.slice(node.start, node.end)
      // Nothing happens by making it, so one that nobody asks for is left out.
      : `/* @__PURE__ */ new RegExp(${pieces.map((piece) => ('text' in piece ? JSON.stringify(piece.text) : classOf(piece.property))).join(' + ')}, ${JSON.stringify(flags)})`;
  };
  let result = '';
  let done = 0;
  walk(file.program, {
    Literal(node, place) {
      const pattern = (node as { readonly regex?: { readonly pattern: string; readonly flags: string } | null }).regex;
      if (pattern == null || !MAY_HAVE.test(pattern.pattern) || pattern.flags.includes('y')) {
        return;
      }
      const written = inPlace(node, pattern);
      const around = place.ancestors();
      if (!around.some(({ type }) => FUNCTIONS.has(type)) || !isUsedAtOnce(node, around)) {
        if (written !== code.slice(node.start, node.end)) {
          result += `${code.slice(done, node.start)}(${written})`;
          done = node.end;
        }
        return;
      }

      const name = `__auwlaPattern${names.length}`;
      names.push(name);
      const kept = `${name} || (${name} = ${written})`;
      result += code.slice(done, node.start) + (pattern.flags.includes('g') ? `((${kept}).lastIndex = 0, ${name})` : `(${kept})`);
      done = node.end;
    },
  });
  // At the end, so that every line stays where it was. A `var` is there from the start.
  if (done === 0) {
    return code;
  }
  const kept = names.length === 0 ? '' : `var ${names.join(', ')};\n`;
  const imports = [...classes].map(([module, name]) => `import ${name} from ${module};\n`).join('');
  return `${result}${code.slice(done)}\n${kept}${imports}`;
}

/** Whether `pattern` is tried where it stands, or given to a text's own method. `around` ends with what it is right in. */
function isUsedAtOnce(pattern: Node, around: readonly Node[]): boolean {
  const [call, parent] = around.slice(-2);
  if (parent?.type === 'MemberExpression') {
    return parent.object === pattern && OWN_METHODS.has(methodName(parent)) && call?.type === 'CallExpression' && call.callee === parent;
  }
  return parent?.type === 'CallExpression' && parent.arguments[0] === pattern
    && parent.callee.type === 'MemberExpression' && TEXT_METHODS.has(methodName(parent.callee));
}

function methodName(member: Node & { readonly type: 'MemberExpression' }): string {
  return !member.computed && member.property.type === 'Identifier' ? member.property.name : '';
}
