/** Initial site values and version-guarded updates, in authored evaluation order. */
import { b, walk, type Expression, type Node, type Statement } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../syntax';
import type { BindingNode } from '../graph';
import type { ComponentPlan, Site, Template } from '../plan';
import type { ConditionalBranch } from '../plan/model';
import { copy } from './copy';
import { withoutUnusedLocals } from './locals';
import type { ComponentBitmask, Names } from './names';
import { bitmaskTest } from './names';
import { expression as buildExpression, numberLiteral, statement, stringLiteral } from './quote';
import { emitSelection, isIndexOnlySelection, usedBranchIndices, type EmitOnce } from '../../features/conditionals/dom';
import { emitNodes, type ViewCut, type ViewHole } from './template';
import { conversionOf, siteValue } from './render-value';
import { emitRowList, type RowComponents } from './row-list';
import { foldRouteRun, SHORTEST_RUN, type PendingRouteSlot, type RouteReads } from './route-runs';
import { holdsForeignValue } from '../../features/handlers/foreign-values';
import { callsOf, readsNoted, siteCode, writesOf, type SiteNotes } from './site-notes';
import { mappingCall } from '../../optimize/mapping-calls';
import type { Module } from '../syntax';

/** Metadata passed from `emitRenderValue` so `emitSites` can flatten printable `map`/`Array.from` calls on the server. */
export interface PrintedListInfo {
  readonly program: string;
  readonly stride: number;
  readonly keyIndex: number | null;
  readonly captured: readonly Expression[];
  readonly replacement: Node;
}

export interface SitesEmit {
  readonly mount: readonly Statement[];
  readonly update: readonly Statement[];
  readonly dispose: readonly Statement[];
}
export type SitesPlan = Pick<ComponentPlan, 'sites' | 'siteInputs' | 'dynamicSites' | 'convertingSites'> & {
  readonly template?: Template;
};

/**
 * Static namespace of `nodeIndex` inside `template`, or `null` when it is a root whose
 * parent is outside this template (so runtime `renderNamespace` must inspect `parentNode`).
 */
function templateSiteNamespace(
  template: Template | undefined,
  nodeIndex: number,
  inBranch = false,
): 'inherit' | 'html' | 'svg' | null {
  if (template === undefined) return null;
  if (template.roots.includes(nodeIndex)) return inBranch ? 'inherit' : null;
  let current = nodeIndex;
  while (true) {
    let parent = -1;
    for (let i = current + 1; i < template.nodes.length; i++) {
      const candidate = template.nodes[i]!;
      if (candidate.kind === 'element' && candidate.children.includes(current)) {
        parent = i;
        break;
      }
    }
    if (parent === -1) return 'inherit';
    const element = template.nodes[parent]!;
    if (element.kind === 'element') {
      if (element.tag === 'foreignObject') return 'html';
      if (element.tag === 'svg') return 'svg';
    }
    current = parent;
  }
}

export interface SitesContext {
  names: Names;
  runtime: string;
  batch: string | null;
  entity: string;
  id: string;
  document: string;
  /** Stored JSX already evaluated its inputs at the authored creation site. */
  values?: string;
  namespace?: string | Expression;
  versions: ReadonlyMap<BindingNode, string>;
  replacements: ReadonlyMap<Node, Node>;
  ref(index: number): string;
  /**
   * In a server program, the view hole of node `index` (`template.ts`): a text written there needs
   * no node. Absent or `null` in a browser's program.
   */
  hole?(index: number): ViewHole | null;
  /** Deferred setup inside a component's selector program. */
  once?: EmitOnce;
  /**
   * A row of a row list (`row-list.ts`): every update evaluates each site
   * again, except a handler written as a function literal, created once; it
   * reads the row's parameters, which the update assigns.
   */
  rows?: boolean;
  /** Listener bindings proven stable by the leaf component row proof. */
  localListeners?: ReadonlySet<Node>;
  /** Leaf component rows compiled at module level (`row-list.ts`). */
  rowComponents?: RowComponents;
  /**
   * A variable already holding `renderOwner(context)`, declared where it is
   * shared: a row list declares one for all its rows. Without it, the sites
   * declare their own the first time a value slot needs one.
   */
  owner?: string;
  /** Ownership reconciled alongside a component's early-return selector. */
  select?(site: Site, value: Expression): Expression;
  readonly source?: { readonly data: string; readonly policy: Expression };
  readonly sourceValues?: boolean;
  /**
   * Whether template node `next` is the sibling right after `previous`. Given, route slots side
   * by side share one call (`route-runs.ts`).
   */
  follows?(previous: number, next: number): boolean;
  /** The module's lazy route components, by local name, read from the router once printed. */
  readonly routeReads?: RouteReads;
  /**
   * In a development build, the module's text. Each site then notes on its node what it shows and
   * the code it shows (`runtime.noteSite`), for the devtools' "What this part reads" (`wiki4/`).
   */
  readonly notes?: SiteNotes;
  /** The module being emitted, and printable JSX expressions for flat server list capture. */
  readonly module?: Module;
  readonly printedLists?: ReadonlyMap<Node, PrintedListInfo>;
  /** Leaf RenderProgram rerun function name: dynamic sites use zero-allocation `beginLeaf`/`endLeaf`. */
  readonly leafRerun?: string;
  /**
   * When set (plain multi-site `render-value.ts` programs), `mount` only declares site locals and
   * `update` guards each write with `$$init || next !== prev`, so mount calls `update` once instead
   * of emitting every site write twice.
   */
  readonly unifiedInit?: string;
  /** True inside a conditional branch, where disposal belongs to the branch rather than `owner.id`. */
  readonly inBranch?: boolean;
  /** Component dirty bitmask when active (`core/emit/dom.ts`). */
  readonly bitmask?: ComponentBitmask;
  /**
   * When true (multi-site bitmask component in `core/emit/dom.ts`), `_mask` starts at `-1` during
   * mount so `_sync()` runs both mount and update in one pass (`_mask < 0` marks mount-only work).
   */
  readonly unifiedMask?: boolean;
  /**
   * When set (multi-site conditional branch inside a bitmask component), names the branch-local
   * `let _init = true;` flag used to run mount and update through one `_sync()` function.
   */
  readonly unifiedBranchInit?: string;
}

/** The update block the next site with the same inputs joins. */
interface SiteGroup {
  readonly key: string;
  readonly body: Statement[];
  /** How many trailing `seen = version` statements stay last. */
  readonly tail: number;
}

