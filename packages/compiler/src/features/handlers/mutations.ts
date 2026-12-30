/** Direct member stores keep native evaluation and report each completed target. */
import { b, type Expression, type Node, type Statement, type Binding } from 'yuku';
import { is } from 'yuku/utils';
import { findAll } from '../../core/syntax';
import type { BindingNode } from '../../core/graph';
import type { MutationPlan } from '../../core/plan/model';
import type { ComponentBitmask, Names } from '../../core/emit/names';
import { pastDeleteTests, testedDelete } from '../../core/emit/chains';
import { copy } from '../../core/emit/copy';
import { expression, numberLiteral, statement, stringLiteral } from '../../core/emit/quote';
import { foreignNamesIn, handedNames, handsToForeign, holdsForeignValue, onlyCalled } from './foreign-values';
import { observedCrossing } from './foreign-crossings';
import { onlyEdited } from '../../core/resolve/editing-functions';

interface MutationEmitOptions {
  readonly keys?: ReadonlyMap<BindingNode, string>;
  /** Shared owners and row handlers can supply their existing notifier. */
  readonly notifiers?: ReadonlyMap<BindingNode, string>;
  /** A transparent binding is observed through its payload, not its handle. */
  readonly values?: ReadonlyMap<BindingNode, Expression>;
  /** Native namespaces expose initialized data roots without enumerating TDZ exports. */
  readonly importedValues?: ReadonlyMap<Binding, readonly Expression[]>;
  readonly changed?: ReadonlyMap<BindingNode, Expression>;
  /**
   * Module state's own notifiers. An edit that reports itself (`_edited_todos(todo.id = 2)`)
   * runs no runtime helper to find the state holding the object, so it reports there directly.
   */
  readonly moduleNotifiers?: ReadonlyMap<BindingNode, string>;
  /** Component dirty bitmask when active (`core/emit/dom.ts`). */
  readonly bitmask?: ComponentBitmask;
  /** Build scope name for replay mutations: set `mask` while building and `dirty` if settled later. */
  readonly replayScope?: string;
}

/** A foreign call the runtime makes, or starts observing, with what it hands registered (`handOver`). */
interface HandedCall {
  readonly made: (observing: readonly Node[]) => Node;
  /** The observations of the plans on the call so far, the widest first. */
  readonly observing: readonly Node[];
}

/** By the node that replaced the call, which the owners emitted later find in their replacements. */
const handedCalls = new WeakMap<Node, HandedCall>();

