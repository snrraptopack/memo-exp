/**
 * Bitmask dirty-tracking and fused topological flush (`wiki/compiler/output.md`, "Bitmask emission").
 *
 * For a self-contained browser component with up to 30 local state/prop/derived bindings, one 32-bit
 * integer (`let _dirty = 0;`) replaces per-binding `_xVersion`, `_from`, and `_seen` counters,
 * shared `_w`/`_a` helpers replace per-binding `_write`/`_assign` wrappers, single-site primitive
 * deriveds fuse their DOM write straight into their change check, and index-only conditional
 * branches check the outer `_mask` bitmask without per-branch `_seen` snapshots.
 */
import { b, walk, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode } from '../graph';
import type { ComponentPlan, Site, Template } from '../plan';
import type { ConditionalBranch, MemoGroupPlan } from '../plan/model';
import { unwrap } from '../plan/jsx';
import { findAll, isNamed } from '../syntax';
import { emitSelection, isIndexOnlySelection, usedBranchIndices } from '../../features/conditionals/dom';
import { holdsForeignValue } from '../../features/handlers/foreign-values';
import { emitProps } from '../../features/props/dom';
import { copy } from './copy';
import { withoutUnusedLocals } from './locals';
import type { Names } from './names';
import { expression as buildExpression, numberLiteral, statement, stringLiteral } from './quote';
import { emitNodes } from './template';

export interface BitmaskOptions {
  readonly names: Names;
  readonly runtime: string;
  readonly id: string;
  readonly parent: string;
  readonly external: ReadonlyMap<Node, Node>;
  readonly hasEffects: boolean;
  readonly ownsLifecycle: boolean;
  readonly helperCleanups: boolean;
  readonly sourceFlow: boolean;
  readonly hasRefBindings: boolean;
  readonly hasStaleChecks: boolean;
  readonly hasNotes: boolean;
}

/** Whether `fn` reads its own `arguments` object (not inside a nested non-arrow function). */
function readsOwnArguments(fn: ComponentPlan['fn']): boolean {
  let found = false;
  walk(fn.body!, {
    enter(node, ctx) {
      if (is.Function(node) && !is.ArrowFunctionExpression(node)) {
        ctx.skip();
      } else if (isNamed(node, 'arguments')) {
        found = true;
      }
    },
  });
  return found;
}

/** Whether every site (recursively through index-only conditional branches) qualifies for bitmask emission. */
function sitesEligible(sites: readonly Site[], plan: ComponentPlan, stateSet: ReadonlySet<BindingNode>): boolean {
  for (const site of sites) {
    if (site.kind === 'key') return false;
    if (site.kind === 'ref') continue;
    if (site.kind === 'conditional') {
      if (!isIndexOnlySelection(site.selection)) return false;
      const used = usedBranchIndices(site.selection);
      if (!site.branches.every((branch, index) => branch.template !== null || !used.has(index))) return false;
      const selectorBindings = plan.siteInputs.get(site.expression) ?? [];
      if (selectorBindings.some((binding) => holdsForeignValue(binding.binding) || !stateSet.has(binding))) {
        return false;
      }
      if (!site.branches.every((branch, index) => !used.has(index) || sitesEligible(branch.sites, plan, stateSet))) return false;
      continue;
    }
    if (site.kind === 'text') {
      if ((site.parts !== undefined && !site.primitive) || site.rows !== undefined || site.leaf !== undefined
        || site.guardDisposal === true || site.routeRegion === true
        || (site.whileShown?.length ?? 0) > 0) {
        return false;
      }
    }
    const bindings = plan.siteInputs.get(site.expression) ?? [];
    if (bindings.some((binding) => holdsForeignValue(binding.binding))) return false;
    if (bindings.some((binding) => !stateSet.has(binding))) return false;
  }
  return true;
}

