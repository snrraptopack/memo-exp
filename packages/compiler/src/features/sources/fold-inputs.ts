/**
 * What a guard asks for, without what it need not ask (wiki/compiler/sources.md, "A branch asks only for what is not settled").
 *
 * A guard reads its list before the code it guards runs. A condition in that list has its test run then too, to know which
 * side the code will take:
 *
 *     {(a.ok ? b.name : c.name) + a.name}
 *     [a, ...sourceBranchInputs('?', () => [a], () => a.ok, () => [b], () => [c])]
 *
 * So another entry can stand in one of two relations to a name:
 *
 * - It is **listed**: the guard waits for it whatever happens here, but looks at that after it has read the whole list.
 * - It is **ready**: the test of a condition around this place read it, and has waited for it by now.
 *
 * A side of a condition need not ask for what is only listed. A test must, since it runs at once: above, `a` stands beside
 * the condition and in its test. It may leave out what is ready.
 */
import type { Node } from 'yuku';
import { is } from 'yuku/utils';
import type { SourceBranchInputs, SourceInputPlan } from '../../core/plan/model';
import type { Module } from '../../core/resolve';

type Read = SourceInputPlan['reads'][number];

/** The list of the guard around `root`. */
export function foldInputs(module: Module, root: Node, plan: SourceInputPlan): SourceInputPlan {
  return new Folding(module, root).list(plan, [], []);
}

export function hasInputs(plan: SourceInputPlan): boolean {
  return plan.reads.length > 0 || plan.branches.length > 0;
}

export function sameRead(module: Module, left: Read, right: Read): boolean {
  const binding = is.Identifier(left.value) && is.Identifier(right.value) ? module.referenceOf(left.value)?.binding : null;
  return binding != null && binding === module.referenceOf(right.value as Extract<Node, { type: 'Identifier' }>)?.binding
    && left.status === right.status && left.handed === right.handed
    && left.path.length === right.path.length && left.path.every((key, index) => key === right.path[index]);
}

class Folding {
  constructor(private readonly module: Module, private readonly root: Node) {}

  list(plan: SourceInputPlan, listed: readonly Read[], ready: readonly Read[]): SourceInputPlan {
    const reads: Read[] = [];
    const branches: SourceBranchInputs[] = [];
    const rest = [...plan.branches];

    const ask = (more: readonly Read[]): void => {
      for (const read of more) {
        if (!this.#has(listed, read) && !this.#has(reads, read)) reads.push(read);
      }
    };

    ask(plan.reads);

    for (let branch = rest.shift(); branch !== undefined; branch = rest.shift()) {
      const folded = this.#branch(branch, [...listed, ...this.#steady(reads)], ready);

      if (choosesInputs(folded)) {
        branches.push(folded);
        continue;
      }

      // Neither side asks for anything, so the test need not run ahead of the code. What it reads is asked for here.
      ask(folded.testInputs.reads);
      rest.unshift(...branch.testInputs.branches);
    }

    return { reads, branches };
  }

  #branch(branch: SourceBranchInputs, listed: readonly Read[], ready: readonly Read[]): SourceBranchInputs {
    const testInputs = this.list(branch.testInputs, ready, ready);
    const tested = this.#steady(alwaysRead(testInputs));
    const listedNow = [...listed, ...tested];
    const readyNow = [...ready, ...tested];

    if (branch.kind === 'switch') {
      // A case is tested once none before it matched.
      const passed = [...readyNow];
      const cases = branch.cases.map((entry) => {
        const test = this.list(entry.testInputs, passed, passed);
        passed.push(...this.#steady(alwaysRead(test)));
        return { ...entry, testInputs: test, body: this.list(entry.body, listedNow, readyNow) };
      });
      return { ...branch, testInputs, cases };
    }

    const consequent = this.list(branch.consequent, listedNow, readyNow);
    const alternate = this.list(branch.alternate, listedNow, readyNow);

    // What both sides read is waited for whichever is taken, so where the test waits for nothing it is asked for first. A test
    // that waits keeps its order: a failure only the sides can meet is not shown before it.
    const other = alwaysRead(alternate);
    const both = hasInputs(testInputs) ? [] : this.#steady(alwaysRead(consequent)).filter((read) => this.#has(other, read));

    if (both.length === 0) {
      return { ...branch, testInputs, consequent, alternate };
    }

    return {
      ...branch,
      testInputs: this.list({ reads: both, branches: [] }, [], []),
      consequent: this.list(consequent, both, both),
      alternate: this.list(alternate, both, both),
    };
  }

  /** The names that nothing in the guarded code gives another value: what was asked of one holds for each read of it. */
  #steady(reads: readonly Read[]): Read[] {
    return reads.filter((read) => !this.#isWritten(read.value));
  }

  #isWritten(value: Node): boolean {
    const { module, root } = this;
    const binding = module.referenceOf(value as never)?.binding ?? null;
    return binding === null || binding.references.some((reference) => {
      return reference.isWrite && reference.file === module && reference.node.start >= root.start && reference.node.end <= root.end;
    });
  }

  #has(reads: readonly Read[], wanted: Read): boolean {
    return reads.some((read) => sameRead(this.module, read, wanted));
  }
}

/** What a list asks for whichever sides its conditions take. */
function alwaysRead(plan: SourceInputPlan): Read[] {
  return [...plan.reads, ...plan.branches.flatMap((branch) => alwaysRead(branch.testInputs))];
}

function choosesInputs(branch: SourceBranchInputs): boolean {
  if (branch.kind === 'switch') {
    return branch.cases.some((entry) => hasInputs(entry.testInputs) || hasInputs(entry.body));
  }

  return hasInputs(branch.consequent) || hasInputs(branch.alternate);
}