export function emitSites(
  plan: SitesPlan,
  context: SitesContext,
): SitesEmit {
  const { names, runtime, batch, versions, replacements, entity } = context;
  const unifiedInit = context.unifiedInit;
  const unifiedBranchInit = context.bitmask !== undefined ? context.unifiedBranchInit : undefined;
  const unifiedMask = (context.unifiedMask === true || unifiedBranchInit !== undefined) && context.bitmask !== undefined;
  const initTest = unifiedInit !== undefined
    ? unifiedInit
    : unifiedBranchInit !== undefined
      ? unifiedBranchInit
      : unifiedMask
        ? `${context.bitmask!.mask} < 0`
        : null;
  const notInitTest = unifiedBranchInit !== undefined ? `!${unifiedBranchInit}` : `${context.bitmask?.mask ?? '_mask'} >= 0`;
  // Captured programs and rows evaluate every site on each update.
  const replays = context.values !== undefined || context.rows === true;
  const mount: Statement[] = [];
  const update: Statement[] = [];
  const dispose: Statement[] = [];
  let owner = context.owner;
  let group: SiteGroup | null = null;
  let initGroup: Statement[] | null = null;
  let shownWatch: string | null = null;
  let sharedTextActive: { readonly name: string; readonly disposeAt: number } | null = null;
  const pushInitOnly = (...statements: Statement[]): void => {
    if (statements.length === 0) return;
    if (initGroup !== null) {
      initGroup.push(...statements);
    } else {
      initGroup = [...statements];
      update.push(guardedStatements(buildExpression(initTest!), initGroup));
    }
    group = null;
  };

  // Versions read by 2+ non-adjacent plain site groups share one `_seen` snapshot and one dirty
  // flag computed at the top of `update`, instead of repeating `let _seenN` and `_seenN = _v`.
  const sharedVersions = new Map<string, { readonly seen: string; readonly dirty: string; mounted: boolean }>();
  if (!replays && versions.size > 0 && context.bitmask === undefined) {
    const counts = new Map<string, number>();
    let prevKey: string | null = null;
    for (const site of plan.sites) {
      if (site.kind === 'ref' || site.kind === 'key') continue;
      if (site.kind === 'conditional') { prevKey = null; continue; }
      if (site.kind === 'text' && site.leaf !== undefined && context.rowComponents !== undefined
        && context.values === undefined && context.source === undefined) { prevKey = null; continue; }
      const siteBindings = plan.siteInputs.get(site.expression) ?? [];
      const siteInputs = new Set<string>();
      for (const b of siteBindings) {
        const v = versions.get(b);
        if (v !== undefined) siteInputs.add(v);
      }
      const hasWhileShown = site.kind === 'text' && (site.whileShown?.length ?? 0) > 0;
      const isOpaque = !names.server && batch !== null && siteBindings.some((b) => holdsForeignValue(b.binding));
      const hasComp = batch !== null && plan.dynamicSites.has(site.expression);
      const isRouted = site.kind === 'text' && site.rows !== undefined && site.rows.routes.length > 0;
      if (siteInputs.size === 0 || hasWhileShown || isOpaque || hasComp || isRouted) {
        prevKey = null;
        continue;
      }
      const key = [...siteInputs].sort().join();
      if (key !== prevKey) {
        for (const v of siteInputs) counts.set(v, (counts.get(v) ?? 0) + 1);
        prevKey = key;
      }
    }
    for (const [version, count] of counts) {
      if (count >= 2) {
        sharedVersions.set(version, {
          seen: names.fresh('_seen'),
          dirty: names.fresh('_dirty'),
          mounted: false,
        });
      }
    }
  }
  const slotOwner = (): string => {
    if (owner === undefined) {
      owner = names.fresh('_slotOwner');
      mount.push(statement('const $$owner = $$value;', { owner, value: renderOwner(context) }));
    }
    return owner;
  };
  // Duplicate attributes still evaluate in source order, but only their last
  // value reaches the DOM. Discarding earlier expressions would lose effects.
  const lastSiteByKey = new Map<string, Site>();
  const refNodes = new Set<number>();
  for (const site of plan.sites) {
    lastSiteByKey.set(siteKey(site), site);
    if (site.kind === 'ref') refNodes.add(site.node);
  }

  // Route slots side by side wait here, to share one call when they fold (`route-runs.ts`).
  let run: PendingRouteSlot[] = [];
  let runEnd = -1;
  const flushRun = (): void => {
    if (run.length === 0) return;
    const owner = slotOwner();
    const eagerly = context.source !== undefined || context.sourceValues === true;
    const eager = b.Literal({ value: eagerly, raw: String(eagerly) });
    // A folded run reaches each placeholder as the next sibling of the one before, and a server
    // view's holes are not siblings: there, each route slot is its own call.
    const folded = run.length < SHORTEST_RUN || names.server ? null : foldRouteRun(run, context.routeReads);
    if (folded === null) {
      for (const slot of run) {
        const region = names.fresh('_route');
        // A server view writes the slot into the placeholder's hole (`viewRouteSlot`).
        const routeHole = context.hole?.(slot.node) ?? null;
        mount.push(routeHole === null
          ? statement('const $$region = $$runtime.routeSlot($$node, $$owner, $$eager, () => $$expression);', {
            region, runtime, node: context.ref(slot.node), owner, eager, expression: slot.expression,
          })
          : statement('const $$region = $$runtime.viewRouteSlot($$view, $$k, $$owner, $$eager, () => $$expression);', {
            region, runtime, view: routeHole.view, k: numberLiteral(routeHole.k), owner, eager, expression: slot.expression,
          }));
        update.push(statement('$$region.update();', { region }));
        dispose.push(...slot.dispose, statement('$$region.dispose();', { region }));
      }
    } else {
      const region = names.fresh('_routes');
      const row = names.fresh('_row');
      const index = names.fresh('_index');
      const release = folded.release(row, index);
      const values = { region, runtime, node: context.ref(run[0]!.node), owner, eager, rows: folded.rows, read: rowFunction(row, index, folded.read(row, index)) };
      mount.push(release === null
        ? statement('const $$region = $$runtime.routeSlots($$node, $$owner, $$eager, $$rows, $$read);', values)
        : statement('const $$region = $$runtime.routeSlots($$node, $$owner, $$eager, $$rows, $$read, $$release);', {
          ...values, release: rowFunction(row, index, release),
        }));
      update.push(statement('$$region.update();', { region }));
      dispose.push(statement('$$region.dispose();', { region }));
    }
    run = [];
  };

  for (const [siteIndex, site] of plan.sites.entries()) {
    // A route region (`TextSite.routeRegion`) whose component reads nothing but the router: the
    // runtime's `routeSlot` holds its computation, slot and update, once for every route.
    const routeSlot = isRouteSlot(site, plan, context, versions) && lastSiteByKey.get(siteKey(site)) === site;
    const joins = routeSlot && run.length > 0 && runEnd === siteIndex - 1
      && context.follows?.(run[run.length - 1]!.node, site.node) === true;
    if (!joins) flushRun();
    const ownDisposal = dispose.length;
    if (site.kind === 'key' && context.values !== undefined) {
      // Captured keys already ran at creation; row matching consumes the final
      // root key. A DOM program has no attribute or child to update for them.
      continue;
    }
    const node = context.ref(site.node);
    // Only a text written without a node uses the hole; every other use names `node`.
    const hole = site.kind === 'text' ? context.hole?.(site.node) ?? null : null;
    const note = context.notes === undefined ? null : siteNote(site, context.notes);
    if (note !== null) {
      mount.push(statement('$$runtime.noteSite($$node, $$kind, $$name, $$code, $$reads, $$writes, $$calls);', {
        runtime, node, kind: stringLiteral(note.kind), name: stringLiteral(note.name), code: stringLiteral(note.code),
        reads: note.reads, writes: note.writes, calls: note.calls,
      }));
    }
    if (site.kind === 'ref') {
      // Refs mount once with the element and leave with that exact branch/row.
      // A new wrapper on an unrelated render must not remount a callback ref.
      const cleanup = names.fresh('_releaseRef');
      const ref = context.values === undefined ? copy(site.expression, replacements)
        : buildExpression('$$values[$$index]', { values: context.values, index: b.Literal({ value: siteIndex, raw: String(siteIndex) }) });
      const refOwner = context.batch === null ? buildExpression('$$id', { id: context.id })
        : buildExpression('$$entity?.id ?? $$id', { entity: context.entity, id: context.id });
      if (unifiedMask) {
        mount.push(statement('let $$cleanup;', { cleanup }));
        pushInitOnly(statement('$$cleanup = $$runtime.ownCleanup($$owner, $$runtime.mountRef($$node, $$ref));', {
          cleanup, runtime, node, ref, owner: refOwner,
        }));
        dispose.push(statement('if ($$cleanup) $$cleanup();', { cleanup }));
      } else {
        mount.push(statement('const $$cleanup = $$runtime.ownCleanup($$owner, $$runtime.mountRef($$node, $$ref));', {
          cleanup, runtime, node, ref, owner: refOwner,
        }));
        dispose.push(statement('$$cleanup();', { cleanup }));
      }
      continue;
    }
    if (
      site.kind === 'text'
      && site.leaf !== undefined
      && context.rowComponents !== undefined
      && context.values === undefined
      && context.source === undefined
    ) {
      const leaf = site.leaf;
      const factory = context.rowComponents.factory(
        { kind: 'component', component: leaf.component, localListeners: leaf.localListeners, props: leaf.props },
        new Map(),
      );
      let leafOwner: string;
      const leafMountSetup: Statement[] = [];
      if (leaf.inSvg) {
        const ns = names.fresh('_leafNamespace');
        const inherited = context.namespace ?? buildExpression('void 0');
        leafMountSetup.push(hole === null
          ? statement('const $$ns = $$runtime.renderNamespace($$node.parentNode, $$inherited);', {
            ns, runtime, node, inherited,
          })
          : statement('const $$ns = $$view.n($$k, $$inherited);', {
            ns, view: hole.view, k: numberLiteral(hole.k), inherited,
          }));
        leafOwner = names.fresh('_leafOwner');
        leafMountSetup.push(statement('const $$owner = $$value;', {
          owner: leafOwner,
          value: renderOwner({ ...context, namespace: ns }),
        }));
      } else {
        leafOwner = slotOwner();
      }
      if (!unifiedMask) mount.push(...leafMountSetup);
      const bindings = plan.siteInputs.get(site.expression) ?? [];
      const inputs = new Set<string>();
      for (const binding of bindings) {
        const version = versions.get(binding);
        if (version !== undefined) inputs.add(version);
      }
      const opaque = !names.server && !replays && batch !== null && bindings.some((binding) => holdsForeignValue(binding.binding));
      if (opaque && shownWatch === null) {
        shownWatch = names.fresh('_unwatchShown');
        mount.push(statement('const $$watch = $$runtime.watchShown(() => $$batch.mark());', { watch: shownWatch, runtime, batch: batch! }));
        dispose.push(statement('$$watch();', { watch: shownWatch }));
      }
      const leafComp = context.leafRerun !== undefined
        && (plan.dynamicSites.has(site.expression) || leaf.needsCollector)
        ? names.fresh('_leafComp')
        : null;
      const needsCollector = leafComp === null && !replays && batch !== null
        && (plan.dynamicSites.has(site.expression) || leaf.needsCollector);
      const computation = needsCollector ? names.fresh('_siteComputation') : null;
      const mountLeafFrame = leafComp !== null ? names.fresh('_frame') : null;
      if (leafComp !== null) {
        mount.push(statement('let $$comp = null;', { comp: leafComp }));
        mount.push(statement('const $$frame = $$runtime.beginLeaf(null);', { frame: mountLeafFrame!, runtime }));
        dispose.push(statement('if ($$comp !== null) $$comp.dispose();', { comp: leafComp }));
      } else if (computation !== null) {
        mount.push(statement('const $$computation = $$runtime.createSiteComputation($$batch, $$entity);', {
          computation, runtime, batch: batch!, entity,
        }));
        if (!unifiedMask) mount.push(statement('$$computation.begin();', { computation }));
        dispose.push(statement('$$computation.dispose();', { computation }));
      }
      const leafVar = names.fresh('_leaf');
      const propValues = () => leaf.props.map(({ value: propValue }) => copy(propValue, replacements));
      const propsObject = () => b.ObjectExpression({
        properties: leaf.props.map(({ name, value: propValue }) => b.Property({
          key: stringLiteral(name),
          value: copy(propValue, replacements),
          kind: 'init',
          method: false,
          shorthand: false,
          computed: false,
        }) as Extract<Expression, { type: 'ObjectExpression' }>['properties'][number]),
      });
      const mountCall = factory.positional
        ? b.CallExpression({
          callee: buildExpression(factory.name),
          arguments: [buildExpression(leafOwner), ...propValues()],
          optional: false,
        })
        : b.CallExpression({
          callee: buildExpression(factory.name),
          arguments: [propsObject(), buildExpression(leafOwner)],
          optional: false,
        });
      const updates = inputs.size > 0 || computation !== null || replays || opaque;
      if (unifiedMask) {
        mount.push(statement('let $$leaf;', { leaf: leafVar }));
        if (factory.disposes) {
          dispose.push(statement('if ($$leaf) $$leaf.dispose();', { leaf: leafVar }));
        }
        const leafMountBody: Statement[] = [
          ...leafMountSetup,
          ...(computation !== null ? [statement('$$computation.begin();', { computation })] : []),
          statement('$$leaf = $$call;', { leaf: leafVar, call: mountCall }),
          ...(computation !== null ? [statement('$$computation.end();', { computation })] : []),
          statement('$$node.replaceWith($$leaf.node);', { node, leaf: leafVar }),
        ];
        if (!updates) {
          pushInitOnly(...leafMountBody);
        } else {
          initGroup = null;
          const leafMaskTest = bitmaskTest(context.bitmask!, bindings);
          let updateCall: Statement;
          if (factory.positional) {
            updateCall = statement('$$leaf.update();', { leaf: leafVar });
            if (is.ExpressionStatement(updateCall) && is.CallExpression(updateCall.expression)) {
              updateCall.expression.arguments = propValues();
            }
          } else {
            updateCall = statement('$$leaf.update($$props);', { leaf: leafVar, props: propsObject() });
          }
          const body: Statement[] = [updateCall];
          if (computation !== null) {
            body.unshift(statement('$$computation.begin();', { computation }));
            body.push(statement('$$computation.end();', { computation }));
          }
          const alternate: Statement = opaque
            ? b.BlockStatement({ body })
            : guardedStatements(buildExpression([
              ...(leafMaskTest !== null ? [leafMaskTest] : []),
              ...(computation !== null ? [`${computation}.changed()`] : []),
            ].join(' || ')), body);
          update.push(b.IfStatement({
            test: buildExpression(initTest!),
            consequent: b.BlockStatement({ body: leafMountBody }),
            alternate,
          }));
        }
        group = null;
        continue;
      }
      // Snapshot versions before mounting the leaf component so synchronous ref writes
      // inside a child slot still trigger the follow-up update.
      const leafSnapshots = updates && context.bitmask === undefined
        ? [...inputs].map((version) => ({ version, seen: names.fresh('_seen') }))
        : [];
      for (const { version, seen } of leafSnapshots) {
        mount.push(statement('let $$seen = $$version;', { seen, version }));
      }
      mount.push(statement('const $$leaf = $$call;', { leaf: leafVar, call: mountCall }));
      if (leafComp !== null) {
        mount.push(statement('$$comp = $$runtime.endLeaf($$frame, $$owner, $$rerun);', {
          comp: leafComp, runtime, frame: mountLeafFrame!, owner: slotOwner(), rerun: context.leafRerun!,
        }));
      } else if (computation !== null) {
        mount.push(statement('$$computation.end();', { computation }));
      }
      if (hole === null) {
        mount.push(statement('$$node.replaceWith($$leaf.node);', { node, leaf: leafVar }));
      } else {
        mount.push(statement('$$runtime.viewLeaf($$view, $$k, $$leaf.node);', {
          runtime, view: hole.view, k: numberLiteral(hole.k), leaf: leafVar,
        }));
      }
      if (factory.disposes) {
        dispose.push(statement('$$leaf.dispose();', { leaf: leafVar }));
      }
      if (updates) {
        const leafMaskTest = context.bitmask === undefined ? null : bitmaskTest(context.bitmask, bindings);
        let updateCall: Statement;
        if (factory.positional) {
          updateCall = statement('$$leaf.update();', { leaf: leafVar });
          if (is.ExpressionStatement(updateCall) && is.CallExpression(updateCall.expression)) {
            updateCall.expression.arguments = propValues();
          }
        } else {
          updateCall = statement('$$leaf.update($$props);', { leaf: leafVar, props: propsObject() });
        }
        const body: Statement[] = [updateCall];
        if (leafComp !== null) {
          const updateFrame = names.fresh('_frame');
          body.unshift(statement('const $$frame = $$runtime.beginLeaf($$comp);', { frame: updateFrame, runtime, comp: leafComp }));
          body.push(statement('$$comp = $$runtime.endLeaf($$frame, $$owner, $$rerun);', {
            comp: leafComp, runtime, frame: updateFrame, owner: slotOwner(), rerun: context.leafRerun!,
          }));
        } else if (computation !== null) {
          body.unshift(statement('$$computation.begin();', { computation }));
          body.push(statement('$$computation.end();', { computation }));
        }
        const beforeVars = leafSnapshots.map(({ version, seen }) => ({ version, seen, before: names.fresh('_seenVersion') }));
        body.unshift(...beforeVars.map(({ version, before }) => statement('const $$before = $$version;', { before, version })));
        body.push(...beforeVars.map(({ seen, before }) => statement('$$seen = $$before;', { seen, before })));
        if (replays || opaque) {
          update.push(...body);
        } else {
          const conditions = context.bitmask !== undefined
            ? (leafMaskTest !== null ? [leafMaskTest] : [])
            : leafSnapshots.map(({ version, seen }) => `${version} !== ${seen}`);
          if (computation !== null) conditions.push(`${computation}.changed()`);
          update.push(guardedStatements(buildExpression(conditions.join(' || ')), body));
        }
      }
      group = null;
      continue;
    }
    const value = names.fresh('_value');
    // The row list exists before the site's `map` call passes it to the runtime.
    const rowListMountOnly = site.kind === 'text' && site.listStrategy === 'rows' && site.rows !== undefined
      && !replays
      && site.rows.routes.length === 0
      && !plan.dynamicSites.has(site.expression)
      && !(plan.siteInputs.get(site.expression) ?? []).some((binding) => versions.has(binding)
        || (!names.server && batch !== null && holdsForeignValue(binding.binding)));
    const rowList = site.kind === 'text' && site.listStrategy === 'rows' && site.rows !== undefined
      ? emitRowList(site.rows, node, context, hole, slotOwner(), templateSiteNamespace(plan.template, site.node, context.inBranch === true), rowListMountOnly)
      : null;
    if (rowList !== null) {
      mount.push(...rowList.declarations);
      dispose.push(statement('$$list.dispose();', { list: rowList.list }));
    }
    const condUsed = site.kind === 'conditional' ? usedBranchIndices(site.selection) : null;
    const condIndexOnly = site.kind === 'conditional'
      && context.values === undefined
      && context.source === undefined
      && isIndexOnlySelection(site.selection)
      && site.branches.every((branch, index) => branch.template !== null || !condUsed!.has(index));
    const selection = site.kind === 'conditional'
      ? emitSelection(site.selection, {
        names, runtime, replacements, versions, once: context.once,
        source: context.source === undefined ? undefined : { ...context.source, fallback: site.branches.length },
        indexOnly: condIndexOnly,
      })
      : null;
    if (selection !== null) {
      mount.push(...selection.declarations);
    }

    let expression: Expression;
    if (context.values === undefined) {
      const printedList = selection === null ? emitPrintedListExpression(site, plan, context, rowList, hole) : null;
      expression = printedList ?? selection?.expression ?? copy(siteValue(site), replacements);
      if (selection !== null && context.select !== undefined) expression = context.select(site, expression);
      if (context.source !== undefined && site.kind !== 'event' && site.kind !== 'key') {
        // Numbered per module (`Names.key`): only the runtime's preparation reads it, and a number
        // ships shorter than the site's place in the source.
        const siteKey = names.key(`${site.expression.start}:${site.expression.end}:${site.kind}`);
        const readSite = b.Literal({ value: siteKey, raw: String(siteKey) });

        expression = buildExpression('$$runtime.readPreparationScope($$owner, $$site, () => $$value)', {
          runtime,
          owner: context.id,
          site: readSite,
          value: expression,
        });

        dispose.push(statement('$$runtime.releasePreparationRead($$owner, $$site);', {
          runtime,
          owner: context.id,
          site: readSite,
        }));
      }
    } else {
      // A stored JSX program receives captures; mounting it must not evaluate
      // its authored expressions a second time.
      expression = buildExpression('$$values[$$index]', {
        values: context.values,
        index: b.Literal({ value: siteIndex, raw: String(siteIndex) }),
      });
    }

    // An object converting itself with the program's code is converted now, while the site's
    // computation collects what its `toString` reads (`core/resolve/conversions.ts`).
    // A text site shows arrays and markup as well (`convertShown`); an attribute or property
    // always writes text (`convertToText`).
    const converts = (node: Node) => context.values === undefined && plan.convertingSites?.has(node as Expression) === true;
    if (rowList === null && converts(site.expression)) {
      expression = buildExpression(`$$runtime.${conversionOf(site)}($$value)`, { runtime, value: expression });
    }

    if (routeSlot) {
      // Emitted with the run it ends up in, its own disposal (a preparation read's release) too.
      run.push({ node: site.node, expression, dispose: dispose.splice(ownDisposal) });
      runEnd = siteIndex;
      group = null;
      continue;
    }

    const routed = rowList !== null && site.kind === 'text' && site.rows!.routes.length > 0;
    const needsCollector = context.values === undefined && plan.dynamicSites.has(site.expression);
    const leafComp = needsCollector && !routed && context.leafRerun !== undefined ? names.fresh('_leafComp') : null;
    const mountLeafFrame = leafComp !== null ? names.fresh('_frame') : null;
    const computation = needsCollector && leafComp === null ? names.fresh('_siteComputation') : null;
    if (leafComp !== null) {
      mount.push(statement('let $$comp = null;', { comp: leafComp }));
      mount.push(statement('const $$frame = $$runtime.beginLeaf(null);', { frame: mountLeafFrame!, runtime }));
      dispose.push(statement('if ($$comp !== null) $$comp.dispose();', { comp: leafComp }));
    } else if (computation !== null) {
      // Lists can retain reads across runs and hand the collector to refresh.
      const create = rowList === null
        ? 'const $$computation = $$runtime.createSiteComputation($$batch, $$entity);'
        : 'const $$computation = $$runtime.createComputation($$batch.mark, $$entity);';
      mount.push(statement(create, {
        computation, runtime, batch: batch!, entity,
      }));
      if (!unifiedMask) mount.push(statement('$$computation.begin();', { computation }));
      dispose.push(statement('$$computation.dispose();', { computation }));
    }
    const used = site.kind !== 'key' && lastSiteByKey.get(siteKey(site)) === site;
    // Evaluating a row's function literal again would create the same function
    // over the same row bindings; only its identity, which no authored code
    // sees, would differ. Local listeners in a leaf component are also constant
    // functions closing over live row bindings, so they can share one listener.
    const rowLiteral = context.rows === true && site.kind === 'event'
      && (isFunctionLiteral(site.expression) || context.localListeners?.has(site.expression) === true);
    const inputs = new Set<string>();
    const bindings = context.values === undefined ? plan.siteInputs.get(site.expression) ?? [] : [];
    for (const binding of bindings) {
      const version = versions.get(binding);
      if (version !== undefined) {
        inputs.add(version);
      }
    }
    // Versions that matter only while the value is truthy (`TextSite.whileShown`).
    const whileShown = new Set<string>();
    for (const binding of site.kind === 'text' && context.values === undefined ? site.whileShown ?? [] : []) {
      const version = versions.get(binding);
      if (version !== undefined && inputs.has(version)) whileShown.add(version);
    }
    // A site reading a value foreign code made reads state no snapshot sees, so it runs on each
    // update of its owner, which updates after any call that may change that state
    // (`runtime`, `watchShown`; `handlers/foreign-values.ts`).
    const opaque = !names.server && !replays && !rowLiteral && batch !== null && bindings.some((binding) => holdsForeignValue(binding.binding));
    if (opaque && shownWatch === null) {
      shownWatch = names.fresh('_unwatchShown');
      mount.push(statement('const $$watch = $$runtime.watchShown(() => $$batch.mark());', { watch: shownWatch, runtime, batch: batch! }));
      dispose.push(statement('$$watch();', { watch: shownWatch }));
    }
    const updates = !rowLiteral && (inputs.size > 0 || computation !== null || replays || opaque || routed);
    const eventBatch = batch === null ? buildExpression('null') : buildExpression(batch);
    if (site.kind === 'event' && used && rowLiteral && batch !== null) {
      mount.push(statement('$$runtime.setRowListener($$node, $$event, $$expression, $$batch);', {
        runtime, node, event: stringLiteral(site.event), expression, batch: eventBatch,
      }));
      continue;
    }
    const constantRowListener = context.rows === true && site.kind === 'event' && used
      && inputs.size === 0 && computation === null && !opaque && is.Identifier(site.expression)
      && context.module !== undefined && isConstantFunctionBinding(site.expression, context.module);
    if (site.kind === 'event' && used && (!updates || constantRowListener || context.localListeners?.has(site.expression))) {
      // The listener stays installed. A row-local function closes over
      // live prop bindings, even when other sites replay on every update.
      const fixed = statement('$$runtime.setFixedListener($$node, $$event, $$expression, $$batch);', {
        runtime, node, event: stringLiteral(site.event), expression, batch: eventBatch,
      });
      if (unifiedMask) pushInitOnly(fixed);
      else mount.push(fixed);
      continue;
    }
    const parts = site.kind === 'text' && site.parts !== undefined
      ? site.parts.map((part) => typeof part === 'string'
        ? { text: stringLiteral(part), value: null, source: null }
        : {
          text: null,
          value: names.fresh('_part'),
          source: converts(part)
            ? buildExpression('$$runtime.convertShown($$value)', { runtime, value: copy(part, replacements) })
            : copy(part, replacements),
        })
      : null;
    const dynamicParts = parts?.filter((part) => part.value !== null) ?? [];

    // Mounting and updating evaluate the same expression. A large one is written once.
    if (updates && parts === null && rowList === null && selection === null && context.rows !== true
      && context.values === undefined && initTest === null && worthSharing(expression, site.expression)) {
      const evaluate = names.fresh('_evaluate');
      mount.push(statement('const $$evaluate = () => $$expression;', { evaluate, expression }));
      expression = buildExpression('$$evaluate()', { evaluate });
    }

    // Static top-level non-primitive child sites (such as `<Header />` or `<Icon name="arrow" />`)
    // mount and register cleanup in a single `mountSlot(...)` call, dropping `let _value`,
    // `let _valueSlot = null`, and a per-site `disposeSlot` entry.
    if (!updates && used && site.kind === 'text' && !site.primitive
      && rowList === null && parts === null && hole === null && !names.server
      && context.values === undefined && context.rows !== true && context.inBranch !== true
      && context.source === undefined && context.sourceValues !== true
      && computation === null && leafComp === null) {
      const indexed = site.listStrategy === 'retained-index';
      const mountCall = indexed
        ? statement('$$runtime.mountSlot($$node, $$expression, $$owner, true);', {
          runtime, node, expression, owner: slotOwner(),
        })
        : statement('$$runtime.mountSlot($$node, $$expression, $$owner);', {
          runtime, node, expression, owner: slotOwner(),
        });
      if (unifiedMask) pushInitOnly(mountCall);
      else mount.push(mountCall);
      continue;
    }

    const whileShownBindings = new Set(site.kind === 'text' && context.values === undefined ? site.whileShown ?? [] : []);
    const alwaysBindings = bindings.filter((binding) => !whileShownBindings.has(binding));
    const shownBindings = bindings.filter((binding) => whileShownBindings.has(binding));
    const siteAlwaysMaskTest = context.bitmask === undefined ? null : bitmaskTest(context.bitmask, alwaysBindings);
    const siteShownMaskTest = context.bitmask === undefined ? null : bitmaskTest(context.bitmask, shownBindings);
    const hasBitmaskInputs = siteAlwaysMaskTest !== null || siteShownMaskTest !== null;
    const directLocal = parts === null && rowList === null && computation === null && !replays && !opaque
      && site.kind === 'text' && site.primitive && is.Identifier(expression) && bindings.length === 1 && versions.has(bindings[0]!);
    // A bare primitive `Derived` binding (or `State` updated only via `++`/`--`) only bumps its
    // version when its value actually changed, so caching `let _value` and re-testing `x !== _value`
    // for a `Text.data` write is redundant. In bitmask mode, `setAttributeValue` already compares
    // `getAttribute(name) !== next`, and single-input primitive text / class sites only run when
    // their sole input's bit is set, so they can write directly without a `_value` cache.
    const skipDirectLocal = directLocal && used && whileShown.size === 0 && hole === null && !names.server
      && site.guardDisposal !== true
      && (bindings[0]!.kind === 'Derived'
        || (bindings[0]!.kind === 'State'
          && bindings[0]!.writes.length > 0
          && bindings[0]!.writes.every(({ site: writeSite }) => is.UpdateExpression(writeSite.node))));
    const skipBitmaskCache = context.bitmask !== undefined && siteAlwaysMaskTest !== null && updates && used
      && parts === null && rowList === null && hole === null && !names.server
      && whileShown.size === 0 && !replays && !opaque && computation === null
      && ((site.kind === 'attribute' && site.name !== 'class' && site.name !== 'style' && site.name !== 'action')
        || (bindings.length === 1 && ((site.kind === 'text' && site.primitive)
          || (site.kind === 'attribute' && site.name === 'class'))));
    const skipValueCache = skipDirectLocal || skipBitmaskCache;

    // Consecutive sites with the same inputs share one version/bitmask check.
    // Snapshot version-tracked inputs BEFORE evaluating and mounting this site so
    // a synchronous ref assignment inside a slot (`<Box><p ref=el /></Box>`) bumps
    // the version past `_seen` and triggers the follow-up update.
    const groupKey = updates && computation === null && !replays && !opaque && !routed && inputs.size > 0 && whileShown.size === 0
      ? (context.bitmask !== undefined ? `mask:${siteAlwaysMaskTest}` : [...inputs].sort().join()) : null;
    const open: SiteGroup | null = group;
    const joined: SiteGroup | null = groupKey !== null && open?.key === groupKey ? open : null;
    const snapshots: { version: string; seen: string }[] = [];
    const sharedGroupFlags: string[] = [];
    if (updates && joined === null && context.bitmask === undefined) {
      for (const version of inputs) {
        const shared = whileShown.size === 0 && !replays && !opaque ? sharedVersions.get(version) : undefined;
        if (shared !== undefined) {
          if (!shared.mounted) {
            mount.push(statement('let $$seen = $$version;', { seen: shared.seen, version }));
            shared.mounted = true;
          }
          sharedGroupFlags.push(shared.dirty);
        } else {
          const seen = names.fresh('_seen');
          snapshots.push({ version, seen });
          mount.push(statement('let $$seen = $$version;', { seen, version }));
        }
      }
    }

    const freshChildValue = used && site.kind === 'text' && !site.primitive && parts === null && rowList === null
      && hole === null && unifiedInit === undefined && !names.server && whileShown.size === 0
      && isFreshRuntimeValue(expression, runtime);

    const directClass = !names.server && hole === null && site.kind === 'attribute' && site.directClass === true;
    const directClassStaticNs = directClass ? templateSiteNamespace(plan.template, site.node) : null;
    const directClassNs = directClassStaticNs === 'html' || directClassStaticNs === 'svg'
      ? stringLiteral(directClassStaticNs)
      : context.namespace;
    const directClassSingleUse = !directClass || directClassNs === undefined
      || (typeof directClassNs === 'object' && is.Literal(directClassNs) && (directClassNs.value === 'html' || directClassNs.value === 'svg'));
    if (unifiedMask) {
      if (updates) {
        if (parts !== null) {
          for (const part of dynamicParts) mount.push(statement('let $$value;', { value: part.value! }));
        } else if (rowList === null && !skipValueCache && !freshChildValue && (used || site.kind === 'conditional')) {
          mount.push(statement('let $$value;', { value }));
        }
      } else if (site.kind === 'conditional') {
        mount.push(statement('let $$value;', { value }));
      }
    } else if (parts !== null) {
      for (const part of dynamicParts) {
        mount.push(statement('let $$value = $$source;', { value: part.value!, source: part.source! }));
      }
    } else if (unifiedInit !== undefined) {
      if (used) mount.push(statement('let $$value;', { value }));
    } else if (freshChildValue) {
      mount.push(statement('const $$value = $$expression;', { value, expression }));
    } else if (skipValueCache && (!directClassSingleUse || (site.kind === 'text' && site.guardDisposal === true))) {
      mount.push(statement('const $$value = $$expression;', { value, expression }));
    } else if (!skipValueCache) {
      // A row list shows its rows inside `map`; there is no value to keep.
      mount.push(rowList === null
        ? statement('let $$value = $$expression;', { value, expression })
        : statement('$$expression;', { expression }));
    }
    if (leafComp !== null) {
      mount.push(statement('$$comp = $$runtime.endLeaf($$frame, $$owner, $$rerun);', {
        comp: leafComp, runtime, frame: mountLeafFrame!, owner: slotOwner(), rerun: context.leafRerun!,
      }));
    } else if (computation !== null && !unifiedMask) {
      mount.push(statement('$$computation.end();', { computation }));
    }
    const listener = used && site.kind === 'event' ? names.fresh('_listener') : null;
    let region: string | null = null;
    let valueSlot: LazySlot | null = null;
    // A former value slot ignored writes after disposal, including when an
    // earlier coercion unmounted this view in the middle of its update. Keep
    // that lifetime without allocating a slot that can only ever show text.
    let textActive: string | null = null;
    if (site.kind === 'text' && site.guardDisposal === true && updates) {
      if (sharedTextActive !== null && sharedTextActive.disposeAt === dispose.length) {
        textActive = sharedTextActive.name;
      } else {
        textActive = names.fresh('_textActive');
        mount.push(statement('let $$active = true;', { active: textActive }));
        dispose.push(statement('$$active = false;', { active: textActive }));
        sharedTextActive = { name: textActive, disposeAt: dispose.length };
      }
    }

    // Text until a part is an object, then one slot per part (`fuseText`).
    const fused = parts !== null && site.kind === 'text' && !site.primitive ? names.fresh('_fused') : null;
    if (fused !== null) {
      mount.push(statement('let $$fused = null;', { fused }));
      dispose.push(statement('$$fused = $$runtime.disposeFused($$fused);', { fused, runtime }));
    }

    if (site.kind === 'text' && !site.primitive && rowList === null && parts === null) {
      // Most such sites only ever show text. The slot, which also shows stored
      // JSX and arrays, is created by the first value that is an object.
      const slot = names.fresh('_valueSlot');
      valueSlot = {
        name: slot,
        always: context.source !== undefined || context.sourceValues === true,
        indexed: site.listStrategy === 'retained-index',
        owner: slotOwner(),
      };
      mount.push(statement('let $$slot = null;', { slot }));
      dispose.push(statement('$$slot = $$runtime.disposeSlot($$slot);', { slot, runtime }));
    }
    /** What this write shows: each part's value, by the names holding it now. */
    const partList = (current: ReadonlyMap<string, string>): Expression => b.ArrayExpression({
      elements: parts!.map((part) => part.text ?? b.Identifier({ name: current.get(part.value!) ?? part.value! })),
    });
    /** `textValue(a) + ": " + textValue(b)`: no array and no loop for every row. */
    const joinedParts = (current: ReadonlyMap<string, string>): Expression => parts!.map((part): Expression => {
      return part.text ?? buildExpression('$$runtime.textValue($$part)', {
        runtime, part: b.Identifier({ name: current.get(part.value!) ?? part.value! }),
      });
    }).reduce((left, right) => b.BinaryExpression({ operator: '+', left, right }));
    // Each write here follows a check that a part changed, or an empty template. A server view
    // takes the text into its hole (`runtime/src/view.ts`).
    const writeParts = (current: ReadonlyMap<string, string>): Statement[] => {
      if (fused === null) {
        return [hole === null
          ? statement('$$node.data = $$text;', { node, text: joinedParts(current) })
          : statement('$$view.t($$k, $$text);', { view: hole.view, k: numberLiteral(hole.k), text: joinedParts(current) })];
      }
      return [hole === null
        ? statement('$$fused = $$runtime.fuseText($$fused, $$node, $$parts, $$owner);', {
          fused, runtime, node, parts: partList(current), owner: slotOwner(),
        })
        : statement('$$fused = $$runtime.viewFuse($$fused, $$view, $$k, $$parts, $$owner);', {
          fused, runtime, view: hole.view, k: numberLiteral(hole.k), parts: partList(current), owner: slotOwner(),
        })];
    };
    const write = (next: string | Expression): Statement[] => {
      const body = directClass
        ? emitDirectClass(node, next, directClassNs)
        : writeValue(site, next, node, runtime, eventBatch, listener, valueSlot, hole);

      return textActive === null ? body : [guardedStatements(buildExpression('$$active', { active: textActive }), body)];
    };
    const inlineSkipWrite = skipValueCache && textActive === null && directClassSingleUse;
    const guarded = (body: Statement[]): Statement[] => textActive === null
      ? body
      : [guardedStatements(buildExpression('$$active', { active: textActive }), body)];

    let condMountBody: Statement[] | null = null;
    if (site.kind === 'conditional') {
      region = names.fresh('_conditional');
      // A server view holds the region as a record in the placeholder's hole (`viewCond`).
      const condHole = context.hole?.(site.node) ?? null;
      const inherited = context.namespace ?? stringLiteral(site.namespace);
      const staticNs = condHole === null ? templateSiteNamespace(plan.template, site.node) : null;
      const runtimeNs = staticNs === null ? names.fresh('_branchNamespace') : null;
      const branchNamespace: string | Expression = staticNs === 'inherit'
        ? inherited
        : staticNs === 'html' || staticNs === 'svg'
          ? stringLiteral(staticNs)
          : runtimeNs!;
      // A branch has its own namespace and disposal lifecycle, so its slots keep branch disposal.
      // Clear `unifiedMask`/`unifiedBranchInit`: a nested branch mounts independently of its parent.
      const branchContext = {
        ...context, namespace: branchNamespace, owner: undefined, inBranch: true,
        unifiedMask: undefined, unifiedBranchInit: undefined,
      };
      const factories: (Expression | null)[] = site.branches.map((branch, index) => {
        if (condIndexOnly && branch.template === null && !condUsed!.has(index)) {
          return b.Literal({ value: null, raw: 'null' });
        }
        return emitBranch(branch, value, plan, branchContext);
      });
      if (condIndexOnly) {
        while (factories.length > 0 && is.Literal(factories.at(-1)!) && (factories.at(-1) as { value: unknown }).value === null) {
          factories.pop();
        }
      }
      if (context.source !== undefined) {
        factories.push(emitBranch({ template: null, sites: [] }, value, plan, branchContext));
      }
      const branches = b.ArrayExpression({ elements: factories as Expression[] });
      const needsBranchNamespace = runtimeNs !== null && findAll(branches, 'Identifier').some((id) => id.name === runtimeNs);
      const nsStmt = !needsBranchNamespace ? null
        : condHole === null
          ? statement('const $$namespace = $$runtime.renderNamespace($$slot.parentNode, $$inherited);', {
            namespace: runtimeNs!, runtime, slot: node, inherited,
          })
          : statement('const $$namespace = $$view.n($$k, $$inherited);', {
            namespace: runtimeNs!, view: condHole.view, k: numberLiteral(condHole.k), inherited,
          });
      const suffix = stringLiteral(`:${region}`);
      const selectFn = condIndexOnly
        ? buildExpression('() => $$value', { value })
        : buildExpression('() => $$value.index', { value });
      if (unifiedMask) {
        mount.push(statement('let $$region;', { region }));
        condMountBody = [
          ...(nsStmt === null ? [] : [nsStmt]),
          statement('$$region = $$runtime.createCondRegion($$slot.parentNode, $$id + $$suffix, $$select, $$branches, $$slot);', {
            region, runtime, slot: node, id: context.id, suffix, select: selectFn, branches,
          }),
          statement('$$slot.remove();', { slot: node }),
        ];
        dispose.push(statement('if ($$region) $$region.dispose();', { region }));
      } else {
        if (nsStmt !== null) mount.push(nsStmt);
        if (condHole === null) {
          mount.push(statement('const $$region = $$runtime.createCondRegion($$slot.parentNode, $$id + $$suffix, $$select, $$branches, $$slot);', {
            region, runtime, slot: node, id: context.id, suffix, select: selectFn, branches,
          }));
          mount.push(statement('$$slot.remove();', { slot: node }));
        } else {
          mount.push(statement('const $$region = $$runtime.viewCond($$view, $$k, $$id + $$suffix, $$select, $$branches);', {
            region, runtime, view: condHole.view, k: numberLiteral(condHole.k), id: context.id, suffix, select: selectFn, branches,
          }));
        }
        dispose.push(statement('$$region.dispose();', { region }));
      }
    } else if (unifiedMask) {
      if (!updates) {
        if (rowList !== null) {
          pushInitOnly(statement('$$expression;', { expression }));
        } else if (parts !== null) {
          pushInitOnly(
            ...dynamicParts.map((part) => statement('const $$value = $$source;', { value: part.value!, source: part.source! })),
            ...writeParts(new Map()),
          );
        } else if (!used) {
          pushInitOnly(statement('$$expression;', { expression }));
        } else if (directClassSingleUse && valueSlot === null) {
          pushInitOnly(...(directClass
            ? emitDirectClass(node, expression, directClassNs)
            : writeValue(site, expression, node, runtime, eventBatch, listener, valueSlot, hole)));
        } else {
          pushInitOnly(
            statement('const $$value = $$expression;', { value, expression }),
            ...(directClass
              ? emitDirectClass(node, value, directClassNs)
              : writeValue(site, value, node, runtime, eventBatch, listener, valueSlot, hole)),
          );
        }
        continue;
      }
      if (listener !== null && site.kind === 'event') {
        mount.push(statement('let $$listener;', { listener }));
      }
    } else if (listener !== null && site.kind === 'event') {
      if (unifiedInit !== undefined) {
        mount.push(statement('let $$listener;', { listener }));
      } else {
        mount.push(statement('let $$listener = $$runtime.setListener($$node, $$event, void 0, $$value, $$batch);', {
          listener, runtime, node, event: stringLiteral(site.event), value, batch: eventBatch,
        }));
      }
    } else if (parts !== null) {
      mount.push(...writeParts(new Map()));
    } else if (used && rowList === null && unifiedInit === undefined) {
      const mountTarget: string | Expression = inlineSkipWrite ? copy(expression) : value;
      if (directClass) {
        mount.push(...emitDirectClass(node, mountTarget, directClassNs));
      } else {
        mount.push(...writeValue(site, mountTarget, node, runtime, eventBatch, listener, valueSlot, hole));
      }
    }
    if (!updates) {
      if (region !== null) {
        if (unifiedMask) {
          initGroup = null;
          update.push(b.IfStatement({
            test: buildExpression(initTest!),
            consequent: b.BlockStatement({
              body: [statement('$$value = $$expression;', { value, expression }), ...condMountBody!],
            }),
            alternate: b.BlockStatement({ body: [statement('$$region.update();', { region })] }),
          }));
        } else {
          update.push(statement('$$region.update();', { region }));
        }
        group = null;
      }
      continue;
    }
    initGroup = null;

    const next = directLocal || inlineSkipWrite || parts !== null || rowList !== null || site.kind === 'conditional' || (!used && initTest !== null)
      ? '' : names.fresh('_next');
    const nextParts = new Map(dynamicParts.map((part) => [part.value!, names.fresh('_nextPart')]));
    const body: Statement[] = parts !== null
      ? dynamicParts.map((part) => statement('const $$next = $$source;', { next: nextParts.get(part.value!)!, source: part.source! }))
      : directLocal || inlineSkipWrite
        ? []
        : site.kind === 'conditional'
          ? [statement('$$value = $$expression;', { value, expression })]
          : [rowList === null && (used || initTest === null)
            ? statement('const $$next = $$expression;', { next, expression })
            : statement('$$expression;', { expression })];
    if (leafComp !== null) {
      const updateFrame = names.fresh('_frame');
      body.unshift(statement('const $$frame = $$runtime.beginLeaf($$comp);', { frame: updateFrame, runtime, comp: leafComp }));
      body.push(statement('$$comp = $$runtime.endLeaf($$frame, $$owner, $$rerun);', {
        comp: leafComp, runtime, frame: updateFrame, owner: slotOwner(), rerun: context.leafRerun!,
      }));
    } else if (computation !== null) {
      // Rows that read state outside their list keep the site's reads across passes: a pass
      // that skips a row does not read again what that row read (`RowListPlan.moved`).
      const keeps = rowList !== null && site.kind === 'text' && site.rows!.moved?.outside === true;
      body.unshift(statement(keeps ? '$$computation.begin(false);' : '$$computation.begin();', { computation }));
      body.push(statement('$$computation.end();', { computation }));
    }
    if (parts !== null) {
      const diff = dynamicParts.map((part) => `${nextParts.get(part.value!)!} !== ${part.value!}`).join(' || ');
      const test = initTest !== null ? `${initTest} || ${diff}` : diff;
      body.push(guardedStatements(buildExpression(test), [
        ...guarded(writeParts(nextParts)),
        ...dynamicParts.map((part) => statement('$$value = $$next;', { value: part.value!, next: nextParts.get(part.value!)! })),
      ]));
    } else if (rowList === null && site.kind !== 'conditional') {
      const target: string | Expression = inlineSkipWrite
        ? expression
        : directLocal && is.Identifier(expression)
          ? expression.name
          : next;
      const writes = used ? write(target) : [];
      if (skipValueCache || freshChildValue) {
        body.push(...writes);
      } else {
        const targetName = target as string;
        if (used || initTest === null) writes.push(statement('$$value = $$target;', { value, target: targetName }));
        // Equality also keeps an unchanged prop from replacing text a user typed.
        // NaN compares unequal and writes the same thing again, which shows nothing.
        if (used || initTest === null) {
          const guard = initTest !== null
            ? buildExpression(`${initTest} || ${targetName} !== ${value}`)
            : buildExpression(`${targetName} !== ${value}`);
          body.push(guardedStatements(guard, writes));
        }
      }
    }

    if (joined !== null) {
      // Inserted before the group's trailing `seen = before`.
      joined.body.splice(joined.body.length - joined.tail, 0, ...body);
    } else {
      // Capture versions before evaluating/writing so a synchronous ref write during update
      // leaves `version !== seen` and triggers a follow-up pass.
      const beforeVars = snapshots.map(({ version, seen }) => ({ version, seen, before: names.fresh('_seenVersion') }));
      body.unshift(...beforeVars.map(({ version, before }) => statement('const $$before = $$version;', { before, version })));
      const tail = beforeVars.map(({ seen, before }) => statement('$$seen = $$before;', { seen, before }));
      body.push(...tail);
      // A falsy value skips the versions only a shown value reads. Their snapshots catch up the
      // next time the body runs, which reads them all afresh.
      const bitmaskConditions = (): string[] => {
        const out: string[] = [];
        if (unifiedBranchInit !== undefined && hasBitmaskInputs) out.push(unifiedBranchInit);
        if (siteAlwaysMaskTest !== null) out.push(siteAlwaysMaskTest);
        if (siteShownMaskTest !== null) {
          if (unifiedMask && siteAlwaysMaskTest === null) out.push(initTest!);
          out.push(`(${value} && ${siteShownMaskTest})`);
        }
        if (out.length === 0 && unifiedMask) out.push(initTest!);
        return out;
      };
      const conditions = context.bitmask !== undefined
        ? bitmaskConditions()
        : [
          ...sharedGroupFlags,
          ...snapshots.map(({ version, seen }) => whileShown.has(version)
            ? `(${value} && ${version} !== ${seen})`
            : `${version} !== ${seen}`),
        ];
      if (computation !== null) {
        conditions.push(`${computation}.changed()`);
      }
      if (routed) conditions.push(`${rowList.list}.changed()`);
      if (replays || opaque) {
        update.push(...body);
      } else {
        update.push(guardedStatements(buildExpression(conditions.join(' || ')), body));
      }
      group = groupKey === null ? null : { key: groupKey, body, tail: tail.length };
    }
    if (routed) {
      const refreshStmt = computation === null
        ? statement('$$list.refresh();', { list: rowList.list })
        : statement('$$list.refresh($$computation);', { list: rowList.list, computation });
      update.push(unifiedMask
        ? guardedStatements(buildExpression(notInitTest), [refreshStmt])
        : refreshStmt);
    }

    // The selector's inputs can be unchanged while an active branch's own text
    // changed. Always reach that branch; its sites apply their own guards.
    if (region !== null) {
      if (unifiedMask) {
        update.push(b.IfStatement({
          test: buildExpression(initTest!),
          consequent: b.BlockStatement({ body: condMountBody! }),
          alternate: b.BlockStatement({ body: [statement('$$region.update();', { region })] }),
        }));
      } else {
        update.push(statement('$$region.update();', { region }));
      }
      group = null;
    }
  }
  flushRun();
  const sharedHeader: Statement[] = [];
  for (const [version, entry] of sharedVersions) {
    if (!entry.mounted) continue;
    sharedHeader.push(
      statement('const $$dirty = $$version !== $$seen;', { dirty: entry.dirty, version, seen: entry.seen }),
      statement('if ($$dirty) $$seen = $$version;', { dirty: entry.dirty, seen: entry.seen, version }),
    );
  }
  if (sharedHeader.length > 0) update.unshift(...sharedHeader);
  return { mount, update, dispose };
}