/** Whether `plan` qualifies for compact bitmask dirty-tracking emission. */
export function canEmitBitmask(plan: ComponentPlan, options: BitmaskOptions): boolean {
  if (options.names.server || options.hasNotes || options.hasStaleChecks || options.sourceFlow) return false;
  if (options.hasEffects || options.helperCleanups || options.hasRefBindings) return false;
  if (plan.state.length === 0 || plan.state.length > 30) return false;
  if (plan.fn.params.length > 0 && readsOwnArguments(plan.fn)) return false;
  if (plan.deferred.size > 0 || plan.takeovers.length > 0 || plan.mutationRoots.length > 0) return false;
  if (plan.trackedReads.length > 0 || (plan.watched?.length ?? 0) > 0) return false;
  if (plan.mutations.length > 0 || plan.replayMutations.length > 0 || plan.replayWrites.length > 0) return false;
  if (plan.readonlyBindings.some((binding) => binding.writes.some(({ site }) => site.kind === 'assign' || site.kind === 'update'))
    || plan.sources !== undefined) return false;
  if (plan.dynamicSites.size > 0 || (plan.convertingSites?.size ?? 0) > 0) return false;

  const stateSet = new Set(plan.state);

  // Every memo group must be a pure, acyclic, identifier-bound derivation over local bindings.
  for (let groupIndex = 0; groupIndex < plan.memos.length; groupIndex++) {
    const group = plan.memos[groupIndex]!;
    if (group.dynamic || group.possibleOutputs.size > 0) return false;
    if (group.upstream.some((edge) => edge.group >= groupIndex)) return false;
    if (!group.inputs.every((input) => stateSet.has(input))) return false;
    const declarators = new Set<Node>();
    for (const memo of group.computations) {
      if (memo.nested || memo.targets.length !== 1 || memo.builders.length > 0 || memo.fields !== undefined) return false;
      if (!is.Identifier(memo.declarator.id) || memo.declarator.init === null) return false;
      if (!stateSet.has(memo.targets[0]!)) return false;
      declarators.add(memo.declarator);
    }
    if (group.steps.some((step) => !declarators.has(step))) return false;
  }

  // Every write must be a plain single-identifier assignment or update (no destructuring or loops).
  for (const write of plan.writes) {
    if (write.targets.length !== 1 || !stateSet.has(write.targets[0]!)) return false;
    const op = write.operation;
    if (is.UpdateExpression(op)) continue;
    if (is.AssignmentExpression(op) && is.Identifier(unwrap(op.left))
      && !['&&=', '||=', '??='].includes(op.operator)) {
      continue;
    }
    return false;
  }

  return sitesEligible(plan.sites, plan, stateSet);
}

/**
 * Emit a qualifying component using one 32-bit `_dirty` bitmask, shared `_w`/`_a` write helpers,
 * index-only conditional branches, and fused single-site primitive derivation flushes.
 */
