/**
 * `observeCompiled`: the call of a function whose own code reports its edits
 * (`wiki/compiler/handlers.md`). No snapshot is taken; the edit clock decides.
 */
import { expect, it } from 'bun:test';
import {
  captureMutationScope, mutationTarget, observeCompiled, observeMutation, recoverMutations,
} from '../src/mutation';

/** `object[key] = value` as compiled code writes it through a parameter. */
function store(object: object, key: PropertyKey, value: unknown): void {
  mutationTarget(object, key, () => {}).value = value;
}

/** A reader of one value, counting its notifications. */
function reader(value: unknown) {
  const read = { value, notified: 0 };
  return { read, reads: [() => read.value], notify: [() => { read.notified++; }] };
}

it('notifies nothing after a call that edits nothing', () => {
  const tickets = { list: [{ id: 1, done: false }, { id: 2, done: false }] };
  const { read, reads, notify } = reader(tickets);

  const visible = observeCompiled(reads, notify).finish(tickets.list.filter((ticket) => !ticket.done));

  expect(visible.length).toBe(2);
  expect(read.notified).toBe(0);
});

it('notifies a read whose data the call edited, however deep', () => {
  const tickets = { list: [{ id: 1, done: false }, { id: 2, done: false }] };
  const { read, reads, notify } = reader(tickets);
  const toggle = (ticket: { done: boolean }) => store(ticket, 'done', !ticket.done);

  observeCompiled(reads, notify).finish(toggle(tickets.list[1]!));

  expect(tickets.list[1]!.done).toBe(true);
  expect(read.notified).toBe(1);
});

it('does not notify a read the edit never reached', () => {
  const tickets = { list: [{ id: 1, done: false }] };
  const elsewhere = { done: false };
  const { read, reads, notify } = reader(tickets);

  observeCompiled(reads, notify).finish(store(elsewhere, 'done', true));

  expect(read.notified).toBe(0);
});

it('notifies a read whose object was detached by the call', () => {
  const inner = { n: 1 };
  const holder = { inner };
  const { read, reads, notify } = reader(holder);

  // Edits `inner` after removing it: `holder` itself was stamped by the removal.
  const detachThenEdit = () => {
    store(holder, 'inner', null);
    store(inner, 'n', 2);
  };
  observeCompiled(reads, notify).finish(detachThenEdit());

  expect(read.notified).toBe(1);
});

it("reports a foreign call's edit made inside the compiled call", () => {
  const row = { label: 'a' };
  const { read, reads, notify } = reader([row]);

  // The compiled callee observes the foreign call it makes; that observation stamps `row`.
  const foreign = (target: { label: string }) => { target.label = 'b'; };
  const callee = (target: { label: string }) => {
    observeMutation([() => target], [() => {}]).finish(foreign(target));
  };
  observeCompiled(reads, notify).finish(callee(row));

  expect(read.notified).toBe(1);
});

it('closes calls a throw left open when an authored catch recovers', () => {
  const row = { n: 0 };
  const { read, reads, notify } = reader(row);

  const restore = captureMutationScope();
  const call = observeCompiled(reads, notify);
  store(row, 'n', 1);
  // The callee threw here, so `finish` never ran; the catch restores the scope.
  restore();

  expect(read.notified).toBe(1);
  // Finishing it afterwards reports nothing twice.
  call.finish(undefined);
  expect(read.notified).toBe(1);
});

it('reports edits so far when recovery runs before an await, and keeps the call open', () => {
  const row = { n: 0 };
  const { read, reads, notify } = reader(row);

  const call = observeCompiled(reads, notify);
  store(row, 'n', 1);
  recoverMutations();
  expect(read.notified).toBe(1);

  store(row, 'n', 2);
  call.finish(undefined);
  expect(read.notified).toBe(2);
});

it('closes an inner call left open when the outer one finishes', () => {
  const outerRow = { n: 0 };
  const innerRow = { n: 0 };
  const outer = reader(outerRow);
  const inner = reader(innerRow);

  const outerCall = observeCompiled(outer.reads, outer.notify);
  observeCompiled(inner.reads, inner.notify);
  store(innerRow, 'n', 1);
  // The inner callee threw and the outer callee caught it without a recovery boundary.
  outerCall.finish(undefined);

  expect(inner.read.notified).toBe(1);
  expect(outer.read.notified).toBe(0);
});

it('closes a call a throw left open at the next microtask', async () => {
  const row = { n: 0 };
  const { read, reads, notify } = reader(row);

  observeCompiled(reads, notify);
  store(row, 'n', 1);
  await Promise.resolve();
  await Promise.resolve();

  expect(read.notified).toBe(1);
});

it('checks again when a returned promise settles', async () => {
  const row = { n: 0 };
  const { read, reads, notify } = reader(row);

  const later = Promise.resolve().then(() => store(row, 'n', 1));
  await observeCompiled(reads, notify).finish(later);
  await Promise.resolve();

  expect(read.notified).toBe(1);
});

it('notifies a read whose binding the call replaced', () => {
  const holder = { value: { n: 0 } as object };
  const reads = [() => holder.value];
  let notified = 0;

  observeCompiled(reads, [() => { notified++; }]).finish((holder.value = { n: 1 }));

  expect(notified).toBe(1);
});
