/**
 * Whether an application's server only sends whole pages (`wiki/compiler/server.md`, "Whole pages"),
 * read from its code: then each component needs the program that writes such a page and no other
 * (`core/emit/whole-pages.ts`).
 *
 * A page is sent whole unless its policy says `mode: 'stream'`, which `serve({ render })` or
 * `app.ssr(App, …)` gives. So every policy has to be written where it is given, as an object whose
 * `mode` can be read. Anything this cannot follow keeps both programs.
 */
import { walk, type Binding, type Expression, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { importedDefinition, namespaceExport, namespaceModule, type Module, type Resolved } from '../core/resolve';
import { findAll, unwrap } from '../core/syntax';

const SERVER = '@auwla/server';
/** The generated module that stands for `@auwla/server` where an application calls `serve()` (`application.ts`). */
export const SERVER_APPLICATION = './.auwla/server-application.ts';
/** What renders otherwise: to a string at once, to a stream, or a server page, which is sent as its data comes. */
const OTHER_RENDERERS = new Set(['renderToString', 'renderToReadableStream', 'page', 'createComponentPage', 'createServerPage']);

export function sendsWholePages(resolved: Resolved): boolean {
  const applications = new Set<Binding>();
  const name = (binding: Binding | null): void => {
    if (binding !== null) applications.add(binding);
  };
  let serves = false;
  let whole = true;
  for (const { module, path } of resolved.modules) {
    // It passes on what the application gives.
    if (path === SERVER_APPLICATION) continue;
    if (module.imports.some((entry) => entry.specifier.startsWith(SERVER) && (entry.name === null || OTHER_RENDERERS.has(entry.name)))) return false;
    walk(module.program, {
      enter(node) {
        if (!whole) return;
        if (is.ImportExpression(node)) {
          if (is.Literal(node.source) && String(node.source.value).startsWith(SERVER)) whole = false;
        } else if ((is.ExportNamedDeclaration(node) || is.ExportAllDeclaration(node)) && node.source != null) {
          if (String(node.source.value).startsWith(SERVER)) whole = false;
        } else if (is.CallExpression(node)) {
          if (isServe(node.callee, module)) {
            serves = true;
            whole = servesWhole(node.arguments) && staysHere(node, module, name);
          } else if (is.MemberExpression(node.callee) && propertyName(node.callee) === 'ssr') {
            whole = registersWhole(node.arguments);
          }
        }
      },
    });
    if (!whole || startsElsewhere(module)) return false;
  }

  // Every name an application has, in any file. Following one can find another (`const api = app`).
  for (const application of applications) {
    for (const { module } of resolved.modules) {
      for (const binding of module.bindings) {
        const reached = namespaceModule(binding);
        if (reached?.exportedNames().some((exported) => applications.has(namespaceExport(reached, exported)!))) return false;
        if (binding !== application && importedDefinition(binding) !== application) continue;
        // Given to other code, it could be told anything.
        if (!binding.references.every((reference) => reference.inTypePosition || reference.isWrite || staysHere(reference.node, module, name))) return false;
      }
    }
  }
  return serves && resolved.modules.every(({ module }) => !handsOnDefault(module, resolved));
}

/** `const start = serve`: an application this does not see being made. */
function startsElsewhere(module: Module): boolean {
  return module.imports.some((entry) => entry.specifier === SERVER && entry.name === 'serve' && !entry.typeOnly
    && entry.local?.references.some((reference) => {
      const parent = module.parentOf(reference.node);
      return !reference.inTypePosition && !(is.CallExpression(parent) && parent.callee === reference.node);
    }));
}

/**
 * Whether another module of the program uses what this one exports as its default, where that is an
 * application: the import does not name the binding it came from.
 */
function handsOnDefault(module: Module, resolved: Resolved): boolean {
  const exported = findAll(module.program, 'ExportDefaultDeclaration')[0];
  if (exported === undefined || !findAll(module.program, 'CallExpression').some((call) => isServe(call.callee, module))) return false;
  return resolved.modules.some((other) => {
    return other.module.imports.some((entry) => entry.resolvedFile === module && entry.name === 'default' && !entry.typeOnly)
      || other.module.exports.some((entry) => entry.resolvedFile === module && entry.fromName === 'default');
  });
}

function isServe(callee: Node, module: Module): boolean {
  const binding = is.Identifier(callee) ? module.referenceOf(callee)?.binding : undefined;
  return binding != null && module.imports.some((entry) => entry.specifier === SERVER && entry.name === 'serve'
    && entry.local === binding);
}

/** `serve()` or `serve({ render: { … } })`. */
function servesWhole(given: readonly Node[]): boolean {
  if (given.length === 0) return true;
  const options = given.length === 1 ? unwrap(given[0]! as Expression) : null;
  if (options === null || !is.ObjectExpression(options) || !isPlain(options)) return false;
  const render = options.properties.find((entry) => is.Property(entry) && propertyKey(entry.key) === 'render');
  return render === undefined || (is.Property(render) && isWhole(render.value));
}

/** `app.ssr(App)`, `app.ssr(App, policy)`, `app.ssr('/admin', Admin, policy)`. */
function registersWhole(given: readonly Node[]): boolean {
  const [first] = given;
  if (given.length < 2) return first !== undefined && !is.SpreadElement(first);
  const policy = is.Literal(first) && typeof first.value === 'string' ? given[2] : given[1];
  return policy === undefined || isWhole(policy);
}

/** A policy written out, whose `mode` is not `stream`. `shell` is whole too: it is the page as it is at first. */
function isWhole(policy: Node): boolean {
  const written = unwrap(policy as Expression);
  if (!is.ObjectExpression(written) || !isPlain(written)) return false;
  const mode = written.properties.findLast((entry) => is.Property(entry) && propertyKey(entry.key) === 'mode');
  if (mode === undefined) return true;
  const value = is.Property(mode) ? unwrap(mode.value as Expression) : null;
  return value !== null && is.Literal(value) && (value.value === 'resolve' || value.value === 'shell');
}

/** Whether each property's name can be read. */
function isPlain(object: Extract<Node, { type: 'ObjectExpression' }>): boolean {
  return object.properties.every((entry) => is.Property(entry) && !entry.computed && propertyKey(entry.key) !== null);
}

function propertyKey(key: Node): string | null {
  return is.Identifier(key) ? key.name : is.Literal(key) ? String(key.value) : null;
}

function propertyName(member: Extract<Node, { type: 'MemberExpression' }>): string | null {
  return member.computed && !is.Literal(member.property) ? null : propertyKey(member.property);
}

/** The methods that register something and give the application back: `app.use(auth).ssr(App)`. */
const REGISTERS = new Set(['use', 'get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'ssr']);
/** What else it has, which code may take on its own (`Bun.serve({ fetch: app.fetch })`). */
const OTHERS = new Set(['fetch', 'idleTimeout', 'maxRequestBodySize', 'hostPaths', 'installServerFunctions', 'installDocumentTemplate', 'installIntegration']);

/**
 * Whether `application`, an expression that gives the application, is only used where this file
 * reads what it is told. A registration is called where it is named: taken as a value
 * (`const register = app.ssr`), or under a computed name, it could be given any policy. The names
 * it is given to are added to `named`.
 */
function staysHere(application: Node, module: Module, named: (binding: Binding | null) => void): boolean {
  const parent = module.parentOf(application);

  if (is.ParenthesizedExpression(parent) || is.TSAsExpression(parent) || is.TSSatisfiesExpression(parent) || is.TSNonNullExpression(parent)) {
    return staysHere(parent, module, named);
  }

  if (is.MemberExpression(parent)) {
    const name = parent.object === application ? propertyName(parent) : null;
    if (name === null || !REGISTERS.has(name)) return name !== null && OTHERS.has(name);
    const call = module.parentOf(parent);
    return is.CallExpression(call) && call.callee === parent && staysHere(call, module, named);
  }

  if (is.VariableDeclarator(parent)) {
    if (parent.init !== application || !is.Identifier(parent.id)) return false;
    named(module.bindingOf(parent.id));
    return true;
  }

  return is.ExpressionStatement(parent) || is.ExportDefaultDeclaration(parent) || is.ExportSpecifier(parent);
}