export function emitBitmaskBody(
  plan: ComponentPlan,
  options: BitmaskOptions,
): {
  readonly params: readonly string[];
  readonly body: readonly Statement[];
  readonly candidates: readonly string[];
  readonly slots: ReturnType<typeof emitNodes>;
  readonly document: string;
} {
  const { names, runtime, id, parent, external } = options;
  const document = names.fresh('_document');
  const namespace = names.fresh('_namespace');
  const setupOnly = names.fresh('_setupOnly');
  const dirty = names.fresh('_dirty');
  const mask = names.fresh('_mask');
  const entity = names.fresh('_entity');
  const batch = names.fresh('_writes');
  const update = names.fresh('_update');
  const scope = names.fresh('_scope');
  const setupFrame = names.fresh('_setupFrame');
  const updateFrame = names.fresh('_updateFrame');

  const bits = new Map<BindingNode, number>();
  plan.state.forEach((binding, index) => bits.set(binding, 1 << index));

  const props = emitProps(plan, new Map(), names, runtime, batch, external, { dirty, bits });

  // Shared write helpers: at most one `_w` and one `_a` per component.
  const writeHelper = names.fresh('_w');
  const assignHelper = names.fresh('_a');
  let usesWriteHelper = false;
  let usesAssignHelper = false;
  let assignNeedsUnchangedCheck = false;

  const replacements = new Map<Node, Node>([...external, ...props.replacements]);
  const orderedWrites = [...plan.writes].sort((left, right) => {
    return (left.operation.end - left.operation.start) - (right.operation.end - right.operation.start);
  });
  for (const write of orderedWrites) {
    const target = write.targets[0]!;
    const bit = bits.get(target)!;
    const original = write.operation;
    const operation = copy(original, replacements);
    const laterAssign = is.AssignmentExpression(original)
      && is.Identifier(unwrap(original.left))
      && target.writes.some(({ site }) => site.node === original && site.timing === 'later');
    if (laterAssign) {
      usesAssignHelper = true;
      if (plan.primitive?.has(target) !== true) assignNeedsUnchangedCheck = true;
      replacements.set(original, buildExpression('$$assign($$before, $$operation, $$bit)', {
        assign: assignHelper,
        before: copy(unwrap(original.left)) as Expression,
        operation,
        bit: numberLiteral(bit),
      }));
    } else {
      usesWriteHelper = true;
      replacements.set(original, buildExpression('$$write($$operation, $$bit)', {
        write: writeHelper,
        operation,
        bit: numberLiteral(bit),
      }));
    }
  }

  // Lower `const` derived declarations in `plan.setup` to `let` so `_update` can reassign them.
  const memoDeclarations = new Set(plan.memos.flatMap((group) => group.computations.map((memo) => memo.declaration)));
  const setupStatements: Statement[] = plan.setup.map((stmt) => {
    const cloned = copy(stmt, replacements) as Statement;
    if (memoDeclarations.has(stmt as Extract<Node, { type: 'VariableDeclaration' }>)
      && is.VariableDeclaration(cloned) && cloned.kind === 'const') {
      cloned.kind = 'let';
    }
    return cloned;
  });

  // Identify duplicate attribute keys at top level so only the last site writes the DOM.
  const lastSiteByKey = new Map<string, Site>();
  for (const site of plan.sites) lastSiteByKey.set(siteKey(site), site);

  // Count reads recursively across memos, top-level sites, and all conditional branch sites so we
  // only fuse top-level deriveds that nothing else reads and keep `_mask |= bit` whenever needed.
  const memoReadCount = new Map<BindingNode, number>();
  for (const group of plan.memos) {
    for (const input of group.inputs) memoReadCount.set(input, (memoReadCount.get(input) ?? 0) + 1);
  }
  const siteReadCount = new Map<BindingNode, number>();
  let hasConditionals = false;
  const countSites = (sites: readonly Site[]): void => {
    for (const site of sites) {
      for (const binding of plan.siteInputs.get(site.expression) ?? []) {
        siteReadCount.set(binding, (siteReadCount.get(binding) ?? 0) + 1);
      }
      if (site.kind === 'conditional') {
        hasConditionals = true;
        for (const branch of site.branches) countSites(branch.sites);
      }
    }
  };
  countSites(plan.sites);

  const slots = emitNodes(plan.template, plan.sites, { names, runtime, document, namespace, whole: true });

  // Detect derived bindings eligible for fused top-level primitive text writes inside their memo.
  const fusedSiteByBinding = new Map<BindingNode, { readonly site: Site; readonly node: string }>();
  const fusedSites = new Set<Site>();
  const derivedBindings = new Set(plan.memos.flatMap((group) => group.computations.map((memo) => memo.targets[0]!)));
  for (const site of plan.sites) {
    if (site.kind !== 'text' || !site.primitive || lastSiteByKey.get(siteKey(site)) !== site) continue;
    const expr = copy(site.expression, replacements);
    const bindings = plan.siteInputs.get(site.expression) ?? [];
    if (!is.Identifier(expr) || bindings.length !== 1) continue;
    const binding = bindings[0]!;
    if (!derivedBindings.has(binding) || siteReadCount.get(binding) !== 1 || fusedSiteByBinding.has(binding)) continue;
    fusedSiteByBinding.set(binding, { site, node: slots.ref(site.node) });
    fusedSites.add(site);
  }

  // If only one root state/prop bit can ever be set in `_dirty`, entering `if (_mask)` already
  // proves that bit is set, so `if (_mask & singleRootBit)` can be flattened directly.
  const writtenBits = new Set<number>();
  for (const write of plan.writes) writtenBits.add(bits.get(write.targets[0]!)!);
  for (const binding of plan.state) {
    if (binding.kind === 'Prop') writtenBits.add(bits.get(binding)!);
  }
  const singleRootBit = writtenBits.size === 1 ? [...writtenBits][0]! : 0;

  const emittedSites = emitBitmaskSites(plan.sites, slots.ref, {
    plan,
    bits,
    mask,
    singleRootBit,
    replacements,
    names,
    runtime,
    document,
    id,
    entity,
    batch,
    namespace,
    inBranch: false,
    fusedSites,
  });

  // Emit topological memo groups into `_update` using `_mask`, merging adjacent groups with the
  // same `inputMask` so `if (_mask & 1)` is tested once instead of once per sibling derived.
  const memoGroups: { readonly inputMask: number; readonly body: Statement[] }[] = [];
  for (const group of plan.memos) {
    const emitted = emitBitmaskMemoGroup(group, bits, mask, plan.primitive, replacements, runtime, memoReadCount, fusedSiteByBinding, names);
    const prev = memoGroups.at(-1);
    if (prev !== undefined && prev.inputMask === emitted.inputMask) {
      prev.body.push(...emitted.body);
    } else {
      memoGroups.push({ inputMask: emitted.inputMask, body: [...emitted.body] });
    }
  }

  const memoUpdates: Statement[] = memoGroups.flatMap(({ inputMask, body }) => {
    return singleRootBit !== 0 && inputMask === singleRootBit ? body : [ifMask(mask, inputMask, body)];
  });
  const flattenedSiteUpdates: Statement[] = flattenSingleRoot(emittedSites.updates, singleRootBit);

  const helperDecls: Statement[] = [];
  if (usesWriteHelper) {
    helperDecls.push(statement('function $$write(_v, _b) { $$dirty |= _b; $$batch.mark(); return _v; }', {
      write: writeHelper, dirty, batch,
    }));
  }
  if (usesAssignHelper) {
    const unchanged = assignNeedsUnchangedCheck
      ? buildExpression('$$runtime.unchangedWrite(_o, _n)', { runtime })
      : buildExpression('Object.is(_o, _n)');
    helperDecls.push(statement('function $$assign(_o, _n, _b) { if (!$$unchanged) { $$dirty |= _b; $$batch.mark(); } return _n; }', {
      assign: assignHelper, unchanged, dirty, batch,
    }));
  }

  const needsOuterMask = hasConditionals
    && emittedSites.mount.some((stmt) => findAll(stmt, 'Identifier').some((ident) => ident.name === mask));
  const needsScope = !(plan.quietScope === true && emittedSites.dispose.length === 0
    && !options.ownsLifecycle && !hasConditionals && props.setup.length === 0);
  const body: Statement[] = [
    statement('let $$dirty = 0;', { dirty }),
    ...(needsOuterMask ? [statement('let $$mask = 0;', { mask })] : []),
    ...helperDecls,
  ];

  if (needsScope) {
    body.push(
      statement('const $$entity = { id: $$id, parent: $$parent, render: $$update };', { entity, id, parent, update }),
      statement('const $$batch = $$runtime.createWriteBatch($$entity);', { batch, runtime, entity }),
      statement('$$runtime.registerEntity($$entity);', { runtime, entity }),
      statement('const $$scope = $$runtime.createBuildScope();', { scope, runtime }),
      statement('const $$setupFrame = $$scope.enterSetup($$entity);', { setupFrame, scope, entity }),
      ...props.setup,
      ...props.receive,
      ...setupStatements,
      b.IfStatement({
        test: b.Identifier({ name: setupOnly }),
        consequent: b.BlockStatement({
          body: [
            statement('$$scope.leave($$setupFrame);', { scope, setupFrame }),
            b.ReturnStatement({ argument: null }),
          ],
        }),
        alternate: null,
      }),
      statement('$$batch.beginMount();', { batch }),
    );
  } else {
    body.push(
      ...setupStatements,
      b.IfStatement({
        test: b.Identifier({ name: setupOnly }),
        consequent: b.ReturnStatement({ argument: null }),
        alternate: null,
      }),
      statement('const $$entity = { id: $$id, parent: $$parent, render: $$update };', { entity, id, parent, update }),
      statement('const $$batch = $$runtime.createWriteBatch($$entity);', { batch, runtime, entity }),
    );
  }

  body.push(
    statement('const $$document = $$runtime.getActiveEnvironment().document;', { document, runtime }),
    ...slots.statements,
    ...emittedSites.mount,
  );

  if (emittedSites.dispose.length > 0) {
    const cleanup = statement('$$runtime.cleanupSites($$id, () => {});', { runtime, id });
    if (cleanup.type === 'ExpressionStatement' && cleanup.expression.type === 'CallExpression') {
      const cb = cleanup.expression.arguments[1]!;
      if (cb.type === 'ArrowFunctionExpression' && cb.body.type === 'BlockStatement') {
        cb.body.body = [...emittedSites.dispose];
      }
    }
    body.push(cleanup);
  }

  if (!needsScope) {
    body.push(statement('$$runtime.registerEntity($$entity);', { runtime, entity }));
  }

  const assignMask = needsOuterMask
    ? statement('$$mask = $$dirty;', { mask, dirty })
    : statement('let $$mask = $$dirty;', { mask, dirty });
  const updateInner: Statement[] = [
    assignMask,
    b.IfStatement({
      test: b.Identifier({ name: mask }),
      consequent: b.BlockStatement({
        body: [
          ...memoUpdates,
          ...flattenedSiteUpdates,
          statement('$$dirty &= ~$$mask;', { dirty, mask }),
        ],
      }),
      alternate: null,
    }),
  ];
  const updateBody: Statement[] = needsScope
    ? [
      statement('const $$updateFrame = $$scope.enter();', { updateFrame, scope }),
      ...updateInner,
      statement('$$scope.leave($$updateFrame);', { scope, updateFrame }),
    ]
    : updateInner;

  body.push(
    b.FunctionDeclaration({
      id: b.Identifier({ name: update }),
      params: [],
      body: b.BlockStatement({ body: updateBody }),
      async: false, generator: false, expression: false,
    }),
    statement('$$batch.activate();', { batch }),
  );
  if (needsScope) body.push(statement('$$scope.leave($$setupFrame);', { scope, setupFrame }));

  return {
    params: [id, parent, props.parameter, namespace, setupOnly],
    body,
    candidates: [document, ...slots.navigation],
    slots,
    document,
  };
}

