/** `findAll` finds exactly the nodes `walk` visits, in the same order. */
import { expect, it } from 'bun:test';
import { walk, type Node, type NodeType } from 'yuku';
import { analyze, findAll } from './syntax';

const SOURCE = `
  import Default, { named as alias } from './a';
  import * as all from './b';
  export type Pair<T> = [T, T] | { first: T; second?: T };
  interface Shape { area(): number }
  enum Kind { A = 1, B }
  export default class Box<T> extends Base implements Shape {
    #size = 0;
    static { init(); }
    constructor(private readonly value: T) { super(); }
    get size() { return this.#size; }
    area(): number { return this.#size ** 2; }
  }
  export async function* load({ a, b: [c, ...d] = [] }: Props, ...rest: unknown[]) {
    for await (const item of source) yield* item;
    for (let i = 0, j; i < 3; i++) continue;
    for (const key in object) if (key) break; else throw new Error(\`no \${key}\`);
    label: while (true) { do { break label; } while (false); }
    switch (kind) { case 1: return; default: debugger; }
    try { await (a?.b?.(c) ?? d!); } catch ({ message }) { void message; } finally { tag\`x\${1}\`; }
    const fn = (x = 1) => ({ x, [x]: x, ...rest, method() {} }), re = /a/g, big = 1n;
    return <main class={a ? b : c} {...rest}><b>{fn(1)}</b><>{list.map((x) => <i key={x}>{x}</i>)}</></main>;
  }
  export { alias as renamed };
  export * from './c';
`;

/** Every node `walk` enters, in order: the reference `findAll` must match. */
function walked(root: Node): Node[] {
  const nodes: Node[] = [];
  walk(root, { enter: (node) => { nodes.push(node); } });
  return nodes;
}

it('finds every node walk visits, in the same order', () => {
  const program = analyze(SOURCE, { lang: 'tsx', sourceType: 'module' }).program;
  const reference = walked(program);
  const types = [...new Set(reference.map((node) => node.type))] as NodeType[];

  expect(types.length).toBeGreaterThan(80);
  expect(findAll(program, types)).toEqual(reference);
  // One type, and some, from a subtree.
  expect(findAll(program, 'Identifier')).toEqual(reference.filter((node) => node.type === 'Identifier'));
  const jsx = reference.find((node) => node.type === 'JSXElement')!;
  const subset = ['JSXElement', 'JSXFragment', 'CallExpression'] as const;
  const expected: Node[] = walked(jsx).filter((node) => (subset as readonly string[]).includes(node.type));
  expect(findAll(jsx, subset) as Node[]).toEqual(expected);
});

it('handles a tree deeper than recursion allows', () => {
  // Deeper than the parser builds: made by hand, as a transform could.
  const depth = 200_000;
  let tree = { type: 'ArrayExpression', elements: [] as unknown[] };
  for (let level = 1; level < depth; level++) tree = { type: 'ArrayExpression', elements: [null, tree] };

  expect(findAll(tree as unknown as Node, 'ArrayExpression')).toHaveLength(depth);
});