export function emitMutations(
  plans: readonly MutationPlan[],
  versions: ReadonlyMap<BindingNode, string>,
  names: Names,
  runtime: string,
  batch: string | null,
  initial: ReadonlyMap<Node, Node>,
  options: MutationEmitOptions = {},
) {
  const keys = options.keys ?? new Map();
  const replacements = new Map(initial);
  const declarations: Statement[] = [];
  // One notification per binding: every edit of `data` bumps the same version
  // and marks the same batch, wherever the edit is.
  const notifiers = new Map<BindingNode, string>(options.notifiers);
  const refNotifiers = new Map<BindingNode, string>();
  let importedNotify: string | undefined;

  /** The state this owner keeps for a name, if it keeps any: a name a foreign call reads (`foreign-values.ts`). */
  const stateNodeOf = (binding: Binding): BindingNode | undefined => {
    for (const node of versions.keys()) if (node.binding === binding) return node;
    return undefined;
  };
  /** The notifier of a value this owner keeps no clock for: the runtime finds its data's roots. */
  const importedNotifier = (): string => {
    if (importedNotify === undefined) {
      importedNotify = names.fresh('_importedMutation');
      declarations.push(statement('function $$notify() {}', { notify: importedNotify }));
    }
    return importedNotify;
  };
  const notifierOf = (binding: BindingNode): string => {
    let notify = notifiers.get(binding);

    if (notify === undefined) {
      if (!versions.has(binding)) {
        // Mutating the value cannot reassign its import, or an alias that is not
        // state. The runtime mutation helper notifies the actual data roots,
        // including a captured default; a second clock here would be incorrect.
        const imported = importedNotifier();
        notifiers.set(binding, imported);
        return imported;
      }
      notify = names.fresh(`_mutated_${binding.binding.name}`);
      notifiers.set(binding, notify);

      let commit = expression('void 0');
      const key = keys.get(binding);

      if (batch !== null) {
        commit = key === undefined
          ? expression('$$batch.mark()', { batch })
          : expression('$$batch.mark($$key)', { batch, key });
      }

      const changed = options.changed?.get(binding);
      const slot = options.bitmask?.slots.get(binding);
      const word = slot === undefined ? undefined : options.bitmask!.words[slot.word]!;
      const setBit = slot === undefined
        ? ''
        : options.replayScope !== undefined
          ? 'if ($$scope.building()) $$mask |= $$bit; else $$dirty |= $$bit;'
          : '$$dirty |= $$bit;';
      const bump = slot === undefined
        ? '$$version++;'
        : options.bitmask!.versioned.has(binding)
          ? `${setBit} $$version++;`
          : setBit;

      declarations.push(statement(`
        function $$notify() {
          ${bump}
          ${changed === undefined ? '' : '$$changed;'}
          $$commit;
        }
      `, {
        notify,
        version: versions.get(binding)!,
        dirty: word?.dirty ?? '',
        mask: word?.mask ?? '',
        scope: options.replayScope ?? '',
        bit: numberLiteral(slot?.bit ?? 0),
        changed: changed ?? expression('void 0'),
        commit,
      }));
    }

    if (binding.kind !== 'Ref') {
      return notify;
    }

    let refNotify = refNotifiers.get(binding);

    if (refNotify === undefined) {
      refNotify = names.fresh(`_edited_${binding.binding.name}`);
      refNotifiers.set(binding, refNotify);
      declarations.push(statement('function $$refNotify() { if (!$$runtime.isRefNode($$binding)) $$notify(); }', {
        refNotify, runtime, binding: binding.binding.name, notify,
      }));
    }

    return refNotify;
  };

  // `_moved_data(data[1] = t)`, `_edited_data(data[i].label = x)`: the native store,
  // then its report. An edit also counts, so the data's row lists evaluate their rows.
  const closedNotifiers = new Map<string, string>();
  const closedNotifierOf = (closed: NonNullable<MutationPlan['closed']>): string => {
    const name = closed.binding.binding.name;
    const key = `${closed.kind}:${name}:${closed.binding.binding.declarations[0]!.start}`;
    let notify = closedNotifiers.get(key);
    if (notify !== undefined) return notify;

    notify = names.fresh(closed.kind === 'edit' ? `_edited_${name}` : `_moved_${name}`);
    closedNotifiers.set(key, notify);
    const value = names.fresh('_value');
    const moduleNotify = versions.has(closed.binding) ? undefined : options.moduleNotifiers?.get(closed.binding);
    const report = moduleNotify ?? notifierOf(closed.binding);
    if (closed.kind === 'edit') {
      // Each edit counts, and notes its item, so a row list evaluates only edited items' rows
      // (`uneditedItems`). An edit whose item is unknown notes the map itself: every item.
      const edits = editCounter(closed.binding, names);
      const editedAt = editedItems(closed.binding, names);
      const item = names.fresh('_item');
      declarations.push(statement('var $$edits = 0;', { edits }));
      declarations.push(statement('var $$editedAt = new WeakMap();', { editedAt }));
      declarations.push(statement('function $$notify($$item, $$value) { $$editedAt.set($$item, ++$$edits); $$report(); return $$value; }', {
        notify, item, value, edits, editedAt, report,
      }));
    } else {
      declarations.push(statement('function $$notify($$value) { $$report(); return $$value; }', {
        notify, value, report,
      }));
    }
    return notify;
  };

  // Calls the runtime makes once it has registered what they hand (`foreign-crossings.ts`,
  // `callHanded`): each plan on the same call adds its observation, which the runtime starts after
  // the call's arguments are evaluated and finishes with its result. A plan seen later is wider,
  // so its observation goes outside the others, as `finish` wrappers nested. The earlier plan may
  // be another owner's: a handler's `sdk?.log(row.id)` is the module's for `sdk`, then the
  // component's for `row`.
  const handedCallOf = (operation: Node): HandedCall | undefined => {
    const replacement = replacements.get(operation);
    return replacement === undefined ? undefined : handedCalls.get(replacement);
  };
  const handOver = (operation: Node, made: HandedCall['made'] | null, observing: Node): boolean => {
    const known = handedCallOf(operation) ?? (made === null ? undefined : { made, observing: [] });
    if (known === undefined) return false;
    // A new list, since each owner copies the replacements it starts from: two of them may add
    // their own observation to the same earlier call.
    const entry: HandedCall = { ...known, observing: [observing, ...known.observing] };
    const call = entry.made(entry.observing);
    handedCalls.set(call, entry);
    replacements.set(operation, call);
    return true;
  };

  // The name an optional call's observations go by, declared as a variable where the call suspends
  // (`foreign-crossings.ts`, `optionalCall`).
  const holdObservations = (declared: boolean): string => {
    const held = names.fresh('_observed');
    if (declared) declarations.push(statement('var $$held;', { held }));
    return held;
  };

  for (const plan of [...plans].sort((a, b) => (a.operation.end - a.operation.start) - (b.operation.end - b.operation.start))) {
    if (editsTargets(plan)) {
      for (const target of plan.targets) untrackRoot(target.member, target.binding, replacements, runtime);
    }
    // `Object.assign(state, patch)`: what it is given first. What the patch reads stays a read.
    const edited = plan.kind === 'call' && is.CallExpression(plan.operation) && plan.targets.length > 0
      ? onlyEdited(plan.targets[0]!.binding.binding.file, plan.operation)
      : null;
    if (edited !== null) {
      for (const target of plan.targets) untrackRoot(edited, target.binding, replacements, runtime);
    }
    if (plan.closed !== undefined && plan.kind !== 'call') {
      const notify = closedNotifierOf(plan.closed);
      const operation = copy(testedDelete(plan.operation), replacements);
      if (plan.closed.kind !== 'edit') {
        replacements.set(plan.operation, pastDeleteTests(plan.operation, expression('$$notify($$operation)', { notify, operation })));
        continue;
      }
      // `rows[i].label = x`: the item is held first, where the store would evaluate it, so the
      // edit can name it: `(_item = rows[i], _edited_rows(_item, _item.label = x))`.
      const target = editedMember(operation);
      if (target === null) {
        replacements.set(plan.operation, pastDeleteTests(plan.operation, expression('$$notify($$all, $$operation)', {
          notify, all: editedItems(plan.closed.binding, names), operation,
        })));
        continue;
      }
      const held = names.fresh('_item');
      declarations.push(statement('var $$held;', { held }));
      const item = target.object;
      target.object = b.Identifier({ name: held });
      replacements.set(plan.operation, pastDeleteTests(plan.operation, expression('($$held = $$item, $$notify($$held, $$operation))', {
        held, item, notify, operation,
      })));
      continue;
    }
    if (plan.kind === 'call' && plan.method !== undefined) {
      const notify = plan.closed === undefined ? notifierOf : () => closedNotifierOf(plan.closed!);
      emitKnownCall(plan, replacements, declarations, notify, names, runtime);
      continue;
    }
    if (plan.chained === true) {
      // A call handing its receiver to foreign code: the runtime makes it and starts this
      // observation, given the receiver, after the arguments (`callHanded`).
      const file = plan.targets[0]!.binding.binding.file;
      if (handsToForeign(file, plan.operation)) {
        const made = handedCallOf(plan.operation) !== undefined
          ? null
          : observedCrossing(file, plan.operation, copy(plan.operation, replacements), runtime, holdObservations).made;
        const packageValue = holdsForeignValue(plan.targets[0]!.binding.binding);
        const notify = notifierOf(plan.targets[0]!.binding);
        const held = names.fresh('_held');
        const start = expression(`($$held) => $$runtime.observeMutation([() => $$held], [$$notify], [${packageValue ? '0' : ''}], 2)`, {
          runtime, held, notify,
        });
        if (handOver(plan.operation, made, start)) continue;
      }
      const call = copy(plan.operation, replacements);
      if (!is.CallExpression(call)) continue;
      const callee = call.callee;
      const held = names.fresh('_receiver');
      const notify = notifierOf(plan.targets[0]!.binding);
      let receiver: Node;
      if (is.MemberExpression(callee)) {
        receiver = callee.object;
        callee.object = b.Identifier({ name: held });
      } else if (is.CallExpression(callee) && callee.arguments.length === 1) {
        // `list().sort?.()` inside a longer chain: its method, already read and tested, is bound
        // to its receiver (`_chainHead.bind(_chainReceiver)`, `core/emit/chains.ts`).
        receiver = callee.arguments[0]!;
        callee.arguments[0] = b.Identifier({ name: held });
      } else {
        continue;
      }

      // An `await` in the arguments cannot move into a function, so the receiver waits in a
      // variable instead. It is read before anything can suspend: the call takes it as `this`
      // ahead of its arguments, and the observation keeps its own copy.
      const suspends = findAll(plan.operation, 'AwaitExpression').length > 0 || findAll(plan.operation, 'YieldExpression').length > 0;
      // Foreign code's value keeps state a snapshot may not see, and a call whose callee may be
      // foreign code hands it the receiver (`foreign-values.ts`).
      const packageValue = holdsForeignValue(plan.targets[0]!.binding.binding);
      const hands = handsToForeign(plan.targets[0]!.binding.binding.file, plan.operation);
      const observe = (observed: string) => hands
        ? expression(`$$runtime.observeMutation([() => $$observed], [$$notify], [${packageValue ? '0' : ''}], 2)`, { runtime, observed, notify })
        : packageValue
        ? expression('$$runtime.observeMutation([() => $$observed], [$$notify], [0])', { runtime, observed, notify })
        : expression('$$runtime.observeMutation([() => $$observed], [$$notify])', { runtime, observed, notify });
      if (suspends) {
        const observed = names.fresh('_held');
        declarations.push(statement('var $$held;', { held }));
        replacements.set(plan.operation, expression('($$held = $$receiver, (($$observed) => $$observe)($$held).finish($$call))', {
          held, observed, observe: observe(observed), call, receiver,
        }));
      } else {
        replacements.set(plan.operation, expression('(($$held) => $$observe.finish($$call))($$receiver)', {
          held, observe: observe(held), call, receiver,
        }));
      }
      continue;
    }
    const notifications = [];
    const reads = [];
    // Reads holding foreign code's value, whose state a snapshot may not see (`foreign-values.ts`).
    const packageReads: Expression[] = [];
    for (const { binding, member } of plan.targets) {
      if (plan.kind === 'call') {
        const notify = notifierOf(binding);
        const payload = options.values?.get(binding);
        const values = payload === undefined
          ? options.importedValues?.get(binding.binding) ?? [expression('$$binding', { binding: binding.binding.name })]
          : [payload];

        const foreign = holdsForeignValue(binding.binding);
        for (const value of values) {
          if (foreign) packageReads.push(numberLiteral(reads.length));
          notifications.push(expression('$$notify', { notify }));
          reads.push(expression('() => $$value', { value }));
        }
        continue;
      }

      if (!is.MemberExpression(member) || is.PrivateIdentifier(member.property)) {
        continue;
      }

      // A source guard can wrap a ref's whole property access as a read.
      // A write still needs the authored receiver and key, with their own rewrites.
      const tested = testedDelete(plan.operation);
      const property = is.UnaryExpression(tested) && is.MemberExpression(tested.argument) ? tested.argument : member;
      const object = copy(property.object, replacements);
      const key = member.computed ? copy(member.property, replacements) : stringLiteral(member.property.name);
      const notify = notifierOf(binding);

      if (plan.kind === 'delete') {
        replacements.set(plan.operation, pastDeleteTests(plan.operation, expression('$$runtime.deleteMutation($$object, $$key, $$notify)', {
          runtime, object, key, notify,
        })));
      } else {
        // An object only its own name reaches looks up no other root (`optimize/owned-objects.ts`).
        const target = plan.owned === true ? 'ownedTarget' : 'mutationTarget';
        replacements.set(member, expression(`$$runtime.${target}($$object, $$key, $$notify).value`, {
          runtime, object, key, notify,
        }));
      }
    }
    // Foreign code (`foreign-values.ts`). A name the call contains that may hold a foreign value
    // is read as a hidden read, as a target holding one is: its state may sit in a closure no
    // snapshot sees (`box` in `items.map((x) => x + box.value)`). A call whose callee may be
    // foreign code also hands it what the call names: those objects become touchable (`2`).
    // A name is read only where it resolves to the same binding: never one a local shadows.
    const module = plan.targets[0]?.binding.binding.file;
    let foreign: 2 | undefined;
    if (plan.kind === 'call' && module !== undefined && !plan.compiled) {
      const named = new Set(plan.targets.map((target) => target.binding.binding));
      const site = module.scopeOf(plan.operation);
      const read = (name: Binding, hidden: boolean) => {
        if (named.has(name) || site.lookup(name.name) !== name) return;
        named.add(name);
        const node = stateNodeOf(name);
        if (hidden) packageReads.push(numberLiteral(reads.length));
        notifications.push(expression('$$notify', { notify: node === undefined ? importedNotifier() : notifierOf(node) }));
        reads.push(expression('() => $$value', { value: expression('$$name', { name: name.name }) }));
      };
      for (const name of foreignNamesIn(module, plan.operation)) {
        // A foreign function only called keeps no state its own value shows.
        if (!onlyCalled(module, plan.operation, name)) read(name, true);
      }
      if (handsToForeign(module, plan.operation)) {
        foreign = 2;
        for (const name of handedNames(module, plan.operation)) read(name, false);
      }
    }
    if (plan.kind === 'call' && plan.compiled === true) {
      // The callee reports its own edits (`compiled-calls.ts`). Its edits of an alias already
      // reached the data's roots through its barriers, so a call telling only aliases is a
      // plain call. Otherwise the edit clock tells the caller's own readers.
      const operation = copy(plan.operation, replacements);
      const real = notifications.filter((notify) => !is.Identifier(notify) || notify.name !== importedNotify);
      if (real.length === 0) {
        replacements.set(plan.operation, operation);
        continue;
      }
      const observe = expression('$$runtime.observeCompiled($$reads, $$notifications)', {
        runtime, reads: b.ArrayExpression({ elements: reads }), notifications: b.ArrayExpression({ elements: notifications }),
      });
      replacements.set(plan.operation, expression('$$observe.finish($$operation)', { observe, operation }));
      continue;
    }
    if (plan.kind === 'call') {
      // What the call hands to foreign code, and what it gets back, cross as values
      // (`foreign-crossings.ts`): `remember(current())` hands what `current()` returns.
      const crossing = module === undefined || handedCallOf(plan.operation) !== undefined
        ? { call: copy(plan.operation, replacements), back: false, made: null }
        : observedCrossing(module, plan.operation, copy(plan.operation, replacements), runtime, holdObservations);
      // Nobody keeps a clock for these names, and each stays the same value until the call ends. So the values do,
      // without a function to read each again: an app that draws makes thousands of such calls in one go.
      const aliasesOnly = packageReads.length === 0 && reads.length === plan.targets.length
        && plan.targets.every(({ binding }) => isPlainAlias(binding, options, importedNotify !== undefined && notifierOf(binding) === importedNotify));
      const observe = foreign !== undefined
        ? expression('$$runtime.observeMutation($$reads, $$notifications, $$packageReads, $$foreign)', {
          runtime, reads: b.ArrayExpression({ elements: reads }), notifications: b.ArrayExpression({ elements: notifications }),
          packageReads: b.ArrayExpression({ elements: packageReads }), foreign: numberLiteral(foreign),
        })
        : aliasesOnly
        ? expression('$$runtime.observeAliases($$values)', {
          runtime, values: b.ArrayExpression({ elements: plan.targets.map(({ binding }) => expression('$$name', { name: binding.binding.name })) }),
        })
        : packageReads.length === 0
        ? expression('$$runtime.observeMutation($$reads, $$notifications)', {
          runtime, reads: b.ArrayExpression({ elements: reads }), notifications: b.ArrayExpression({ elements: notifications }),
        })
        : expression('$$runtime.observeMutation($$reads, $$notifications, $$packageReads)', {
          runtime, reads: b.ArrayExpression({ elements: reads }), notifications: b.ArrayExpression({ elements: notifications }),
          packageReads: b.ArrayExpression({ elements: packageReads }),
        });
      if (handOver(plan.operation, crossing.made, expression('() => $$observe', { observe }))) continue;
      const operation = crossing.call;
      const observed = expression('$$observe.finish($$operation)', { observe, operation });
      replacements.set(plan.operation, crossing.back
        ? expression('$$runtime.fromForeign($$observed)', { runtime, observed })
        : observed);
    }
  }
  return { replacements, declarations, notifiers: notifiers as ReadonlyMap<BindingNode, string> };
}

