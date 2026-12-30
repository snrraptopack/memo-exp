/** Validate framework actions reached by setup, without treating callbacks as calls. */
import { walk, type Node } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../../core/syntax';
import { CompileError } from '../../core/diagnostics';
import type { SemanticGraph } from '../../core/graph';
import type { Module, ResolvedModule } from '../../core/resolve';
import { functionValue } from '../../core/resolve/functions';
import { dataApi } from '../../core/graph/data-calls';
import { fetchMethod } from './classify';

export function validateSourceActions(graph: SemanticGraph, entry: ResolvedModule, components: ReadonlySet<Node>): void {
  const summaries = new Map(graph.functions.map((summary) => [summary.fn, summary]));

  /** `setup` is false for the statements at the top of the entry module, which run when it loads. */
  const visit = (root: Node, module: Module, visited: ReadonlySet<Node>, setup: boolean, facade?: string): void => {
    walk(root, { enter(node, context) {
      if (is.Function(node)) {
        context.skip();
        return;
      }

      if (!is.CallExpression(node)) {
        return;
      }

      if (dataApi(module, node.callee) === '$fetch') {
        const method = fetchMethod(module, node);
        const target = node.arguments[0];
        const paused = is.NullLiteral(target);

        if (!paused && method !== null && method !== 'GET') {
          const name = facade ?? (is.Identifier(node.callee) ? node.callee.name : '$fetch');
          const owner = graph.resolved.modules.find((candidate) => candidate.module === module)!;

          throw CompileError.at(
            {
              what: setup
                ? `\`${name}\` sends a ${method} request while the component is being set up`
                : `\`${name}\` sends a ${method} request when the module loads`,
              why: `A ${method} request changes something on the server, and `
                + (setup
                  ? 'setup runs whenever the component is shown, on the server and again in the browser, '
                  : 'the module loads on the server and again in the browser, ')
                + 'so the change would happen without anyone asking for it.',
              fix: 'Send it from an event handler, an `$effect` or another callback that runs when something happens. '
                + 'To load data while rendering, use a GET request.',
              example: {
                before: `${name}(…);\nreturn <button>Save</button>;`,
                after: `return <button onClick={() => ${name}(…)}>Save</button>;`,
              },
              code: 'AW-D001',
            },
            owner.path,
            module.source,
            node.start,
          );
        }

        return;
      }

      const fn = functionValue(module, node.callee);
      const summary = fn === null ? undefined : summaries.get(fn);

      if (fn === null || summary === undefined || fn.body === null || visited.has(fn)) {
        return;
      }

      const next = new Set(visited).add(fn);
      const name = facade ?? (is.Identifier(node.callee) ? node.callee.name : undefined);

      for (const parameter of fn.params) {
        visit(parameter, summary.module, next, setup, name);
      }

      visit(fn.body, summary.module, next, setup, name);
    } });
  };

  for (const statement of entry.module.program.body) {
    visit(statement, entry.module, new Set(), false);
  }

  for (const fn of findAll(entry.module.program, ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])) {
    if (!components.has(fn) || fn.body === null) {
      continue;
    }

    for (const parameter of fn.params) {
      visit(parameter, entry.module, new Set([fn]), true);
    }

    visit(fn.body, entry.module, new Set([fn]), true);
  }
}