/** `(row, index) => value`, or a block for a run's release statements. */
function rowFunction(row: string, index: string, body: Expression | readonly Statement[]): Expression {
  const single = Array.isArray(body) && body.length === 1 && is.ExpressionStatement(body[0]) ? body[0].expression : null;
  const value = single ?? (Array.isArray(body) ? null : body as Expression);
  return b.ArrowFunctionExpression({
    id: null,
    params: [b.Identifier({ name: row }), b.Identifier({ name: index })],
    body: value ?? b.BlockStatement({ body: [...body as readonly Statement[]] }),
    async: false,
    generator: false,
    expression: value !== null,
  });
}

/**
 * A route region (`optimize/route-regions.ts`) the runtime's `routeSlot` can show: evaluated with
 * its collector, by a component that commits writes, as one whole value with no row list, and
 * reading no version. A region whose component takes props that change keeps the general path.
 */
function isRouteSlot(site: Site, plan: SitesPlan, context: SitesContext, versions: SitesContext['versions']): boolean {
  if (site.kind !== 'text' || site.routeRegion !== true) return false;
  if (site.listStrategy !== undefined || site.parts !== undefined || site.guardDisposal === true) return false;
  if (context.values !== undefined || context.rows === true || context.batch === null) return false;
  if (!plan.dynamicSites.has(site.expression)) return false;
  return !(plan.siteInputs.get(site.expression) ?? []).some((binding) => versions.has(binding));
}