/** Whether a call can be handed `binding` as it is: a name for some data, which keeps its value and has no clock of its own. */
function isPlainAlias(binding: BindingNode, options: MutationEmitOptions, isSilent: boolean): boolean {
  return isSilent
    && options.values?.has(binding) !== true
    && options.importedValues?.has(binding.binding) !== true
    && !binding.writes.some(({ site }) => site.kind === 'assign' || site.kind === 'update');
}

/**
 * Whether the plan only edits what its targets hold: a store, a `delete`, or a call the compiler
 * knows edits its receiver (`items.push(x)`). A call passing state to unknown code also reads it,
 * and a known reading call (`items.map(row)`) is a read, so both stay tracked.
 */
function editsTargets(plan: MutationPlan): boolean {
  return plan.kind === 'store' || plan.kind === 'delete' || (plan.kind === 'call' && plan.method?.kind === 'edit');
}

/**
 * Edits are not reads (`wiki/compiler/handlers.md`). Reading `lifecycle` to run
 * `lifecycle.push(x)`, or `state` to run `state.count = 1`, finds the object to edit; it is not a
 * read of what it holds. Through the binding's tracked reader it would make a running effect or
 * derivation depend on what it only writes, so the edit would re-run it later. The root binding's
 * reader runs untracked (`untracked` in `runtime/src/computation.ts`); every other read in the
 * target, such as the `index` in `rows[index].done = true`, stays tracked.
 */
