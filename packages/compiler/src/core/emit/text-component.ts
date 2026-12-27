/**
 * A component's text program (`wiki5/text.md`): a block at the start of its server function, which
 * the runtime calls with a text view in place of an id (`runtime/src/text-view.ts`).
 *
 *     export function Card(_id, _parent, _props, _namespace, _setupOnly) {
 *       if (typeof _id === "object") {
 *         const _view = _id;
 *         _id = _view.id;
 *         …the same setup…
 *         _view.write(_print);
 *         return;
 *       }
 *       …the ordinary program…
 *     }
 *
 * One function holds both, so a component keeps one identity, wherever it is declared and whatever
 * it closes over. The setup is emitted twice rather than shared: each program's writes and
 * derivations name their own state.
 */
import { b, type Expression, type Node, type Statement } from 'yuku';
import type { BindingNode } from '../graph';
import type { ComponentPlan } from '../plan';
import type { SiteEvaluation } from '../plan/evaluation';
import type { Names, ComponentBitmask } from './names';
import { expression, numberLiteral, statement, stringLiteral } from './quote';
import { emitText, type TextEmit } from './text';

/** The parts of a component's setup and update its two programs share (`dom.ts`, `emitComponent`). */
export interface TextComponentParts {
  readonly names: Names;
  readonly runtime: string;
  readonly view: string;
  readonly id: string;
  readonly update: string;
  readonly batch: string;
  readonly entity: string;
  readonly scope: string;
  readonly setupFrame: string;
  readonly updateFrame: string;
  readonly bitmask: ComponentBitmask | undefined;
  readonly versions: ReadonlyMap<BindingNode, string>;
  readonly trackKeys: ReadonlyMap<BindingNode, string>;
  /** Before the component is opened, and after. */
  readonly declarations: readonly Statement[];
  readonly opened: readonly Statement[];
  /** The bindings whose object other code can edit in place (`ComponentPlan.mutationRoots`). */
  readonly roots: readonly BindingNode[];
  /** What such a binding holds now. */
  held(binding: BindingNode): Expression;
  readonly memos: readonly Statement[];
  readonly emitted: TextEmit;
}

export function emitTextComponent(parts: TextComponentParts): Node {
  const { names, runtime, view, id, update, batch, entity, scope, setupFrame, updateFrame, bitmask, versions, emitted } = parts;
  const words = bitmask?.words ?? [];
  const print = names.fresh('_print');
  const edited = names.fresh('_edited');
  const looked = names.fresh('_looked');
  const watches = bitmask !== undefined && parts.roots.length > 0;
  // Another component or a callback can follow this instance's state (`trackRead`).
  const publications = [...parts.trackKeys].map(([binding, key]) => ({
    key, version: versions.get(binding)!, seen: names.fresh('_publishedVersion'),
  }));

  const body: Statement[] = [
    ...opening(view, id),
    ...parts.declarations,
    statement('const [$$entity, $$batch, $$scope, $$setupFrame] = $$view.setup($$update);', { entity, batch, scope, setupFrame, view, update }),
    ...parts.opened,
    ...words.map((word) => statement('$$dirty = 0;', { dirty: word.dirty })),
    ...(watches ? [statement('let $$looked = $$runtime.mutationTime();', { looked, runtime })] : []),
    ...emitted.prepare,
    statement('const $$print = $$program;', { print, program: printer(emitted) }),
    statement('$$view.write($$print);', { view, print }),
    ...publications.map(({ seen, version }) => statement('let $$seen = $$version;', { seen, version })),
    b.FunctionDeclaration({
      id: b.Identifier({ name: update }),
      params: [],
      body: b.BlockStatement({ body: [
        statement('const $$edited = $$view.begin();', { edited, view }),
        statement('const $$updateFrame = $$scope.enter();', { updateFrame, scope }),
        ...words.flatMap((word) => [
          statement('$$mask |= $$dirty;', { mask: word.mask, dirty: word.dirty }),
          statement('$$dirty = 0;', { dirty: word.dirty }),
        ]),
        ...editedRoots(parts, edited, looked),
        ...parts.memos,
        ...(watches ? [statement('$$looked = $$runtime.mutationTime();', { looked, runtime })] : []),
        statement('$$view.write($$print);', { view, print }),
        ...publications.map(({ seen, version, key }) => statement(`if ($$seen !== $$version) {
          $$seen = $$version;
          $$runtime.publishVersions([$$key]);
        }`, { seen, version, runtime, key })),
        ...words.map((word) => statement('$$mask = 0;', { mask: word.mask })),
        statement('$$scope.leave($$updateFrame);', { scope, updateFrame }),
      ] }),
      async: false, generator: false, expression: false,
    }),
    statement('$$scope.leave($$setupFrame);', { scope, setupFrame }),
    b.ReturnStatement({ argument: null }),
  ];
  return textBlock(id, body);
}