interface BitmaskSitesContext {
  readonly plan: ComponentPlan;
  readonly bits: ReadonlyMap<BindingNode, number>;
  readonly mask: string;
  readonly singleRootBit: number;
  readonly replacements: ReadonlyMap<Node, Node>;
  readonly names: Names;
  readonly runtime: string;
  readonly document: string;
  readonly id: string;
  readonly entity: string;
  readonly batch: string;
  readonly namespace: string;
  readonly inBranch: boolean;
  readonly fusedSites: ReadonlySet<Site>;
}

/** Collect the union of bitmask bits read by `sites` and any nested conditional branches. */
function maskOfSites(sites: readonly Site[], plan: ComponentPlan, bits: ReadonlyMap<BindingNode, number>): number {
  let result = 0;
  for (const site of sites) {
    for (const binding of plan.siteInputs.get(site.expression) ?? []) {
      result |= bits.get(binding) ?? 0;
    }
    if (site.kind === 'conditional') {
      for (const branch of site.branches) result |= maskOfSites(branch.sites, plan, bits);
    }
  }
  return result;
}

function flattenSingleRoot(stmts: readonly Statement[], singleRootBit: number): Statement[] {
  if (singleRootBit === 0) return [...stmts];
  return stmts.flatMap((stmt) => {
    if (is.IfStatement(stmt) && is.BinaryExpression(stmt.test)
      && stmt.test.operator === '&' && is.Literal(stmt.test.right) && stmt.test.right.value === singleRootBit) {
      return is.BlockStatement(stmt.consequent) ? stmt.consequent.body as Statement[] : [stmt.consequent];
    }
    return [stmt];
  });
}