/** What nested slots and lists need from the component that owns them. */
export function renderOwner(context: SitesContext): Expression {
  const batch = context.batch;
  return buildExpression('({ id: $$id, batch: $$batch, entity: $$entity, namespace: $$namespace })', {
    id: context.id,
    batch: batch ?? buildExpression('null'),
    entity: batch === null ? buildExpression('void 0') : context.entity,
    namespace: context.namespace ?? buildExpression('void 0'),
  });
}

function isFunctionLiteral(node: Node): boolean {
  while (is.ParenthesizedExpression(node)) node = node.expression;
  return is.ArrowFunctionExpression(node) || is.FunctionExpression(node);
}

/** A text site's value slot, created on the first value that is an object. */
interface LazySlot {
  readonly name: string;
  /** A pending source view is an object from the start: create the slot at once. */
  readonly always: boolean;
  /** Retains a private row index (`retained-list-index.ts`). */
  readonly indexed: boolean;
  /** The variable holding the slot's `RenderOwner`. */
  readonly owner: string;
}

function guardedStatements(test: Expression, body: Statement[]): Statement {
  return b.IfStatement({
    test,
    consequent: b.BlockStatement({ body }),
    alternate: null,
  });
}

function shouldUnifyBranch(branch: ConditionalBranch, plan: SitesPlan, context: SitesContext): boolean {
  if (context.names.server || context.bitmask === undefined || context.source !== undefined
    || context.values !== undefined || context.notes !== undefined) {
    return false;
  }
  let updating = 0;
  for (const site of branch.sites) {
    if (site.kind === 'text' && site.routeRegion === true) return false;
    if (site.kind === 'ref' || site.kind === 'key') continue;
    const bindings = plan.siteInputs.get(site.expression) ?? [];
    const hasVersion = bindings.some((binding) => context.versions.has(binding));
    const hasOpaque = bindings.some((binding) => holdsForeignValue(binding.binding));
    const hasDynamic = plan.dynamicSites.has(site.expression);
    const hasRouted = site.kind === 'text' && site.rows !== undefined && site.rows.routes.length > 0;
    const hasLeafCollector = site.kind === 'text' && site.leaf?.needsCollector === true;
    if (hasVersion || hasOpaque || hasDynamic || hasRouted || hasLeafCollector) {
      updating++;
    }
  }
  return updating >= 2;
}