/** A component whose setup runs nothing (`dom.ts`, `inert`): its HTML is constant. */
export function emitInertText(plan: ComponentPlan, names: Names, runtime: string, id: string, evaluation: SiteEvaluation): Node {
  const view = names.fresh('_view');
  const emitted = emitText(plan.template, plan, {
    names, runtime, view, versions: new Map(), replacements: new Map(), regions: new Map(), whole: true, evaluation,
  });
  return textBlock(id, [
    ...opening(view, id),
    ...emitted.prepare,
    statement('$$view.fixed($$html);', { view, html: emitted.html }),
    b.ReturnStatement({ argument: null }),
  ]);
}

/** Puts the text block at the start of the ordinary program's function. */
export function withText(component: Node, block: Node): void {
  const { body } = component as Extract<Node, { type: 'FunctionDeclaration' }>;
  (body!.body as Node[]).unshift(block);
}

/** The parameter an ordinary program's function takes its props in. */
export function propsParameter(component: Node): string {
  const { params } = component as Extract<Node, { type: 'FunctionDeclaration' }>;
  return (params[2] as Extract<Node, { type: 'Identifier' }>).name;
}

function opening(view: string, id: string): Statement[] {
  return [
    statement('const $$view = $$id;', { view, id }),
    statement('$$id = $$view.id;', { id, view }),
  ];
}

function textBlock(id: string, body: Statement[]): Node {
  return b.IfStatement({
    test: b.BinaryExpression({
      operator: '===',
      left: b.UnaryExpression({ operator: 'typeof', argument: b.Identifier({ name: id }), prefix: true }),
      right: stringLiteral('object'),
    }),
    consequent: b.BlockStatement({ body }),
    alternate: null,
  });
}

function printer(emitted: TextEmit) {
  return b.ArrowFunctionExpression({
    id: null, params: [],
    body: b.BlockStatement({ body: [...emitted.print, b.ReturnStatement({ argument: emitted.html })] }),
    async: false, generator: false, expression: false,
  });
}

/**
 * An edit in place of what a binding holds reaches the ordinary program through an index of what
 * each component holds (`watchMutationRoots`). A text view is told only that something was written.
 * It then asks whether what each such binding holds was edited since it last looked, as a prop is
 * asked (`mutatedSince`), so its derivations of an edited one run again.
 */
function editedRoots(parts: TextComponentParts, edited: string, looked: string): Statement[] {
  const { bitmask, versions, runtime } = parts;
  if (bitmask === undefined || parts.roots.length === 0) return [];
  const checks = parts.roots.flatMap((binding): Statement[] => {
    const slot = bitmask.slots.get(binding);
    if (slot === undefined) return [];
    return [b.IfStatement({
      test: expression('$$runtime.mutatedSince($$value, $$looked)', { runtime, value: parts.held(binding), looked }),
      consequent: b.BlockStatement({ body: [
        statement('$$mask |= $$bit;', { mask: bitmask.words[slot.word]!.mask, bit: numberLiteral(slot.bit) }),
        ...(bitmask.versioned.has(binding) ? [statement('$$version++;', { version: versions.get(binding)! })] : []),
      ] }),
      alternate: null,
    })];
  });
  return [b.IfStatement({
    test: b.Identifier({ name: edited }),
    consequent: b.BlockStatement({ body: checks }),
    alternate: null,
  })];
}