function emitBitmaskSites(
  sites: readonly Site[],
  ref: (nodeIndex: number) => string,
  ctx: BitmaskSitesContext,
): { readonly mount: Statement[]; readonly updates: Statement[]; readonly dispose: Statement[] } {
  const { plan, bits, mask, singleRootBit, replacements, names, runtime, id, entity, batch, namespace, inBranch, fusedSites } = ctx;
  const lastSiteByKey = new Map<string, Site>();
  for (const site of sites) lastSiteByKey.set(siteKey(site), site);

  const mount: Statement[] = [];
  const updates: Statement[] = [];
  const dispose: Statement[] = [];
  let slotOwner: string | null = null;
  const ensureSlotOwner = (): string => {
    if (slotOwner === null) {
      slotOwner = names.fresh('_slotOwner');
      mount.push(statement('const $$owner = { id: $$id, batch: $$batch, entity: $$entity, namespace: $$namespace };', {
        owner: slotOwner, id, batch, entity, namespace,
      }));
    }
    return slotOwner;
  };

  interface SiteGroup { readonly mask: number; readonly body: Statement[] }
  let openGroup: SiteGroup | null = null;

  for (const site of sites) {
    const node = ref(site.node);
    const used = lastSiteByKey.get(siteKey(site)) === site;

    if (site.kind === 'ref') {
      const cleanup = names.fresh('_releaseRef');
      const refExpr = copy(site.expression, replacements);
      mount.push(statement('const $$cleanup = $$runtime.ownCleanup($$entity.id, $$runtime.mountRef($$node, $$ref));', {
        cleanup, runtime, entity, node, ref: refExpr,
      }));
      dispose.push(statement('$$cleanup();', { cleanup }));
      openGroup = null;
      continue;
    }

    if (site.kind === 'conditional') {
      const region = names.fresh('_conditional');
      const branchNs = names.fresh('_branchNamespace');
      const selection = emitSelection(site.selection, {
        names, runtime, replacements, versions: new Map(), indexOnly: true,
      });
      mount.push(...selection.declarations);
      let selectorMask = 0;
      for (const binding of plan.siteInputs.get(site.expression) ?? []) selectorMask |= bits.get(binding) ?? 0;
      const totalMask = selectorMask | site.branches.reduce((acc, branch) => acc | maskOfSites(branch.sites, plan, bits), 0);

      const usedBranches = usedBranchIndices(site.selection);
      const factories: Expression[] = site.branches.map((branch, index) => {
        if (branch.template === null && !usedBranches.has(index)) {
          return b.Literal({ value: null, raw: 'null' });
        }
        return emitBitmaskBranch(branch, { ...ctx, namespace: branchNs, inBranch: true });
      });
      while (factories.length > 0 && is.Literal(factories.at(-1)!) && (factories.at(-1) as { value: unknown }).value === null) {
        factories.pop();
      }
      const branches = b.ArrayExpression({ elements: factories });
      if (findAll(branches, 'Identifier').some((ident) => ident.name === branchNs)) {
        mount.push(statement('const $$ns = $$runtime.renderNamespace($$slot.parentNode, $$inherited);', {
          ns: branchNs, runtime, slot: node, inherited: namespace,
        }));
      }

      const inlineSelect = selectorMask === totalMask && selection.declarations.length === 0;
      let selectFn: Expression;
      const condBody: Statement[] = [];
      if (inlineSelect) {
        selectFn = buildExpression('() => $$expr', { expr: selection.expression });
      } else {
        const condValue = names.fresh('_cond');
        mount.push(statement('let $$cond = $$expr;', { cond: condValue, expr: selection.expression }));
        selectFn = buildExpression('() => $$cond', { cond: condValue });
        if (selectorMask !== 0) {
          const recompute = statement('$$cond = $$expr;', { cond: condValue, expr: selection.expression });
          condBody.push(selectorMask === totalMask ? recompute : ifMask(mask, selectorMask, [recompute]));
        }
      }

      const suffix = stringLiteral(`:${region}`);
      mount.push(statement('const $$region = $$runtime.createCondRegion($$slot.parentNode, $$id + $$suffix, $$select, $$branches, $$slot);', {
        region, runtime, slot: node, id, suffix, select: selectFn, branches,
      }));
      mount.push(statement('$$slot.remove();', { slot: node }));
      dispose.push(statement('$$region.dispose();', { region }));

      if (totalMask !== 0) {
        condBody.push(statement('$$region.update();', { region }));
        updates.push(ifMask(mask, totalMask, condBody));
      }
      openGroup = null;
      continue;
    }

    const expr: Expression = site.kind === 'text' && site.parts !== undefined
      ? site.parts.map((part): Expression => typeof part === 'string'
        ? stringLiteral(part)
        : buildExpression('$$runtime.textValue($$part)', { runtime, part: copy(part, replacements) as Expression }))
        .reduce((left, right) => b.BinaryExpression({ operator: '+', left, right }))
      : copy(site.expression, replacements) as Expression;
    const isDirectText = site.kind === 'text' && (site.directText === true || site.parts !== undefined);
    const effectiveSite: Site = isDirectText && site.kind === 'text' && site.directText !== true
      ? { ...site, directText: true }
      : site;
    const bindings = plan.siteInputs.get(site.expression) ?? [];
    let siteMask = 0;
    for (const binding of bindings) siteMask |= bits.get(binding) ?? 0;

    if (effectiveSite.kind === 'event' && used && siteMask === 0) {
      mount.push(statement('$$runtime.setFixedListener($$node, $$event, $$expr, $$batch);', {
        runtime, node, event: stringLiteral(effectiveSite.event), expr, batch,
      }));
      continue;
    }

    // Static top-level non-primitive child site (`<Header />`, `<Icon />`): single `mountSlot` call.
    if (!inBranch && siteMask === 0 && used && effectiveSite.kind === 'text' && !effectiveSite.primitive) {
      const indexed = effectiveSite.listStrategy === 'retained-index';
      mount.push(indexed
        ? statement('$$runtime.mountSlot($$node, $$expr, $$owner, true);', {
          runtime, node, expr, owner: ensureSlotOwner(),
        })
        : statement('$$runtime.mountSlot($$node, $$expr, $$owner);', {
          runtime, node, expr, owner: ensureSlotOwner(),
        }));
      continue;
    }

    // Static primitive text, attribute, or property site: write directly once on mount without `_value`.
    if (siteMask === 0 && used && ((effectiveSite.kind === 'text' && effectiveSite.primitive) || effectiveSite.kind === 'attribute' || effectiveSite.kind === 'property')) {
      mount.push(...emitDirectSiteWrite(effectiveSite, expr, node, runtime, batch, namespace, null, null, ensureSlotOwner));
      continue;
    }

    // Fused single-site primitive derived text: write initial text here; update runs inside its memo.
    if (!inBranch && fusedSites.has(site) && effectiveSite.kind === 'text') {
      const targetName = (expr as Extract<Node, { type: 'Identifier' }>).name;
      mount.push(statement(effectiveSite.directText === true ? '$$node.data = $$value;' : '$$node.data = $$runtime.textValue($$value);', {
        node, runtime, value: targetName,
      }));
      continue;
    }

    // Bare primitive state updated only by `++`/`--`: no `_value` cache needed.
    const directNoCache = used && effectiveSite.kind === 'text' && effectiveSite.primitive && effectiveSite.parts === undefined && is.Identifier(expr)
      && bindings.length === 1 && bindings[0]!.kind === 'State'
      && bindings[0]!.writes.length > 0
      && bindings[0]!.writes.every(({ site: writeSite }) => is.UpdateExpression(writeSite.node));

    if (directNoCache) {
      const targetName = expr.name;
      mount.push(statement(effectiveSite.directText === true ? '$$node.data = $$value;' : '$$node.data = $$runtime.textValue($$value);', {
        node, runtime, value: targetName,
      }));
      if (siteMask !== 0) {
        const updateWrite = statement(effectiveSite.directText === true ? '$$node.data = $$value;' : '$$node.data = $$runtime.textValue($$value);', {
          node, runtime, value: targetName,
        });
        if (openGroup !== null && openGroup.mask === siteMask) {
          openGroup.body.push(updateWrite);
        } else {
          const groupBody: Statement[] = [updateWrite];
          updates.push(ifMask(mask, siteMask, groupBody));
          openGroup = { mask: siteMask, body: groupBody };
        }
      }
      continue;
    }

    const value = names.fresh('_value');
    const listener = used && effectiveSite.kind === 'event' ? names.fresh('_listener') : null;
    const valueSlot = used && effectiveSite.kind === 'text' && !effectiveSite.primitive ? names.fresh('_valueSlot') : null;
    mount.push(statement('let $$value = $$expr;', { value, expr }));
    if (valueSlot !== null) {
      mount.push(statement('let $$slot = null;', { slot: valueSlot }));
      dispose.push(statement('$$slot = $$runtime.disposeSlot($$slot);', { slot: valueSlot, runtime }));
    }
    if (listener !== null && effectiveSite.kind === 'event') {
      mount.push(statement('let $$listener = $$runtime.setListener($$node, $$event, void 0, $$value, $$batch);', {
        listener, runtime, node, event: stringLiteral(effectiveSite.event), value, batch,
      }));
    } else if (used) {
      mount.push(...emitDirectSiteWrite(effectiveSite, value, node, runtime, batch, namespace, listener, valueSlot, ensureSlotOwner));
    }

    if (siteMask === 0) continue;

    const next = names.fresh('_next');
    const writes: Statement[] = used
      ? emitDirectSiteWrite(effectiveSite, next, node, runtime, batch, namespace, listener, valueSlot, ensureSlotOwner)
      : [];
    writes.push(statement('$$value = $$next;', { value, next }));
    const stepBody: Statement[] = [
      statement('const $$next = $$expr;', { next, expr }),
      b.IfStatement({
        test: buildExpression(`${next} !== ${value}`),
        consequent: b.BlockStatement({ body: writes }),
        alternate: null,
      }),
    ];
    if (openGroup !== null && openGroup.mask === siteMask) {
      openGroup.body.push(...stepBody);
    } else {
      const groupBody = [...stepBody];
      updates.push(ifMask(mask, siteMask, groupBody));
      openGroup = { mask: siteMask, body: groupBody };
    }
  }

  return { mount, updates: flattenSingleRoot(updates, singleRootBit), dispose };
}

