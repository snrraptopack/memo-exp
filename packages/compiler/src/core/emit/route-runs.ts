/**
 * A run of route regions side by side, as an app lists its routes:
 *
 *     <><Home route="/" /><Docs route="/docs" /><Blog route="/blog" /></>
 *
 * Each region is a route slot (`sites.ts`, `isRouteSlot`), and the slots differ only in what they
 * name: the region's id, the preparation site, and the component, a lazy route's read from the
 * router by its key once printed (`features/routes/split.ts`). So the run ships one read with
 * holes and a row per region, and the runtime's `routeSlots` makes a slot per row
 * (`runtime/src/render-value.ts`):
 *
 *     $runtime.routeSlots(_text, _owner, eager, [["…/Home:%2F", "./Home.tsx#Home"], …],
 *       (_row, _index) => readPreparationScope(_id, _index, () => $routeRegion(_row[0]) &&
 *         createSourceComponentValue($readRouteComponent(_row[1]), …)),
 *       (_row, _index) => releasePreparationRead(_id, _index));
 *
 * Proof conditions: the regions are consecutive sites whose placeholders are consecutive
 * siblings, so the runtime reaches each from the first by `nextSibling` before any slot
 * writes; and their reads (and the statements their disposal adds) have one shape, where each
 * difference is either a primitive literal given to one of the framework's calls the compiler
 * writes (`routeRegion(id)`, the runtime's preparation read and release), which a row gives back
 * unchanged, or a lazy route's component, which the printed module reads as `reader("key")` at
 * that place and the run reads as `reader(row[k])`, at the same moment with the same key.
 * Anything else, a local component or a prop that differs, keeps a slot per region, as does a run
 * too short to pay for the call (`SHORTEST_RUN`).
 *
 * Only those calls: a bundler reads some literals where they stand, `import("./data.ts")` or
 * `new URL("./image.svg", import.meta.url)`, and one read from a row it cannot follow (review
 * 2026-12-04: five pages side by side whose props did so lost their imports and images in a
 * Vite build). A list of such forms would miss the next tool's, so the rows take only the
 * literals the compiler wrote itself, for calls no bundler resolves.
 *
 * The regions' order is kept: the runtime reads, updates and disposes the rows in order, as the
 * slots did one after another.
 */
import { b, type Expression, type Node, type Statement } from 'yuku';

/**
 * The fewest regions a run folds. The call has a fixed cost, the runtime's loop and the rows'
 * brackets, of about 120 B gzipped, and each region it folds saves about 26 B. Measured on apps of
 * N lazy routes side by side, bundled whole (2026-12-04), folding changed the shipped gzip by +67,
 * +32, +14, -3 and -36 B for N = 2 to 6. A shorter run keeps a slot per region, so no app grows.
 */
export const SHORTEST_RUN = 5;

/** A route slot waiting to join a run: its placeholder, read and own disposal. */
export interface PendingRouteSlot {
  readonly node: number;
  readonly expression: Expression;
  readonly dispose: readonly Statement[];
}

/** How the printed module reads a lazy route's component: `reader(key)`. */
export interface RouteRead {
  readonly reader: string;
  readonly key: string;
}

/** What a module's route regions call, by the names it calls them. */
export interface RouteReads {
  /** Its lazy route components, by local name. */
  readonly pages: ReadonlyMap<string, RouteRead>;
  /** The names it imports the router's `routeRegion` under. */
  readonly regions: ReadonlySet<string>;
  /** Its runtime namespace, whose `readPreparationScope` and `releasePreparationRead` it calls. */
  readonly runtime: string;
}

const NO_READS: RouteReads = { pages: new Map(), regions: new Set(), runtime: '' };
const PREPARATION_CALLS = new Set(['readPreparationScope', 'releasePreparationRead']);

/** One shape for every region, with its holes read from `row[k]` or the index. */
export interface FoldedRun {
  readonly rows: Expression;
  read(row: string, index: string): Expression;
  release(row: string, index: string): Statement[] | null;
}