function emitBranch(branch: ConditionalBranch, selected: string, plan: SitesPlan, context: SitesContext): Expression {
  const { names, runtime, document } = context;
  if (branch.template === null) {
    // A branch showing the selector's value, as a value slot does: the `null` of an `if` without
    // `else`, or the text of `cond ? <b /> : text`. The runtime has the one such branch
    // (`valueBranch`), so a site ships a call, not a copy of it. The owner's parts go one by one:
    // the runtime makes the owner only when the branch is built.
    const parts = {
      runtime, selected, id: context.id, batch: context.batch ?? buildExpression('null'),
      entity: context.batch === null ? buildExpression('void 0') : context.entity,
      namespace: context.namespace ?? buildExpression('void 0'),
    };
    // A server's is a view holding a region (`viewValueBranch`), numbered as the browser's text is.
    return names.server
      ? buildExpression('$$runtime.viewValueBranch($$id, $$batch, $$entity, $$namespace, () => $$selected.value)', parts)
      : buildExpression('$$runtime.valueBranch($$document, $$id, $$batch, $$entity, $$namespace, () => $$selected.value)', { ...parts, document });
  }
  // A browser branch showing a single static non-primitive child (e.g. `{cond ? <A /> : <B />}`)
  // compiles to one `slotBranch(...)` call instead of cloning an empty text template + fragment.
  if (!names.server
    && branch.sites.length === 1
    && branch.template.roots.length === 1
    && branch.template.nodes.length === 1
    && branch.template.nodes[0]!.kind === 'placeholder'
    && context.values === undefined
    && context.source === undefined
    && context.sourceValues !== true
    && context.notes === undefined) {
    const only = branch.sites[0]!;
    if (only.kind === 'text' && !only.primitive && only.rows === undefined && only.leaf === undefined
      && only.parts === undefined && only.routeRegion !== true
      && !plan.dynamicSites.has(only.expression)) {
      const bindings = plan.siteInputs.get(only.expression) ?? [];
      const hasUpdates = bindings.some((binding) => context.versions.has(binding)
        || (context.batch !== null && holdsForeignValue(binding.binding)));
      if (!hasUpdates) {
        let valueExpr: Expression = copy(siteValue(only), context.replacements);
        if (plan.convertingSites?.has(only.expression) === true) {
          valueExpr = buildExpression(`$$runtime.${conversionOf(only)}($$value)`, { runtime, value: valueExpr });
        }
        const indexed = only.listStrategy === 'retained-index';
        const args = {
          runtime,
          id: context.id,
          batch: context.batch ?? buildExpression('null'),
          entity: context.batch === null ? buildExpression('void 0') : context.entity,
          namespace: context.namespace ?? buildExpression('void 0'),
          value: valueExpr,
        };
        return indexed
          ? buildExpression('$$runtime.slotBranch($$id, $$batch, $$entity, $$namespace, () => $$value, true)', args)
          : buildExpression('$$runtime.slotBranch($$id, $$batch, $$entity, $$namespace, () => $$value)', args);
      }
    }
  }
  const slots = emitNodes(branch.template, branch.sites, { names, runtime, document, namespace: context.namespace });
  // A zero-site single-root browser branch (e.g. `{hot && <p>Heating up!</p>}`) shares one factory.
  if (!names.server && branch.sites.length === 0 && branch.template.roots.length === 1 && slots.template !== undefined) {
    const ns = branch.template.namespace === 'svg' ? stringLiteral('svg') : context.namespace;
    return ns === undefined
      ? buildExpression('$$runtime.staticBranch($$template)', { runtime, template: slots.template })
      : buildExpression('$$runtime.staticBranch($$template, $$namespace)', { runtime, template: slots.template, namespace: ns });
  }
  const unifiedBranchInit = shouldUnifyBranch(branch, plan, context) ? names.fresh('_init') : undefined;
  const sites = emitSites(
    { ...plan, template: branch.template, sites: branch.sites },
    { ...context, ref: slots.ref, hole: slots.hole, unifiedBranchInit },
  );
  // A server view is the one node that carries every root.
  const roots = [...new Set(branch.template.roots.map(slots.root))];
  const body: Statement[] = [...slots.statements];
  let syncName: string | null = null;
  if (unifiedBranchInit !== undefined) {
    syncName = names.fresh('_sync');
    body.push(
      statement('let $$init = true;', { init: unifiedBranchInit }),
      ...sites.mount,
      b.FunctionDeclaration({
        id: b.Identifier({ name: syncName }),
        params: [],
        body: b.BlockStatement({ body: [...sites.update, statement('$$init = false;', { init: unifiedBranchInit })] }),
        async: false, generator: false, expression: false,
      }),
      statement('$$sync();', { sync: syncName }),
    );
  } else {
    body.push(...sites.mount);
  }
  const update = sites.update;
  const dispose = sites.dispose;
  const entryTemplate = syncName !== null
    ? (dispose.length === 0 ? '({ nodes: $$nodes, update: $$sync })' : '({ nodes: $$nodes, update: $$sync, dispose() {} })')
    : (dispose.length === 0 ? '({ nodes: $$nodes, update() {} })' : '({ nodes: $$nodes, update() {}, dispose() {} })');
  const entry = buildExpression(entryTemplate, {
    nodes: b.ArrayExpression({ elements: roots.map((root) => b.Identifier({ name: root })) }),
    ...(syncName !== null ? { sync: syncName } : {}),
  });
  if (entry.type === 'ObjectExpression') {
    for (const property of entry.properties) {
      if (property.type !== 'Property'
        || property.key.type !== 'Identifier'
        || property.value.type !== 'FunctionExpression') {
        continue;
      }
      property.value.body!.body = [...(property.key.name === 'update' ? update : dispose)];
    }
  }
  body.push(b.ReturnStatement({ argument: entry }));
  return b.ArrowFunctionExpression({
    id: null,
    params: [],
    // A server view declares every site's node; a text written into its hole reads none.
    body: b.BlockStatement({ body: names.server ? withoutUnusedLocals(body, slots.navigation) : body }),
    async: false,
    generator: false,
    expression: false,
  });
}