function emitBitmaskBranch(branch: ConditionalBranch, ctx: BitmaskSitesContext): Expression {
  const { names, runtime, document, namespace } = ctx;
  const template: Template = branch.template!;
  const slots = emitNodes(template, branch.sites, { names, runtime, document, namespace });
  const emitted = emitBitmaskSites(branch.sites, slots.ref, ctx);
  const roots = [...new Set(template.roots.map(slots.root))];

  const props = [
    b.Property({
      kind: 'init',
      key: b.Identifier({ name: 'nodes' }),
      value: b.ArrayExpression({ elements: roots.map((name) => b.Identifier({ name })) }),
      method: false, shorthand: false, computed: false,
    }),
    b.Property({
      kind: 'init',
      key: b.Identifier({ name: 'update' }),
      value: b.FunctionExpression({
        id: null, params: [], body: b.BlockStatement({ body: emitted.updates }),
        async: false, generator: false, expression: false,
      }),
      method: true, shorthand: false, computed: false,
    }),
  ];
  if (emitted.dispose.length > 0) {
    props.push(b.Property({
      kind: 'init',
      key: b.Identifier({ name: 'dispose' }),
      value: b.FunctionExpression({
        id: null, params: [], body: b.BlockStatement({ body: emitted.dispose }),
        async: false, generator: false, expression: false,
      }),
      method: true, shorthand: false, computed: false,
    }));
  }

  const branchBody = withoutUnusedLocals([
    ...slots.statements,
    ...emitted.mount,
    b.ReturnStatement({ argument: b.ObjectExpression({ properties: props as never }) }),
  ], slots.navigation);

  return b.ArrowFunctionExpression({
    id: null,
    params: [],
    body: b.BlockStatement({ body: branchBody }),
    async: false, generator: false, expression: false,
  });
}