/** Fold a run, or null when its regions do not share one shape. */
export function foldRouteRun(
  slots: readonly PendingRouteSlot[],
  routeReads: RouteReads = NO_READS,
): FoldedRun | null {
  if (slots.length < 2) return null;
  if (slots.some((slot) => slot.dispose.length !== slots[0]!.dispose.length)) return null;

  const holes: Hole[] = [];
  const trees = slots.map((slot) => [slot.expression, ...slot.dispose] as Node[]);
  const shape = unify(trees, { holes, routeReads }, { values: true, literals: false });
  if (shape === DIFFERENT) return null;

  // Holes every region fills with the same values share a column; a literal counting with the
  // regions is the index, and needs no column at all.
  const columns: (readonly Literal[])[] = [];
  const column = new Map<Hole, number | 'index'>();
  for (const hole of holes) {
    const counted = hole.reader === null
      && hole.literals.every((literal, index) => typeof literal.value === 'number' && literal.value === index);
    if (counted) {
      column.set(hole, 'index');
      continue;
    }
    const same = columns.findIndex((other) => other.every((literal, index) => literal.raw === hole.literals[index]!.raw));
    if (same !== -1) {
      column.set(hole, same);
      continue;
    }
    column.set(hole, columns.length);
    columns.push(hole.literals);
  }

  const rows = b.ArrayExpression({
    elements: slots.map((_, index) => b.ArrayExpression({ elements: columns.map((literals) => copyLiteral(literals[index]!)) })),
  });
  const fill = (row: string, index: string) => (hole: Hole): Expression => {
    const at = column.get(hole)!;
    const value = at === 'index'
      ? b.Identifier({ name: index })
      : b.MemberExpression({
        object: b.Identifier({ name: row }),
        property: b.Literal({ value: at, raw: String(at) }),
        computed: true,
        optional: false,
      });
    if (hole.reader === null) return value;
    return b.CallExpression({ callee: b.Identifier({ name: hole.reader }), arguments: [value], optional: false });
  };
  const [read, ...release] = shape as [Expression, ...Statement[]];
  return {
    rows,
    read: (row, index) => fillHoles(read, fill(row, index)),
    release: (row, index) => release.length === 0 ? null : release.map((statement) => fillHoles(statement, fill(row, index))),
  };
}

interface Literal {
  readonly type: 'Literal';
  readonly value: string | number | boolean | null;
  readonly raw: string;
}

/** Where the regions differ: a literal of each, or a lazy route's key read through `reader`. */
interface Hole {
  readonly literals: readonly Literal[];
  readonly reader: string | null;
}

/** A node standing for a hole in the shape, until `fillHoles` replaces it. */
interface HoleNode {
  readonly type: '$hole';
  readonly hole: Hole;
}

interface Unifying {
  readonly holes: Hole[];
  readonly routeReads: RouteReads;
}

/**
 * Where a hole may stand. `values`: a value position, where a lazy route's component is read.
 * `literals`: an argument of one of the framework's calls the compiler writes (`frameworkCall`).
 */
interface Where {
  readonly values: boolean;
  readonly literals: boolean;
}

const POSITIONS = new Set(['start', 'end']);
/** Trees that differ other than where a hole can stand. */
const DIFFERENT = Symbol('different');

/**
 * The shared shape of `trees`, one per region, or `DIFFERENT`. Where the trees differ by a
 * primitive literal given to a framework call, or by a lazy route's component in a value
 * position, the shape has a hole, recorded in `holes`.
 */