/** What a site shows, in words the devtools print: its kind, the name it writes, its code. */
function siteNote(site: Site, notes: SiteNotes): { kind: string; name: string; code: string; reads: Expression; writes: Expression; calls: Expression } | null {
  if (site.kind === 'key' || site.kind === 'ref') return null;
  // A site that never changes reads nothing worth naming; a handler is noted either way.
  if (!site.reactive && site.kind !== 'event') return null;
  // A site showing markup is structure, not data: the markup's own sites say what it reads
  // (selecting the demo's App listed its whole `<form …>` and `<button …>` as reads, 2026-12-06).
  if (site.kind === 'text' && isMarkup(site.expression)) return null;
  const code = siteCode(site.expression, notes.source);
  if (code === null) return null;
  const name = site.kind === 'attribute' || site.kind === 'property' ? site.name : site.kind === 'event' ? site.event : '';
  return {
    kind: site.kind, name, code,
    reads: site.kind === 'event' ? b.ArrayExpression({ elements: [] }) : readsNoted(site.expression, notes.kinds),
    writes: b.ArrayExpression({ elements: site.kind === 'event' ? writesOf(site.expression, notes).map((written) => stringLiteral(written)) : [] }),
    calls: b.ArrayExpression({ elements: site.kind === 'event' ? callsOf(site.expression, notes).map((called) => stringLiteral(called)) : [] }),
  };
}