function emitBitmaskMemoGroup(
  group: MemoGroupPlan,
  bits: ReadonlyMap<BindingNode, number>,
  mask: string,
  primitives: ReadonlySet<BindingNode> | undefined,
  replacements: ReadonlyMap<Node, Node>,
  runtime: string,
  memoReadCount: ReadonlyMap<BindingNode, number>,
  fusedSiteByBinding: ReadonlyMap<BindingNode, { readonly site: Site; readonly node: string }>,
  names: Names,
): { readonly inputMask: number; readonly body: Statement[] } {
  let inputMask = 0;
  for (const input of group.inputs) inputMask |= bits.get(input) ?? 0;

  const body: Statement[] = [];
  for (const memo of group.computations) {
    const target = memo.targets[0]!;
    const targetName = target.binding.name;
    const bit = bits.get(target)!;
    const computed = names.fresh('_computed');
    const init = copy(memo.declarator.init!, replacements) as Expression;
    const unchanged = primitives?.has(target) === true
      ? buildExpression('Object.is($$target, $$computed)', { target: targetName, computed })
      : buildExpression('$$runtime.unchangedWrite($$target, $$computed)', { runtime, target: targetName, computed });

    const fused = fusedSiteByBinding.get(target);
    const hasDownstream = (memoReadCount.get(target) ?? 0) > 0 || fused === undefined;

    const changedBody: Statement[] = [];
    if (fused !== undefined && fused.site.kind === 'text') {
      changedBody.push(statement(
        fused.site.directText === true
          ? '$$node.data = $$target = $$computed;'
          : '$$node.data = $$runtime.textValue($$target = $$computed);',
        { node: fused.node, target: targetName, computed, runtime },
      ));
    } else {
      changedBody.push(statement('$$target = $$computed;', { target: targetName, computed }));
    }
    if (hasDownstream) {
      changedBody.push(statement('$$mask |= $$bit;', { mask, bit: numberLiteral(bit) }));
    }

    body.push(
      statement('const $$computed = $$init;', { computed, init }),
      b.IfStatement({
        test: b.UnaryExpression({ operator: '!', prefix: true, argument: unchanged }),
        consequent: b.BlockStatement({ body: changedBody }),
        alternate: null,
      }),
    );
  }

  return { inputMask, body };
}