function unify(trees: readonly unknown[], unifying: Unifying, where: Where): unknown {
  const first = trees[0];
  if (first === null || typeof first !== 'object') {
    return trees.every((tree) => tree === first) ? first : DIFFERENT;
  }
  if (Array.isArray(first)) {
    if (!trees.every((tree) => Array.isArray(tree) && tree.length === first.length)) return DIFFERENT;
    const items: unknown[] = [];
    for (let index = 0; index < first.length; index++) {
      const item = unify(trees.map((tree) => (tree as unknown[])[index]), unifying, where);
      if (item === DIFFERENT) return DIFFERENT;
      items.push(item);
    }
    return items;
  }
  const node = first as Record<string, unknown>;
  const typed = (tree: unknown) => tree !== null && typeof tree === 'object' && !Array.isArray(tree)
    && (tree as Node).type === node.type && sameKeys(tree, node);
  if (!trees.every(typed)) return DIFFERENT;
  if (node.type === 'Literal') {
    if (trees.every((tree) => (tree as Literal).raw === node.raw)) return first;
    if (!where.literals || !trees.every(primitiveLiteral)) return DIFFERENT;
    return hole(unifying, { literals: trees as Literal[], reader: null });
  }
  if (node.type === 'Identifier') {
    const names = trees.map((tree) => (tree as { name: string }).name);
    if (names.every((name) => name === node.name)) return first;
    const reads = names.map((name) => unifying.routeReads.pages.get(name));
    if (!where.values || reads.some((read) => read === undefined || read.reader !== reads[0]!.reader)) return DIFFERENT;
    const literals = reads.map((read) => ({ type: 'Literal', value: read!.key, raw: JSON.stringify(read!.key) }) as const);
    return hole(unifying, { literals, reader: reads[0]!.reader });
  }
  const output: Record<string, unknown> = {};
  for (const key of Object.keys(node)) {
    if (POSITIONS.has(key)) {
      output[key] = 0;
      continue;
    }
    // A literal's hole is only the call's own argument, not one deeper inside it.
    const literals = key === 'arguments' && frameworkCall(node, unifying.routeReads);
    const child = unify(trees.map((tree) => (tree as Record<string, unknown>)[key]), unifying, {
      values: where.values && valuePosition(node, key),
      literals,
    });
    if (child === DIFFERENT) return DIFFERENT;
    output[key] = child;
  }
  return output;
}

/** `routeRegion(…)` as the module imports it, or the runtime's preparation read or release. */
function frameworkCall(node: Record<string, unknown>, reads: RouteReads): boolean {
  if (node.type !== 'CallExpression') return false;
  const callee = node.callee as Record<string, unknown>;
  if (callee.type === 'Identifier') return reads.regions.has(callee.name as string);
  if (callee.type !== 'MemberExpression' || callee.computed === true) return false;
  const object = callee.object as Record<string, unknown>;
  const property = callee.property as Record<string, unknown>;
  return object.type === 'Identifier' && object.name === reads.runtime
    && property.type === 'Identifier' && PREPARATION_CALLS.has(property.name as string);
}

function hole(unifying: Unifying, hole: Hole): HoleNode {
  unifying.holes.push(hole);
  return { type: '$hole', hole };
}

/**
 * A name that is syntax, not a value: `{ key: … }`, a class member's name, `x.name`. A lazy
 * route's read replaces no such name either (`splitRouteImports`).
 */
function valuePosition(node: Record<string, unknown>, key: string): boolean {
  if (key === 'key') return node.computed === true;
  if (key === 'property' && node.type === 'MemberExpression') return node.computed === true;
  return true;
}

function sameKeys(tree: unknown, node: Record<string, unknown>): boolean {
  const keys = Object.keys(tree as object);
  return keys.length === Object.keys(node).length && keys.every((key) => key in node);
}

/** A string, number, boolean or null: what a row can hold and give back unchanged. */
function primitiveLiteral(tree: unknown): boolean {
  const literal = tree as Record<string, unknown>;
  // Generated literals carry `regex` and `bigint` as undefined.
  if (literal.regex != null || literal.bigint != null) return false;
  const value = literal.value;
  return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

function copyLiteral(literal: Literal): Expression {
  return b.Literal({ value: literal.value, raw: literal.raw } as Parameters<typeof b.Literal>[0]);
}

/** A fresh tree of `shape` with each hole filled. */
function fillHoles<T>(shape: T, fill: (hole: Hole) => Expression): T {
  if (shape === null || typeof shape !== 'object') return shape;
  if (Array.isArray(shape)) return shape.map((item) => fillHoles(item, fill)) as T;
  if ((shape as { type?: unknown }).type === '$hole') return fill((shape as unknown as HoleNode).hole) as T;
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(shape)) output[key] = fillHoles(value, fill);
  return output as T;
}
