/**
 * How a page written as text numbers what its program creates (`wiki/compiler/server-html.md`, "The numbers in the
 * HTML"). The browser numbers its creations from the page's root, `3b0:2v:4b0:0`, and takes the
 * server's node of that number (`adoption.ts`). Written so, a deep page is mostly numbers.
 *
 * A text page writes each number as it reads from the numbered element around it. In that element's
 * HTML every number starts with the element's own region, so the region is left out: the example is
 * `.4b0` inside the element `3b0:2v:0`. `adoption.ts` (`collectCreations`) puts it back.
 *
 * A view that is shown inside a text page (`TextView.inRegion`) writes whole numbers, as ever. A
 * number says which it is by its first character: `.` for one to complete, `[` for a whole one.
 */
import type { Creations } from './adoption';
import type { CreationScope } from './creation-scope';

type Lead = '.' | '[';

/** Where numbers are taken: a region's own, or the place of a leaf component. */
export interface Position {
  readonly lead: Lead;
  /** What the browser puts in front: the region of the numbered element around this. */
  readonly base: string;
  readonly prefix: string;
  readonly count: number;
}

/** The number a site took for the regions it may show (`reserveCreationScope`). */
export class TextScope {
  constructor(
    private readonly numbers: TextNumbers, private readonly lead: Lead, private readonly base: string,
    private readonly id: string,
  ) {}

  /** What a view's region numbers its content under. */
  get whole(): CreationScope {
    return { creations: this.numbers, id: this.base + this.id };
  }

  /** The number of the first creation of part `key`, before what tells its roots apart (`TextPlan.roots`). */
  first(key: string): string {
    return `<!--${this.lead}${this.id}${key}`;
  }

  /** The number of the first creation of part `key`, as `TextNumbers.claim` gives it. */
  part(key: string): string {
    return this.lead + this.id + key;
  }

  /** The same scope for one row of its own (`TextView.placeRows`). */
  row(number: number): TextScope {
    return new TextScope(this.numbers, this.lead, this.base, `${this.id}r${number}`);
  }

  /**
   * Builds part `key`: `b1` for branch 1, `r3` for a row, `v` for a value (`buildInScope`). `follows`:
   * a row straight after another, which can say so instead of its number (`NEXT_ROW`).
   */
  build<T>(key: string, run: () => T, follows = false): T {
    this.numbers.follows = follows;
    const { numbers } = this;
    numbers.cloned = true;
    const built = numbers.at({ lead: this.lead, base: this.base, prefix: `${this.id}${key}:`, count: 0 }, run);
    // A value that is no element of its own left it.
    numbers.follows = false;
    return built;
  }
}

/** Consecutive region numbers reserved for a run of sibling route regions (`TextView.routeRun`). */
export class TextRunScope {
  constructor(
    private readonly numbers: TextNumbers,
    private readonly lead: Lead,
    private readonly base: string,
    private readonly prefix: string,
    private readonly start: number,
  ) {}

  /** The scope for region `index` in the run, identical to the `index`-th call of `region()`. */
  at(index: number): TextScope {
    return new TextScope(this.numbers, this.lead, this.base, `${this.prefix}${this.start + index}`);
  }
}

export class TextNumbers implements Creations {
  cloned = false;
  /** The row being built comes straight after another, until its first node takes its number. */
  follows = false;
  private lead: Lead = '.';
  private base = '';
  private prefix = '';
  private count = 0;

  constructor(readonly note: Creations['note']) {}

  /**
   * The next creation's number, as it is written. A region's first is written as the region alone,
   * `4b0` for `4b0:0`: most regions create one node.
   */
  claim(): string {
    const count = this.count++;
    const { lead, prefix } = this;
    return count === 0 && prefix !== '' ? lead + prefix.slice(0, -1) : lead + prefix + count;
  }

  /** Passes the numbers of nodes the browser makes itself: a region's comments, a fragment. */
  skip(count: number): void {
    this.count += count;
  }

  /** The next number for a region. `inside`: it is shown in an element of the view that takes it. */
  region(inside: boolean): TextScope {
    const count = this.count++;
    return inside ? new TextScope(this, '.', this.base + this.prefix, `${count}`)
      : new TextScope(this, this.lead, this.base, this.prefix + count);
  }

  /** Reserves `count` consecutive region numbers without allocating scopes for unmatched slots. */
  reserveRun(inside: boolean, count: number): TextRunScope {
    const start = this.count;
    this.count += count;
    return inside
      ? new TextRunScope(this, '.', this.base + this.prefix, '', start)
      : new TextRunScope(this, this.lead, this.base, this.prefix, start);
  }

  /** The place a leaf component's numbers start, taken with the `count` numbers it can need (`leaf`). */
  place(inside: boolean, count: number): Position {
    const at: Position = inside ? { lead: '.', base: this.base + this.prefix, prefix: '', count: this.count }
      : { lead: this.lead, base: this.base, prefix: this.prefix, count: this.count };
    this.count += count;
    return at;
  }

  /** Runs `build` where a leaf component is shown, which takes the next numbers of the view around it. */
  follow(inside: boolean, build: () => void): void {
    const { lead, base, prefix } = this;
    if (inside) {
      this.lead = '.';
      this.base = base + prefix;
      this.prefix = '';
    }
    try {
      build();
    } finally {
      this.lead = lead;
      this.base = base;
      this.prefix = prefix;
    }
  }

  /** Where the next numbers are taken, to take them again (`UnmadeEntry`). */
  get here(): Position {
    return this.position;
  }

  /** Runs `build` with numbers taken from `at` on, and restores the numbering. */
  at<T>(at: Position, build: () => T): T {
    const around = this.position;
    this.position = at;
    try {
      return build();
    } finally {
      this.position = around;
    }
  }

  private get position(): Position {
    return { lead: this.lead, base: this.base, prefix: this.prefix, count: this.count };
  }

  private set position({ lead, base, prefix, count }: Position) {
    this.lead = lead;
    this.base = base;
    this.prefix = prefix;
    this.count = count;
  }

  // What a view takes ------------------------------------------------------------------------

  next(): string {
    return this.base + this.prefix + this.count++;
  }

  reserve(): CreationScope {
    return { creations: this, id: this.next() };
  }

  /** `scope` is a whole number, so what is built under it writes whole ones. */
  within<T>(scope: string, build: () => T): T {
    return this.at({ lead: '[', base: '', prefix: `${scope}:`, count: 0 }, build);
  }
}

/** How a whole number starts, which names every region around it. */
export const WHOLE_NUMBER = '<!--[';

/** The number of a row straight after the row before it, when both hold one node. */
export const NEXT_ROW = '<!--.-->';