function isMarkup(node: Node): boolean {
  let current = node;
  while (is.ParenthesizedExpression(current) || is.TSAsExpression(current) || is.TSNonNullExpression(current)
    || is.TSSatisfiesExpression(current)) current = current.expression;
  return is.JSXElement(current) || is.JSXFragment(current);
}

/**
 * Emits `_MD.createPrintedList(...)` for a server text site whose expression is `items.map(...)` or
 * `Array.from(items, ...)` with an arrow expression body returning printable static-template JSX.
 */
function emitPrintedListExpression(
  site: Site,
  plan: SitesPlan,
  context: SitesContext,
  rowList: ReturnType<typeof emitRowList> | null,
  hole: ViewHole | null,
): Expression | null {
  const { names, runtime, replacements } = context;
  if (
    !names.server
    || hole === null
    || site.kind !== 'text'
    || site.primitive
    || site.spread === true
    || rowList !== null
    || site.parts !== undefined
    || context.source !== undefined
    || context.sourceValues === true
    || context.module === undefined
    || context.printedLists === undefined
  ) {
    return null;
  }
  if (replacements.has(site.expression) || plan.convertingSites?.has(site.expression) === true) return null;
  if (!is.CallExpression(site.expression)) return null;

  const mapped = mappingCall(context.module, site.expression);
  if (mapped === null || replacements.has(mapped.callback)) return null;
  const callback = mapped.callback;
  if (!is.ArrowFunctionExpression(callback) || callback.async || callback.params.length > 2) return null;
  if (!callback.params.every((param) => is.Identifier(param))) return null;
  if (is.BlockStatement(callback.body)) return null;

  let jsxBody: Node = callback.body;
  while (is.ParenthesizedExpression(jsxBody)) jsxBody = jsxBody.expression;
  const info = context.printedLists.get(jsxBody);
  if (info === undefined || replacements.get(jsxBody) !== info.replacement) return null;

  const buf = names.fresh('_buf');
  const offset = names.fresh('_o');
  const bodyStatements = info.captured.map((expr, index) => {
    const slot = index === 0
      ? buildExpression('$$buf[$$offset]', { buf, offset })
      : buildExpression('$$buf[$$offset + $$index]', { buf, offset, index: numberLiteral(index) });
    return b.ExpressionStatement({
      expression: b.AssignmentExpression({
        operator: '=',
        left: slot as never,
        right: copy(expr, replacements) as never,
      }),
    }) as Statement;
  });
  const captureArrow = b.ArrowFunctionExpression({
    params: [b.Identifier({ name: buf }), b.Identifier({ name: offset }), ...callback.params.map((param) => copy(param, replacements) as never)],
    body: b.BlockStatement({ body: bodyStatements }),
    async: false,
    expression: false,
    generator: false,
  });

  return buildExpression('$$runtime.createPrintedList($$items, $$isFrom, $$program, $$stride, $$keyIndex, $$capture)', {
    runtime,
    items: copy(mapped.items, replacements),
    isFrom: b.Literal({ value: mapped.form === 'from', raw: mapped.form === 'from' ? 'true' : 'false' }),
    program: info.program,
    stride: numberLiteral(info.stride),
    keyIndex: info.keyIndex === null ? b.Literal({ value: null, raw: 'null' }) : numberLiteral(info.keyIndex),
    capture: captureArrow as Expression,
  });
}

function siteKey(site: Site): string {
  if (site.kind === 'text' || site.kind === 'conditional' || site.kind === 'key' || site.kind === 'ref') {
    return `${site.node}:${site.kind}`;
  }
  if (site.kind === 'event') {
    return `${site.node}:event:${site.event}`;
  }
  return `${site.node}:${site.kind}:${site.name}`;
}

/** Nodes in an expression before a function around it saves bytes, by measuring FlowOS. */
const SHARED_EXPRESSION_NODES = 20;

/**
 * Whether a site's expression is large enough to write once. An `await` or `yield` must
 * stay in the function that was written around it, so such an expression keeps its copies.
 */
function worthSharing(expression: Expression, authored: Node): boolean {
  if (findAll(authored, ['AwaitExpression', 'YieldExpression']).length > 0) return false;

  let nodes = 0;
  walk(expression, {
    enter: (_node, walker) => {
      nodes++;
      if (nodes >= SHARED_EXPRESSION_NODES) walker.stop();
    },
  });
  return nodes >= SHARED_EXPRESSION_NODES;
}

/**
 * A server program's row as its values (`wiki5/design.md`, item 3): the writes a stateless stored
 * JSX value makes, into a view the server fills again for each row it prints
 * (`runtime/src/view-region.ts`, `server/src/view.ts`), instead of a mounted instance per row.
 * They are the mount's own writes (`writeValue`), in its order, the last of duplicate attributes
 * only, each text written as text, as a slot writes a value that is not an object.
 *
 * Null when a site needs more than its value: a listener, a ref, a conditional, a fused or spread
 * text, a route region, a form action, `leave`. `values` are the sites the region checks before
 * it prints: each must hold a primitive, so a setter run at print time runs no code of the
 * program's, and an object (a stored JSX value, a list, a page) mounts the row as before.
 */
export function emitPrintedFill(
  template: Template,
  sites: readonly Site[],
  hole: (index: number) => ViewHole | null,
  cuts: readonly ViewCut[] | null,
  names: Names,
  runtime: string,
): PrintedFill | null {
  const lastSiteByKey = new Map<string, Site>();
  for (const site of sites) lastSiteByKey.set(siteKey(site), site);

  const written: { site: Site; index: number; k: number }[] = [];
  for (const [index, site] of sites.entries()) {
    if (site.kind === 'key') continue;
    if (!printable(site)) return null;
    if (lastSiteByKey.get(siteKey(site)) !== site) continue;
    const place = hole(site.node);
    if (place === null) return null;
    written.push({ site, index, k: place.k });
  }

  const values = names.fresh('_values');
  const view = names.fresh('_view');
  const body: Statement[] = [];
  const records = new Map<number, string>();
  for (const { site, index, k } of written) {
    const value = names.fresh('_value');
    body.push(statement('const $$value = $$values[$$index];', { value, values, index: numberLiteral(index) }));
    let node = view;
    if (site.kind !== 'text') {
      node = records.get(k) ?? names.fresh('_record');
      if (!records.has(k)) {
        records.set(k, node);
        body.push(statement('const $$node = $$view.e($$k);', { node, view, k: numberLiteral(k) }));
      }
    }
    body.push(...writeValue(site, value, node, runtime, b.Literal({ value: null, raw: 'null' }), null, null, { view, k }));
  }
  const writer = cuts === null ? null : emitPrintedWriter(template, written, cuts, names, runtime);
  return { checked: written.map(({ index }) => index), values, view, body, writer };
}

export interface PrintedFill {
  /** The sites, by index in the program's values, that must hold a primitive. */
  readonly checked: readonly number[];
  /** The fill's parameters: the row's values and the view it writes. */
  readonly values: string;
  readonly view: string;
  readonly body: Statement[];
  /** The row written as a string from its values, where its sites and template allow. */
  readonly writer: PrintedWriter | null;
}

/**
 * `write(values, statics, text, element, markers, classTag?)`: a printed row's HTML in one
 * expression (`wiki5/design.md`, item 2), without its view or the view's interpreter. The server
 * gives it the template's constant HTML between the cuts (`statics`, from its own view of the
 * template, which checks the cuts: `server/src/view.ts`, `printPlan`), how a text site's value
 * prints (`text`: the `textValue` the fill gives its hole, escaped), a record for an element
 * (`element`), and optionally `classTag(k, value, nextStatic)` for elements whose only dynamic site
 * is `class` and that carry no static template attributes.
 */
export interface PrintedWriter {
  readonly cuts: readonly number[];
  readonly params: readonly [values: string, statics: string, text: string, element: string, markers: string, classTag: string, offset: string];
  readonly body: Statement[];
}

