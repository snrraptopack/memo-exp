/**
 * What `$id()` gives (`compiler/src/features/ids/instance-id.ts`): an id for one use of a component.
 *
 * `owner` is the instance's id, its place in the tree (`root/c0/c2`, `components.ts`), which the
 * server and the browser build the same way. `index` is the call's order in the component. The two
 * are hashed (53 bits) to a short id that is valid in HTML and in a CSS selector without escaping:
 * `aw` and lowercase base 36.
 */
export function instanceId(owner: string, index: number): string {
  const text = index === 0 ? owner : `${owner}#${index}`;
  let first = 0xdeadbeef;
  let second = 0x41c6ce57;
  for (let position = 0; position < text.length; position++) {
    const code = text.charCodeAt(position);
    first = Math.imul(first ^ code, 2654435761);
    second = Math.imul(second ^ code, 1597334677);
  }
  first = Math.imul(first ^ (first >>> 16), 2246822507) ^ Math.imul(second ^ (second >>> 13), 3266489909);
  second = Math.imul(second ^ (second >>> 16), 2246822507) ^ Math.imul(first ^ (first >>> 13), 3266489909);
  return `aw${(4294967296 * (2097151 & second) + (first >>> 0)).toString(36)}`;
}
