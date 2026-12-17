/** Observe a captured default's own value, without following its original variable. */
import { b, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../core/syntax';
import type { CompileModulesOptions } from '../options';
import { DEFAULT_RUNTIME_PATH } from '../options';
import type { ModulePlan } from '../core/plan/model';
import { unwrap } from '../core/plan/jsx';
import { copy } from '../core/emit/copy';
import { Names } from '../core/emit/names';
import { expression, statement, statements } from '../core/emit/quote';
import type { EmittedModule } from './modules';

export function emitCapturedValues(
  plan: ModulePlan,
  emitted: EmittedModule,
  options: CompileModulesOptions,
): EmittedModule {
  const captures = plan.capturedExports ?? [];
  if (captures.length === 0) {
    return emitted;
  }

  const tree = copy(emitted.tree);
  const names = new Names(plan.module.module);
  for (const identifier of findAll(tree, 'Identifier')) {
    names.reserve(identifier.name);
  }
  for (const capture of captures) {
    names.reserve(capture.reader);
    names.reserve(capture.observer);
  }

  const runtime = names.fresh('_MD_default');
  const source = JSON.stringify(options.runtimePath ?? DEFAULT_RUNTIME_PATH);
  const declarations: Node[] = [statement(`import * as ${runtime} from ${source};`)];
  let setup: {
    readonly value: string;
    readonly holder: string;
    readonly batch: string;
    readonly notify: string;
    readonly initialized: string;
    readonly inferName: boolean;
    readonly hoisted: boolean;
  } | undefined;
  const privateExports = new Set(emitted.privateExports);

  for (const capture of captures) {
    const value = names.fresh('_defaultValue');
    const holder = names.fresh('_defaultHolder');
    const version = names.fresh('_defaultVersion');
    const key = names.fresh('_defaultKey');
    const batch = names.fresh('_defaultWrites');
    const notify = names.fresh('_mutated_default');
    const current = names.fresh('_version_default');
    const initialized = names.fresh('_defaultReady');

    declarations.push(...statements(`
      let $$version = 0;
      var $$key = {};
      var $$initialized = false;
      const $$batch = $$runtime.createSharedWrites([$$key], []);
      function $$notify() {
        $$version++;
        $$batch.mark($$key);
      }
      function $$current() { return $$version; }
      function $$reader() {
        return $$runtime.trackRead($$current, $$value, $$key);
      }
      function $$observer(snapshot) {
        if ($$key !== void 0) {
          $$runtime.trackRead($$current, void 0, $$key);
          if (snapshot && $$initialized) return $$value;
        }
      }
      export { $$reader, $$observer };
    `, { version, key, batch, runtime, notify, current, value, initialized, reader: capture.reader, observer: capture.observer }));

    const original = capture.exported.node as Extract<Node, { type: 'ExportDefaultDeclaration' }>;
    const input = unwrap(original.declaration);
    // An anonymous declaration is captured only for a server render's record (`captured-plan.ts`).
    const hoisted = is.FunctionDeclaration(input);
    const inferName = is.ArrowFunctionExpression(input) || is.ClassDeclaration(input)
      || ((is.FunctionExpression(input) || is.ClassExpression(input)) && input.id === null);
    if (hoisted) {
      // `export default function () {}` is set up before the module's first statement and named
      // `default`; the captured declaration is hoisted too, exported live, and given that name first.
      declarations.push(...statements(`
        Object.defineProperty($$value, 'name', { value: 'default', configurable: true });
        $$initialized = true;
        $$runtime.watchSharedRoots($$batch, [{ read: () => $$value, notify: $$notify }]);
      `, { value, initialized, runtime, batch, notify }));
    }
    setup = { value, holder, batch, notify, initialized, inferName, hoisted };
    privateExports.add(capture.reader);
    privateExports.add(capture.observer);
  }

  tree.body = tree.body.flatMap((node) => {
    // ESM has one default export. Shared-owner composition may replace the
    // statement's AST identity, but preserves this native module declaration.
    const captured = setup;
    if (captured === undefined || !is.ExportDefaultDeclaration(node)) {
      return [node];
    }

    const { value, holder, batch, notify, initialized, inferName, hoisted } = captured;
    if (hoisted) {
      const declared = { ...copy(node.declaration as Node), id: b.Identifier({ name: value }) } as Node;
      return [declared, statement('export { $$value as default };', { value })] as typeof tree.body;
    }
    // An anonymous class declaration is the same class as an expression.
    const declaration = is.ClassDeclaration(node.declaration)
      ? { ...node.declaration, type: 'ClassExpression' } as Node
      : node.declaration;
    const initialize = inferName ? [
      // A property initializer supplies the same contextual name as a native
      // default export. Keep the read separate: Bun folds a one-expression
      // property extraction and incorrectly infers the temporary's name.
      statement('let $$holder = { default: $$expression };', { holder, expression: declaration }),
      statement('const $$value = $$holder.default;', { value, holder }),
      statement('$$holder = null;', { holder }),
    ] : [statement('const $$value = $$expression;', { value, expression: node.declaration })];
    const exported = copy(node);
    exported.declaration = expression('$$value', { value });
    return [
      ...initialize,
      statement('$$initialized = true;', { initialized }),
      statement('$$runtime.watchSharedRoots($$batch, [{ read: () => $$value, notify: $$notify }]);', { runtime, batch, value, notify }),
      exported,
    ];
  });

  let insertion = 0;
  while (insertion < tree.body.length) {
    const entry = tree.body[insertion]!;
    if (!is.ExpressionStatement(entry) || typeof entry.directive !== 'string') {
      break;
    }
    insertion++;
  }
  tree.body.splice(insertion, 0, ...declarations as typeof tree.body);
  return { ...emitted, tree, privateExports };
}
