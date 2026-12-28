/**
 * Building a listener's modifier chain, and giving a mounted chain newer arguments.
 *
 * A list row renders again with a new item, and `on(...)` or `pipe(...)` is then called again with
 * closures that read the new item. The mounted chain must stay: it holds the running timers and
 * whether `once` fired. So each built-in modifier reads its arguments from a `Live` cell when an
 * event arrives, and `refresh` puts the newer arguments in that cell. A modifier of the author's
 * own has no such cell. It stays while it is given the same arguments, and is made again, after its
 * cleanup, when they change.
 */
import type { EventHandler, EventModifier, GenericEventModifier, ModifierContext } from './types';

/** One mounted modifier's current arguments. */
export interface Live<Args> {
  args: Args;
}

type Create<Args> = (
  live: Live<Args>,
  next: EventHandler<any>,
  context: ModifierContext,
) => EventHandler<any>;

interface ModifierSource {
  readonly args: unknown;
  readonly create: Create<any>;
}

/** Where a modifier made by `liveModifier` keeps what it was made from. */
const SOURCE = Symbol('auwla.modifierSource');

function sourceOf(modifier: unknown): ModifierSource | undefined {
  return typeof modifier === 'function'
    ? (modifier as Function & { [SOURCE]?: ModifierSource })[SOURCE]
    : undefined;
}

/**
 * A modifier whose arguments can be refreshed while it is mounted. `create` must be the same
 * function on every call, so that two modifiers of one kind can be recognized.
 */
export function liveModifier<Args>(args: Args, create: Create<Args>): GenericEventModifier {
  const modifier = (next: EventHandler<any>, context: ModifierContext) => create({ args }, next, context);
  (modifier as typeof modifier & { [SOURCE]?: ModifierSource })[SOURCE] = { args, create };
  return modifier;
}

/** What each modifier made by `made(...)` was made from. */
const calls = new WeakMap<Function, { readonly make: Function; readonly args: readonly unknown[] }>();

/**
 * Compiler-emitted: `.confirm("Delete " + item.name)` calls the author's `confirm` through this, so
 * that a later render of the row can tell whether the arguments are still the same.
 */
export function made<Args extends readonly unknown[], Made>(make: (...args: Args) => Made, ...args: Args): Made {
  const modifier = make(...args);
  if (typeof modifier === 'function' && sourceOf(modifier) === undefined) calls.set(modifier, { make, args });
  return modifier;
}

function sameModifier(left: Function, right: Function): boolean {
  if (left === right) return true;
  const before = calls.get(left);
  const after = calls.get(right);
  return before !== undefined && after !== undefined
    && before.make === after.make
    && before.args.length === after.args.length
    && before.args.every((arg, index) => Object.is(arg, after.args[index]));
}

/** A listener's handler and modifiers, as one render wrote them. */
export interface ChainSource<E> {
  readonly handler: EventHandler<E>;
  readonly modifiers: readonly EventModifier<E>[] | undefined;
}

export interface MountedChain<E> {
  readonly run: EventHandler<E>;
  refresh(next: ChainSource<E>): void;
}

interface Stage<E> {
  readonly run: EventHandler<E>;
  refresh(modifier: EventModifier<E>): void;
}

/** Compose modifiers right-to-left so they execute in authored left-to-right order. */
export function mountChain<E>(source: ChainSource<E>, context: ModifierContext): MountedChain<E> {
  const { modifiers } = source;
  let { handler } = source;
  let run: EventHandler<E> = (event) => handler(event);
  const stages: (Stage<E> | undefined)[] = [];

  if (modifiers !== undefined) {
    for (let index = modifiers.length - 1; index >= 0; index--) {
      const modifier = modifiers[index];
      if (modifier === undefined) continue;
      const stage = mountLive(modifier, run, context) ?? mountOwn(modifier, run, context);
      stages[index] = stage;
      run = stage.run;
    }
  }

  return {
    run,
    refresh(next) {
      handler = next.handler;
      for (let index = 0; index < stages.length; index++) {
        const newer = next.modifiers?.[index];
        if (newer !== undefined) stages[index]?.refresh(newer);
      }
    },
  };
}

function mountLive<E>(modifier: EventModifier<E>, next: EventHandler<E>, context: ModifierContext): Stage<E> | null {
  const source = sourceOf(modifier);
  if (source === undefined) return null;
  const cell: Live<unknown> = { args: source.args };
  return {
    run: source.create(cell, next, context),
    refresh(newer) {
      const later = sourceOf(newer);
      if (later?.create === source.create) cell.args = later.args;
    },
  };
}

/** A modifier of the author's own, and the inline ones the compiler writes, which hold nothing. */
function mountOwn<E>(modifier: EventModifier<E>, next: EventHandler<E>, context: ModifierContext): Stage<E> {
  let current = modifier;
  const disposers: Array<() => void> = [];
  const dispose = (): void => {
    for (const disposer of disposers.splice(0).reverse()) disposer();
  };

  let registered = false;
  const own: ModifierContext = {
    ...context,
    onCleanup(disposer) {
      disposers.push(disposer);
      if (registered) return;
      registered = true;
      context.onCleanup(dispose);
    },
  };

  let handle = modifier(next, own);
  return {
    run: (event) => handle(event),
    refresh(newer) {
      if (sameModifier(current, newer)) return;
      dispose();
      current = newer;
      handle = newer(next, own);
    },
  };
}