function untrackRoot(member: Node, binding: BindingNode, replacements: Map<Node, Node>, runtime: string): void {
  let root: Node = member;
  for (;;) {
    if (is.MemberExpression(root)) root = root.object;
    else if (is.CallExpression(root)) root = root.callee;
    else if (is.ChainExpression(root) || is.ParenthesizedExpression(root) || is.TSNonNullExpression(root)) root = root.expression;
    else break;
  }
  if (!is.Identifier(root) || !binding.binding.references.some((reference) => reference.node === root)) return;
  const read = replacements.get(root);
  if (!is.CallExpression(read) || read.arguments.length > 0 || !is.Identifier(read.callee)) return;
  replacements.set(root, expression('$$runtime.untracked($$reader)', { runtime, reader: read.callee }));
}

/** How many edits of a closed list's items have run, for its row lists to compare. */
function editCounter(binding: BindingNode, names: Names): string {
  return names.of(binding.binding.declarations[0]!, `_edits_${binding.binding.name}`);
}

/** Each edited item of a closed list, with the count of the edit that last changed it. */
function editedItems(binding: BindingNode, names: Names): string {
  return names.of(binding.binding.declarations[0]!, `_editedAt_${binding.binding.name}`);
}

/** The member a closed edit stores to (`rows[i].label` in `rows[i].label = x`), or null. */
function editedMember(operation: Node): Extract<Node, { type: 'MemberExpression' }> | null {
  const target = is.AssignmentExpression(operation) ? operation.left
    : is.UpdateExpression(operation) ? operation.argument
      : is.UnaryExpression(operation) && operation.operator === 'delete' ? operation.argument
        : null;
  return target !== null && is.MemberExpression(target) && !is.Super(target.object) ? target : null;
}

