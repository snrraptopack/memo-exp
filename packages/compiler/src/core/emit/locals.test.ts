/** Dropping the generated locals a body does not read (`locals.ts`). */
import { describe, expect, it } from 'bun:test';
import { NO_NODE, withoutUnusedLocals } from './locals';
import { statements } from './quote';

const print = (body: readonly unknown[]) => body.length;

describe('unused locals', () => {
  it('drops a chain of navigation nothing reads, and keeps what is read', () => {
    const body = statements('const a = root.firstChild; const b = a.nextSibling; const c = root.lastChild; use(c);');
    const kept = withoutUnusedLocals(body, ['a', 'b', 'c']);
    expect(print(kept)).toBe(2);
  });

  it('drops a local that stands for no node, and refuses one the program reads', () => {
    // A server view's text has no node (`template.ts`): its declaration must go.
    const unread = statements(`const text = ${NO_NODE}; view.t(1, 'x');`);
    expect(print(withoutUnusedLocals(unread, ['text']))).toBe(1);
    const read = statements(`const text = ${NO_NODE}; use(text);`);
    expect(() => withoutUnusedLocals(read, ['text'])).toThrow('auwla: a server view has no node for `text`');
  });
});
