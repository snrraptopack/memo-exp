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
import { importedDefinition, type Module, type Resolved } from '../core/resolve';
import { unwrap } from '../core/syntax';

const SERVER = '@auwla/server';
/** The generated module that stands for `@auwla/server` where an application calls `serve()` (`application.ts`). */
export const SERVER_APPLICATION = './.auwla/server-application.ts';
/** What renders otherwise: to a string at once, to a stream, or a server page, which is sent as its data comes. */
const OTHER_RENDERERS = new Set(['renderToString', 'renderToReadableStream', 'page', 'createComponentPage', 'createServerPage']);

export function sendsWholePages(resolved: Resolved): boolean {
  const applications = new Set<Binding>();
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
            whole = servesWhole(node.arguments);
            const declarator = module.parentOf(node);
            if (is.VariableDeclarator(declarator) && is.Identifier(declarator.id)) {
              const binding = module.bindingOf(declarator.id);
              if (binding !== null) applications.add(binding);
            } else if (!is.ExportDefaultDeclaration(declarator)) {
              whole = false;
            }
          } else if (is.MemberExpression(node.callee) && propertyName(node.callee) === 'ssr') {
            whole = registersWhole(node.arguments);
          }
        }
      },
    });
    if (!whole) return false;
  }
  return serves && resolved.modules.every(({ module }) => module.bindings.every((binding) => {
    if (!applications.has(importedDefinition(binding) ?? binding)) return true;
    // Given to other code, it could be told anything.
    return binding.references.every((reference) => reference.inTypePosition || staysHere(reference.node, module));
  }));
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
  const mode = written.properties.find((entry) => is.Property(entry) && propertyKey(entry.key) === 'mode');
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

/** `app.get(…)`, `export default app` and `export { app }`. A computed member could be `ssr`. */
function staysHere(reference: Node, module: Module): boolean {
  const parent = module.parentOf(reference);
  if (is.MemberExpression(parent)) return parent.object === reference && propertyName(parent) !== null;
  return is.ExportDefaultDeclaration(parent) || is.ExportSpecifier(parent);
}
