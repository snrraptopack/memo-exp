/**
 * Bitmask dirty-tracking and fused topological flush (`wiki/compiler/output.md`, "Bitmask emission").
 *
 * For a self-contained browser component with up to 30 local state/derived bindings, one 32-bit
 * integer (`let _dirty = 0;`) replaces per-binding `_xVersion`, `_from`, and `_seen` counters,
 * shared `_w`/`_a` helpers replace per-binding `_write`/`_assign` wrappers, and single-site
 * primitive deriveds fuse their DOM write straight into their change check.
 */
import { b, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import type { BindingNode } from '../graph';
import type { ComponentPlan, Site } from '../plan';
import type { MemoGroupPlan } from '../plan/model';
import { unwrap } from '../plan/jsx';
import { holdsForeignValue } from '../../features/handlers/foreign-values';
import { copy } from './copy';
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

/** Whether `plan` qualifies for compact bitmask dirty-tracking emission. */
export function canEmitBitmask(plan: ComponentPlan, options: BitmaskOptions): boolean {
  if (options.names.server || options.hasNotes || options.hasStaleChecks || options.sourceFlow) return false;
  if (options.hasEffects || options.helperCleanups || options.hasRefBindings) return false;
  if (plan.state.length === 0 || plan.state.length > 30) return false;
  if (plan.fn.params.length > 0) return false;
  if (plan.deferred.size > 0 || plan.takeovers.length > 0 || plan.mutationRoots.length > 0) return false;
  if (plan.trackedReads.length > 0 || (plan.watched?.length ?? 0) > 0) return false;
  if (plan.mutations.length > 0 || plan.replayMutations.length > 0 || plan.replayWrites.length > 0) return false;
  if (plan.readonlyBindings.some((b) => b.writes.some(({ site }) => site.kind === 'assign' || site.kind === 'update'))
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

  // Every site must be a direct DOM site (text, attribute, property, style, event) with local inputs.
  for (const site of plan.sites) {
    if (site.kind === 'ref' || site.kind === 'conditional' || site.kind === 'key') return false;
    if (site.kind === 'text') {
      if (site.parts !== undefined || site.rows !== undefined || site.leaf !== undefined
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

/**
 * Emit a qualifying component using one 32-bit `_dirty` bitmask, shared `_w`/`_a` write helpers,
 * and fused single-site primitive derivation flushes.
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
  const props = names.fresh('_props');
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

  // Shared write helpers: at most one `_w` and one `_a` per component.
  const writeHelper = names.fresh('_w');
  const assignHelper = names.fresh('_a');
  let usesWriteHelper = false;
  let usesAssignHelper = false;
  let assignNeedsUnchangedCheck = false;

  const replacements = new Map<Node, Node>(external);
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

  // Identify duplicate attribute keys so only the last site writes the DOM (preserving evaluation order).
  const lastSiteByKey = new Map<string, Site>();
  for (const site of plan.sites) lastSiteByKey.set(siteKey(site), site);

  // Count how many downstream memos and sites read each derived binding so we can:
  // (1) fuse a bare single-site primitive text write straight into its derivation check, and
  // (2) omit `_mask |= bit` when nothing downstream reads that bit.
  const memoReadCount = new Map<BindingNode, number>();
  for (const group of plan.memos) {
    for (const input of group.inputs) memoReadCount.set(input, (memoReadCount.get(input) ?? 0) + 1);
  }
  const siteReadCount = new Map<BindingNode, number>();
  for (const site of plan.sites) {
    for (const binding of plan.siteInputs.get(site.expression) ?? []) {
      siteReadCount.set(binding, (siteReadCount.get(binding) ?? 0) + 1);
    }
  }

  const slots = emitNodes(plan.template, plan.sites, { names, runtime, document, namespace, whole: true });

  // Detect derived bindings eligible for fused text writes right inside their derivation check.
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

  // Emit mount, update, and disposal for all sites.
  const mount: Statement[] = [];
  const siteUpdates: Statement[] = [];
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

  for (const site of plan.sites) {
    const node = slots.ref(site.node);
    const used = lastSiteByKey.get(siteKey(site)) === site;
    const expr = copy(site.expression, replacements) as Expression;
    const bindings = plan.siteInputs.get(site.expression) ?? [];
    let siteMask = 0;
    for (const binding of bindings) siteMask |= bits.get(binding) ?? 0;

    if (site.kind === 'event' && used && siteMask === 0) {
      mount.push(statement('$$runtime.setFixedListener($$node, $$event, $$expr, $$batch);', {
        runtime, node, event: stringLiteral(site.event), expr, batch,
      }));
      continue;
    }

    // Static top-level non-primitive child site (`<Header />`, `<Icon />`): single `mountSlot` call.
    if (siteMask === 0 && used && site.kind === 'text' && !site.primitive) {
      const indexed = site.listStrategy === 'retained-index';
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
    if (siteMask === 0 && used && (site.kind === 'text' || site.kind === 'attribute' || site.kind === 'property')) {
      mount.push(...emitDirectSiteWrite(site, expr, node, runtime, batch, namespace, null, null, ensureSlotOwner));
      continue;
    }

    // Fused single-site primitive derived text: write initial text here; update runs inside its memo.
    if (fusedSites.has(site) && site.kind === 'text') {
      const targetName = (expr as Extract<Node, { type: 'Identifier' }>).name;
      mount.push(statement(site.directText === true ? '$$node.data = $$value;' : '$$node.data = $$runtime.textValue($$value);', {
        node, runtime, value: targetName,
      }));
      continue;
    }

    // Bare primitive state updated only by `++`/`--`: no `_value` cache needed.
    const directNoCache = used && site.kind === 'text' && site.primitive && is.Identifier(expr)
      && bindings.length === 1 && bindings[0]!.kind === 'State'
      && bindings[0]!.writes.length > 0
      && bindings[0]!.writes.every(({ site: writeSite }) => is.UpdateExpression(writeSite.node));

    if (directNoCache) {
      const targetName = expr.name;
      const writeStmt = statement(site.directText === true ? '$$node.data = $$value;' : '$$node.data = $$runtime.textValue($$value);', {
        node, runtime, value: targetName,
      });
      mount.push(writeStmt);
      if (siteMask !== 0) {
        const updateWrite = statement(site.directText === true ? '$$node.data = $$value;' : '$$node.data = $$runtime.textValue($$value);', {
          node, runtime, value: targetName,
        });
        if (openGroup !== null && openGroup.mask === siteMask) {
          openGroup.body.push(updateWrite);
        } else {
          const groupBody: Statement[] = [updateWrite];
          siteUpdates.push(ifMask(mask, siteMask, groupBody));
          openGroup = { mask: siteMask, body: groupBody };
        }
      }
      continue;
    }

    const value = names.fresh('_value');
    const listener = used && site.kind === 'event' ? names.fresh('_listener') : null;
    const valueSlot = used && site.kind === 'text' && !site.primitive ? names.fresh('_valueSlot') : null;
    mount.push(statement('let $$value = $$expr;', { value, expr }));
    if (valueSlot !== null) {
      mount.push(statement('let $$slot = null;', { slot: valueSlot }));
      dispose.push(statement('$$slot = $$runtime.disposeSlot($$slot);', { slot: valueSlot, runtime }));
    }
    if (listener !== null && site.kind === 'event') {
      mount.push(statement('let $$listener = $$runtime.setListener($$node, $$event, void 0, $$value, $$batch);', {
        listener, runtime, node, event: stringLiteral(site.event), value, batch,
      }));
    } else if (used) {
      mount.push(...emitDirectSiteWrite(site, value, node, runtime, batch, namespace, listener, valueSlot, ensureSlotOwner));
    }

    if (siteMask === 0) continue;

    const next = names.fresh('_next');
    const writes: Statement[] = used
      ? emitDirectSiteWrite(site, next, node, runtime, batch, namespace, listener, valueSlot, ensureSlotOwner)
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
      siteUpdates.push(ifMask(mask, siteMask, groupBody));
      openGroup = { mask: siteMask, body: groupBody };
    }
  }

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

  // If only one root state bit can ever be set in `_dirty`, entering `if (_mask)` already proves
  // that bit is set, so `if (_mask & singleRootBit)` can be flattened directly.
  const writtenBits = new Set(plan.writes.map((w) => bits.get(w.targets[0]!)!));
  const singleRootBit = writtenBits.size === 1 ? [...writtenBits][0]! : 0;

  const memoUpdates: Statement[] = memoGroups.flatMap(({ inputMask, body }) => {
    return singleRootBit !== 0 && inputMask === singleRootBit ? body : [ifMask(mask, inputMask, body)];
  });
  const flattenedSiteUpdates: Statement[] = siteUpdates.flatMap((stmt) => {
    if (singleRootBit !== 0 && is.IfStatement(stmt) && is.BinaryExpression(stmt.test)
      && stmt.test.operator === '&' && is.Literal(stmt.test.right) && stmt.test.right.value === singleRootBit) {
      return is.BlockStatement(stmt.consequent) ? stmt.consequent.body as Statement[] : [stmt.consequent];
    }
    return [stmt];
  });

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

  const needsScope = !(plan.quietScope === true && dispose.length === 0 && !options.ownsLifecycle);
  const body: Statement[] = [
    statement('let $$dirty = 0;', { dirty }),
    ...helperDecls,
  ];

  if (needsScope) {
    body.push(
      statement('const $$entity = { id: $$id, parent: $$parent, render: $$update };', { entity, id, parent, update }),
      statement('const $$batch = $$runtime.createWriteBatch($$entity);', { batch, runtime, entity }),
      statement('$$runtime.registerEntity($$entity);', { runtime, entity }),
      statement('const $$scope = $$runtime.createBuildScope();', { scope, runtime }),
      statement('const $$setupFrame = $$scope.enterSetup($$entity);', { setupFrame, scope, entity }),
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
    ...mount,
  );

  if (dispose.length > 0) {
    const cleanup = statement('$$runtime.cleanupSites($$id, () => {});', { runtime, id });
    if (cleanup.type === 'ExpressionStatement' && cleanup.expression.type === 'CallExpression') {
      const cb = cleanup.expression.arguments[1]!;
      if (cb.type === 'ArrowFunctionExpression' && cb.body.type === 'BlockStatement') cb.body.body = [...dispose];
    }
    body.push(cleanup);
  }

  if (!needsScope) {
    body.push(statement('$$runtime.registerEntity($$entity);', { runtime, entity }));
  }

  const updateInner: Statement[] = [
    statement('let $$mask = $$dirty;', { mask, dirty }),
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
    params: [id, parent, props, namespace, setupOnly],
    body,
    candidates: [document, ...slots.navigation],
    slots,
    document,
  };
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