/**
 * Rows that read state outside the list skip only in a pass where that state is unchanged:
 * `whenQuiet` asks the site's computation, which keeps what it read (`core/emit/sites.ts`).
 */
function whenQuiet(outside: boolean, runtime: string, unedited: Expression): Expression {
  return outside ? expression('$$runtime.whenQuiet($$unedited)', { runtime, unedited }) : unedited;
}

/** The count a row list last evaluated its rows at; one per list instance (`emitRowList`). */
export function seenEdits(call: Node, names: Names): string {
  return names.of(call, '_seenEdits');
}

/**
 * A call the compiler knows the effect of (`MutationPlan.method`):
 *
 * - `read`: the authored call as written, or the row list or row cache that
 *   stands in for `map` or `Array.from` (`optimize/mapping-calls.ts`);
 * - `edit`: `editArray(receiver, "push", [arguments], notify)`, the native call
 *   followed by a report of the receiver's root.
 */
function emitKnownCall(
  plan: MutationPlan,
  replacements: Map<Node, Node>,
  declarations: Statement[],
  notifierOf: (binding: BindingNode) => string,
  names: Names,
  runtime: string,
): void {
  const method = plan.method!;
  if (method.kind === 'read' && method.rowList !== true && method.rowReuse === undefined) {
    return;
  }

  const call = copy(plan.operation, replacements);
  if (!is.CallExpression(call) || !is.MemberExpression(call.callee)) {
    return;
  }
  // `items.map(row)` or `Array.from(items, row)` (`optimize/mapping-calls.ts`). The
  // runtime names its entries after the form: `list.map`/`list.from`, `mapRows`/`fromRows`.
  const form = method.rowReuse?.form ?? 'map';
  const receiver = form === 'from' ? call.arguments[0]! : call.callee.object;
  const callback = call.arguments[form === 'from' ? 1 : 0]!;

  if (method.kind === 'edit') {
    const helper = plan.closed !== undefined ? 'editClosedArray' : 'editArray';
    replacements.set(plan.operation, expression(`$$runtime.${helper}($$receiver, $$name, $$arguments, $$notify)`, {
      runtime,
      receiver,
      name: stringLiteral((call.callee.property as { name: string }).name),
      arguments: b.ArrayExpression({ elements: call.arguments }),
      notify: notifierOf(plan.targets[0]!.binding),
    }));
    return;
  }

  if (method.rowList === true) {
    // The rows of the text site this call is (`core/emit/row-list.ts`).
    // For `Array.from(arr.entries(), ([i, item]) => ...)`, pass `arr` directly so `list.from`
    // iterates elements and supplies `(item, index)` without allocating `[index, item]` tuples.
    const listReceiver = method.rowReuse?.entries === true
      && is.CallExpression(receiver)
      && is.MemberExpression(receiver.callee)
      ? receiver.callee.object
      : receiver;
    const moved = method.moved;
    const list = names.of(plan.operation, '_rowList');
    replacements.set(plan.operation, moved !== undefined
      ? expression(`$$list.${form}($$receiver, $$unedited)`, {
        list,
        receiver: listReceiver,
        unedited: whenQuiet(moved.outside, runtime, moved.edited
          ? expression('$$runtime.uneditedItems($$editedAt, $$seen, $$seen = $$edits)', {
            runtime, editedAt: editedItems(moved.binding, names),
            seen: seenEdits(plan.operation, names), edits: editCounter(moved.binding, names),
          })
          : expression('true')),
      })
      : method.reusable === true
        ? expression(`$$list.${form}($$receiver, $$runtime.reuseRow)`, { list, receiver: listReceiver, runtime })
        : expression(`$$list.${form}($$receiver)`, { list, receiver: listReceiver }));
    return;
  }

  // One row cache per call site and owner instance (`runtime/src/list-map.ts`).
  const cache = names.fresh('_rows');
  declarations.push(statement(`const $$cache = $$runtime.createRowCache(${method.rowReuse!.usesIndex});`, { cache, runtime }));
  replacements.set(plan.operation, expression(`$$runtime.${form}Rows($$receiver, $$cache, $$callback)`, {
    runtime,
    receiver,
    cache,
    callback,
  }));
}