function ifMask(mask: string, bits: number, body: Statement[]): Statement {
  return b.IfStatement({
    test: buildExpression(`${mask} & ${bits}`),
    consequent: body.length === 1 ? body[0]! : b.BlockStatement({ body }),
    alternate: null,
  });
}

function siteKey(site: Site): string {
  if (site.kind === 'text') return `text:${site.node}`;
  if (site.kind === 'event') return `event:${site.node}:${site.event}`;
  if (site.kind === 'attribute' || site.kind === 'property') return `${site.kind}:${site.node}:${site.name}`;
  return `${site.kind}:${site.node}`;
}

function emitDirectSiteWrite(
  site: Site,
  value: string | Expression,
  node: string,
  runtime: string,
  batch: string,
  namespace: string,
  listener: string | null,
  valueSlot: string | null,
  ensureSlotOwner: () => string,
): Statement[] {
  if (site.kind === 'event') {
    return [statement('$$listener = $$runtime.setListener($$node, $$event, $$listener, $$value, $$batch);', {
      listener: listener!, runtime, node, event: stringLiteral(site.event), value, batch,
    })];
  }
  if (site.kind === 'property') {
    return [statement('$$node[$$name] = $$value;', { node, name: stringLiteral(site.name), value })];
  }
  if (site.kind === 'attribute') {
    if (site.directClass === true) {
      return [statement('$$namespace === "svg" ? $$node.setAttribute("class", $$value) : $$node.className = $$value;', {
        namespace, node, value,
      })];
    }
    if (site.name === 'class') return [statement('$$runtime.setClassAttribute($$node, $$value);', { runtime, node, value })];
    if (site.name === 'style') return [statement('$$runtime.setStyleValue($$node, $$value);', { runtime, node, value })];
    if (site.name === 'action' || site.name === 'formAction') {
      return [statement('$$runtime.setActionAttribute($$node, $$name, $$value);', { runtime, node, name: stringLiteral(site.name), value })];
    }
    return [statement('$$runtime.setAttributeValue($$node, $$name, $$value);', { runtime, node, name: stringLiteral(site.name), value })];
  }
  if (site.kind === 'text') {
    if (site.primitive) {
      return [statement(site.directText === true ? '$$node.data = $$value;' : '$$node.data = $$runtime.textValue($$value);', {
        node, runtime, value,
      })];
    }
    const indexed = site.listStrategy === 'retained-index';
    return [statement('($$slot = $$runtime.childSlot($$slot, $$node, $$value, $$owner, $$indexed))?.write($$value);', {
      slot: valueSlot!, runtime, node, value, owner: ensureSlotOwner(),
      indexed: b.Literal({ value: indexed, raw: String(indexed) }),
    })];
  }
  return [];
}