/**
 * The writer for `written` sites, or null when a site's write could change more than a start tag
 * or a text: a property (`value`, `innerHTML`, `textContent`) can set an element's children.
 */
function emitPrintedWriter(
  template: Template,
  written: readonly { site: Site; index: number; k: number }[],
  cuts: readonly ViewCut[],
  names: Names,
  runtime: string,
): PrintedWriter | null {
  if (written.some(({ site }) => site.kind === 'property')) return null;

  const sitesByHole = new Map<number, { site: Site; index: number }[]>();
  for (const entry of written) {
    const list = sitesByHole.get(entry.k);
    if (list === undefined) sitesByHole.set(entry.k, [entry]);
    else list.push(entry);
  }

  // Elements without static template attributes or form handling whose sole dynamic
  // site is `class` skip record creation and merge their open tag with the following static.
  const classCuts = new Map<number, number>();
  for (const cut of cuts) {
    if (cut.text) continue;
    const node = template.nodes[cut.node];
    if (node === undefined || node.kind !== 'element' || node.attributes.length !== 0 || node.tag === 'form') continue;
    const entries = sitesByHole.get(cut.k);
    if (entries?.length !== 1) continue;
    const only = entries[0]!;
    if (only.site.kind === 'attribute' && only.site.name === 'class') {
      classCuts.set(cut.k, only.index);
    }
  }

  const values = names.fresh('_values');
  const statics = names.fresh('_statics');
  const text = names.fresh('_text');
  const element = names.fresh('_element');
  const markers = names.fresh('_markers');
  const classTag = names.fresh('_classTag');
  const offset = names.fresh('_o');
  const slotRef = (index: number): string => index === 0 ? `${values}[${offset}]` : `${values}[${offset} + ${index}]`;
  const body: Statement[] = [];
  const records = new Map<number, string>();
  const texts = new Map<number, string>();
  for (const { site, index, k } of written) {
    if (site.kind === 'text') {
      // The server prints the value as the fill's hole would hold it (`viewText`), escaped.
      texts.set(k, slotRef(index));
      continue;
    }
    if (classCuts.has(k)) {
      continue;
    }
    const value = names.fresh('_value');
    body.push(statement('const $$value = $$slot;', { value, slot: buildExpression(slotRef(index)) }));
    let node = records.get(k);
    if (node === undefined) {
      node = names.fresh('_record');
      records.set(k, node);
      body.push(statement('const $$node = $$element($$k);', { node, element, k: numberLiteral(k) }));
    }
    body.push(...writeValue(site, value, node, runtime, b.Literal({ value: null, raw: 'null' }), null, null, null));
  }

  // Cut 0 at the root element always starts with an empty `statics[0]`, so omit it.
  const parts: string[] = cuts.length > 0 && cuts[0]!.k === 0 && !cuts[0]!.text ? [] : [`${statics}[0]`];
  cuts.forEach((cut, at) => {
    if (cut.text) {
      // A text no site writes is an empty constant one.
      parts.push(`${text}(${texts.get(cut.k) ?? "''"})`, `${statics}[${at + 1}]`);
    } else if (classCuts.has(cut.k)) {
      parts.push(`${classTag}(${cut.k}, ${slotRef(classCuts.get(cut.k)!)}, ${at + 1})`);
    } else {
      // A record no printed site writes (a key's, a listener's) prints its template's start tag.
      parts.push(`${records.get(cut.k) ?? `${element}(${cut.k})`}.openTag(${markers})`, `${statics}[${at + 1}]`);
    }
  });
  const expressions = parts.map((part) => buildExpression(part));
  const argument = expressions.length === 1
    ? expressions[0]!
    : b.TemplateLiteral({
      quasis: Array.from({ length: expressions.length + 1 }, (_, index) => b.TemplateElement({
        value: { raw: '', cooked: '' },
        tail: index === expressions.length,
      })),
      expressions,
    });
  body.push(b.ReturnStatement({ argument }) as Statement);
  return {
    cuts: cuts.map((cut) => cut.k),
    params: [values, statics, text, element, markers, classTag, offset],
    body,
  };
}

/** The text a view's hole holds for a text site's `value`: as a slot writes a value that is not an object. */
function viewText(runtime: string, value: string | Expression): Expression {
  return buildExpression('$$runtime.textValue($$value)', { runtime, value });
}

/** Whether a site's write needs nothing but its value (`emitPrintedFill`). */
function printable(site: Site): boolean {
  if (site.kind === 'text') {
    return site.parts === undefined && site.spread !== true && site.listStrategy !== 'rows'
      && site.routeRegion !== true && site.leaf === undefined;
  }
  if (site.kind === 'attribute') return site.name !== 'action';
  if (site.kind === 'property') return site.name !== 'leave';
  return false;
}

/**
 * Browser-only direct `class` assignment for proven pre-trimmed string expressions.
 * Preserves SVG's `setAttribute('class', ...)` when runtime namespace is `'svg'`, and
 * skips initial `''` on freshly cloned/adopted template nodes that carry no static `class`
 * or `ref` site.
 */
function emitDirectClass(
  node: string,
  value: string | Expression,
  namespace: string | Expression | undefined,
): Statement[] {
  const alwaysHtml = namespace === undefined
    || (typeof namespace === 'object' && is.Literal(namespace) && namespace.value === 'html');
  const alwaysSvg = typeof namespace === 'object' && is.Literal(namespace) && namespace.value === 'svg';
  const assign = alwaysHtml
    ? statement('$$node.className = $$value;', { node, value })
    : alwaysSvg
      ? statement('$$node.setAttribute("class", $$value);', { node, value })
      : statement('$$namespace === "svg" ? $$node.setAttribute("class", $$value) : $$node.className = $$value;', {
        namespace, node, value,
      });
  return [assign];
}

function writeValue(
  site: Site,
  value: string | Expression,
  node: string,
  runtime: string,
  /** An event's write batch, or `null` where none commits its writes. */
  batch: Expression,
  listener: string | null,
  valueSlot: LazySlot | null,
  /** A server view's hole for a text site (`template.ts`); `null` in a browser's program. */
  hole: ViewHole | null,
): Statement[] {
  if (site.kind === 'conditional' || site.kind === 'key' || site.kind === 'ref') {
    return [];
  }
  if (site.kind === 'text') {
    if (valueSlot !== null) {
      const { name: slot, owner, indexed } = valueSlot;
      if (valueSlot.always) {
        // A server view holds the slot as a region in its hole (`viewRegion`, `runtime/src/view.ts`).
        if (hole !== null) {
          return [statement(`(${slot} ??= $$runtime.viewRegion($$view, $$k, $$owner, $$indexed)).write($$value);`, {
            runtime, view: hole.view, k: numberLiteral(hole.k), value, owner, indexed: b.Literal({ value: indexed, raw: String(indexed) }),
          })];
        }
        const factory = indexed ? 'createIndexedValueSlot' : 'createValueSlot';
        return [statement(`(${slot} ??= $$runtime.${factory}($$node, $$owner)).write($$value);`, { runtime, node, owner, value })];
      }
      // Text until the first object value, then a slot (`runtime/src/render-value.ts`).
      // The slot is stored before its first write, which can throw. A server view keeps the
      // text in its hole and makes the node only for an object (`runtime/src/view.ts`).
      if (hole !== null) {
        return [statement(`(${slot} = $$runtime.viewSlot(${slot}, $$view, $$k, $$value, $$owner, $$indexed))?.write($$value);`, {
          runtime, view: hole.view, k: numberLiteral(hole.k), value, owner, indexed: b.Literal({ value: indexed, raw: String(indexed) }),
        })];
      }
      return [statement(`(${slot} = $$runtime.childSlot(${slot}, $$node, $$value, $$owner, $$indexed))?.write($$value);`, {
        runtime, node, value, owner, indexed: b.Literal({ value: indexed, raw: String(indexed) }),
      })];
    }
    // Every caller compared the value first, so reading the node's text back would only
    // build a string to compare again.
    if (hole !== null) {
      return [statement('$$view.t($$k, $$text);', {
        view: hole.view,
        k: numberLiteral(hole.k),
        text: site.directText === true ? buildExpression('String($$value)', { value }) : viewText(runtime, value),
      })];
    }
    if (site.directText === true) {
      return [statement('$$node.data = $$value;', { node, value })];
    }
    return [statement('$$node.data = $$runtime.textValue($$value);', { runtime, node, value })];
  }
  if (site.kind === 'property') {
    if (site.name === 'leave') return [statement('$$runtime.setLeave($$node, $$value);', { node, value, runtime })];
    return [statement('$$node[$$name] = $$value;', { node, value, name: stringLiteral(site.name) })];
  }
  if (site.kind === 'attribute') {
    if (site.name === 'class') return [statement('$$runtime.setClassAttribute($$node, $$value);', { node, value, runtime })];
    // A string or an object of properties, which `setAttribute` would print as `[object Object]`.
    if (site.name === 'style') return [statement('$$runtime.setStyleValue($$node, $$value);', { node, value, runtime })];
    // A URL, or a server function (`runtime/src/server-form-action.ts`).
    if (site.name === 'action') return [statement('$$runtime.setFormAction($$node, $$value);', { node, value, runtime })];
    return [statement('$$runtime.setAttributeValue($$node, $$name, $$value);', { node, value, runtime, name: stringLiteral(site.name) })];
  }
  return [statement(`${listener} = $$runtime.setListener($$node, $$event, ${listener}, $$value, $$batch);`, {
    runtime, node, value, event: stringLiteral(site.event), batch,
  })];
}

/** Whether `ident` refers to an unmutated outer `FunctionDeclaration` (never changes across row updates). */
function isConstantFunctionBinding(ident: Extract<Node, { type: 'Identifier' }>, module: Module): boolean {
  const binding = module.referenceOf(ident)?.binding;
  if (binding == null || binding.file !== module || binding.declarations.length !== 1) return false;
  if (binding.references.some((ref) => ref.isWrite)) return false;
  const decl = binding.declarations[0]!;
  const parent = module.parentOf(decl);
  if (!is.FunctionDeclaration(parent) || parent.id !== decl) return false;
  const declOwner = [...module.ancestors(parent)].find((ancestor) => is.Function(ancestor)) ?? null;
  const useOwner = [...module.ancestors(ident)].find((ancestor) => is.Function(ancestor)) ?? null;
  return declOwner !== useOwner;
}

const FRESH_VALUE_HELPERS = new Set(['createCompiledValue', 'createRenderValue', 'createKeyedRenderValue']);

/** Whether `expr` always allocates a fresh runtime descriptor object (`_next !== _value` is always true). */
function isFreshRuntimeValue(expr: Expression, runtime: string): boolean {
  return is.CallExpression(expr)
    && is.MemberExpression(expr.callee)
    && !expr.callee.computed
    && is.Identifier(expr.callee.object)
    && expr.callee.object.name === runtime
    && is.Identifier(expr.callee.property)
    && FRESH_VALUE_HELPERS.has(expr.callee.property.name);
}
